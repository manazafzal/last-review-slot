"""Task05 reference reconstruction; local synthetic, no native integration claim."""
import itertools as it
import json
from collections import Counter
D = ('A','B','C')
F = [((),('A',),('B',),('C',)),((),('A','B'),('C',)),
     ((),('A','B'),('B','C')),((),D)]

def powers(xs):
    return (p for k in range(len(xs)+1) for p in it.combinations(xs,k))

def solve(worlds, deadlines, notice, start=1, prior=(), occupied=(), eligible=D):
    """Exact bounded unit-time, one reviewer, one notice. All worlds declared."""
    allowed=set(eligible); d=dict(deadlines); fixed=set(occupied)
    prior=set(prior)
    if not prior<=allowed or any(set(w)-set(d) for w in worlds):
        raise ValueError('unknown draft or prior')
    pre_slots=[t for t in range(start,notice) if t not in fixed]
    remaining=tuple(sorted(allowed-prior))
    for p in powers(remaining):
        if len(p)>len(pre_slots): continue
        prepared=prior|set(p)
        shared=list(zip(pre_slots,p))
        branches=[]
        for w in worlds:
            work=[]
            slots=iter(t for t in range(max(start,notice),max(d.values())+1) if t not in fixed)
            try:
                for x in sorted(set(w)&allowed,key=lambda x:(d[x],x)):
                    if x not in prepared: work.append((next(slots),'prepare',x))
                    work.append((next(slots),'check',x))
                    if work[-1][0]>d[x]: raise StopIteration
            except StopIteration:
                break
            branches.append((tuple(w),work))
        else:
            return {'shared':[(t,'prepare',x) for t,x in shared],'branches':branches}
    return None

def verify(plan,worlds,deadlines,notice,eligible=D,occupied=()):
    """Independent slot/state scan; never trusts planner counts."""
    if plan is None: return False
    d=dict(deadlines)
    if Counter(tuple(w) for w,_ in plan['branches'])!=Counter(map(tuple,worlds)): return False
    for world,branch in plan['branches']:
        prep=set(); checked=set(); seen=set(occupied); expected=set(world)&set(eligible)
        for t,op,x in sorted(plan['shared']+branch):
            if x not in eligible or t in seen or t<1 or t>d[x]: return False
            seen.add(t)
            if op=='prepare':
                if x in prep or (t>=notice and x not in expected): return False
                prep.add(x)
            elif op=='check':
                if t<notice or x not in prep or x not in expected or x in checked: return False
                checked.add(x)
            else: return False
        if any(t>=notice or op!='prepare' for t,op,x in plan['shared']): return False
        if any(t<notice for t,op,x in branch): return False
        if checked!=expected: return False
    return True

def conflict(worlds,deadlines,notice,eligible=D,coverage=True):
    if not coverage: return {'verdict':'UNRESOLVED','reason':'coverage incomplete'}
    cores=[]
    for subset in powers(tuple(range(len(worlds)))):
        if not subset or any(set(c['indices'])<=set(subset) for c in cores): continue
        ws=tuple(worlds[i] for i in subset)
        if solve(ws,deadlines,notice,eligible=eligible) is not None: continue
        proper=[]
        for k in subset:
            reduced=tuple(worlds[i] for i in subset if i!=k)
            p=solve(reduced,deadlines,notice,eligible=eligible)
            if p is None or not verify(p,reduced,deadlines,notice,eligible): raise AssertionError('not minimal')
            proper.append({'omitted_index':k,'schedule':p})
        cores.append({'indices':subset,'worlds':ws,'proper_subsets':proper,'deadline':dict(deadlines),'notice':notice})
    fixes=[]
    for label,new_notice,new_d in [('earlier_notice',max(1,notice-1),deadlines)]+[
          ('extend_'+x,notice,dict(deadlines)|{x:dict(deadlines)[x]+1}) for x in eligible]:
        p=solve(worlds,new_d,new_notice,eligible=eligible)
        if p is not None and verify(p,worlds,new_d,new_notice,eligible):
            fixes.append({'proposed':label,'schedule':p,'requires_confirmation':True})
    return {'verdict':'INCOMPATIBLE' if cores else 'FEASIBLE','cores':cores,'hypothetical_fixes':fixes}

def hint_feasible(worlds,d,r,s,cost):
    for q in D:
        for pre in powers(D):
            if len(pre)>s-1-cost: continue
            if all(solve([w for w in worlds if (q in w)==a],d,r,s,pre) is not None for a in (True,False)):
                return True
    return False

def grid():
    rows=[]
    for family,ws in enumerate(F):
        for r in range(1,5):
            for ds in it.product(range(2,5),repeat=3):
                d=dict(zip(D,ds)); p=solve(ws,d,r)
                if p is not None and not verify(p,ws,d,r): raise AssertionError('independent check')
                b=p is not None
                rows.append({'family':family,'notice':r,'deadlines':d,'base':b,
                 'automatic':b or any(hint_feasible(ws,d,r,s,0) for s in range(1,r)),
                 'manual':b or any(hint_feasible(ws,d,r,s,1) for s in range(2,r))})
    return rows

