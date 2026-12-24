import datetime as dt
import json
import unittest
import ozon_receipt_refusal_read_only_proof as src
class Contract(unittest.TestCase):
    now=dt.datetime(2026,12,24,12,tzinfo=dt.timezone.utc)
    start=now-dt.timedelta(days=30)
    def row(self,id,reason,posting="123-1",qty=1,company="100"):
        return {"id":str(id),"company_id":company,"return_reason_name":reason,"posting_number":posting,
                "order_id":"10","schema":"Fbo","product":{"sku":"200","quantity":qty},
                "logistic":{"return_date":"2026-12-20T12:00:00Z"}}
    def test_explicit_only(self):
        for v in ("Покупатель отказался при вручении: в заказе не тот товар","Клиент отказался при получении","Customer refused on receipt: quality"):
            self.assertTrue(src.reason_category(v).startswith("explicit_receipt_"))
        for v in ("Покупатель отказался","Клиент отменил заказ в приложении","Покупатель не забрал заказ","Истёк срок хранения","Возврат после покупки"):
            self.assertFalse(src.reason_category(v).startswith("explicit_receipt_"))
    def test_returns_exact_company_units_and_no_raw_ids(self):
        pages=iter([{"returns":[self.row(1,"Покупатель отказался при вручении: качество",qty="2"),self.row(2,"Покупатель не забрал заказ")],"has_next":True},
                    {"returns":[self.row(3,"Возврат после покупки")],"has_next":False}])
        result,records=src.collect_returns(lambda *args:next(pages),"100",self.start,self.now)
        self.assertEqual(result["source_rows"],3);self.assertEqual(result["explicit_receipt_valid_units"],2)
        self.assertEqual(result["company_verified_rows"],3);self.assertEqual(result["reason_categories"]["not_picked_up_or_expired"],1)
        self.assertNotIn("123-1",json.dumps(result));self.assertEqual(records[0]["qty"],2)
        with self.assertRaisesRegex(RuntimeError,"OTHER_COMPANY"):
            src.collect_returns(lambda *args:{"returns":[self.row(1,"x",company="999")],"has_next":False},"100",self.start,self.now)
    def test_duplicate_return_and_missing_qty(self):
        with self.assertRaisesRegex(RuntimeError,"DUP_RETURN_ID"):
            src.collect_returns(lambda *args:{"returns":[self.row(1,"x"),self.row(1,"x")],"has_next":False},"100",self.start,self.now)
        r,_=src.collect_returns(lambda *args:{"returns":[self.row(1,"Покупатель отказался при вручении",qty=0)],"has_next":False},"100",self.start,self.now)
        self.assertEqual(r["explicit_missing_quantity"],1);self.assertEqual(r["explicit_receipt_valid_units"],0)
    def test_posting_exact_join(self):
        _,rows=src.collect_returns(lambda *args:{"returns":[self.row(1,"Покупатель отказался при вручении")],"has_next":False},"100",self.start,self.now)
        def fetch(path,body):
            self.assertEqual(path,"/v2/posting/fbo/get");self.assertEqual(body["posting_number"],"123-1")
            return {"result":{"posting_number":"123-1","order_id":"10","products":[{"sku":200}],"in_process_at":"2026-12-01T10:00:00Z"}}
        result=src.posting_join(fetch,rows)
        self.assertEqual(result["posting_join_exact_matched"],1);self.assertEqual(result["order_date_source_fields"],{"in_process_at":1})
        r=src.posting_join(lambda *a:{"result":{"posting_number":"other"}},rows)
        self.assertEqual(r["posting_join_errors"],{"posting_mismatch":1})
    def test_mature_cohort_status_and_receipt_not_double_counted(self):
        def posting(n,status,qty):
            return {"posting_number":n,"order_id":"10","status":status,"in_process_at":"2026-12-01T10:00:00Z",
                    "products":[{"sku":200,"quantity":qty}]}
        p=[posting("123-1","delivered",2),posting("123-2","cancelled",1),posting("123-3","delivering",3)]
        _,returns=src.collect_returns(lambda *args:{"returns":[self.row(1,"Покупатель отказался при вручении","123-1"),
                            self.row(2,"Покупатель отказался при вручении","123-2"),self.row(3,"Покупатель отказался при вручении","outside")],"has_next":False},"100",self.start,self.now)
        def fetch(path,body):
            return {"result":{"postings":p if path=="/v3/posting/fbo/list" else [p[0]],"has_next":False}}
        out=src.collect_cohorts(fetch,self.now,returns,{"valid_rows":3})
        self.assertEqual(out["cohort_units_by_current_status"],{"delivered":2,"canceled":1,"unresolved":3})
        self.assertEqual(out["duplicate_postings_merged"],1);self.assertEqual(out["receipt_units_by_posting_status"],{"delivered":1,"canceled":1})
        self.assertEqual(out["receipt_rows_outside_cohort_posting_set"],1);self.assertTrue(out["buyout_ratio_not_computed"])
if __name__=="__main__":
    unittest.main()
