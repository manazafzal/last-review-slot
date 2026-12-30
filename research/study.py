"""Exact tiny instance solver. Python 3.10+, standard library only. No live actions."""
from itertools import product, combinations
from functools import lru_cache
from pathlib import Path
from collections import Counter
import csv,json
OUT=Path(__file__).resolve().parent
FAMILIES={'separate':['A','B','C'],'paired':['AB','C'],'overlap':['AB','BC'],'all':['ABC']}
def subsets(names):
    return [''.join(x) for n in range(len(names)+1) for x in combinations(names,n)]
def prepare_sets(names,r):
    return [p for p in subsets(names) if len(p)<r]
def projected(names,worlds):
    return sorted({''}.union(''.join(i for i in names if i in w) for w in worlds))
def finish(pre,w,d,r):
    # At reveal all work is available. Order remaining unit steps by due date.
    seq=[]
    for j in sorted(w,key=lambda i:(d[i],i)):
        if j not in pre:seq.append('prepare '+j)
        seq.append('check '+j)
        if r+len(seq)-1>d[j]:return None
    return seq
def strategy(names,worlds,d,r):
    for pre in prepare_sets(names,r):
        tails={w:finish(pre,w,d,r) for w in projected(names,worlds)}
        if None not in tails.values():
            return dict(before=['prepare '+i for i in pre]+['idle']*(r-1-len(pre)),after=tails)
    return None
def clairvoyant(names,worlds,d,r):
    return all(any(finish(p,w,d,r)!=None for p in prepare_sets(names,r)) for w in projected(names,worlds))
@lru_cache(None)
def prefixes(w,due,r):
    # Independent exhaustive check. Enumerate ordered actions slot by slot.
    # Uppercase = prepare, lowercase = check. Unneeded preparation is permitted.
    res=set()
    def walk(t,seq):
        if t>4:
            if all(j.lower() in seq for j in w):res.add(seq[:r-1])
            return
        walk(t+1,seq+'.')
        for i,j in enumerate('ABC'):
            if j not in seq:walk(t+1,seq+j)
            elif j in w and j.lower() not in seq and r<=t<=due[i]:
                walk(t+1,seq+j.lower())
    walk(1,'')
    return res
def oracle(names,worlds,d,r):
    due=tuple(d.get(i,4) for i in 'ABC')
    # A redundant prep for an unadmitted item can always be replaced by idle.
    return bool(set.intersection(*(prefixes(w,due,r) for w in projected(names,worlds))))
def check_receipt(names,worlds,d,r,s):
    assert len(s['before'])==r-1
    assert sorted(s['after'])==projected(names,worlds)
    for w,tail in s['after'].items():
        prep=set();done=set()
        for t,step in enumerate(s['before']+tail,1):
            if step=='idle':continue
            op,j=step.split()
            assert j in names
            if op=='prepare':
                assert j not in prep
                prep.add(j)
            else:
                assert op=='check' and t>=r and j in w and j in prep and j not in done and t<=d[j]
                done.add(j)
        assert done==set(w)
def evaluate(d,worlds,r):
    assert type(r)==int and 1<=r<=4
    assert set(d)<=set('ABC') and all(type(v)==int and 2<=v<=4 for v in d.values())
    assert worlds and all(set(w)<=set('ABC') for w in worlds)
    out={};trials=0
    for a in subsets(''.join(sorted(d))):
        feasible=oracle(a,worlds,d,r)
        p=strategy(a,worlds,d,r)
        assert feasible==(p is not None)
        if p is not None:check_receipt(a,worlds,d,r,p)
        trials+=1
        flags={'individual':all(strategy(j,worlds,d,r)!=None for j in a),
               'two_item_cap':len(a)<=2 and all(strategy(j,worlds,d,r)!=None for j in a),
               'union':strategy(a,[a],d,r)!=None,
               'foresight':clairvoyant(a,worlds,d,r),
               'shared_prefix':p is not None}
        for k,ok in flags.items():
            if ok and (k not in out or len(a)>len(out[k][0])):out[k]=(a,feasible)
    return out,trials
def run():
    rows=[];tot=Counter();trials=0
    for f,worlds in FAMILIES.items():
        for r in range(1,5):
            for times in product(range(2,5),repeat=3):
                d=dict(zip('ABC',times));res,n=evaluate(d,worlds,r);trials+=n
                for k,(a,safe) in res.items():
                    rows.append([f,r,*times,k,a,int(safe)])
                    tot[k,'selected']+=len(a)
                    tot[k,'infeasible']+=int(not safe)
                    tot[k,'valid_batch_items']+=len(a)*safe
                    tot[k,'empty']+=int(not a)
    with open(OUT/'grid.csv','w',newline='') as file:
        wr=csv.writer(file);wr.writerow(['world_family','reveal','due_A','due_B','due_C','policy','selected','feasible']);wr.writerows(rows)
    print(trials,'subsets checked;',len(rows),'policy outcomes')
    for k in res:print(k,{m:tot[k,m] for m in ['selected','infeasible','valid_batch_items','empty']})
    examples=[]
    for d,worlds,r in [({'A':2,'B':2},['A','B'],1),({'A':2,'B':2},['A','B'],2),
                        ({'A':2,'B':2},['AB'],1),({'A':3,'B':3},['A','B'],2),
                        ({'A':2,'B':3},['A','B'],2)]:
        res,n=evaluate(d,worlds,r);chosen=res['shared_prefix'][0]
        examples.append(dict(due=d,corrections=worlds,reveal=r,policies=res,
            accepted=chosen,plan=strategy(chosen,worlds,d,r),both=strategy('AB',worlds,d,r)))
    assert [x['accepted'] for x in examples]==['AB','A','A','AB','AB']
    assert examples[1]['policies']['foresight']==('AB',False)
    assert examples[4]['both']['before']==['prepare A']
    assert not oracle('AB',['AB'],{'A':2,'B':2},1) # hidden common dependency
    (OUT/'examples.json').write_text(json.dumps(examples,indent=2)+'\n')
    print('All assertions passed.')
if __name__=='__main__':run()
