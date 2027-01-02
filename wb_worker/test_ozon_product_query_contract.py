import datetime as dt,hashlib,json,unittest
from ozon_product_query_contract import *
NOW=dt.datetime(2026,12,30,15,tzinfo=dt.timezone.utc)
ITEMS=[{"cabinet":"2","sku":"123","offer_id":"A"},{"cabinet":"2","sku":"456","offer_id":"B"}]
DIG=hashlib.sha256(json.dumps([["123","A"],["456","B"]],ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
SOURCE="synthetic_owner_rnp_2"
RECEIPT={"cabinet":"2","native_roster_verified":True,"source_id":SOURCE,"roster_count":2,"observed_at":NOW.isoformat(),"digest":DIG}
RATE={"cabinet":"2","endpoint":"/v1/analytics/product-queries","remaining":19,"observed_at":NOW.isoformat()}
def scope(first="2026-12-27",last="2026-12-27"):return selected_scope("HOZYAYUSHKA",first,last,ITEMS,RECEIPT,NOW,SOURCE)
def page(items=None,count=1,index=0,cab="2",period=None,total=1,remaining=18):
 return {"cabinet":cab,"http":200,"page":index,"remaining":remaining,"body":{"page_count":count,"total":total,"analytics_period":period or {"date_from":"2026-12-26 21:00:00 +0000 UTC","date_to":"2026-12-27 20:59:59 +0000 UTC"},"items":items if items is not None else [{"sku":123,"offer_id":"A","currency":"RUB","unique_search_users":39,"unique_view_users":"29","position":94,"view_conversion":0,"gmv":0}]}}
class ContractTests(unittest.TestCase):
 def test_scope_and_rate(self):
  q=request_for(scope(),0,RATE,NOW);self.assertEqual(q["skus"],["123","456"]);self.assertEqual(q["date_from"],"2026-12-26T21:00:00Z");self.assertEqual(q["date_to"],"2026-12-27T20:59:59Z")
  for bad in [dict(RATE,cabinet="1"),dict(RATE,remaining=0),dict(RATE,observed_at="2026-12-30T14:00:00Z")]:
   with self.assertRaises(ValueError):request_for(scope(),0,bad,NOW)
  with self.assertRaises(ValueError):scope("2026-12-29","2026-12-29")
  with self.assertRaises(ValueError):scope("2026-11-15","2026-11-15")
 def test_missing_and_explicit_zero(self):
  s=scope();r,rows=validate_pages(s,[page()],NOW.isoformat());self.assertEqual(r["returned_skus"],1);self.assertEqual(r["missing_skus"],1);self.assertEqual(rows[1]["status"],"NO_QUERY_ROW");self.assertIsNone(rows[1]["unique_search_users"]);self.assertEqual(rows[0]["view_conversion"],0);self.assertEqual(rows[0]["gmv"],0)
  native=daily_native_rows(s,r,rows);self.assertEqual(native[0][3],"OBSERVED_SKU_DAY");self.assertEqual(native[1][3],"NO_QUERY_ROW");self.assertIsNone(native[1][4])
  rows[0]["gmv"]=20
  with self.assertRaises(ValueError):daily_native_rows(s,r,rows)
 def test_empty_actual_receipt(self):
  r,rows=validate_pages(scope(),[page(items=[],count=0,total=0)],NOW.isoformat());self.assertEqual(r["returned_skus"],0);self.assertTrue(all(x["status"]=="NO_QUERY_ROW" for x in rows))
 def test_scope_and_pagination_reject(self):
  s=scope()
  for bad in [page(cab="1"),page(count=2),page(items=[{"sku":"777","offer_id":"X"}]),page(items=[{"sku":"123","offer_id":"wrong"}]),page(items=[{"sku":"123","offer_id":"A"},{"sku":"123","offer_id":"A"}]),page(period={"date_from":"2026-12-27T00:00:00Z","date_to":"2026-12-27T23:59:59Z"})]:
   with self.assertRaises(ValueError):validate_pages(s,[bad],NOW.isoformat())
  with self.assertRaises(ValueError):validate_pages(s,[page(count=2,remaining=0),page(count=2,index=1,items=[{"sku":"456","offer_id":"B"}])],NOW.isoformat())
 def test_period_not_daily_or_additive(self):
  s=scope("2026-12-26","2026-12-27");p=page(period={"date_from":"2026-12-25T21:00:00Z","date_to":"2026-12-27T20:59:59Z"});r,rows=validate_pages(s,[p],NOW.isoformat());self.assertEqual(r["kind"],"DIRECT_PERIOD");self.assertTrue(r["unique_users_non_additive"])
  with self.assertRaises(ValueError):daily_native_rows(s,r,rows)
  with self.assertRaises(ValueError):sum_unique_users_over_days(39,29)
 def test_roster_receipt(self):
  with self.assertRaises(ValueError):selected_scope("DOM","2026-12-27","2026-12-27",ITEMS,RECEIPT,NOW,SOURCE)
  with self.assertRaises(ValueError):selected_scope("HOZYAYUSHKA","2026-12-27","2026-12-27",ITEMS,dict(RECEIPT,digest="a"*64),NOW,SOURCE)
  with self.assertRaises(ValueError):selected_scope("HOZYAYUSHKA","2026-12-27","2026-12-27",ITEMS,dict(RECEIPT,source_id="synthetic_owner_rnp_1"),NOW,SOURCE)
  with self.assertRaises(ValueError):selected_scope("HOZYAYUSHKA","2026-12-27","2026-12-27",ITEMS,dict(RECEIPT,observed_at="2026-12-30T10:00:00Z"),NOW,SOURCE)
  with self.assertRaises(ValueError):selected_scope("HOZYAYUSHKA","2026-12-27","2026-12-27",ITEMS+[ITEMS[0]],RECEIPT,NOW,SOURCE)
if __name__=="__main__":unittest.main()
