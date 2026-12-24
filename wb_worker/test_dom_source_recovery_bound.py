"""Tests execute actual selected-cabinet workflow Python with synthetic inputs."""
import os
import pathlib
import tempfile
import textwrap
import unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[1]
WF=(ROOT/".github/workflows/ozon-summary-orders-sync.yml").read_text()
scope=textwrap.dedent(WF.split("python - <<'PY'\n",1)[1].split("\n          PY",1)[0])
compiled=compile(scope,"<actual-ozon-scope>","exec")
def run(event,requested,matrix,phase,attempt):
    with tempfile.TemporaryDirectory() as d:
        out=pathlib.Path(d)/"out";summary=pathlib.Path(d)/"summary"
        env={"INPUT_STORE":requested,"MATRIX_STORE":matrix,"EVENT_NAME":event,"INPUT_PHASE":phase,"INPUT_ATTEMPT":attempt,"GITHUB_OUTPUT":str(out),"GITHUB_STEP_SUMMARY":str(summary)}
        with patch.dict(os.environ,env,clear=True):exec(compiled,{})
        return out.read_text().strip(),summary.read_text() if summary.exists() else ""
class Test(unittest.TestCase):
    def test_exact_dom_source_later_recovery_paused(self):
        for a in ("3","4","5"):
            out,summary=run("workflow_dispatch","ДОМ","ДОМ","source",a)
            self.assertEqual(out,"run=false")
            self.assertIn("публикация не подтверждена",summary)
    def test_dom_manual_normal_and_earlier_recovery_unchanged(self):
        for a in ("0","1","2"):
            self.assertEqual(run("workflow_dispatch","ДОМ","ДОМ","source",a)[0],"run=true")
        self.assertEqual(run("schedule","all","ДОМ","source","0")[0],"run=true")
        self.assertEqual(run("push","all","ДОМ","source","0")[0],"run=true")
    def test_hz_and_finance_and_other_input_not_generalized(self):
        for a in ("3","4","5"):
            self.assertEqual(run("workflow_dispatch","Хозяюшка","Хозяюшка","source",a)[0],"run=true")
            self.assertEqual(run("workflow_dispatch","ДОМ","ДОМ","finance",a)[0],"run=true")
            self.assertEqual(run("workflow_dispatch","all","ДОМ","source",a)[0],"run=true")
            self.assertEqual(run("workflow_dispatch","ДОМ","Хозяюшка","source",a)[0],"run=false")
    def test_no_recover_loop_exact_guard(self):
        self.assertIn("steps.scope.outputs.run == 'true'",WF)
        self.assertIn("needs.publish.result == 'failure'",WF)
        self.assertIn('!(inputs.resume_store == \'ДОМ\' && inputs.resume_phase == \'source\' && contains(fromJSON(\'["3","4","5"]\'), inputs.resume_attempt))',WF)
        self.assertIn('cron: "13 * * * *"',WF);self.assertIn('cron: "43 * * * *"',WF)
if __name__=="__main__":unittest.main()
