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

# Explicit DOM current-only pilot is opt-in and exact scope. Run actual
# workflow snippets in isolation with mocked native receiver, no API calls.
def pilot_scope(store="ДОМ",matrix="ДОМ",event="workflow_dispatch",phase="source",attempt="0",key="",schema="false",pilot="true"):
    with tempfile.TemporaryDirectory() as d:
        out=pathlib.Path(d)/"out"
        env={"INPUT_STORE":store,"MATRIX_STORE":matrix,"EVENT_NAME":event,"INPUT_PHASE":phase,"INPUT_ATTEMPT":attempt,"INPUT_DOM_CURRENT_PILOT":pilot,"INPUT_SOURCE_KEY":key,"INPUT_SCHEMA_PROBE":schema,"GITHUB_OUTPUT":str(out),"GITHUB_STEP_SUMMARY":str(pathlib.Path(d)/"summary")}
        with patch.dict(os.environ,env,clear=True):exec(compiled,{})
        return out.read_text().strip()
def pilot_python():
    sections=[textwrap.dedent(x.split("\n          PY",1)[0]) for x in WF.split("python - <<'PY'\n")[1:]]
    p=next(x for x in sections if "OZDOM_ATOMIC_PILOT_CURRENT_VERIFIED" in x)
    tree=ast.parse(p)
    node=next(x for x in tree.body if isinstance(x,ast.If) and ast.unparse(x.test)=="dom_current_atomic_pilot" and "OZDOM_ATOMIC_PILOT_CURRENT_VERIFIED" in ast.unparse(x))
    return compile(ast.Module(body=[node],type_ignores=[]),"<actual-current-pilot>","exec")
def pilot_receiver(response_mode="ok",cabinet="1"):
    digest="a"*64;day="2026-12-25";source_key="ozon-orders-v3|cabinet=1|period=2026-12-23.."+day+"|sha256="+digest
    witness="ozon-dom-current-v1|parent_sha256="+digest+"|day="+day+"|scope_sha256="+"b"*64
    calls=[]
    def open_url(req,timeout):
        p=json.loads(req.data);calls.append(p)
        if response_mode=="ambiguous" and len(calls)==2:raise TimeoutError("private synthetic")
        r={"ok":True,"action":"ozon_dom_current_atomic_orders","cabinet":"1","day":day,"full_source_sha256":digest,"historical_readback":False,"finance_readback":False,"native_write":len(calls)==2,"current_day_readback":len(calls)==2,"source_key":witness}
        if response_mode=="bad_plan" and len(calls)==1:r["native_write"]=True
        if response_mode=="bad_receipt" and len(calls)==2:r["current_day_readback"]=False
        return io.BytesIO(json.dumps(r).encode())
    env={"WEBHOOK_SECRET":"synthetic"}
    scope={"dom_current_atomic_pilot":True,"target_cabinet":cabinet,"completed_accounts":["1"],"active_store_jobs":[("1","ДОМ")],"records_by_cabinet":{"1":[{"cabinet":"1","day":day}]},"order_source_keys":{"1":source_key},"exported_at":"2026-12-25T18:00:00Z","COVERAGE_FROM":"2026-12-23","coverage_to":day,"url":"https://example.invalid","urllib":urllib,"json":json,"os":os}
    with patch.dict(os.environ,env,clear=True),patch.object(urllib.request,"urlopen",open_url),contextlib.redirect_stdout(io.StringIO()):
        try:exec(pilot_python(),scope)
        except SystemExit as exc:return exc.code,calls
    return None,calls
