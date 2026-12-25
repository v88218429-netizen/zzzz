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

# Simulate actual workflow Python, not a second implementation.
import contextlib
import io
import json
import urllib.error
import urllib.request
import zipfile
import time
import ast

recovery=textwrap.dedent(WF.split("  recover:",1)[1].split("python - <<'PY'\n",1)[1].split("\n          PY",1)[0])
recovery_code=compile(recovery,"<actual-ozon-recovery>","exec")
MARKER="DOM orders ambiguous write: native receipt required"
def recover(jobs, logs):
    calls=[]
    class Response(io.BytesIO):
        status=204
    def open_url(req, timeout):
        path=req.full_url
        calls.append((path,req.data))
        if "/runs/" in path:
            return Response(json.dumps({"jobs":jobs}).encode())
        if path.endswith("/dispatches"):
            return Response()
        job_id=int(path.split("/")[-2]); content=logs.get(job_id)
        if content is None:
            raise urllib.error.HTTPError(path,404,"unavailable",{},None)
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,"w") as archive: archive.writestr("run.txt",content)
        return Response(buf.getvalue())
    env={"RECOVERY_ATTEMPT":"0","RECOVERY_REF":"mainggg","RECOVERY_RUN_ID":"1","GITHUB_REPOSITORY":"example/repo","GH_TOKEN":"test-only"}
    stdout=io.StringIO()
    with patch.dict(os.environ,env,clear=True),patch.object(urllib.request,"urlopen",open_url),patch.object(time,"sleep"),contextlib.redirect_stdout(stdout):
        try: exec(recovery_code,{})
        except SystemExit as exc:
            if exc.code!=0: raise
    return calls,stdout.getvalue()
def job(id,store,steps=(),conclusion="failure"):
    return {"id":id,"name":"Publish Ozon "+store,"conclusion":conclusion,"steps":list(steps)}
def marker(conclusion="failure",name=MARKER):
    return {"name":name,"conclusion":conclusion}
def dispatches(calls):
    return [json.loads(body)["inputs"]["resume_store"] for url,body in calls if url.endswith("/dispatches")]
class TestAmbiguous(unittest.TestCase):
    def test_exact_dom_marker_skips_even_if_no_log(self):
        calls,out=recover([job(1,"ДОМ",[marker()])],{})
        self.assertEqual(dispatches(calls),[])
        self.assertFalse(any("/jobs/1/logs" in url for url,_ in calls))
        self.assertIn("ambiguous_orders_write_native_receipt_required",out)
    def test_other_store_transient_still_recovers(self):
        calls,_=recover([job(1,"ДОМ",[marker()]),job(2,"Хозяюшка")],{2:"network transient"})
        self.assertEqual(dispatches(calls),["Хозяюшка"])
    def test_wrong_store_and_skipped_marker_not_terminal(self):
        for j in [job(1,"Хозяюшка",[marker()]),job(1,"ДОМ",[marker("skipped")]),job(1,"ДОМ",[marker(name=MARKER+" suffix")])]:
            calls,_=recover([j],{1:"temporary source issue"})
            self.assertEqual(dispatches(calls),[j["name"].split(" ",2)[2]])
    def test_unavailable_transient_log_keeps_existing_fallback(self):
        calls,_=recover([job(1,"ДОМ",[marker("skipped")])],{})
        self.assertEqual(dispatches(calls),["ДОМ"])
    def test_normal_schedule_and_hz_unchanged(self):
        self.assertEqual(run("schedule","all","ДОМ","source","0")[0],"run=true")
        self.assertEqual(run("schedule","all","Хозяюшка","source","0")[0],"run=true")
    def test_marker_exact_emission_and_failure_condition(self):
        self.assertIn("matrix.store == 'ДОМ' && steps.publish.outcome == 'failure' && steps.publish.outputs.dom_orders_ambiguous == 'true'",WF)
        self.assertIn("run: exit 1",WF.split('- name: "'+MARKER+'"',1)[1].split("  recover:",1)[0])
        scripts=[textwrap.dedent(x.split("\n          PY",1)[0]) for x in WF.split("python - <<'PY'\n")[1:]]
        publish=next(s for s in scripts if "OZON_API_STORE_PUBLISH_FAILED" in s)
        tree=ast.parse(publish)
        marker_if=next(n for n in ast.walk(tree) if isinstance(n,ast.If) and "AMBIGUOUS_WRITE:" in ast.unparse(n.test) and "store_name" in ast.unparse(n.test) and "dom_orders_ambiguous" in ast.unparse(n))
        code=compile(ast.Module(body=[marker_if],type_ignores=[]),"<actual-marker>","exec")
        for store,error,expected in [("ДОМ","AMBIGUOUS_WRITE:TimeoutError",True),("Хозяюшка","AMBIGUOUS_WRITE:TimeoutError",False),("ДОМ","HTTPError:503",False),("ДОМ","OZON_SUMMARY_WRITER_LOCK_BUSY",False)]:
            with tempfile.TemporaryDirectory() as d:
                out=pathlib.Path(d)/"out"
                with patch.dict(os.environ,{"GITHUB_OUTPUT":str(out)}):
                    exec(code,{"store_name":store,"publish_error":error,"os":os})
                self.assertEqual(out.exists(),expected)
                if expected: self.assertEqual(out.read_text(),"dom_orders_ambiguous=true\n")


    def test_actual_yaml_marker_scalar_parses(self):
        # Prefer installed PyYAML; GitHub Ubuntu runner also has Ruby/Psych.
        try:
            import yaml
        except ImportError:
            import shutil,subprocess
            if not shutil.which("ruby"):
                self.skipTest("No installed YAML parser (PyYAML or Ruby/Psych)")
            script='require "yaml"; require "json"; doc=YAML.safe_load(STDIN.read, aliases: true); puts JSON.generate(doc["jobs"]["publish"]["steps"].find{|s| s["name"]==ARGV[0]})'
            marker=json.loads(subprocess.check_output(["ruby","-e",script,MARKER],input=WF,text=True))
        else:
            marker=next(s for s in yaml.safe_load(WF)["jobs"]["publish"]["steps"] if s.get("name")==MARKER)
        self.assertEqual(marker["name"],MARKER)
        self.assertEqual(marker["run"],"exit 1")
        self.assertIn("steps.publish.outputs.dom_orders_ambiguous == 'true'",marker["if"])

if __name__=="__main__":unittest.main()
