"""Reserve against explicitly enlarged assumptions; each column is a different design."""
from study import FAMILIES,subsets,oracle,strategy,check_receipt,OUT
from itertools import product
import csv
def run():
    rows=[]
    for name,delay,common in [('declared',0,False),('delay_buffer',1,False),('common_source',0,True),('both',1,True)]:
        selected=empty=bad=0
        for f,worlds in FAMILIES.items():
            for r in range(1,5):
                for due in product(range(2,5),repeat=3):
                    d=dict(zip('ABC',due));rr=r+delay;ws=worlds+(['ABC'] if common else [])
                    accepted=[]
                    for a in subsets('ABC'):
                        p=strategy(a,ws,d,rr)
                        assert (p is not None)==oracle(a,ws,d,rr)
                        if p is not None:
                            check_receipt(a,ws,d,rr,p)
                            accepted.append(a)
                    a=max(accepted,key=len)
                    selected+=len(a);empty+=int(not a)
                    fails=not oracle(a,worlds+['ABC'],d,r+1);bad+=int(fails)
                    rows.append([name,f,r,*due,a,int(fails)])
        print(name,'selected',selected,'empty',empty,'infeasible under combined stress',bad)
    with open(OUT/'robustness.csv','w',newline='') as f:
        w=csv.writer(f);w.writerow(['design','family','reveal','A','B','C','selected','infeasible_combined']);w.writerows(rows)
if __name__=='__main__':run()