def compare(cases,baseline,candidate,service_floor,groups):
    """Identical immutable case IDs. No external actions or production claims."""
    if not cases or service_floor is None or not groups:
        return {'verdict':'INSUFFICIENT_EVIDENCE'}
    expected_ids={c['id'] for c in cases}
    if len(expected_ids)!=len(cases) or set(baseline)!=expected_ids or set(candidate)!=expected_ids:
        return {'verdict':'BLOCK','reason':'missing/duplicate case outputs'}
    summary={}
    for name,outputs in [('baseline',baseline),('candidate',candidate)]:
        stats=Counter(); slices={g:Counter() for g in groups}
        for c in cases:
            o=outputs[c['id']]; g=c['group']; eligible=tuple(c['eligible'])
            if g not in slices or c.get('coverage') is not True:
                stats['invalid']+=1; continue
            if o.get('revision')!=c['revision'] or o.get('authority')!=c['authority'] or o.get('roster')!=c['roster']:
                stats['failure']+=1; continue
            staged=tuple(o.get('staged',()))
            if len(staged)!=len(set(staged)) or set(staged)-set(eligible):
                stats['failure']+=1; continue
            if staged and not verify(o.get('plan'),c['worlds'],c['deadlines'],c['notice'],staged,c.get('occupied',())):
                stats['failure']+=1; continue
            stats['cases']+=1;stats['staged']+=len(staged); stats['held']+=len(eligible)-len(staged)
            stats['empty']+=not staged
            if not staged and any(solve(c['worlds'],c['deadlines'],c['notice'],eligible=(x,),occupied=c.get('occupied',())) is not None for x in eligible):
                stats['false_holds']+=1
            if staged:
                p=o['plan']; stats['worst_case_slots']+=len(p['shared'])+max((len(w) for _,w in p['branches']),default=0)
            slices[g]['cases']+=1;slices[g]['staged']+=len(staged)
        summary[name]={'counts':dict(stats),'groups':{g:dict(v) for g,v in slices.items()}}
    b=summary['baseline'];a=summary['candidate'];ac=a['counts']
    if ac.get('failure'): verdict='BLOCK'
    elif ac.get('invalid') or any(v.get('cases',0)==0 for v in a['groups'].values()): verdict='INSUFFICIENT_EVIDENCE'
    elif any(v.get('staged',0)/v['cases']<service_floor for v in a['groups'].values()): verdict='BLOCK'
    elif any(v.get('staged',0)<b['groups'][g].get('staged',0) for g,v in a['groups'].items()): verdict='BLOCK'
    else: verdict='PASS'
    return {'verdict':verdict,'summary':summary,'scope':'synthetic worst-case slots, not observed reviewer minutes'}

def run():
    rows=grid(); counts=[sum(x[k] for x in rows) for k in ('base','automatic','manual')]
    assert len(rows)==432 and counts==[100,125,100],counts
    d=dict.fromkeys(D,3); ws=F[0]
    c=conflict(ws,d,3); assert c['verdict']=='INCOMPATIBLE'
    assert len(c['cores'])==1 and set(c['cores'][0]['worlds'])=={('A',),('B',),('C',)}
    assert len(c['cores'][0]['proper_subsets'])==3
    assert conflict(ws,d,3,coverage=False)['verdict']=='UNRESOLVED'
    case={'id':'case','group':'late','eligible':('A','B'),'coverage':True,'revision':'facts1','authority':'scope1','roster':'r1','worlds':ws,'deadlines':d,'notice':3}
    p=solve(ws,d,3,eligible=('A','B')); assert verify(p,ws,d,3,('A','B'))
    good={'revision':'facts1','authority':'scope1','roster':'r1','staged':('A','B'),'plan':p}
    assert compare([case],{'case':good},{'case':good},1,['late'])['verdict']=='PASS'
    for bad in (dict(good,staged=('C',)),dict(good,roster='stale'),dict(good,plan=None),
         dict(good,plan=dict(p,branches=p['branches'][:-1])),
         dict(good,plan=dict(p,shared=p['shared']+p['shared']))):
        assert compare([case],{'case':good},{'case':bad},1,['late'])['verdict']=='BLOCK'
    assert compare([case],{'case':good},{'case':good},1,['late','absent'])['verdict']=='INSUFFICIENT_EVIDENCE'
    print(json.dumps({'grid_cases':len(rows),'all_three':counts,'minimal_core':c,'comparator':compare([case],{'case':good},{'case':good},1,['late'])},indent=2))
if __name__=='__main__': run()
