"""Keep initial commitments fixed and change the environment after selection."""
from study import FAMILIES,oracle,OUT
import csv
def run():
    counts={}
    with open(OUT/'grid.csv',newline='') as f:
        for x in csv.DictReader(f):
            if x['policy']!='shared_prefix':continue
            d={j:int(x['due_'+j]) for j in 'ABC'};r=int(x['reveal']);a=x['selected'];w=FAMILIES[x['world_family']]
            for label,worlds,reveal in [('declared',w,r),('late_by_one',w,r+1),('hidden_common_correction',w+['ABC'],r),('both',w+['ABC'],r+1)]:
                c=counts.setdefault(label,[0,0]);c[0]+=1;c[1]+=int(not oracle(a,worlds,d,reveal))
    print('All batches, unavoidable infeasible even with replanning from slot 1:',counts)
if __name__=='__main__':run()
