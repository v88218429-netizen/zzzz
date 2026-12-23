"""Offline regression tests for the scoped 99 publisher; never use real secrets."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
import sanych_order_cohort_publish as publisher

class PublisherTimeoutContract(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.report = Path(self.temp.name) / "report.json"
        self.payload = {"start": "2026-11-08", "end": "2026-12-22",
                        "source": "WB_ANALYTICS_ORDER_DATE_COHORT", "csv": "mock"}
        self.report.write_text(json.dumps(self.payload), encoding="utf-8")
        self.addCleanup(mock.patch.stopall)
        mock.patch.object(sys, "argv", ["publisher", str(self.report)]).start()
        mock.patch.dict(os.environ, {
            "SANYCH_ORDER_COHORT_BRIDGE_ID": "A" * 40,
            "SANYCH_ORDER_COHORT_BRIDGE_TOKEN": "B" * 40,
        }, clear=True).start()
        self.urlopen = mock.patch.object(publisher.urllib.request, "urlopen").start()
        self.sleep = mock.patch.object(publisher.time, "sleep").start()

    @staticmethod
    def response(data):
        return io.BytesIO(json.dumps(data).encode("utf-8"))

    def invoke(self):
        with contextlib.redirect_stdout(io.StringIO()):
            publisher.main()

    def success(self):
        return self.response({"ok": True, "action": "cohort_99_refresh",
                              "result": {"written": True, "verified": 7}})

    def test_waits_through_app_script_budget_and_validates_native_receipt(self):
        self.urlopen.return_value = self.success()
        self.invoke()
        self.urlopen.assert_called_once()
        req = self.urlopen.call_args.args[0]
        self.assertEqual(self.urlopen.call_args.kwargs["timeout"], 390)
        self.assertEqual(req.full_url, "https://script.google.com/macros/s/" + "A" * 40 + "/exec")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(json.loads(req.data), {
            "token": "B" * 40, "action": "cohort_99_refresh", "payload": self.payload})
        self.sleep.assert_not_called()

    def test_transport_timeout_never_retries_unconfirmed_write(self):
        self.urlopen.side_effect = TimeoutError("mock only")
        with self.assertRaisesRegex(RuntimeError, "^NATIVE_WRITE_UNCONFIRMED_NO_BLIND_RETRY$"):
            self.invoke()
        self.urlopen.assert_called_once()
        self.sleep.assert_not_called()

    def test_bad_json_never_retries_unconfirmed_write(self):
        self.urlopen.return_value = io.BytesIO(b"not-json")
        with self.assertRaisesRegex(RuntimeError, "^NATIVE_WRITE_UNCONFIRMED_NO_BLIND_RETRY$"):
            self.invoke()
        self.urlopen.assert_called_once()
        self.sleep.assert_not_called()

    def test_only_confirmed_prewrite_lease_refusal_can_retry(self):
        self.urlopen.side_effect = [
            self.response({"ok": False, "error": "LEASE_BUSY"}),
            self.success()]
        self.invoke()
        self.assertEqual(self.urlopen.call_count, 2)
        self.sleep.assert_called_once_with(20)
        self.assertTrue(all(c.kwargs["timeout"] == 390 for c in self.urlopen.call_args_list))

    def test_confirmed_lease_refusals_remain_bounded(self):
        self.urlopen.side_effect = [self.response({"ok": False, "error": "LEASE_BUSY"}) for _ in range(3)]
        with self.assertRaisesRegex(RuntimeError, "^LEASE_BUSY$"):
            self.invoke()
        self.assertEqual(self.urlopen.call_count, 3)
        self.assertEqual(self.sleep.call_args_list, [mock.call(20), mock.call(35)])

    def test_wrong_action_or_unverified_receipt_is_not_success(self):
        for result in [
            {"ok": True, "action": "another", "result": {"written": True, "verified": 1}},
            {"ok": True, "action": "cohort_99_refresh", "result": {"written": True, "verified": 0}},
            {"ok": True, "action": "cohort_99_refresh", "result": {"written": False, "verified": 1}},
        ]:
            with self.subTest(result=result):
                self.urlopen.reset_mock()
                self.urlopen.return_value = self.response(result)
                with self.assertRaisesRegex(RuntimeError, "^NATIVE_WRITE_REJECTED$"):
                    self.invoke()
                self.urlopen.assert_called_once()

    def test_missing_scoped_config_never_calls_network(self):
        del os.environ["SANYCH_ORDER_COHORT_BRIDGE_TOKEN"]
        with self.assertRaisesRegex(RuntimeError, "^CLOUD_SCOPED_CONFIG_MISSING$"):
            self.invoke()
        self.urlopen.assert_not_called()

    def test_non_45_day_window_never_calls_network(self):
        self.payload["start"] = "2026-11-09"
        self.report.write_text(json.dumps(self.payload), encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "^CLOUD_WINDOW_INVALID$"):
            self.invoke()
        self.urlopen.assert_not_called()

if __name__ == "__main__":
    unittest.main()
