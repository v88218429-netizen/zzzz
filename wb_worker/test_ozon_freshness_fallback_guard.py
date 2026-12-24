import datetime as dt
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch, Mock
import ozon_freshness_fallback_guard as g

NOW=g.utc("2026-01-02T10:00:00Z")
def proof(c="1",stamp="2026-01-02T09:00:00Z",**kw):
    d=dict(ok=True,action=g.ACTION,target="LIGHT",cabinet=c,today="2026-01-02",native_readback=True,checked_at="2026-01-02T10:00:00Z",row_found=True,state="CURRENT",observed_at=stamp,price_state="COMPLETE_RUB",price_observed_at=stamp)
    d.update(kw);return d

class Guard(unittest.TestCase):
    def test_native_fresh_stale_and_missing_no_zero(self):
        self.assertEqual(g.native_stamp(proof(), "1",NOW),("2026-01-02T09:00:00Z",True))
        self.assertEqual(g.native_stamp(proof(stamp="2026-01-02T09:45:00Z"),"1",NOW)[1],False)
        p=proof(row_found=False,state="TODAY_ROW_MISSING",observed_at=None,price_state=None,price_observed_at=None)
        self.assertEqual(g.native_stamp(p,"1",NOW),("MISSING",True))

    def test_wrong_scope_no_dispatch(self):
        for p in [proof(c="2"),proof(ok=False),proof(native_readback=False),proof(today="2026-01-01"),proof(checked_at="2026-01-02T09:00:00Z"),proof(stamp="2026-01-02T10:10:00Z"),proof(price_observed_at=None)]:
            with self.assertRaises(RuntimeError):g.native_stamp(p,"1",NOW)

    def test_changed_native_between_reads_stops(self):
        self.assertEqual(g.native_decision(proof(),proof(stamp="2026-01-02T09:05:00Z"),"1",NOW)[:2],(False,"NATIVE_CHANGED"))

    def test_active_exact_and_unknown_and_failed_legs(self):
        r=[{"id":11,"status":"in_progress"}]
        self.assertEqual(g.active_decision(r,lambda _:[],"1"),(False,"ACTIVE_SCOPE_UNKNOWN"))
        self.assertEqual(g.active_decision(r,lambda _:[{"name":"Publish Ozon ДОМ","status":"queued"}],"1"),(False,"CABINET_ACTIVE"))
        self.assertEqual(g.active_decision(r,lambda _:[{"name":"Publish Ozon ДОМ","status":"completed","conclusion":"failure"}],"1"),(False,"CABINET_RECOVERY_POSSIBLE"))
        self.assertEqual(g.active_decision(r,lambda _:[{"name":"Publish Ozon ДОМ","status":"completed","conclusion":"success"},{"name":"Publish Ozon Хозяюшка","status":"in_progress"}],"1"),(True,"NO_ACTIVE_CABINET"))

    def test_cooldown_store_specific(self):
        r=[{"event":"workflow_dispatch","display_title":g.label("ДОМ","123-1"),"created_at":"2026-01-02T09:40:00Z"}]
        self.assertFalse(g.cooldown(r,"1",NOW));self.assertTrue(g.cooldown(r,"2",NOW))
        self.assertTrue(g.cooldown([{**r[0],"created_at":"2026-01-02T08:40:00Z"}],"1",NOW))

    def test_second_proof_after_concurrency_queue(self):
        env={"FRESHNESS_WITNESS":"123-1","FRESHNESS_REQUESTED_STORE":"ДОМ","FRESHNESS_EXPECTED_OBSERVED_AT":"2026-01-02T09:00:00Z","FRESHNESS_PHASE":"source","FRESHNESS_ATTEMPT":"0","FRESHNESS_SOURCE_KEY":""}
        with patch.dict(os.environ,env,clear=True),patch.object(g,"now_utc",return_value=NOW),patch.object(g,"native_probe",return_value=proof(stamp="2026-01-02T09:10:00Z")),patch.object(g,"output") as out:
            g.prepublish("1");out.assert_called_once_with(False,"NATIVE_CHANGED_AFTER_QUEUE")
        with patch.dict(os.environ,env,clear=True),patch.object(g,"now_utc",return_value=NOW),patch.object(g,"native_probe",return_value=proof()),patch.object(g,"output") as out:
            g.prepublish("1");out.assert_called_once_with(True,"NATIVE_STALE_AFTER_QUEUE")
        with patch.dict(os.environ,{**env,"FRESHNESS_REQUESTED_STORE":"Хозяюшка"},clear=True),patch.object(g,"native_probe") as native:
            with self.assertRaisesRegex(RuntimeError,"OZF_REPLAY_SCOPE"):g.prepublish("1")
            native.assert_not_called()

    def test_trusted_event_only_and_single_scoped_dispatch(self):
        e={"TRIGGER_WORKFLOW_ID":"364329494","TRIGGER_EVENT":"schedule","TRIGGER_CONCLUSION":"success","TRIGGER_BRANCH":"mainggg","TRIGGER_REPOSITORY":"v88218429-netizen/zzzz","GITHUB_RUN_ID":"123"}
        with patch.dict(os.environ,{**e,"TRIGGER_EVENT":"pull_request"},clear=True),patch.object(g,"native_probe") as native:
            with self.assertRaisesRegex(RuntimeError,"OZF_TRIGGER_SCOPE"):g.fallback("1")
            native.assert_not_called()
        def fake_runs(root,headers,**params):
            if "status" in params:return []
            if params.get("created","").startswith(">="):
                if fake_runs.dispatch:return [{"id":55,"display_title":g.label("ДОМ","123-1")}]
                return []
            raise AssertionError(params)
        fake_runs.dispatch=False
        seen=[]
        def dispatch(req,timeout):
            seen.append(json.loads(req.data))
            fake_runs.dispatch=True
            obj=Mock();obj.__enter__=Mock(return_value=Mock(status=204));obj.__exit__=Mock(return_value=False);return obj
        with patch.dict(os.environ,e,clear=True),patch.object(g,"now_utc",return_value=NOW),patch.object(g,"native_probe",return_value=proof()),patch.object(g,"github",return_value=("https://example.invalid",{})),patch.object(g,"get_runs",side_effect=fake_runs),patch.object(g.urllib.request,"urlopen",side_effect=dispatch),patch.object(g,"output") as out:
            g.fallback("1");out.assert_called_once_with(True,"SCOPED_DISPATCH_CONFIRMED")
        self.assertEqual(len(seen),1);p=seen[0];self.assertEqual(p["ref"],"mainggg");self.assertEqual(p["inputs"]["resume_store"],"ДОМ");self.assertEqual(p["inputs"]["resume_phase"],"source");self.assertIs(p["inputs"]["freshness_recovery"],True)

    def test_workflow_fences(self):
        root=Path(__file__).resolve().parents[1]
        f=(root/".github/workflows/ozon-native-freshness-fallback.yml").read_text()
        main=(root/".github/workflows/ozon-summary-orders-sync.yml").read_text()
        self.assertIn("github.event.workflow_run.event == 'schedule'",f)
        self.assertIn("github.event.workflow_run.conclusion == 'success'",f)
        self.assertNotIn("workflow_dispatch:",f)
        self.assertNotIn("push:",f)
        self.assertIn("ozon-summary-${{ matrix.cabinet }}",main)
        self.assertIn("steps.freshness_recovery_gate.outputs.run == 'true'",main)
        self.assertIn("inputs.resume_attempt != '5' && !inputs.freshness_recovery",main)
        self.assertIn('cron: "13 * * * *"',main);self.assertIn('cron: "43 * * * *"',main)

if __name__=="__main__":unittest.main()
