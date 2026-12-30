"""Connect five domain roles through a reviewer-capacity planner.
All inputs and invoice changes synthetic. The earlier five engines stay unchanged.
"""
from pathlib import Path
import json, subprocess, tempfile
from dataclasses import asdict
from evidence_adapter import Event,Coverage,Approval,KINDS,compare,renew
from coordinator import Coordinator,digest,plan_case
from task05_reference import conflict
from task05_replay import event_trace,verify_events

ROOT=Path(__file__).resolve().parent
DRAFTS='ABC'


def native_policy(draft,amount,authorised,authority_revision,evidence_revision):
    request={'draft':draft,'amount':amount,'approved':authorised,'authorityRevision':authority_revision,
             'evidenceRevision':evidence_revision}
    p=subprocess.run(['node',str(ROOT/'native_gateway.mjs')],input=json.dumps(request),text=True,capture_output=True,timeout=10,check=True)
    response=json.loads(p.stdout)
    if response['draft']!=draft or response['evidenceRevision']!=evidence_revision or response['authorityRevision']!=authority_revision or type(response['approved']) is not bool:
        raise ValueError('native gateway response boundary invalid')
    return response


def derive_case(case_id,world_inputs,authority,coverage=True,signal=None,policy='invoice-review-v1'):
    # Candidate scenarios must be explicit; no probabilistic inference of exclusivity.
    if not world_inputs or not any(not x for x in world_inputs): raise ValueError('no-change scenario required')
    if len(authority)!=3 or set(authority)!=set(DRAFTS) or any(type(x) is not bool for x in authority.values()): raise ValueError('invalid draft authority')
    events=[Event('line-'+j,'v1','supplier',1,1,j,'line',1000,provenance='fixture-'+j+'-v1') for j in DRAFTS]
    certs=[Coverage(j,k,10,10,coverage,j+'-'+k+'-coverage') for j in DRAFTS for k in KINDS]
    baseline=compare(events,list(DRAFTS),1,1,1,certs,policy)
    if baseline['status']!='VERIFIED':
        return {'case':{'version':1,'case_id':case_id,'source_revision':digest({'events':[asdict(e) for e in events],'coverage':coverage}),
            'policy_revision':policy,'roster_revision':'one-desk-v1','coverage':False,'worlds':[[]],
            'eligible':[],'deadlines':dict.fromkeys(DRAFTS,3),'notice':3},'data_chronos':baseline,
            'decision_register':[],'agent_gateway':[]}
    approvals={r['job']:Approval(r['job'],'version',r['before']['basis'],1000,1000,1000,'reviewer','desk',4,policy,'fixture-approval-'+r['job']) for r in baseline['records']}
    worlds=[]; provenance=[]; obligations=[]; unresolved=False
    for scenario in world_inputs:
        if not isinstance(scenario,list) or len(set(scenario))!=len(scenario) or not set(scenario)<=set(DRAFTS): raise ValueError('invalid declared scenario')
        # Equal amount, new price-list revision: distinct evidence changes may require review.
        updates=[Event('line-'+j,'v2','supplier',1,3,j,'line',1000,provenance='fixture-'+j+'-v2') for j in scenario]
        result=compare(events+updates,list(DRAFTS),1,1,3,certs,policy)
        reviews=[renew(row,approvals[row['job']],policy,3,3,{'desk':('reviewer',)}) for row in result['records']]
        affected=[r['job'] for r in reviews if r['disposition']=='REVIEW_REQUIRED']
        if result['status']!='VERIFIED' or any(r['disposition']=='HOLD_EVIDENCE' for r in reviews): unresolved=True
        worlds.append(sorted(affected));provenance.append(result);obligations.append({'declared_world':scenario,'review_obligations':reviews})
    dedup={tuple(w):w for w in worlds};worlds=[dedup[k] for k in sorted(dedup)]
    evidence_revision=digest({'baseline':baseline,'scenarios':provenance,'obligations':obligations})
    decisions=[]
    for j in DRAFTS:
        try: decisions.append(native_policy(j,1000,authority[j],policy,evidence_revision))
        except (OSError,subprocess.SubprocessError,ValueError,KeyError,TypeError):
            unresolved=True
            decisions.append({'draft':j,'approved':False,'reason':'native authority adapter unavailable or invalid','scope':'no action'})
    case={'version':1,'case_id':case_id,'source_revision':evidence_revision,'policy_revision':policy,
          'roster_revision':'one-desk-v1','coverage':not unresolved,'worlds':worlds,
          'eligible':[v['draft'] for v in decisions if v['approved']],
          'deadlines':dict.fromkeys(DRAFTS,3),'notice':3}
    if signal: case['signal']=signal
    return {'case':case,'data_chronos':provenance,'decision_register':obligations,'agent_gateway':decisions}


