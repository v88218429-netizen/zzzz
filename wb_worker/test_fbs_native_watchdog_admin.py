import datetime as dt
import unittest
from unittest import mock
import fbs_native_watchdog_admin as admin
class AdminTest(unittest.TestCase):
    def test_exact_install(self):
        with mock.patch.object(admin,"call",return_value={"trigger_count":1,"interval_minutes":15,"stale_minutes":45}) as call,mock.patch("builtins.print"):
            admin.install("AIR");call.assert_called_once_with("AIR","install")
        with mock.patch.object(admin,"call",return_value={"trigger_count":2}):
            with self.assertRaisesRegex(RuntimeError,"INSTALL_MISMATCH"):admin.install("AIR")
    def test_status_aggregate_only(self):
        raw={"trigger_count":1,"enabled":True,"last":{"status":"READBACK_PASS","observed_at":"2026-12-24T11:00:00Z",
            "scanned":3000,"selected":20,"checked":20,"changed":3,"missing":0,"private":"never output"}}
        with mock.patch.object(admin,"call",return_value=raw):
            result=admin.status("AIR")
        self.assertNotIn("private",result);self.assertEqual(result["checked"],20)
    def test_verify_requires_two_distinct_real_readbacks(self):
        calls={c:0 for c in admin.CLIENTS}
        def status(client):
            calls[client]+=1
            ts=dt.datetime.now(dt.timezone.utc)+dt.timedelta(seconds=calls[client])
            return {"client":client,"status":"READBACK_PASS","observed_at":ts.isoformat(),"checked":1}
        with mock.patch.object(admin,"status",side_effect=status),mock.patch.object(admin.time,"sleep"),mock.patch("builtins.print"):
            admin.verify()
        self.assertEqual(set(calls.values()),{2})
    def test_scan_only_not_claimed_native_pass(self):
        def status(client):
            return {"client":client,"status":"NO_STALE_CANDIDATES_IN_PAGE","observed_at":dt.datetime.now(dt.timezone.utc).isoformat(),"checked":0}
        with mock.patch.object(admin,"status",side_effect=status),mock.patch.object(admin.time,"sleep"),mock.patch("builtins.print"):
            with self.assertRaisesRegex(RuntimeError,"TWO_NATIVE_PASSES"):admin.verify()
if __name__=="__main__":
    unittest.main()