class TestCurrentPilot(unittest.TestCase):
    def test_explicit_scope_and_default_unchanged(self):
        self.assertEqual(pilot_scope(),"run=true\ndom_pilot_requested=true\ndom_current_pilot=true")
        self.assertEqual(pilot_scope(matrix="Хозяюшка"),"run=false\ndom_pilot_requested=true\ndom_current_pilot=false")
        self.assertEqual(pilot_scope(store="all",matrix="ДОМ",event="schedule",pilot="false"),"run=true")
        self.assertEqual(pilot_scope(store="Хозяюшка",matrix="Хозяюшка",pilot="false"),"run=true")
    def test_invalid_pilot_options_fail_before_source(self):
        for kwargs in [{"store":"all"},{"store":"Хозяюшка"},{"phase":"finance"},{"attempt":"1"},{"key":"unexpected"},{"schema":"true"},{"event":"schedule"}]:
            with self.assertRaisesRegex(SystemExit,"OZDOM_ATOMIC_PILOT_INVALID_SCOPE"):pilot_scope(**kwargs)
    def test_same_exact_payload_plan_then_apply_no_finance(self):
        status,calls=pilot_receiver()
        self.assertEqual(status,0);self.assertEqual(len(calls),2)
        self.assertEqual(calls[0]["records"],calls[1]["records"])
        self.assertEqual(calls[0]["source_key"],calls[1]["source_key"])
        self.assertEqual(calls[0]["mode"],"PLAN_ONLY");self.assertEqual(calls[1]["mode"],"ATOMIC_PILOT")
    def test_bad_plan_does_not_apply(self):
        status,calls=pilot_receiver("bad_plan");self.assertEqual(status,"OZDOM_ATOMIC_PILOT_PLAN_REJECTED");self.assertEqual(len(calls),1)
    def test_ambiguous_or_bad_receipt_never_replay(self):
        for mode,reason in [("ambiguous","OZDOM_ATOMIC_PILOT_RESPONSE_UNVERIFIED"),("bad_receipt","OZDOM_ATOMIC_PILOT_READBACK_REQUIRED")]:
            status,calls=pilot_receiver(mode);self.assertEqual(status,reason);self.assertEqual(len(calls),2)
    def test_foreign_cabinet_rejected(self):
        status,calls=pilot_receiver(cabinet="2");self.assertEqual(status,"OZDOM_ATOMIC_PAYLOAD_SCOPE");self.assertFalse(calls)
    def test_no_default_activation_or_retry_and_deploy_no_fanout(self):
        self.assertIn("default: false",WF.split("dom_current_atomic_pilot:",1)[1].split("schema_probe:",1)[0])
        recover_if=WF.split("  recover:",1)[1].split("runs-on:",1)[0]
        self.assertIn("!(github.event_name == 'workflow_dispatch' && inputs.dom_current_atomic_pilot == true)",recover_if)
        self.assertIn("[dom-atomic-route-only]",recover_if)
        self.assertIn("[dom-atomic-route-only]",WF.split("jobs:",1)[1].split("runs-on:",1)[0])


def deploy_pilot_scope(matrix="ДОМ",**override):
    with tempfile.TemporaryDirectory() as d:
        out=pathlib.Path(d)/"out"
        env={"INPUT_STORE":"all","MATRIX_STORE":matrix,"EVENT_NAME":"workflow_run","INPUT_PHASE":"source","INPUT_ATTEMPT":"0","DEPLOY_MESSAGE":"[dom-current-atomic-pilot-after-deploy]","DEPLOY_EVENT":"push","DEPLOY_BRANCH":"mainggg","DEPLOY_CONCLUSION":"success","DEPLOY_WORKFLOW_NAME":"Sellmonitor GitHub worker deploy","DEPLOY_REPOSITORY":"v88218429-netizen/zzzz","DEPLOY_HEAD_REPOSITORY":"v88218429-netizen/zzzz","DEPLOY_SHA":"exact","CURRENT_SHA":"exact","DEPLOY_RUN_ATTEMPT":"1","CURRENT_RUN_ATTEMPT":"1","GITHUB_OUTPUT":str(out),"GITHUB_STEP_SUMMARY":str(pathlib.Path(d)/"summary")}
        env.update(override)
        with patch.dict(os.environ,env,clear=True):exec(compiled,{})
        return out.read_text().strip()
