import datetime as dt
import hashlib
import hmac
import unittest
import ozon_receipt_cohort_aggregate as agg
class AggregateContract(unittest.TestCase):
    now=dt.datetime(2026,12,24,12,tzinfo=dt.timezone.utc)
    def fetch(self,mismatch=False):
        def read(path,body):
            if path=="/v1/returns/list":
                return {"returns":[{"id":"555555","company_id":"100","return_reason_name":"Покупатель отказался при вручении",
                    "posting_number":"private-synthetic-posting","order_id":"999999","schema":"Fbo","product":{"sku":"200","quantity":1},
                    "logistic":{"return_date":"2026-12-20T12:00:00Z"}}],"has_next":False}
            if path=="/v2/posting/fbo/get":
                return {"result":{"posting_number":"private-synthetic-posting","order_id":"999998" if mismatch else "999999",
                    "products":[{"sku":200}],"in_process_at":"2026-12-01T10:00:00Z"}}
            if path=="/v3/posting/fbo/list":
                return {"result":{"postings":[{"posting_number":"private-synthetic-posting","order_id":"999999","status":"cancelled",
                    "in_process_at":"2026-12-01T10:00:00Z","products":[{"sku":200,"quantity":1}]}],"has_next":False}}
            if path=="/v4/posting/fbs/list":return {"result":{"postings":[],"has_next":False}}
            self.fail(path)
        return read
    def test_exact_private_cube_and_hmac(self):
        p=agg.make_payload("DOM","100","synthetic-secret",self.fetch(),self.now)
        a=p["canonical"]
        self.assertEqual(a[7],[["2026-12-20","2026-12-01","200",1]])
        self.assertEqual(a[9],[["2026-12-01","200",0,1,0,0,1,0]])
        self.assertEqual(a[6],[1,1,1,1,0,1,0,0])
        self.assertEqual(len(a[8]),31);self.assertEqual(len(a[10]),17)
        text=agg.canonical_json(a);self.assertNotIn("private-synthetic-posting",text);self.assertNotIn("555555",text);self.assertNotIn("999999",text)
        self.assertEqual(p["source_digest"],hashlib.sha256(text.encode()).hexdigest())
        self.assertEqual(p["signature"],hmac.new(b"synthetic-secret",(p["source_digest"]+"|"+p["observed_at"]+"|PROBE").encode(),hashlib.sha256).hexdigest())
    def test_missing_original_never_inferred(self):
        p=agg.make_payload("DOM","100","synthetic-secret",self.fetch(mismatch=True),self.now)
        self.assertEqual(p["canonical"][7],[["2026-12-20","","200",1]])
        self.assertEqual(p["canonical"][6][4],1)
        self.assertEqual(sum(r[4] for r in p["canonical"][8]),1)

    def test_initial_private_preflight_exact_same_payload_only(self):
        p=agg.make_payload("DOM","100","synthetic-secret",self.fetch(),self.now)
        p["request_initial_apply_preflight"]=True
        r={"ok":True,"action":p["action"],"cabinet":p["target_cabinet"],"source_digest":p["source_digest"],
           "probe":True,"readback":False,"native_writes":0,"idempotent":False,"initial_apply_possible":True,
           "authorized_private_preflight":True,"new_rows":sum(len(p["canonical"][i]) for i in [7,8,9,10]),
           "initial_apply_permit_id":"synthetic-private-grant-01","preflight_sha256":"a"*64}
        live=agg.prepare_initial_live_payload(p,r,"synthetic-secret")
        self.assertEqual(p["mode"],"PROBE");self.assertEqual(live["mode"],"COMPACT_LIVE")
        self.assertEqual(live["canonical"],p["canonical"]);self.assertEqual(live["observed_at"],p["observed_at"])
        self.assertEqual(live["source_digest"],p["source_digest"])
        self.assertNotIn("request_initial_apply_preflight",live)
        self.assertEqual(live["signature"],hmac.new(b"synthetic-secret",(p["source_digest"]+"|"+p["observed_at"]+"|COMPACT_LIVE").encode(),hashlib.sha256).hexdigest())
        for wrong in ({"authorized_private_preflight":False},{"cabinet":"2"},{"new_rows":0},{"native_writes":1},{"source_digest":"b"*64}):
            with self.assertRaises(RuntimeError):agg.prepare_initial_live_payload(p,{**r,**wrong},"synthetic-secret")
if __name__=="__main__":
    unittest.main()
