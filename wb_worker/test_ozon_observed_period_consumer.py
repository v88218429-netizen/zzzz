import unittest
from decimal import Decimal as D
from ozon_observed_period_consumer import *
ST="2026-12-30T12:06:00Z"
def dr(d,metrics,status="COMPLETE",mode="D"):
    return [mode,d,d,1,1,1,*metrics,None,None,None,status,"Ozon Performance campaign daily",ST]
def sr(d,ca,sku,metrics,status="OBSERVED_CPC"):
    return [d,ca,sku,"scope",*metrics,None,None,None,status,"Ozon Performance products/sku",ST]
class Period(unittest.TestCase):
    def test_weighted_and_current(self):
        # Synthetic rows exercise weighted ratio, not live cabinet values.
        rows=[dr("2026-12-28",[100,5,50,1,100,2]),dr("2026-12-29",[1000,10,20,1,200,3]),dr("2026-12-30",[200,20,30,1,300,4],"CURRENT_OBSERVED_PARTIAL")]
        r=observed_store(STORE_HEADER,rows,"2026-12-28","2027-01-03","2026-12-30")
        self.assertEqual((r["spend"],r["clicks"],r["views"]),(D(100),D(35),D(1300)))
        self.assertEqual(r["ctr"],D(35)/D(1300));self.assertEqual(r["cpc"],D(100)/D(35))
        self.assertEqual(r["coverage"],"OBSERVED_PARTIAL")
    def test_proven_dom_totals_arithmetic(self):
        # Previously read native observed sums; not invented per-day evidence.
        self.assertEqual(D("14946.24")+D("2076.66"),D("17022.90"))
        self.assertEqual((D("17022.90")/D(1003)).quantize(D("0.000001")),D("16.971984"))
        self.assertEqual((D(1003)/D(32949)*100).quantize(D("0.000001")),D("3.044098"))
    def test_unknown_not_zero(self):
        r=observed_store(STORE_HEADER,[dr("2026-12-28",[100,5,None,1,100,2])],"2026-12-28","2026-12-29","2026-12-30")
        self.assertIsNone(r["spend"]);self.assertIsNone(r["cpc"]);self.assertEqual(r["coverage"],"OBSERVED_PARTIAL")
    def test_old_aggregate_ignored(self):
        rows=[dr("2026-12-28",[100,5,50,1,100,2]),dr("2026-12-28",[10000,500,5000,100,10000,20],mode="W")]
        r=observed_store(STORE_HEADER,rows,"2026-12-28","2026-12-28","2026-12-30")
        self.assertEqual(r["spend"],D(50));self.assertEqual(r["coverage"],"SOURCE_COMPLETE_CLOSED_NOT_CAMPAIGN_ROSTER")
    def test_duplicate_day(self):
        row=dr("2026-12-28",[100,5,50,1,100,2])
        with self.assertRaises(ValueError):observed_store(STORE_HEADER,[row,row],"2026-12-28","2026-12-29","2026-12-30")
    def test_sku_cpc_only(self):
        rows=[sr("2026-12-28","1","42",[100,5,50,1,100,2]),sr("2026-12-28","2","42",[200,20,20,1,200,4]),sr("2026-12-29","3","42",[1000,500,1000,1,100,2],"NOT_RETURNED_IN_LATEST_EXPORT")]
        r=observed_sku(SKU_HEADER,rows,"2026-12-28","2026-12-30","2026-12-30")["42"]
        self.assertEqual(r["spend"],D(70));self.assertEqual(r["coverage"],"OBSERVED_CPC_ONLY_NOT_FULL_ADS")
        self.assertEqual(r["observed_days"],["2026-12-28"])
    def test_sku_current_owner_status(self):
        rows=[sr("2026-12-30","1","42",[100,5,50,1,100,2],"OBSERVED_CPC_CURRENT")]
        self.assertEqual(observed_sku(SKU_HEADER,rows,"2026-12-28","2026-12-30","2026-12-30")["42"]["spend"],D(50))
    def test_compact_formula_scope(self):
        x=compact_store_four_formula(500,"2026-12-28","2026-12-30")
        self.assertIn("A2:R500",x);self.assertIn("COUNTUNIQUE",x);self.assertIn("COUNT(spend_values)=row_count",x)
        self.assertNotIn("MAP(",x);self.assertNotIn("A:R",x)
        with self.assertRaises(ValueError):compact_store_four_formula(999999,"2026-12-28","2026-12-30")
    def test_sku_duplicate(self):
        row=sr("2026-12-28","1","42",[100,5,50,1,100,2])
        with self.assertRaises(ValueError):observed_sku(SKU_HEADER,[row,row],"2026-12-28","2026-12-30","2026-12-30")
if __name__=="__main__":unittest.main()
