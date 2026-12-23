import unittest, datetime as dt
from ozon_compact_guard import *
D="2026-12-22"
def hx(a):return hashlib.sha256(a.encode()).hexdigest()
NOW=dt.datetime(2026,12,23,9,tzinfo=UTC)
def pos(pid="P1",day="2026-12-21T21:05:00Z",qty=2):
 return {"posting_number":pid,"order_id":"O1","in_process_at":day,"products":[{"offer_id":"A","sku":123,"quantity":qty}]}
def fake(route,b):
 if "fbo" in route:return {"result":{"postings":[pos()],"has_next":False}}
 if "fbs" in route:return {"result":{"postings":[pos("P2")],"has_next":False}}
 return {"result":{"accruals":[{"id":"1","accrued_category":"POSTING","total_amount":{"currency":"RUB","amount":"100.35"}},{"id":"2","accrued_category":"NON_ITEM","total_amount":{"currency":"RUB","amount":"-1.10"}}],"last_id":""}}
class Check(unittest.TestCase):
 def test_happy(self):
  p,h=collect(fake,"2","2222222",hx("2222222"),D,NOW)
  self.assertEqual(len(p["postings"]),2);self.assertEqual(p["accrual"]["total"],"99.25");self.assertIsNone(p["finance_profit"]);self.assertIsNone(p["order_amount"]);self.assertTrue(p["closed"]);self.assertEqual(len(h),64)
 def test_msk(self):
  w,c=closed_window(D,NOW);self.assertEqual(w,{"since":"2026-12-21T21:00:00Z","to":"2026-12-22T20:59:59Z"});self.assertTrue(c)
 def test_today(self): self.assertFalse(closed_window("2026-12-23",NOW)[1])
 def test_future(self):
  with self.assertRaises(Gate):closed_window("2026-12-24",NOW)
 def test_scope(self):
  for c,a,e in [("2","1111111",hx("2222222")),("1","2222222",hx("1111111")),("2","2222222",None),("3","2222222",hx("2222222"))]:
   with self.assertRaises(Gate):target_guard(c,a,e)
 def test_date(self):
  with self.assertRaises(Gate):posting_rows(lambda *_:{"result":{"postings":[pos(day="2026-12-23T00:00:00Z")],"has_next":False}},"/v3/posting/fbo/list",D,{}, "1")
 def test_loop(self):
  with self.assertRaises(Gate):posting_rows(lambda *_:{"result":{"postings":[pos()],"has_next":True,"cursor":"x"}},"/v3/posting/fbo/list",D,{},"1")
 def test_missing_has_next(self):
  with self.assertRaises(Gate):posting_rows(lambda *_:{"result":{"postings":[pos()]}},"/v3/posting/fbo/list",D,{},"1")
 def test_dedup(self):
  r=posting_rows(lambda *_:{"result":{"postings":[pos(),pos()],"has_next":False}},"/v3/posting/fbo/list",D,{},"1")
  self.assertEqual(list(r.values()),[2])
 def test_drift(self):
  with self.assertRaises(Gate):posting_rows(lambda *_:{"result":{"postings":[pos(),pos(qty=4)],"has_next":False}},"/v3/posting/fbo/list",D,{},"1")
 def test_crossflow(self):
  def f(r,b):return {"result":{"postings":[pos()],"has_next":False}} if "posting/" in r else fake(r,b)
  with self.assertRaises(Gate):collect(f,"1","1111111",hx("1111111"),D,NOW)
 def test_missing_accrual(self):
  with self.assertRaises(Gate):accrual(lambda *_:{"result":{"accruals":[{"id":"1","total_amount":None}]}},D)
 def test_accrual_no_double(self):
  a=accrual(lambda *_:{"result":{"accruals":[{"id":"1","total_amount":{"amount":"100","currency":"RUB"},"item_fees":{"fees":[{"amount":100}]}}]}},D)
  self.assertEqual(a["total"],"100.00")
 def test_accrual_duplicate(self):
  row={"id":"1","total_amount":"10"}
  with self.assertRaises(Gate):accrual(lambda *_:{"result":{"accruals":[row,row]}},D)
 def test_unrecognized_currency(self):
  with self.assertRaises(Gate):money({"amount":"10","currency":"USD"})
if __name__=="__main__":unittest.main()
