"""Reference adapters for one fictional case. No existing application is called."""
from study import OUT,subsets,oracle,json
from signal_test import schedules,validate,brute
from atlas import cover
from itertools import combinations
from copy import deepcopy
BASE={'case':'supplier-01','source':'rate-file-v3','due':{'A':3,'B':3,'C':3},
      'routes':{'north':'A','east':'B','west':'C'},'approved':'ABC','notice':3,
      'question':'A','arrival':2,'cost':0,'guaranteed':True,'basis':'illustrative rules only'}
PRESETS={'none':dict(guaranteed=False),'early':{},'manual':dict(cost=1),
         'late':dict(arrival=3),'joint':dict(routes=dict(BASE['routes'],combined='AB')),
         'missing':dict(source=None),'restricted':dict(approved='AC')}
def plan(x):
    # Synthetic input only. See tasks/02 for the real adapter and validation work.
    if not x.get('source') or not x.get('routes'):
        return dict(status='unresolved',reason='Missing source coverage',staged='',held='ABC')
    d=x['due'];r=x['notice'];w=list(x['routes'].values())
    q=x['question'] if x['guaranteed'] and x['arrival']<r else ''
    t=x['arrival'] if q else r
    cost=x['cost'] if q else 0
    options=[]
    for a in subsets(x['approved']):
        for question in (['',q] if q else ['']):
            tt=t if question else r;cc=cost if question else 0
            s=schedules(a,w,d,r,question,tt,cc)
            assert bool(s)==brute(a,w,d,r,question,tt,cc)
            if s:
                validate(a,w,d,r,question,tt,cc,s)
                options.append((a,question,s))
    a,question,s=max(options,key=lambda z:(len(z[0]),not z[1]))
    conflicts=[]
    for n in range(1,len(w)+1):
        for subset in combinations(w,n):
            if any(set(old)<=set(subset) for old in conflicts):continue
            if not oracle(x['approved'],list(subset),d,r):conflicts.append(subset)
    return dict(status='conditional' if question else 'bounded',staged=a,
        held=''.join(j for j in 'ABC' if j not in a),asked=question or None,
        obligations=[{'id':j,'due':d[j],'steps':['prepare','check']} for j in a],
        plan=s,conflicts_without_signal=conflicts,accepted_under_fixture_rules=True,
        release='simulation only',source=x['source'])
def run():
    records={}
    for k,p in PRESETS.items():
        x=deepcopy(BASE);x.update(p)
        records[k]=dict(input=x,result=plan(x))
    assert [v['result']['staged'] for v in records.values()]==['AB','ABC','AB','AB','AC','','AC']
    assert records['early']['result']['conflicts_without_signal']==[('A','B','C')]
    assert records['manual']['result']['asked'] is None
    (OUT/'receipts.json').write_text(json.dumps(records,indent=2)+'\n')
    html=(OUT/'demo.template').read_text().replace('/*RECEIPTS*/',json.dumps(records,separators=(',',':')))
    (OUT.parent/'Demo.html').write_text(html)
    print('Seven fictional cases passed.')
if __name__=='__main__':run()
