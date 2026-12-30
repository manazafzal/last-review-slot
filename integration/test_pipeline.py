import copy, unittest
from unittest.mock import patch
from pipeline import run_pipeline,derive_case,release_audit,native_policy,digest
from coordinator import plan_case

W=[[],['A'],['B'],['C']]
A={'A':True,'B':True,'C':True}
SIG={'question':'A','slot':2,'cost':0,'guaranteed':True,'evidence':'fixture-only'}

class IntegrationTests(unittest.TestCase):
    def test_equal_total_basis_renewal(self):
        v=derive_case('same',W,A)
        self.assertEqual(v['case']['worlds'],W)
        record=v['data_chronos'][1]['records'][0]
        self.assertEqual(record['before']['total_cents'],record['after']['total_cents'])
        self.assertNotEqual(record['before']['basis'],record['after']['basis'])
        self.assertEqual(v['decision_register'][1]['review_obligations'][0]['disposition'],'REVIEW_REQUIRED')
    def test_signal_automatic_vs_manual(self):
        x=run_pipeline('auto',W,A,signal=SIG); y=run_pipeline('manual',W,A,signal=dict(SIG,cost=1))
        self.assertEqual(x['planner']['staged'],list('ABC'));self.assertEqual(y['planner']['staged'],list('AB'))
        self.assertEqual(x['release_gate']['verdict'],'PASS'); self.assertEqual(y['release_gate']['verdict'],'PASS')
    def test_missing_adapter_fails_closed(self):
        with patch('pipeline.native_policy',side_effect=OSError('unavailable')):
            x=run_pipeline('offline',W,A,signal=SIG)
        self.assertEqual(x['planner']['status'],'UNRESOLVED');self.assertEqual(x['calendar']['slots'],[])
        self.assertFalse(any(r['approved'] for r in x['agent_gateway']))
    def test_no_unverified_signal_or_shared_error(self):
        x=run_pipeline('uncertain',W,A,signal=dict(SIG,guaranteed=False));self.assertEqual(len(x['planner']['staged']),2)
        y=run_pipeline('shared',W+[['A','B']],A,signal=SIG);self.assertEqual(y['planner']['staged'],list('AC'))
    def test_staging_not_authority(self):
        x=run_pipeline('restricted',W,dict(A,B=False),signal=SIG)
        self.assertEqual(x['planner']['staged'],list('AC'))
        self.assertFalse(next(q['approved'] for q in x['agent_gateway'] if q['draft']=='B'))
        self.assertNotIn('B',x['case']['eligible'])
    def test_integrity_then_semantics(self):
        x=run_pipeline('integrity',W,A,signal=SIG);r=copy.deepcopy(x['planner']);r['reserved_slots'].pop()
        self.assertEqual(release_audit(x['case'],r)['verdict'],'BLOCK')
        r['receipt_digest']=digest({k:v for k,v in r.items() if k!='receipt_digest'})
        self.assertEqual(release_audit(x['case'],r)['verdict'],'BLOCK')
    def test_missing_coverage(self):
        x=run_pipeline('missing',W,A,coverage=False,signal=SIG);self.assertEqual(x['planner']['status'],'UNRESOLVED')
        self.assertEqual(x['calendar']['slots'],[]);self.assertEqual(x['release_gate']['verdict'],'NOT_STAGED')
    def test_existing_obligation_not_displaced(self):
        x=derive_case('fixed',W,A,signal=SIG);r=plan_case(x['case'],[1]);self.assertLess(len(r['staged']),3)
        self.assertNotIn(1,r.get('reserved_slots',[]))
    def test_native_gateway_runs_independently(self):
        self.assertTrue(native_policy('A',1000,True,'p','d')['approved'])
        self.assertFalse(native_policy('A',1000,False,'p','d')['approved'])
        with self.assertRaises(Exception):native_policy('A',1000,'yes','p','d')

if __name__=='__main__':unittest.main()
