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
if __name__=="__main__":
    unittest.main()
