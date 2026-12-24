import unittest
import wb_mature_cohort_probe as c
def item(nm,order,buy,cancel):
    return {"product":{"nmId":nm},"statistic":{"selected":{"period":{"start":c.START,"end":c.END},"orderCount":order,"buyoutCount":buy,"cancelCount":cancel}}}
def payload(*items):return {"data":{"currency":"RUB","products":list(items)}}
class TestCohort(unittest.TestCase):
    def test_exact_original_order_dates_and_weighted_rate(self):
        s,p=c.parse(payload(item(1,10,7,2),item(2,20,10,10)),{1,2})
        self.assertEqual(p["orders"],30);self.assertEqual(p["buyouts"],17);self.assertEqual(p["unresolved"],1)
        self.assertAlmostEqual(p["buyout_rate"],17/30);self.assertEqual(s["skus_with_unresolved"],1);self.assertTrue(s["source_complete"])
        self.assertNotIn("orders",s);self.assertNotIn("buyout_rate",s)
    def test_missing_and_zero_distinct(self):
        s,p=c.parse(payload(item(1,0,0,0),item(2,1,None,0)),{1,2,3})
        self.assertFalse(s["source_complete"]);self.assertEqual(s["missing_skus"],1);self.assertEqual(s["missing_fields_skus"],1)
        self.assertEqual(p["rows"],{1:(0,0,0,0)});self.assertIsNone(p["buyout_rate"])
    def test_wrong_date_foreign_duplicate_or_negative_balance(self):
        bad=item(1,1,1,0);bad["statistic"]["selected"]["period"]["end"]="2026-12-10"
        for x in (payload(bad),payload(item(2,1,1,0)),payload(item(1,1,1,0),item(1,1,1,0)),payload(item(1,1,1,1))):
            with self.assertRaises(ValueError):c.parse(x,{1})