class TestDeployPilot(unittest.TestCase):
    def test_exact_success_first_attempt_same_main_only(self):
        self.assertIn("run=true",deploy_pilot_scope())
        self.assertIn("dom_current_pilot=true",deploy_pilot_scope())
        self.assertIn("run=false",deploy_pilot_scope(matrix="Хозяюшка"))
    def test_untrusted_deploy_marker_never_fans_out(self):
        for env in [{"DEPLOY_EVENT":"workflow_dispatch"},{"DEPLOY_BRANCH":"other"},{"DEPLOY_CONCLUSION":"failure"},{"DEPLOY_WORKFLOW_NAME":"other"},{"DEPLOY_REPOSITORY":"other"},{"DEPLOY_HEAD_REPOSITORY":"other"},{"CURRENT_SHA":"newer"},{"DEPLOY_RUN_ATTEMPT":"2"},{"CURRENT_RUN_ATTEMPT":"2"},{"DEPLOY_MESSAGE":"[dom-current-atomic-pilot-after-deploy] [dom-atomic-route-only]"},{"DEPLOY_MESSAGE":"[dom-current-atomic-pilot-after-deploy] [ozon-atomic-plan-only]"}]:
            for matrix in ["ДОМ","Хозяюшка"]:
                value=deploy_pilot_scope(matrix=matrix,**env)
                self.assertIn("run=false",value);self.assertIn("dom_current_pilot=false",value)
    def test_deploy_scope_marker_overrides_default_fanout(self):
        sections=[textwrap.dedent(x.split("\n          PY",1)[0]) for x in WF.split("python - <<'PY'\n")[1:]]
        source=next(x for x in sections if "DOM_CURRENT_ATOMIC_PILOT_AFTER_DEPLOY" in x)
        for selected in ("true","false"):
            with tempfile.TemporaryDirectory() as d:
                out=pathlib.Path(d)/"out"
                env={"GITHUB_OUTPUT":str(out),"GITHUB_STEP_SUMMARY":str(pathlib.Path(d)/"summary"),"DOM_DEPLOY_PILOT_MARKER":"true","DOM_CURRENT_PILOT":selected}
                with patch.dict(os.environ,env,clear=True),patch.object(urllib.request,"urlopen",side_effect=AssertionError("no fetch")):
                    with self.assertRaises(SystemExit) as exc:exec(compile(source,"<actual-deploy-scope>","exec"),{})
                    self.assertEqual(exc.exception.code,0)
                self.assertIn("run="+selected,out.read_text())
    def test_marker_blocks_push_and_recovery(self):
        top=WF.split("jobs:",1)[1].split("runs-on:",1)[0]
        self.assertIn("github.event_name == 'push' && contains(github.event.head_commit.message, '[dom-current-atomic-pilot-after-deploy]')",top)
        self.assertIn("github.event_name == 'workflow_run' && contains(github.event.workflow_run.head_commit.message, '[dom-current-atomic-pilot-after-deploy]')",WF.split("  recover:",1)[1].split("runs-on:",1)[0])


