"""Deadline inequality audit and minimal intervention search in the miniature model."""
from itertools import product,combinations
from study import OUT,FAMILIES,subsets,oracle
import json
def cover(a,worlds,d,r):
    # For each common preparation set collect a reason for rejecting it.
    rejected={}
    for p in subsets(a):
        if len(p)>=r: continue
        violations=[]
        for w in worlds:
            for t in sorted(set(d.values())):
                due=set(j for j in a if j in w and d[j]<=t)
                load=2*len(due)-len(due.intersection(p))
                slots=max(t-r+1,0)
                if load>slots:
                    violations.append(dict(world=w,deadline=t,needed=load,available=slots))
        if not violations:return True,p
        rejected[p or 'none']=violations[0]
    return False,rejected
def remedies(a,worlds,d,r):
    # Hypothetical changes. No rule edits or unverified exclusions are allowed.
    options=(['earlier'] if r>1 else [])+['extend_'+j for j in a if d[j]<4]
    minimal=[]
    for n in range(len(options)+1):
        for s in combinations(options,n):
            if any(set(m)<=set(s) for m in minimal): continue
            dd={j:t+int('extend_'+j in s) for j,t in d.items()}
            if cover(a,worlds,dd,r-int('earlier' in s))[0]:minimal.append(s)
    return minimal
if __name__=='__main__':
    count=0
    for w in FAMILIES.values():
        for r in range(1,6):
            for ts in product(range(2,5),repeat=3):
                d=dict(zip('ABC',ts))
                for a in subsets('ABC'):
                    assert cover(a,w,d,r)[0]==oracle(a,w,d,r)
                    count+=1
    x=('AB',['A','B'],{'A':2,'B':2},2)
    assert remedies(*x)==[('earlier',),('extend_A',),('extend_B',)]
    out=dict(accepted=cover(*x)[0],conflicts=cover(*x)[1],minimal_changes=remedies(*x))
    print(count,'inequality checks passed.',out)
    (OUT/'conflict.json').write_text(json.dumps(out,indent=2)+'\n')
