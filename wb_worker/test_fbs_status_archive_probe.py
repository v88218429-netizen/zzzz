"""Credential-free exact join and no-write regression for archive probe."""
import datetime as dt
import sys
import types
import unittest
from unittest import mock
poll=types.SimpleNamespace(SELLER={"complete","cancel"},WB={"sold","canceled_by_client","sorted"},CLIENT="TEST")
sys.modules["fbs_status_only_poll"]=poll
import fbs_status_archive_probe as probe
DAY=dt.date(2026,8,10)
def candidate(oid):
    return {"id":str(oid),"day":DAY}
def record(oid,wb="sold",date="2026-08-10T12:00:00+03:00"):
    return {"id":oid,"createdAt":date,"status":{"supplierStatus":"complete","wbStatus":wb}}
class TestArchive(unittest.TestCase):
    def test_exact_join_and_unknown_never_inferred(self):
        pages=iter([{"next":123,"orders":[record(1),record(99)]},{"next":0,"orders":[record(2,"unknown"),record(3,date="2026-08-11T12:00:00+03:00")]}])
        with mock.patch.object(probe.time,"sleep"):
            r=probe.collect([candidate(x) for x in range(1,5)],lambda *args:next(pages))
        self.assertEqual(r["matched_valid"],1)
        self.assertEqual(r["unarchived_or_missing"],1)
        self.assertEqual(r["unknown_status"],1)
        self.assertEqual(r["created_date_mismatch"],1)
        self.assertEqual(r["wb_status_counts"],{"sold":1})
        self.assertEqual(r["native_writes"],0)
        self.assertFalse(r["historical_event_time_available"])
    def test_duplicate_and_cursor_fail_closed(self):
        with self.assertRaisesRegex(RuntimeError,"DUPLICATE_TARGET"):
            probe.collect([candidate(1)],lambda *a:{"next":0,"orders":[record(1),record(1)]})
        pages=iter([{"next":123,"orders":[]},{"next":123,"orders":[]}])
        with mock.patch.object(probe.time,"sleep"):
            with self.assertRaisesRegex(RuntimeError,"SOURCE_CURSOR"):
                probe.collect([candidate(1)],lambda *a:next(pages))
    def test_missing_is_not_zero_status(self):
        r=probe.collect([candidate(1)],lambda *a:{"next":0,"orders":[]})
        self.assertEqual(r["matched_valid"],0)
        self.assertEqual(r["unarchived_or_missing"],1)
        self.assertEqual(r["wb_status_counts"],{})
    def test_page_count_mismatch_aggregate_only(self):
        page={"known":["synthetic-private-id"],"candidates":[],"archive_required":1,"next_row":None}
        with mock.patch.object(poll,"bridge",return_value=page,create=True),mock.patch("builtins.print") as output:
            with self.assertRaisesRegex(RuntimeError,"CANDIDATE_COUNT"): probe.scan()
        diagnostic=str(output.call_args)
        self.assertIn("candidate_count",diagnostic)
        self.assertNotIn("synthetic-private-id",diagnostic)
    def test_empty_queue_does_not_call_source(self):
        self.assertEqual(probe.collect([],lambda *a:self.fail("source called"))["pages"],0)
if __name__=="__main__":
    unittest.main()
