"""Offline regression: temporary Sheets failures must not skip the readback gate."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

with patch.dict(os.environ, {"GOOGLE_BRIDGE_URL": "https://example.invalid", "GOOGLE_BRIDGE_KEY": "test-only"}):
    spec = importlib.util.spec_from_file_location("fbs_recovery", Path(__file__).with_name("github_fbs_recovery.py"))
    recovery = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(recovery)

class StatusReadRetryTests(unittest.TestCase):
    def setUp(self):
        self.orders = [{"id": "12345678"}]
        self.error = "GoogleJsonResponseException: API call to sheets.spreadsheets.values.get failed with error: The service is currently unavailable."
        self.valid = {"ok": True, "action": "fbs_status_read", "result": {"ok": True, "requested": 1, "statuses": {"12345678": {"supplierStatus": "new", "wbStatus": "waiting"}}, "rowMap": {"12345678": 2}, "sheetLastRow": 2}}

    def test_temporary_response_retries_same_read_only_request(self):
        with patch.object(recovery, "request", side_effect=[{"ok": False, "error": self.error}, self.valid]) as request, patch.object(recovery.time, "sleep") as sleep:
            states, metadata = recovery.read_current_states("AIR", self.orders)
        self.assertEqual(request.call_count, 2)
        self.assertEqual(request.call_args_list[0], request.call_args_list[1])
        self.assertEqual(request.call_args.kwargs["body"]["action"], "fbs_status_read")
        self.assertEqual(states["12345678"]["wbStatus"], "waiting")
        self.assertEqual(metadata["rowMap"]["12345678"], 2)
        sleep.assert_called_once_with(10)

    def test_persistent_failure_does_not_return_empty_success(self):
        with patch.object(recovery, "request", return_value={"ok": False, "error": self.error}) as request, patch.object(recovery.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "AIR:FBS_STATUS_READ_REJECTED"):
                recovery.read_current_states("AIR", self.orders)
        self.assertEqual(request.call_count, 2)

    def test_permission_error_is_not_retried(self):
        with patch.object(recovery, "request", return_value={"ok": False, "error": "Permission denied"}) as request, patch.object(recovery.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "AIR:FBS_STATUS_READ_REJECTED"):
                recovery.read_current_states("AIR", self.orders)
        request.assert_called_once()
        sleep.assert_not_called()

if __name__ == "__main__":
    unittest.main()
