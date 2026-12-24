import datetime as dt
import json
import unittest
import wb_receipt_refusal_source as src

class ReceiptContract(unittest.TestCase):
    now=dt.datetime(2026,12,24,15,0,tzinfo=src.MSK)
    start,end=src.window(now)
    own=["101","102","103"]
    others={"aa":["201","202"],"yv":["301","302"]}
    def identity(self):
        return src.verify_identity("ap",self.own,self.others,["101","102","103","104"])
    def row(self,srid,updated,status="cancel",cancel="receipt",nm=101,created="2026-11-20T10:00:00+03:00"):
        r={"srid":srid,"nmId":nm,"chrtId":900,"createdAt":created,"updatedAt":updated,"status":status}
        if cancel is not None:r["cancelType"]=cancel
        return r
    def page(self,rows,snapshot="opaque:snapshot:example"):
        return {"data":{"currency":"RUB","snapshotTime":snapshot,"orders":rows}}
    def collect(self,pages,limit=10):
        it=iter(pages);calls=[]
        def fetch(body):
            calls.append(body);return next(it)
        result=src.collect_pages(fetch,"ap",self.start,self.end,self.identity(),limit=limit)
        return result,calls
    def test_receipt_only_both_dates_and_zero_full_days(self):
        p1=[self.row("private-srid-A","2026-12-24T11:00:00+03:00"),
            self.row("private-srid-B","2026-12-23T12:00:00+03:00","cancel","app"),
            self.row("private-srid-C","2026-12-23T11:00:00+03:00",nm=777)]
        p2=[self.row("private-srid-D","2026-12-22T11:00:00+03:00","cancel","expire"),
            self.row("private-srid-E","2026-12-22T10:00:00+03:00","return",None),
            self.row(None,"2026-12-22T09:00:00+03:00","returnDefective",None)]
        out,calls=self.collect([self.page(p1),self.page(p2),self.page([])],limit=3)
        self.assertEqual(out["receipt_count"],2);self.assertEqual(out["source_rows"],6)
        self.assertEqual(out["unknown_scope_receipts"],1);self.assertEqual(out["unlinked_defects"],1)
        self.assertEqual(out["cube"],[{"account":"ap","event_date":"2026-12-23","order_date":"2026-11-20","nmId":"777","receipt_count":1},
                                      {"account":"ap","event_date":"2026-12-24","order_date":"2026-11-20","nmId":"101","receipt_count":1}])
        self.assertEqual(out["excluded_counts"],{"app":1,"expire":1,"return":1,"returnDefective":1})
        self.assertTrue(out["coverage"][0]["closed"]);self.assertEqual(out["coverage"][0]["receipt_count"],0)
        self.assertFalse(out["coverage"][-1]["closed"]);self.assertEqual(out["coverage"][-1]["coverage"],"CURRENT_PARTIAL")
        self.assertEqual(out["source"],"WB_ORDER_FEED_V1");self.assertIsNotNone(dt.datetime.fromisoformat(out["snapshot_timestamp"]).tzinfo)
        self.assertEqual(len(out["coverage"]),31);self.assertEqual(out["pages"],3)
        self.assertNotIn("snapshotTime",calls[0]["pagination"])
        self.assertEqual(calls[1]["pagination"]["snapshotTime"],"opaque:snapshot:example")
        self.assertEqual(calls[2]["pagination"]["offset"],6)
        self.assertNotIn("private-srid",json.dumps(out));self.assertNotIn("opaque:snapshot:example",json.dumps(out))
    def test_snapshot_and_duplicate_fail(self):
        a=self.row("hidden-A","2026-12-23T11:00:00+03:00")
        with self.assertRaisesRegex(RuntimeError,"SNAPSHOT_CHANGED"):
            self.collect([self.page([a]),self.page([],"changed")])
        with self.assertRaisesRegex(RuntimeError,"DUP_SRID"):
            self.collect([self.page([a]),self.page([a])])
    def test_terminal_empty_missing_echo_only_after_established_snapshot(self):
        a=self.row("hidden-A","2026-12-23T11:00:00+03:00")
        terminal={"data":{"currency":"RUB","orders":[]}}
        out,calls=self.collect([self.page([a]),terminal])
        self.assertEqual(out["receipt_count"],1)
        self.assertEqual(calls[-1]["pagination"]["snapshotTime"],"opaque:snapshot:example")
        with self.assertRaisesRegex(RuntimeError,"SNAPSHOT_SCHEMA"):
            self.collect([terminal])
        with self.assertRaisesRegex(RuntimeError,"SNAPSHOT_SCHEMA"):
            self.collect([self.page([a]),{"data":{"currency":"RUB","orders":[self.row("b","2026-12-22T11:00:00+03:00")]}}],limit=1)
        with self.assertRaisesRegex(RuntimeError,"SNAPSHOT_CHANGED"):
            self.collect([self.page([a]),self.page([],"changed")])
    def test_exact_short_page_reproof_and_actual_offset(self):
        a=self.row("a","2026-12-23T12:00:00+03:00")
        b=self.row("b","2026-12-23T11:00:00+03:00")
        c=self.row("c","2026-12-22T11:00:00+03:00")
        short={"data":{"currency":"RUB","orders":[c]}}
        terminal={"data":{"currency":"RUB","orders":[]}}
        out,calls=self.collect([self.page([a,b]),short,self.page([c]),terminal],limit=2)
        self.assertEqual(out["receipt_count"],3);self.assertEqual(out["pages"],4)
        self.assertEqual([x["pagination"]["offset"] for x in calls],[0,2,2,3])
        self.assertEqual([x["pagination"]["limit"] for x in calls],[2,2,1,2])
        self.assertEqual({x["pagination"]["snapshotTime"] for x in calls[1:]},{"opaque:snapshot:example"})
        for duplicate,error in [(self.page([dict(c,nmId=999)]),"CHANGED_ROWS"),
                                (short,"MISSING_ECHO"),(self.page([c],"changed"),"CHANGED_ECHO")]:
            with self.assertRaisesRegex(RuntimeError,error):
                self.collect([self.page([a,b]),short,duplicate],limit=2)
    def test_validated_prefix_strict_boundary_and_partial_today(self):
        rows=[self.row("a","2026-12-24T11:00:00+03:00"),
              self.row("b","2026-12-23T12:00:00+03:00"),
              self.row("c","2026-12-22T11:00:00+03:00"),
              self.row("d","2026-12-22T10:00:00+03:00")]
        result=src.collect_validated_prefix(self.page(rows),"ap",self.start,self.end,self.identity(),4)
        self.assertEqual(result["boundary_day_excluded"],"2026-12-22")
        self.assertEqual(result["receipt_count"],2);self.assertEqual(result["covered_from"],"2026-12-23")
        self.assertEqual([x["date"] for x in result["coverage"]],["2026-12-23","2026-12-24"])
        self.assertTrue(result["coverage"][0]["closed"]);self.assertFalse(result["coverage"][1]["closed"])
        self.assertFalse(result["complete_window"]);self.assertFalse(result["original_date_cohort_complete"])
        self.assertEqual(result["quality"],"VALIDATED_PREFIX_COMPLETE_EVENT_DAYS")
        with self.assertRaisesRegex(RuntimeError,"PREFIX_NOT_FULL"):
            src.collect_validated_prefix(self.page(rows[:3]),"ap",self.start,self.end,self.identity(),4)
        with self.assertRaisesRegex(RuntimeError,"PREFIX_SNAPSHOT"):
            src.collect_validated_prefix(self.page(rows,""),"ap",self.start,self.end,self.identity(),4)
        with self.assertRaisesRegex(RuntimeError,"SORT_ORDER"):
            src.collect_validated_prefix(self.page(list(reversed(rows))),"ap",self.start,self.end,self.identity(),4)
    def test_observed_replay_quality_only_and_terminal_mandatory(self):
        a=self.row("a","2026-12-23T12:00:00+03:00")
        b=self.row("b","2026-12-23T11:00:00+03:00")
        c=self.row("c","2026-12-22T11:00:00+03:00")
        short={"data":{"currency":"RUB","orders":[c]}}
        terminal={"data":{"currency":"RUB","orders":[]}}
        def observed(pages):
            it=iter(pages);return src.collect_pages(lambda body:next(it),"ap",self.start,self.end,self.identity(),limit=2,allow_observed_terminal_replay=True)
        out=observed([self.page([a,b]),short,short,terminal])
        self.assertFalse(out["complete"]);self.assertTrue(out["observed_terminal"])
        self.assertEqual(out["quality"],"OBSERVED_IDENTICAL_REPLAY_NO_ECHO")
        self.assertEqual(out["receipt_count"],3)
        self.assertTrue(all(x["coverage"].startswith("OBSERVED_IDENTICAL_REPLAY_NO_ECHO") for x in out["coverage"]))
        with self.assertRaisesRegex(RuntimeError,"OBSERVED_REPLAY_NOT_TERMINAL"):
            observed([self.page([a,b]),short,short,self.page([c])])
        with self.assertRaisesRegex(RuntimeError,"SNAPSHOT_CHANGED"):
            observed([self.page([a,b]),short,short,self.page([],"changed")])
    def test_naive_date_or_missing_receipt_id_rejected(self):
        for row,err in [(self.row("a","2026-12-23T11:00:00"),"UPDATED_TIME"),
                        (self.row(None,"2026-12-23T11:00:00+03:00"),"SRID"),
                        (self.row("a","2026-12-23T11:00:00+03:00","cancel","unknown"),"CANCEL_TYPE_UNKNOWN"),
                        (self.row("a","2026-12-25T11:00:00+03:00"),"DATE_SCOPE")]:
            with self.assertRaisesRegex(RuntimeError,err):
                self.collect([self.page([row]),self.page([])])
    def test_actual_explicit_utc_boundary_converted_to_Moscow(self):
        a=self.row("a","2026-12-22T22:30:00Z",created="2026-12-20T22:30:00Z")
        out,_=self.collect([self.page([a]),self.page([])])
        self.assertEqual(out["cube"][0]["event_date"],"2026-12-23")
        self.assertEqual(out["cube"][0]["order_date"],"2026-12-21")
    def test_whole_seller_and_rate_gate(self):
        seen=[];sleeps=[]
        def get(method,url,**kwargs):
            seen.append((method,url,kwargs))
            if method=="GET":return {"data":{"listGoods":[{"nmID":101},{"nmID":102},{"nmID":103}]}}
            return self.page([self.row("a","2026-12-23T11:00:00+03:00")]) if len(seen)==2 else self.page([])
        out=src.collect_account("ap",self.own,self.others,get,self.now,sleep=sleeps.append)
        self.assertEqual(out["receipt_count"],1);self.assertEqual(sleeps,[61])
        self.assertNotIn("nmIds",seen[1][2]["json"])
    def test_foreign_catalog_rejected(self):
        with self.assertRaisesRegex(RuntimeError,"ACCOUNT_SCOPE"):
            src.verify_identity("ap",self.own,self.others,["201","202"])
        with self.assertRaisesRegex(RuntimeError,"OTHER_ACCOUNT"):
            src.verify_identity("ap",self.own,self.others,["101","102","103","201"])
    def test_empty_snapshot_complete_not_fabricated_rows(self):
        out,_=self.collect([self.page([])])
        self.assertEqual(out["source_rows"],0);self.assertEqual(out["cube"],[])
        self.assertTrue(out["complete"]);self.assertEqual(sum(r["receipt_count"] for r in out["coverage"]),0)
if __name__=="__main__":
    unittest.main()