class TestIntegratedReadOnlyFence(unittest.TestCase):
    def module(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location("integrated_ozdom",ROOT/"wb_worker/ozon_dom_atomic_plan_integrated.py")
        mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
    def test_exact_pinned_prefix_has_no_live_action(self):
        import types
        mod=self.module()
        def constants(code):
            for item in code.co_consts:
                if isinstance(item,types.CodeType):yield from constants(item)
                else:yield item
        values=list(constants(mod.load_plan()))
        self.assertIn("ozon_light_orders_atomic_plan",values)
        self.assertNotIn("ozon_dom_current_atomic_orders",values);self.assertNotIn("ozon_current_atomic_orders",values);self.assertNotIn("ozon_current_atomic_orders_receipt",values);self.assertNotIn("ATOMIC_PILOT",values);self.assertNotIn("publish_ozon_api_orders",values);self.assertNotIn("publish_ozon_summary_orders",values);self.assertNotIn("publish_ozon_api_finance",values)
    def test_structural_guard_rejects_live_literal_even_if_digest_recomputed(self):
        import hashlib
        mod=self.module()
        for action in ("ozon_dom_current_atomic_orders","ozon_current_atomic_orders","ozon_current_atomic_orders_receipt","publish_ozon_api_orders","publish_ozon_summary_orders","publish_ozon_api_finance"):
            wf=WF.replace('          if atomic_plan_only:\n              if target_cabinet != "1"', '          if atomic_plan_only:\n              unsafe_action = '+repr(action)+'\n              if target_cabinet != "1"',1)
            step=wf.index("      - name: Fetch Ozon Seller API pages, publish and verify this cabinet")
            marker="          python - <<'PY'\n";start=wf.index(marker,step)+len(marker);end=wf.index("\n          PY",start)
            exact="\n".join(line[10:] if line.startswith(" "*10) else line for line in wf[start:end].split("\n"))+"\n"
            with patch.object(mod,"WF",type("Read",(),{"read_text":lambda self:wf})()),patch.object(mod,"DIGEST",hashlib.sha256(exact.encode()).hexdigest()):
                with self.assertRaisesRegex(RuntimeError,"ATOMIC_LIVE_ACTION_IN_READONLY_PREFIX"):mod.load_plan()


class TestDomPilotFanout(unittest.TestCase):
    def expressions(self):
        files=("wb-content-manager-sync.yml","wb-current-funnel-light.yml")
        docs=[]
        for name in files:
            text=(ROOT/".github/workflows"/name).read_text()
            try:
                import yaml
            except ImportError:
                import shutil,subprocess
                if not shutil.which("ruby"):self.skipTest("No installed YAML parser")
                docs.append(json.loads(subprocess.check_output(["ruby","-e",'require "yaml"; require "json"; puts JSON.generate(YAML.safe_load(STDIN.read, aliases: true))'],input=text,text=True)))
            else:docs.append(yaml.safe_load(text))
        return [docs[0]["jobs"]["sync"]["if"],docs[1]["jobs"]["offline"]["if"],docs[1]["jobs"]["probe"]["if"]]
    def active(self,expression,event,message):
        import re,types
        NS=lambda **k:types.SimpleNamespace(**k)
        repo="v88218429-netizen/zzzz"
        gh=NS(event_name=event,ref="refs/heads/mainggg",repository=repo,event=NS(head_commit=NS(message=message),workflow_run=NS(head_commit=NS(message=message),conclusion="success",head_branch="mainggg",head_repository=NS(full_name=repo),repository=NS(full_name=repo))))
        e=" ".join(expression.split())
        if e.startswith("${{"):e=e[3:-2].strip()
        e=e.replace("&&"," and ").replace("||"," or ")
        e=re.sub(r"!(?!=)"," not ",e)
        return bool(eval(e.strip(),{"__builtins__":{}},{"github":gh,"contains":lambda a,b:b.lower() in a.lower()}))
    def test_explicit_marker_only_blocks_unrelated_deploy_and_merge_push(self):
        marker="[dom-current-atomic-pilot-after-deploy]"
        for expr in self.expressions():
            for event in ("workflow_run","push"):
                self.assertFalse(self.active(expr,event,marker))
    def test_existing_normal_successful_deploy_schedule_manual_unchanged(self):
        for expr in self.expressions():
            for event in ("workflow_run","schedule","workflow_dispatch"):
                self.assertTrue(self.active(expr,event,"ordinary"))
        content,offline,probe=self.expressions()
        self.assertTrue(self.active(content,"push","ordinary"))
        self.assertTrue(self.active(offline,"push","ordinary"))
        self.assertFalse(self.active(probe,"push","ordinary"))
        self.assertTrue(self.active(probe,"push","[wb-current-first-apply]"))
    def test_marker_not_applied_to_manual_or_schedule(self):
        for expr in self.expressions():
            for event in ("schedule","workflow_dispatch"):
                self.assertTrue(self.active(expr,event,"[dom-current-atomic-pilot-after-deploy]"))


class TestCurrentDomAdaptiveAndEmpty(unittest.TestCase):
    """Synthetic provider responses exercise the actual production script excerpt."""
    def publish_tree(self):
        section=next(textwrap.dedent(x.split("\n          PY",1)[0]) for x in WF.split("python - <<'PY'\n")[1:] if "def explicit_empty_terminal" in x)
        return ast.parse(section)
    def actual_nodes(self,*names):
        tree=self.publish_tree()
        nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names]
        self.assertEqual(len(nodes),len(names))
        return compile(ast.Module(body=nodes,type_ignores=[]),"<actual-ozon-source-contract>","exec")
    def retry(self,error_count=2,cursor="",cabinet="1",current=True,http=None):
        calls=[]
        def open_url(req,timeout):
            calls.append(json.loads(req.data)["limit"])
            if len(calls)<=error_count:
                if http is not None:
                    raise urllib.error.HTTPError(req.full_url,http,"synthetic",{},io.BytesIO(b"{}"))
                raise TimeoutError("synthetic")
            return io.BytesIO(b'{"postings":[],"has_next":false}')
        ns={"urllib":urllib,"json":json,"time":time,"api_context":{"store":"DOM","flow":"FBS","page":2},
            "target_cabinet":cabinet,"current_orders_only":current}
        exec(self.actual_nodes("api_post"),ns)
        body={"cursor":cursor,"limit":100}
        with patch.object(urllib.request,"urlopen",open_url),patch.object(time,"sleep"),contextlib.redirect_stdout(io.StringIO()):
            try:ns["api_post"]("/v4/posting/fbs/list",body,{})
            except RuntimeError as exc:return calls,body["limit"],str(exc)
        return calls,body["limit"],None
    def test_first_dom_timeout_adapts_without_extra_attempts(self):
        self.assertEqual(self.retry()[:2],([100,50,25],25))
        calls,limit,error=self.retry(error_count=5)
        self.assertEqual(calls,[100,50,25,25,25]);self.assertIsNotNone(error)
        self.assertIn('fbs_limit = body["limit"]',WF)
        self.assertIn('"limit": fbs_limit, "cursor": cursor',WF)
    def test_cursor_other_cabinet_and_closed_days_unchanged(self):
        for kw in ({"cursor":"opaque"},{"cabinet":"2"},{"current":False}):
            self.assertEqual(self.retry(**kw)[:2],([100,100,100],100))
    def test_429_retry_without_limit_change_403_no_retry(self):
        self.assertEqual(self.retry(http=429)[:2],([100,100,100],100))
        self.assertEqual(self.retry(http=403)[0],[100])
    def test_only_explicit_complete_empty_terminal_response(self):
        ns={};exec(self.actual_nodes("explicit_empty_terminal"),ns)
        empty=ns["explicit_empty_terminal"]
        self.assertTrue(empty({"postings":[],"has_next":False}))
        self.assertTrue(empty({"result":{"postings":[],"has_next":False}}))
        for bad in ({"postings":[]},{"postings":[],"has_next":0},{"postings":[],"has_next":True},
                    {"result":{"postings":[],"has_next":False},"has_next":True},
                    {"postings":None,"has_next":False},{"postings":[{}],"has_next":False}):
            self.assertFalse(empty(bad))
    def test_both_flows_empty_stops_before_native_writer(self):
        node=next(n for n in ast.walk(self.publish_tree()) if isinstance(n,ast.If) and "explicit_empty_flows" in ast.unparse(n.test) and "OZON_CURRENT_EMPTY_RECEIVER_CONTRACT_REQUIRED" in ast.unparse(n))
        code=compile(ast.Module(body=[node],type_ignores=[]),"<actual-empty-source-fence>","exec")
        ns={"current_orders_only":True,"records_by_key":{},"store_postings":0,"explicit_empty_flows":{"FBO","FBS"},
            "cabinet":"1","coverage_to":"2027-01-01"}
        out=io.StringIO()
        with contextlib.redirect_stdout(out),self.assertRaisesRegex(SystemExit,"OZON_CURRENT_EMPTY_RECEIVER_CONTRACT_REQUIRED"):
            exec(code,ns)
        self.assertIn("native_write=false",out.getvalue())
        for extra in ({"explicit_empty_flows":{"FBS"}},{"store_postings":1},{"records_by_key":{"any":1}},{"current_orders_only":False}):
            exec(code,dict(ns,**extra))

if __name__=="__main__":unittest.main()

