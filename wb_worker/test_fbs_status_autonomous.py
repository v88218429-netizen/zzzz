"""Static workflow guard and executable fairness regression for status queue."""
import ast
import datetime as dt
from fbs_status_fallback_guard import decision, POLL_STEP
import json
from pathlib import Path
import unittest
from unittest import mock

ROOT=Path(__file__).resolve().parents[1]
POLL=ROOT/"wb_worker/fbs_status_only_poll.py"
WORKFLOW=ROOT/".github/workflows/wb-fbs-status-only-autonomous.yml"
PILOT=ROOT/".github/workflows/wb-fbs-status-only-pilot.yml"

class AutonomousTest(unittest.TestCase):
    def test_scoped_schedule_and_same_lease_group(self):
        text=WORKFLOW.read_text()
        self.assertIn('cron: "2,32 * * * *"',text)
        self.assertIn('cron: "12,42 * * * *"',text)
        self.assertIn('cron: "22,52 * * * *"',text)
        self.assertIn('group: wb-fbs-status-only-${{ matrix.client }}',text)
        self.assertIn('group: wb-fbs-status-only-${{ inputs.client',PILOT.read_text())
        self.assertIn("matrix.client == 'AIR' && secrets.WB_API_TOKEN_AA",text)
        self.assertIn("matrix.client == 'SANYCH' && secrets.WB_API_TOKEN_AP",text)
        self.assertIn("secrets.WB_API_TOKEN_YV",text)
        self.assertIn("cancel-in-progress: false",text)
        self.assertIn("[fbs-status-schedule-arm]",text)
    def test_oldest_first_duplicate_globally_excluded(self):
        tree=ast.parse(POLL.read_text())
        fn=next(x for x in tree.body if isinstance(x,ast.FunctionDef) and x.name=="scan")
        pages=iter([
          {"known":["1","2","3"],"candidates":[{"id":"1","row":2,"checked":0},{"id":"2","row":3,"checked":10},{"id":"3","row":4,"checked":50}],"archive_required":1,"invalid_date":0,"scanned":3,"next_row":5},
          {"known":["1","4","5"],"candidates":[{"id":"4","row":6,"checked":20},{"id":"5","row":7,"checked":5}],"archive_required":0,"invalid_date":1,"scanned":3,"next_row":None},
        ])
        ns={"CLIENT":"TEST","STALE_HOURS":0.5,"LIMIT":2,"bridge":lambda action,**kwargs:next(pages),"json":json}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),str(POLL),"exec"),ns)
        with mock.patch("builtins.print"):
            result=ns["scan"]()
        self.assertEqual([x["id"] for x in result],["5","2"])
    def test_bounded_official_and_native_chunks(self):
        text=POLL.read_text()
        self.assertIn("range(0,len(rows),1000)",text)
        self.assertIn("range(0,len(obs),200)",text)
        self.assertIn("archive_required",text)

class FallbackTest(unittest.TestCase):
    now=dt.datetime(2026,12,24,12,0,tzinfo=dt.timezone.utc)
    def run_row(self,id,status="completed",minutes=20):
        return {"id":id,"status":status,"created_at":(self.now-dt.timedelta(minutes=minutes)).isoformat()}
    def job(self,client="AIR",minutes=20,step="success",status="completed",conclusion="success"):
        return {"name":"FBS status "+client,"status":status,"conclusion":conclusion,
                "completed_at":(self.now-dt.timedelta(minutes=minutes)).isoformat(),
                "steps":[{"name":POLL_STEP,"conclusion":step}]}
    def check(self,runs,by_id):
        return decision(runs,by_id.__getitem__,"AIR",99,self.now)
    def test_recent_native_job_only(self):
        self.assertEqual(self.check([self.run_row(1)],{1:[self.job()]}),(False,"CLIENT_RECENT_VERIFIED",20))
        self.assertTrue(self.check([self.run_row(1)],{1:[self.job("SANYCH") ]})[0])
    def test_skipped_and_failed_are_not_fresh(self):
        for step,conclusion in [("skipped","success"),("failure","failure")]:
            self.assertTrue(self.check([self.run_row(1)],{1:[self.job(step=step,conclusion=conclusion)]})[0])
    def test_exact_threshold_and_stale(self):
        self.assertFalse(self.check([self.run_row(1,minutes=45)],{1:[self.job(minutes=45)]})[0])
        self.assertEqual(self.check([self.run_row(1,minutes=46)],{1:[self.job(minutes=46)]}),(True,"CLIENT_STALE_VERIFIED",46))
    def test_active_and_older_unknown_queued(self):
        self.assertEqual(self.check([self.run_row(1,"in_progress")],{1:[self.job(status="in_progress")]}),(False,"CLIENT_ALREADY_ACTIVE",None))
        self.assertEqual(self.check([self.run_row(1,"queued")],{1:[]}),(False,"OLDER_RUN_PENDING_UNSCOPED",None))
    def test_own_and_younger_queue_do_not_deadlock(self):
        self.assertTrue(self.check([self.run_row(99,"in_progress"),self.run_row(100,"queued")],{100:[self.job(status="queued")]})[0])
    def test_workflow_fallback_only_proven_schedules(self):
        text=WORKFLOW.read_text()
        self.assertIn('workflows: ["WB FBS GitHub recovery", "WB FBS supply sync via GitHub"]',text)
        self.assertIn("github.event.workflow_run.conclusion == 'success'",text)
        self.assertIn("github.event.workflow_run.event == 'schedule'",text)
        self.assertIn("github.event.workflow_run.head_branch == 'mainggg'",text)
        self.assertIn("steps.freshness.outputs.run == 'yes'",text)
        self.assertIn("actions: read",text)

if __name__=="__main__":
    unittest.main()
