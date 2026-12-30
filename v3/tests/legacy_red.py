"""Expected-failing regressions against the original published SQLite/native adapters.
No real transactions. Run from additive v3 directory with original repository path.
"""
import tempfile, pathlib, sys, unittest
root=pathlib.Path(sys.argv.pop(1)).resolve()
sys.path.insert(0,str(root/'integration'))
from coordinator import Coordinator
from pipeline import native_policy
from test_coordinator import fixture
class LegacyGaps(unittest.TestCase):
    def test_raw_boolean_is_not_a_signed_approval(self):
        result=native_policy('A',1000,True,'policy-v1','evidence-v1')
        self.assertFalse(result['approved'],'Unsigned caller boolean must not grant approval')
    def test_completion_releases_calendar(self):
        with tempfile.TemporaryDirectory() as t:
            c=Coordinator(pathlib.Path(t)/'db.sqlite')
            x=fixture(eligible=('A',),notice=2,end=2)
            h=c.register_evidence(x); out=c.admit('initial',x['case_id'],h,0)
            self.assertEqual(out['status'],'STAGED')
            self.assertTrue(callable(getattr(c,'complete',None)),
              'Calendar can never release completed reservations: no completion operation')
    def test_supersession_releases_stale_calendar(self):
        with tempfile.TemporaryDirectory() as t:
            c=Coordinator(pathlib.Path(t)/'db.sqlite')
            x=fixture(eligible=('A',),notice=2,end=2)
            h=c.register_evidence(x); out=c.admit('initial',x['case_id'],h,0)
            self.assertEqual(out['status'],'STAGED')
            try:
                c.register_evidence(dict(x,source_revision='updated'))
            except ValueError:
                self.fail('Evidence revision cannot supersede staged case, even after process restart')
            self.assertEqual(c.snapshot()['slots'],[])
    def test_receipt_has_asymmetric_signature(self):
        with tempfile.TemporaryDirectory() as t:
            c=Coordinator(pathlib.Path(t)/'db.sqlite')
            x=fixture(eligible=('A',),notice=2,end=2)
            h=c.register_evidence(x); out=c.admit('initial',x['case_id'],h,0)
            self.assertIn('signature',out,'SHA-256 digest alone is not an authenticating signature')
if __name__=='__main__': unittest.main(verbosity=2)
