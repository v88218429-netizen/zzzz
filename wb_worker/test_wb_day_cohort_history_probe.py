import unittest
import wb_day_cohort_history_probe as c
def item(nm,history):return {"product":{"nmId":nm},"history":history,"currency":"RUB"}
class DayTest(unittest.TestCase):
    def test_exact_scope_cancel_missing_not_zero(self):
        p=[item(1,[{"date":c.START,"orderCount":3,"buyoutCount":2},{"date":c.END,"orderCount":2,"buyoutCount":1,"cancelCount":1}])]
        s=c.parse(p,{1,2});self.assertEqual(s["expected_sku_days"],14)
        self.assertEqual(s["valid_order_buyout_rows"],2);self.assertEqual(s["cancel_count_present_rows"],1)
        self.assertEqual(s["cancel_count_missing_rows"],1);self.assertFalse(s["daily_cancel_coverage_complete"])
    def test_foreign_duplicate_wrong_date_balance(self):
        h={"date":c.START,"orderCount":2,"buyoutCount":1,"cancelCount":1}
        for p in ([item(2,[h])],[item(1,[h,h])],[item(1,[dict(h,date="2026-12-10")])],[item(1,[dict(h,cancelCount=2)])]):
            with self.assertRaises(ValueError):c.parse(p,{1})
    def test_sample(self):
        s=c.sample(set(range(1,105)));self.assertEqual(len(s),20);self.assertEqual(len(set(s)),20);self.assertEqual(s[0],1);self.assertEqual(s[-1],104)
