import datetime as dt,hashlib,hmac,json,unittest
from ozon_sku_accrual_aggregate import aggregate
from ozon_sku_accrual_payload import make_payload, canonical_json
from ozon_sku_accrual_catalog import own_roster,accrual_day
from ozon_sku_accrual_source import SameOriginRedirect
from ozon_sku_accrual_private_probe import OwnerBridgeRedirect
def m(v):return {"amount":str(v),"currency":"RUB"}
class Test(unittest.TestCase):
    def test_exact_canonical_hmac_and_no_record_identifiers(self):
        day="2026-12-23"
        row={"accrual_id":"PRIVATE-ACCRUAL-TEST","date":day,"accrued_category":"POSTING","total_amount":m(45),"unit_number":"PRIVATE-POSTING-TEST","posting":{"delivery_schema":"FBS","products":[{"sku":"11","quantity":1,"commission":{"sale_amount":m(100),"commission":m(-45)},"delivery":{"total_accrued":m(-12)}}]}}
        a=aggregate(day,[row],{"11"})
        obs=dt.datetime.fromisoformat("2026-12-24T12:00:00+00:00")
        b=make_payload("DOM",{"11"},[a],"synthetic-key",obs)
        self.assertEqual(b["mode"],"PROBE")
        self.assertEqual(b["target_cabinet"],"1")
        self.assertEqual(b["canonical"][5][0][1],"OBSERVED_CLOSED_NOT_FINAL")
        self.assertNotIn("PRIVATE-",canonical_json(b["canonical"]))
        d=hashlib.sha256(canonical_json(b["canonical"]).encode()).hexdigest()
        self.assertEqual(d,b["source_digest"])
        self.assertEqual(hmac.new(b"synthetic-key",(d+"|"+b["observed_at"]+"|PROBE").encode(),hashlib.sha256).hexdigest(),b["signature"])
    def test_current_partial_and_wrong_scope(self):
        obs=dt.datetime.fromisoformat("2026-12-24T12:00:00+00:00")
        a=aggregate("2026-12-24",[],{"11"})
        b=make_payload("HOZYAYUSHKA",{"11"},[a],"synthetic-key",obs)
        self.assertEqual(b["target_cabinet"],"2")
        self.assertEqual(b["canonical"][5][0][1],"CURRENT_PARTIAL")
        with self.assertRaisesRegex(ValueError,"SCOPE"):make_payload("OTHER",{"11"},[a],"synthetic-key",obs)
        with self.assertRaisesRegex(ValueError,"DATE_ROSTER"):make_payload("DOM",{"11"},[aggregate("2026-12-24",[])],"synthetic-key",obs)
    def test_own_catalog_and_pages(self):
        calls=[]
        def fetch(path,body):
            calls.append(path)
            if path=="/v3/product/list":return {"result":{"items":[{"product_id":"21"}],"last_id":""}}
            if path=="/v3/product/info/list":return {"items":[{"id":"21","sku":"11","sources":[{"sku":"11"}]}]}
            if path=="/v1/finance/accrual/by-day":
                return {"accruals":[{"accrual_id":"1"}],"last_id":""}
            raise AssertionError(path)
        roster,*_=own_roster(fetch)
        self.assertEqual(roster,{"11"})
        self.assertEqual(len(accrual_day(fetch,"2026-12-23")),1)
        self.assertEqual(calls,["/v3/product/list","/v3/product/info/list","/v1/finance/accrual/by-day"])
    def test_native_historical_roster_includes_verified_archived(self):
        calls=[]
        def fetch(path,body):
            if path=="/v3/product/list":
                visibility=body["filter"]["visibility"];calls.append(visibility)
                return {"result":{"items":[{"product_id":"21" if visibility=="ALL" else "22"}],"last_id":"","total_items":1}}
            if path=="/v3/product/info/list":
                self.assertEqual(set(body["product_id"]),{"21","22"})
                return {"items":[{"id":"21","sku":"11","sources":[{"sku":"11"}]},{"id":"22","sku":"12","sources":[{"sku":"12"}]}]}
            raise AssertionError(path)
        roster,counts,*_=own_roster(fetch,include_archived=True)
        self.assertEqual(roster,{"11","12"})
        self.assertEqual(calls,["ALL","ARCHIVED"])
        self.assertEqual(counts["catalog_archived_products"],1)
    def test_short_page_with_cursor_and_total_is_not_truncated(self):
        def fetch(path,body):
            if path=="/v3/product/list":
                if body["last_id"]=="":return {"result":{"items":[{"product_id":"21"}],"last_id":"next","total_items":2}}
                return {"result":{"items":[{"product_id":"22"}],"last_id":"","total_items":2}}
            if path=="/v3/product/info/list":return {"items":[{"id":"21","sku":"11","sources":[{"sku":"11"}]},{"id":"22","sku":"12","sources":[{"sku":"12"}]}]}
            raise AssertionError(path)
        roster,*_=own_roster(fetch)
        self.assertEqual(roster,{"11","12"})
    def test_duplicate_cross_product_sku_and_total_mismatch_rejected(self):
        def fetch(path,body):
            if path=="/v3/product/list":return {"result":{"items":[{"product_id":"21"},{"product_id":"22"}],"last_id":"","total_items":2}}
            return {"items":[{"id":"21","sku":"11"},{"id":"22","sku":"11"}]}
        with self.assertRaisesRegex(RuntimeError,"CATALOG_SKU_AMBIGUOUS"):own_roster(fetch)
        def wrong(path,body):
            return {"result":{"items":[{"product_id":"21"}],"last_id":"","total_items":2}}
        with self.assertRaisesRegex(RuntimeError,"CATALOG_TOTAL_MATCH"):own_roster(wrong)
    def test_external_redirect_is_rejected_before_forwarding(self):
        for handler in (SameOriginRedirect(),OwnerBridgeRedirect()):
            with self.assertRaisesRegex(RuntimeError,"REDIRECT"):
                handler.redirect_request(None,None,307,"",{},"https://outside.invalid/secret")
            with self.assertRaisesRegex(RuntimeError,"REDIRECT"):
                handler.redirect_request(None,None,307,"",{},"http://script.google.com/secret")
if __name__=="__main__":unittest.main()