def release_audit(case,receipt):
    if receipt.get('receipt_digest')!=digest({k:v for k,v in receipt.items() if k!='receipt_digest'}):
        return {'verdict':'BLOCK','reason':'receipt integrity mismatch'}
    if receipt['status']!='STAGED':
        return {'verdict':'NOT_STAGED','reason':receipt['status']}
    worlds=[''.join(sorted(w)) for w in case['worlds']]; selected=''.join(receipt['staged'])
    by_world={''.join(w):ops for w,ops in receipt.get('plan',{}).get('branches',[])}
    decision=receipt.get('conditional_plan')
    if not decision:
        n=case['notice']; prefix=['idle']*(n-1)
        for t,kind,j in receipt['plan']['shared']: prefix[t-1]=kind+' '+j
        tails={}
        for w in worlds:
            ops=by_world[w];tail=['idle']*max(0,(max((t for t,_,_ in ops),default=n-1)-n+1))
            for t,kind,j in ops:tail[t-n]=kind+' '+j
            tails[w]=tail
        decision={'staged':selected,'question':'','answer_at':n,'cost':0,'plan':{'before':prefix,'branches':{'no':{'prepare':[],'after':tails}}}}
    scenario={'id':case['case_id'],'coverage':case['coverage'],'worlds':worlds,'eligible':case['eligible'],
              'deadlines':case['deadlines'],'notice':case['notice'],'case_digest':digest(case)}
    traces={w:event_trace(scenario,decision,w) for w in worlds};verdict,reasons=verify_events(scenario,decision,traces)
    actual_slots=sorted({x['slot'] for trace in traces.values() for x in trace if x['kind'] in ('ask','prepare','check')})
    if receipt['reserved_slots']!=actual_slots or receipt['case_digest']!=digest(case): verdict='BLOCK';reasons.append('reservation/evidence mismatch')
    return {'verdict':verdict,'reasons':reasons,'trace_count':len(traces),'trace_digest':digest(traces),'traces':traces,
            'release':'fixture verification only; no field evidence or production approval'}


def run_pipeline(case_id,worlds,authority,coverage=True,signal=None):
    source=derive_case(case_id,worlds,authority,coverage,signal)
    case=source['case']
    with tempfile.TemporaryDirectory() as temp:
        coordinator=Coordinator(Path(temp)/'queue.sqlite')
        binding=coordinator.register_evidence(case)
        receipt=coordinator.admit(case_id+':admit',case_id,binding,0)
        retry=coordinator.admit(case_id+':admit',case_id,binding,0)
        assert receipt==retry
        calendar=coordinator.snapshot()
    source['planner']=receipt
    source['incident_atlas']=conflict([tuple(w) for w in case['worlds']],case['deadlines'],case['notice'],tuple(case['eligible']),case['coverage'])
    source['release_gate']=release_audit(case,receipt)
    source['calendar']=calendar
    return source


def run():
    worlds=[[],['A'],['B'],['C']];allowed=dict.fromkeys(DRAFTS,True)
    signal={'question':'A','slot':2,'cost':0,'guaranteed':True,'evidence':'fixture-guarantee-only'}
    cases={'no_hint':run_pipeline('no-hint',worlds,allowed),
           'automatic':run_pipeline('automatic',worlds,allowed,signal=signal),
           'manual':run_pipeline('manual',worlds,allowed,signal=dict(signal,cost=1)),
           'missing_signal':run_pipeline('missing-signal',worlds,allowed,signal=dict(signal,guaranteed=False)),
           'late':run_pipeline('late',worlds,allowed,signal=dict(signal,slot=3)),
           'joint':run_pipeline('joint',worlds+[['A','B']],allowed,signal=signal),
           'restricted':run_pipeline('restricted',worlds,dict(allowed,B=False),signal=signal),
           'missing':run_pipeline('missing',worlds,allowed,coverage=False,signal=signal)}
    expected={'no_hint':2,'automatic':3,'manual':2,'missing_signal':2,'late':2,'joint':2,'restricted':2,'missing':0}
    for name,result in cases.items():
        assert len(result['planner'].get('staged',[]))==expected[name],(name,result['planner'])
        assert result['release_gate']['verdict']==('NOT_STAGED' if name=='missing' else 'PASS'),(name,result['release_gate'])
    report={'scope':'local independent continuation using native Gateway study and new synthetic invoice-specific adapters; no external effects',
            'native_source':'unchanged published five-study engine snapshot; standalone tests separately verified',
            'cases':{name:{'staged':r['planner'].get('staged',[]),'verdict':r['planner']['status'],'audit':r['release_gate']['verdict'],
                           'changed_worlds':r['case']['worlds'],'conflict':r['incident_atlas']['verdict']} for name,r in cases.items()}}
    (ROOT/'pipeline-results.json').write_text(json.dumps(cases,indent=2)+'\n')
    (ROOT/'pipeline-summary.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))
if __name__=='__main__': run()
