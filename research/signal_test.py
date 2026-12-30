"""Enumerate a one-bit advance notice before the authoritative correction.
Slots are discrete, information is received at the beginning of a slot.
Pilot only. No transactions, external lookups, model calls or personal data.
"""
from itertools import product,combinations
from collections import Counter
from study import OUT, FAMILIES, subsets, prefixes, finish, oracle
import json,csv

def groups(worlds,question):
    result={}
    for w in sorted(set(worlds)|{''}):
        b='yes' if question and question in w else 'no'
        result.setdefault(b,[]).append(w)
    return result

def schedules(names,w,d,r,q='',t=1,charge=0):
    """Find one legal strategy with a single advance yes/no signal."""
    assert 1<=t<=r<=4 and charge in (0,1)
    if t==r or not q:t=r
    g=groups(w,q)
    common_slots=t-1
    for pre in subsets(names):
        if len(pre)+min(charge,common_slots)>common_slots:continue
        # Manual question consumes slot 1, including when its answer arrives at t=1.
        before=(['ask'] if charge and common_slots else [])+['prepare '+i for i in pre]
        before+=['idle']*(common_slots-len(before))
        forks={}
        for b,ws in g.items():
            for later in subsets(''.join(j for j in names if j not in pre)):
                extra=charge if t==1 else 0
                if len(later)+extra>r-t:continue
                tails={v:finish(pre+later,''.join(i for i in names if i in v),d,r) for v in ws}
                if None not in tails.values():
                    ops=(['ask'] if extra else [])+['prepare '+j for j in later]
                    forks[b]={'prepare':ops+['idle']*(r-t-len(ops)),'after':tails}
                    break
        if len(forks)==len(g):return {'before':before,'branches':forks}
    return None

def brute(names,worlds,d,r,q,t,cost):
    # Independently find allowed slot strings for each world, then enforce
    # equal prefixes until observations split the worlds into groups.
    due=tuple(d[i] for i in 'ABC')
    sets=[]
    for ws in groups(worlds,q).values():
        candidates=set.intersection(*(prefixes(''.join(i for i in names if i in w),due,r) for w in ws))
        sets.append({s[:t-1] for s in candidates if not cost or s.startswith('.')})
    return bool(set.intersection(*sets))

def validate(a,w,d,r,q,t,cost,plan):
    assert len(plan['before'])==t-1
    assert set(plan['branches'])==set(groups(w,q))
    for b,ws in groups(w,q).items():
        f=plan['branches'][b]
        assert len(f['prepare'])==r-t and set(f['after'])==set(ws)
        for v in ws:
            ops=plan['before']+f['prepare']+f['after'][v]
            assert ops.count('ask')==cost and (not cost or ops[0]=='ask')
            pre=set();done=set()
            for i,step in enumerate(ops,1):
                if step in ('ask','idle'):continue
                op,j=step.split()
                assert j in a
                if op=='prepare':
                    assert j not in pre
                    pre.add(j)
                else:
                    assert op=='check' and i>=r and j in pre and j not in done and j in v and i<=d[j]
                    done.add(j)
            assert done==set(a)&set(v)

def check():
    summary=Counter();rows=[];trials=0
    for f,w in FAMILIES.items():
        for r in range(1,5):
            for due in product(range(2,5),repeat=3):
                d=dict(zip('ABC',due)); base=oracle('ABC',w,d,r)
                simple=(r>=2 and oracle('ABC',w,d,r-1)) or base
                flags=dict(base=base,earlier=simple,free=False,manual=False,late=False)
                choices=[]
                for q in 'ABC':
                    for t in range(1,r):
                        for cost in range(0,2):
                            if cost and t==1:continue # a manual question takes one full slot
                            p=schedules('ABC',w,d,r,q,t,cost)
                            assert (p is not None)==brute('ABC',w,d,r,q,t,cost)
                            trials+=1
                            if p:
                                validate('ABC',w,d,r,q,t,cost,p)
                                choices.append((q,t,cost))
                                if cost:flags['manual']=True
                                else:
                                    flags['free']=True
                                    if t==r-1:flags['late']=True
                flags['free']|=base;flags['manual']|=base;flags['late']|=base
                for k,v in flags.items():summary[k]+=int(v)
                rows.append([f,r,*due,*[int(z) for z in flags.values()],json.dumps(choices)])
    with open(OUT/'questions.csv','w',newline='') as f:
        wr=csv.writer(f);wr.writerow(['family','notice','A','B','C','base','earlier_full','early_bit','manual_bit','one_slot_bit','valid_options_q_time_cost']);wr.writerows(rows)
    print('All-three feasibility in 432 cases',dict(summary),'checks',trials)
    w=FAMILIES['separate'];d=dict.fromkeys('ABC',3)
    assert not oracle('ABC',w,d,3)
    assert all(oracle('ABC',list(x),d,3) for x in combinations(w,2))
    p=schedules('ABC',w,d,3,'A',2)
    assert p and not schedules('ABC',w,d,3,'A',3) and not schedules('ABC',w,d,3,'A',2,1)
    assert not schedules('ABC',w+['AB'],d,3,'A',2)
    print('Three-way conflict',p)
    (OUT/'signal.json').write_text(json.dumps(p,indent=2)+'\n')
if __name__=='__main__':check()
