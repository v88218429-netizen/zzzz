"""Exact production workflow marker scope and dry-only branch, synthetic data only."""
import ast
import contextlib
import io
import json
import os
import pathlib
import tempfile
import textwrap
import unittest
import urllib.request
from unittest.mock import patch, Mock

ROOT=pathlib.Path(__file__).resolve().parents[1]
WF=(ROOT/".github/workflows/ozon-summary-orders-sync.yml").read_text()
scripts=[textwrap.dedent(x.split("\n          PY",1)[0]) for x in WF.split("python - <<'PY'\n")[1:]]
scope=compile(scripts[0],"<scope>","exec")
deploy=ast.parse(next(s for s in scripts if "def decide(" in s))
main=ast.parse(next(s for s in scripts if "def api_post(" in s))
def select_if(tree,needle):
    return next(n for n in tree.body if isinstance(n,ast.If) and needle in ast.unparse(n))
plan_branch=select_if(main,'OZA_PRIVATE_PLAN_SOURCE_SCOPE')
deploy_branch=select_if(deploy,'ATOMIC_PLAN_ONLY_DOM')
def compile_node(n):return compile(ast.Module(body=[n],type_ignores=[]),"<exact-workflow-branch>","exec")
plan=compile_node(plan_branch);deploy_plan=compile_node(deploy_branch)

def run_scope(matrix,event="workflow_run",marker=True,**kw):
    with tempfile.TemporaryDirectory() as td:
        out=pathlib.Path(td)/"out";summary=pathlib.Path(td)/"summary"
        env=dict(INPUT_STORE="all",MATRIX_STORE=matrix,EVENT_NAME=event,INPUT_PHASE="source",INPUT_ATTEMPT="0",DEPLOY_MESSAGE="[ozon-atomic-plan-only]" if marker else "normal",
                 DEPLOY_EVENT="push",DEPLOY_BRANCH="mainggg",DEPLOY_CONCLUSION="success",DEPLOY_REPOSITORY="v88218429-netizen/zzzz",DEPLOY_HEAD_REPOSITORY="v88218429-netizen/zzzz",
                 GITHUB_OUTPUT=str(out),GITHUB_STEP_SUMMARY=str(summary))
        env.update(kw)
        with patch.dict(os.environ,env,clear=True):exec(scope,{})
        return dict(x.split("=",1) for x in out.read_text().splitlines())

def dry_namespace():
    return dict(atomic_plan_only=True,target_cabinet="1",completed_accounts=["1"],active_store_jobs=[("1","ДОМ")],
        records_by_cabinet={"1":[{"cabinet":"1","day":"2026-01-02","posting":"synthetic"}]},
        order_source_keys={"1":"ozon-orders-v3|cabinet=1|period=synthetic|sha256="+"a"*64},
        exported_at="2026-01-02T10:00:00Z",COVERAGE_FROM="2026-01-01",coverage_to="2026-01-02",
        os=os,urllib=urllib,json=json,url="https://example.invalid/synthetic")

class Guard(unittest.TestCase):
    def test_exact_trusted_deploy_marker_only_dom(self):
        self.assertEqual(run_scope("ДОМ"),{"run":"true","atomic_marker":"true","atomic_plan":"true"})
        self.assertEqual(run_scope("Хозяюшка"),{"run":"false","atomic_marker":"true","atomic_plan":"false"})
        for key,val in [("DEPLOY_EVENT","workflow_dispatch"),("DEPLOY_BRANCH","other"),("DEPLOY_CONCLUSION","failure"),("DEPLOY_REPOSITORY","other/repo"),("DEPLOY_HEAD_REPOSITORY","other/repo")]:
            p=run_scope("ДОМ",**{key:val});self.assertEqual(p["run"],"false");self.assertEqual(p["atomic_plan"],"false")

    def test_normal_paths_preserved(self):
        self.assertEqual(run_scope("ДОМ",marker=False),{"run":"true"})
        self.assertEqual(run_scope("Хозяюшка",marker=False),{"run":"true"})
        self.assertEqual(run_scope("ДОМ",event="schedule"),{"run":"true"})
        self.assertEqual(run_scope("ДОМ",event="workflow_dispatch",INPUT_STORE="ДОМ"),{"run":"true"})

    def test_deploy_scope_marker_does_not_fall_back_to_normal(self):
        for selected in ("true","false"):
            d=Mock()
            with patch.dict(os.environ,{"ATOMIC_MARKER":"true","ATOMIC_PLAN":selected},clear=True):
                with self.assertRaises(SystemExit) as ex:exec(deploy_plan,{"os":os,"decide":d})
            self.assertEqual(ex.exception.code,0)
            self.assertEqual(d.call_args.args[0],selected)

    def test_exact_plan_branch_sends_one_plan_only_request_and_exits_before_publication(self):
        response={"ok":True,"action":"ozon_light_orders_atomic_plan","mode":"PLAN_ONLY","target":"LIGHT","cabinet":"1","native_write":False,
                  **{k:1 for k in ("requests","changed_blocks","changed_cells","estimated_payload_bytes","critical_store_readback_ranges","native_preflight_ms","plan_ms")}}
        calls=[]
        def urlopen(req,timeout):
            calls.append(json.loads(req.data))
            return contextlib.nullcontext(io.StringIO(json.dumps(response)))
        with patch.dict(os.environ,{"WEBHOOK_SECRET":"synthetic-token"},clear=True),patch.object(urllib.request,"urlopen",side_effect=urlopen):
            with self.assertRaises(SystemExit) as ex:exec(plan,dry_namespace())
        self.assertEqual(ex.exception.code,0);self.assertEqual(len(calls),1)
        p=calls[0];self.assertEqual(p["action"],"ozon_light_orders_atomic_plan");self.assertEqual(p["mode"],"PLAN_ONLY");self.assertEqual(p["target_cabinet"],"1")
        self.assertEqual(p["completed_accounts"],["1"])

    def test_scope_and_non_readonly_response_fail_closed(self):
        ns=dry_namespace();ns["target_cabinet"]="2"
        with patch.object(urllib.request,"urlopen") as u:
            with self.assertRaisesRegex(SystemExit,"OZA_PRIVATE_PLAN_SOURCE_SCOPE"):exec(plan,ns)
            u.assert_not_called()
        response={"ok":True,"action":"ozon_light_orders_atomic_plan","mode":"PLAN_ONLY","target":"LIGHT","cabinet":"1","native_write":True}
        with patch.dict(os.environ,{"WEBHOOK_SECRET":"synthetic-token"},clear=True),patch.object(urllib.request,"urlopen",return_value=contextlib.nullcontext(io.StringIO(json.dumps(response)))):
            with self.assertRaisesRegex(SystemExit,"OZA_PRIVATE_PLAN_READ_ONLY_SCOPE"):exec(plan,dry_namespace())

    def test_push_recovery_and_finance_fences(self):
        self.assertIn("contains(github.event.head_commit.message, '[ozon-atomic-plan-only]')",WF)
        self.assertIn("!(github.event_name == 'workflow_run' && contains(github.event.workflow_run.head_commit.message, '[ozon-atomic-plan-only]'))",WF)
        self.assertIn('for cabinet, label, client_var, key_var in (stores if schema_probe_requested and not atomic_plan_only else []):',WF)
        self.assertLess(WF.index("Never enter normal orders or accrual publication."),WF.index('published = {}'))
        self.assertIn('cron: "13 * * * *"',WF);self.assertIn('cron: "43 * * * *"',WF)

