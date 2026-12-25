import unittest
from ozon_sku_accrual_aggregate_PROPOSAL import aggregate
def m(v):return {"amount":str(v),"currency":"RUB"}
def row(i,c,total,**kw):return {"accrual_id":str(i),"date":"2026-12-23","accrued_category":c,"total_amount":m(total),**kw}
def posting(i,sku,total,gross=None,fee=None,delivery=None,qty=1,extra=None):
    p={"sku":sku,"quantity":qty}
    if gross is not None:p["commission"]={"sale_amount":m(gross),"commission":m(fee)}
    if delivery is not None:p["delivery"]={"total_accrued":m(delivery)}
    products=[p]+([] if extra is None else [extra])
    return row(i,"POSTING",total,unit_number="1-2-"+str(i),posting={"delivery_schema":"FBS","products":products})
def item(i,total,groups):return row(i,"ITEM",total,item_fees={"fees":groups})
def g(sku,typ,value):return {"sku":sku,"quantity":1,"fees":[{"type_id":typ,"accrued":m(value)}]}
class Test(unittest.TestCase):
    def test_signed_residual_and_direct_fee(self):
        rows=[posting(1,"11",45,100,-45,-12),posting(2,"11",-8,delivery=-8),
              item(3,-7,[g("11","1",-4),g("22","2",-3)]),row(4,"NON_ITEM",-10)]
        x=aggregate("2026-12-23",rows,{"11","22"})
        self.assertEqual(x["amounts"]["store_top"],"20.00")
        a=x["sku_rows"][0]
        self.assertEqual((a["posting_top"],a["sale_amount"],a["commission"],a["delivery"],a["posting_residual"],a["item_top"],a["sku_top"]),("37.00","100.00","-45.00","-20.00","2.00","-4.00","33.00"))
        self.assertEqual(a["positive_sale_qty"],1)
        self.assertEqual(x["amounts"]["NON_ITEM_unallocated"],"-10.00")
        self.assertFalse(x["profit_claimed"])
    def test_ambiguous_and_mismatch_preserved_unallocated(self):
        rows=[posting(1,"11",66,100,-20,-14,extra={"sku":"22","quantity":1}),
              item(2,-7,[g("11","1",-6)]),posting(3,"99",23,50,-20,-7)]
        x=aggregate("2026-12-23",rows,{"11","22"})
        self.assertEqual(x["sku_rows"],[])
        self.assertEqual(x["amounts"]["POSTING_unallocated"],"89.00")
        self.assertEqual(x["amounts"]["ITEM_unallocated"],"-7.00")
        self.assertEqual(x["amounts"]["store_top"],"82.00")
    def test_duplicate_and_wrong_day_rejected(self):
        r=posting(1,"11",5,8,-2,-1)
        with self.assertRaisesRegex(ValueError,"ACCRUAL_ID"):aggregate("2026-12-23",[r,r],{"11"})
        with self.assertRaisesRegex(ValueError,"DATE_MISMATCH"):aggregate("2026-12-24",[r],{"11"})
    def test_missing_component_not_fabricated_zero(self):
        x=aggregate("2026-12-23",[posting(1,"11",-5,delivery=-5)],{"11"})
        a=x["sku_rows"][0]
        self.assertIsNone(a["sale_amount"])
        self.assertIsNone(a["commission"])
        self.assertEqual(a["delivery"],"-5.00")
        self.assertEqual(a["positive_sale_qty"],0)
        self.assertFalse(x["retained_buyout_claimed"])
if __name__=="__main__":unittest.main()
