import concurrent.futures, copy, tempfile, threading, unittest
from pathlib import Path
from coordinator import Coordinator,digest,plan_case,validate_case


def fixture(case_id='invoice-set', eligible=('A','B','C'), coverage=True, roster='one-desk-v1', notice=3, end=3):
    return {'version':1,'case_id':case_id,'source_revision':'fixture-v1','policy_revision':'local-policy-v1',
            'roster_revision':roster,'coverage':coverage,'worlds':[[],['A'],['B'],['C']],
            'eligible':list(eligible),'deadlines':dict.fromkeys('ABC',end),'notice':notice}

class CoordinatorTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'control.sqlite';self.c=Coordinator(self.path)
    def tearDown(self): self.tmp.cleanup()
    def submit(self,case,op='op',revision=0):
        h=self.c.register_evidence(case);return self.c.admit(op,case['case_id'],h,revision)
    def test_shared_information_and_authority(self):
        case=fixture(eligible=('A','C'));result=self.submit(case)
        self.assertEqual(result['status'],'STAGED'); self.assertEqual(result['staged'],['A','C'])
        self.assertEqual(result['held'],['B']); self.assertEqual(self.c.snapshot()['revision'],1)
    def test_idempotent_and_persistent(self):
        case=fixture();h=self.c.register_evidence(case);a=self.c.admit('one',case['case_id'],h,0)
        other=Coordinator(self.path); self.assertEqual(other.admit('one',case['case_id'],h,0),a)
        self.assertEqual(other.admit('one',case['case_id'],h,1)['status'],'CONFLICT')
        self.assertEqual(other.admit('new-id',case['case_id'],h,1)['status'],'ALREADY_STAGED')
        self.assertEqual(len(other.snapshot()['slots']),len(a['reserved_slots']))
    def test_evidence_changed_before_commit(self):
        a=fixture();old=self.c.register_evidence(a);b=dict(a,source_revision='fixture-v2');new=self.c.register_evidence(b)
        self.assertNotEqual(old,new); self.assertEqual(self.c.admit('old',a['case_id'],old,0)['status'],'UNRESOLVED')
        self.assertEqual(self.c.admit('new',a['case_id'],new,0)['status'],'STAGED')
        with self.assertRaises(ValueError): self.c.register_evidence(dict(b,source_revision='fixture-v3'))
    def test_missing_coverage(self):
        a=self.submit(fixture(coverage=False));self.assertEqual(a['status'],'UNRESOLVED');self.assertEqual(self.c.snapshot()['slots'],[])
    def test_roster_revision(self):
        self.assertTrue(self.c.change_roster(0,'desk-v2'));a=self.submit(fixture(),revision=1)
        self.assertEqual(a['status'],'STALE');self.assertFalse(self.c.change_roster(0,'desk-v3'))
        b=self.submit(fixture(case_id='new',roster='desk-v2'),op='b',revision=1)
        self.assertEqual(b['status'],'STAGED');self.assertFalse(self.c.change_roster(2,'desk-v3'))
    def test_atomic_concurrent_reservation(self):
        # Two proposals each need the same single remaining correction path.
        cases=[fixture('case-'+v,eligible=('A',),notice=2,end=2) for v in ('x','y')]
        hashes=[self.c.register_evidence(v) for v in cases]; barrier=threading.Barrier(2)
        def one(i):
            barrier.wait();return Coordinator(self.path).admit('race-'+str(i),cases[i]['case_id'],hashes[i],0)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex: out=list(ex.map(one,[0,1]))
        self.assertEqual(sorted(x['status'] for x in out),['STAGED','STALE'])
        loser=next(i for i,v in enumerate(out) if v['status']=='STALE')
        self.assertEqual(self.c.admit('race-'+str(loser),cases[loser]['case_id'],hashes[loser],0),out[loser])
        again=self.c.admit('replan',cases[loser]['case_id'],hashes[loser],1)
        self.assertEqual(again['status'],'HOLD');self.assertEqual(len(self.c.snapshot()['slots']),2)
    def test_envelope_validation_and_scope(self):
        a=fixture(); self.assertEqual(validate_case(a),a)
        for override in ({'version':99},{'coverage':'true'},{'notice':True},{'deadlines':{'A':0}},
                         {'eligible':['D']},{'worlds':[['A']]},{'worlds':[[],['A'],['A']]},{'extra':'x'}):
            with self.subTest(override=override),self.assertRaises(ValueError): validate_case(dict(a,**override))
    def test_empty_and_occupied(self):
        a=fixture(eligible=());self.assertEqual(plan_case(a,[])['status'],'HOLD')
        b=fixture(eligible=('A',),notice=2,end=2); self.assertEqual(plan_case(b,[1])['status'],'HOLD')
    def test_receipt_integrity(self):
        x=self.submit(fixture());self.assertEqual(x['receipt_digest'],digest({k:v for k,v in x.items() if k!='receipt_digest'}))

if __name__=='__main__': unittest.main()
