import datetime as dt
import hashlib,hmac,json,unittest
import wb_private_receipt_prefix_aggregate as p
import wb_receipt_refusal_source as src
class Contract(unittest.TestCase):
    def setUp(self):
        self.end=dt.datetime(2026,12,24,16,30,tzinfo=src.MSK)
        self.start,self.end=src.window(self.end)
        self.prefix={"account":"aa","quality":"VALIDATED_PREFIX_COMPLETE_EVENT_DAYS","complete_window":False,"original_date_cohort_complete":False,
            "snapshot_sha256":"a"*64,"first_page_rows":2000,"receipt_count":1,"boundary_day_excluded":"2026-12-23",
            "cube":[{"event_date":"2026-12-24","order_date":"2026-12-17","nmId":"10","receipt_count":1,"srid":"must NOT appear"}],
            "coverage":[{"date":"2026-12-24","coverage":"VALIDATED_PREFIX_CURRENT_PARTIAL","source_rows":1,"receipt_count":1}]}
    def test_digest_and_privacy(self):
        data=p.build_payload("aa",["10","20"],self.prefix,None,self.start,self.end,"secret")
        self.assertEqual(data["mode"],"PROBE")
        self.assertFalse(data["original_date_cohort_complete"])
        self.assertNotIn("must NOT appear",json.dumps(data))
        self.assertEqual(data["source_digest"],hashlib.sha256(p.canonical_json(data["canonical"]).encode()).hexdigest())
        self.assertEqual(data["signature"],hmac.new(b"secret",(data["source_digest"]+"|"+data["observed_at"]+"|PROBE").encode(),hashlib.sha256).hexdigest())
    def test_reject_wrong_snapshot_and_scope(self):
        with self.assertRaises(RuntimeError):p.build_payload("ap",["10"],self.prefix,None,self.start,self.end,"secret")
        with self.assertRaises(RuntimeError):p.build_payload("aa",["10","10"],self.prefix,None,self.start,self.end,"secret")
        observed={"account":"aa","quality":"OBSERVED_IDENTICAL_REPLAY_NO_ECHO","complete":False,"observed_terminal":True,"snapshot_sha256":"b"*64}
        with self.assertRaises(RuntimeError):p.build_payload("aa",["10"],self.prefix,observed,self.start,self.end,"secret")
    def test_observed_remains_separate(self):
        observed={**self.prefix,"quality":"OBSERVED_IDENTICAL_REPLAY_NO_ECHO","complete":False,"observed_terminal":True,"source_rows":2000}
        data=p.build_payload("aa",["10"],self.prefix,observed,self.start,self.end,"secret")
        self.assertEqual(data["canonical"][8],[2000,1,2000,1,1])
        self.assertFalse(data["original_date_cohort_complete"])
if __name__=="__main__":unittest.main()
