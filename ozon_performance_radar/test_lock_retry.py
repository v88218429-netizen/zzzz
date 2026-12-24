"""Regression tests: retry exclusively pre-write scoped writer lock rejection."""
import ast
import json
import os
from pathlib import Path
import time
import urllib.error
import urllib.request
from unittest import TestCase, main, mock

SOURCE = Path(__file__).with_name("worker.py")
tree = ast.parse(SOURCE.read_text(encoding="utf-8"))
fn = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "post_publish")
ns = {"os": os, "time": time, "urllib": urllib, "json": json}
exec(compile(ast.Module(body=[fn], type_ignores=[]), str(SOURCE), "exec"), ns)
post_publish = ns["post_publish"]

ACTION = "publish_ozon_performance_daily"
PAYLOAD = {"action": ACTION, "store": "TEST", "records": ["synthetic"]}
OK = {"ok": True, "action": ACTION, "target": "LIGHT", "readback": True,
      "daily_readback": True, "period_readback": True, "store_readback": True, "checked_readback": True}

def reply(error):
    return {"ok": False, "action": ACTION, "error": error, "retry_after_seconds": 500}

class TestWriterLease(TestCase):
    def run_case(self, responses, expected_delays, should_fail=False):
        bodies = []
        values = iter(responses)
        def urlopen(req, timeout):
            bodies.append(req.data)
            self.assertEqual(timeout, 420)
            resp = mock.MagicMock()
            resp.__enter__.return_value.read.return_value = json.dumps(next(values)).encode()
            return resp
        with mock.patch.dict(os.environ, {"WEBAPP_DEPLOYMENT_ID": "TEST", "OZON_PUBLISH_WEBHOOK_SECRET": "TEST"}), \
             mock.patch.object(urllib.request, "urlopen", side_effect=urlopen), \
             mock.patch.object(time, "sleep") as sleep, mock.patch("builtins.print"):
            if should_fail:
                with self.assertRaises(RuntimeError):
                    post_publish(PAYLOAD)
            else:
                self.assertEqual(post_publish(PAYLOAD), OK)
            self.assertEqual([x.args[0] for x in sleep.call_args_list], expected_delays)
        self.assertEqual(len(bodies), len(expected_delays) + 1)
        self.assertTrue(all(b == bodies[0] for b in bodies))
    def test_transient(self):
        self.run_case([reply("OZON_SUMMARY_WRITER_LOCK_BUSY"), reply("OZON_SUMMARY_WRITER_LOCK_BUSY"), OK], [10, 20])
    def test_exhaustion(self):
        self.run_case([reply("OZON_SUMMARY_WRITER_LOCK_BUSY")] * 5, [10, 20, 40, 80], True)
    def test_stale_not_retried(self):
        self.run_case([reply("OZPL_STALE")], [], True)
    def test_schema_not_retried(self):
        self.run_case([reply("OZPL_HEADER")], [], True)
    def test_failed_readback_not_retried(self):
        self.run_case([{**OK, "store_readback": False}], [], True)

if __name__ == "__main__":
    main()
