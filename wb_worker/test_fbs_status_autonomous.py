"""Static workflow guard and executable fairness regression for status queue."""
import ast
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

if __name__=="__main__":
    unittest.main()
