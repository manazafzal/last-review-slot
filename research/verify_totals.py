"""Tripwires for published aggregate results. All datasets are generated fixtures."""
from study import OUT
from collections import Counter
import csv,json
def read(name):
    with (OUT/name).open(newline='') as f:return list(csv.DictReader(f))
base=read('grid.csv')
assert len(base)==2160
for policy,a,b in [('individual',972,170),('two_item_cap',720,102),('union',612,0),('foresight',810,30),('shared_prefix',780,0)]:
    z=[x for x in base if x['policy']==policy]
    assert len(z)==432 and sum(len(x['selected']) for x in z)==a
    assert sum(x['feasible']=='0' for x in z)==b
u=read('questions.csv')
assert len(u)==432
assert [sum(int(x[k]) for x in u) for k in ('base','early_bit','manual_bit','one_slot_bit','earlier_full')]==[100,125,100,125,152]
added=[r for r in u if r['base']=='0' and r['early_bit']=='1']
assert Counter(x['notice'] for x in added)=={'2':16,'3':9}
for name,a,b in [('declared',780,319),('delay_buffer',519,86),('common_source',612,216),('both',428,0)]:
    z=[x for x in read('robustness.csv') if x['design']==name]
    assert len(z)==432 and sum(len(x['selected']) for x in z)==a
    assert sum(int(x['infeasible_combined']) for x in z)==b
print('Reference counts verified.')