class OptionalSchemaDiagnostics(unittest.TestCase):
    def setUp(self):
        self.guard = compile_node(next(n for n in main.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="schema_probe_requested" for t in n.targets)))
        self.loops = [compile_node(n) for n in main.body if isinstance(n,ast.For) and "schema_probe_requested" in ast.unparse(n.iter)]
        self.assertEqual(len(self.loops),2)

    def test_exact_environment_fence(self):
        for atomic, requested, attempt, expected in [(False,"","0",False),(False,"false","0",False),(False,"true","0",True),(False,"true","1",False),(True,"true","0",False)]:
            ns={"os":os,"atomic_plan_only":atomic}
            with patch.dict(os.environ,{"SCHEMA_PROBE_REQUEST":requested,"RESUME_ATTEMPT":attempt},clear=True):
                exec(self.guard,ns)
            self.assertEqual(ns["schema_probe_requested"],expected)
        self.assertIn("SCHEMA_PROBE_REQUEST: ${{ github.event_name == 'workflow_dispatch' && inputs.schema_probe == true && inputs.resume_attempt == '0' && (inputs.resume_store == 'ДОМ' || inputs.resume_store == 'Хозяюшка') }}",WF)
        self.assertIn("type: boolean\n        required: false\n        default: false",WF)

    def test_actual_diagnostic_loops_skip_every_source_call_by_default(self):
        # Deliberately omit credentials and source function; any loop entry fails.
        ns={"stores":[("1","DOM","SYNTH_CID","SYNTH_KEY")],"target_cabinet":"1","atomic_plan_only":False,"schema_probe_requested":False}
        for loop in self.loops:
            exec(loop,ns)

    def test_explicit_selected_cabinet_diagnostics_call_only_two_endpoints(self):
        import datetime
        calls=[]
        def api_post(endpoint,body,headers):
            calls.append(endpoint)
            if endpoint.endswith("/by-day"):
                return {"result":{"accruals":[],"last_id":""}}
            return {"result":{"data":[]}}
        ns={"stores":[("1","DOM","SYNTH_CID","SYNTH_KEY"),("2","OTHER","NO_SUCH_ID","NO_SUCH_KEY")],"target_cabinet":"1",
            "atomic_plan_only":False,"schema_probe_requested":True,"finance_probe_day":"2026-10-31","api_context":{},"analytics_day":"2026-12-22",
            "analytics_metrics":["revenue","ordered_units"],"os":os,"json":json,"api_post":api_post}
        with patch.dict(os.environ,{"SYNTH_CID":"fake","SYNTH_KEY":"fake"},clear=True):
            for loop in self.loops: exec(loop,ns)
        self.assertEqual(calls,["/v1/finance/accrual/by-day","/v1/analytics/data"])

    def test_actual_finance_and_order_collection_still_present(self):
        # Diagnostic branch only, never the canonical daily accrual collector.
        self.assertIn('for cabinet, label, client_var, key_var in finance_store_jobs:',WF)
        self.assertIn('while day <= last_day:',WF)
        self.assertIn('api_post("/v3/posting/fbo/list", {',WF)
        self.assertIn('checkpoint("complete", target_store_name, "VERIFIED"',WF)

if __name__=="__main__":unittest.main()
