import unittest,datetime as dt
from ozon_recurring_source_guard import recurring_scope
E={"GITHUB_EVENT_NAME":"schedule","GITHUB_REF":"refs/heads/mainggg","GITHUB_RUN_ATTEMPT":"1","OZON_FINANCE_RECURRING_SOURCE_ONLY":"yes","OZON_SELECTED_COMMIT_STORE":"HOZYAYUSHKA","OZON_RECURRING_CANARY_RUN":"52765016793","OZON_RECURRING_CANARY_DIGEST":"e622ab257e85135c51e48d6c367175a51a225911dfdfe003da8a06bf7bd629b4","OZON_RECURRING_CRON":"0 */3 * * *","OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT":"yes","OZON_SKU_ACCRUAL_TWO_DAY_READONLY":"yes","OZON_LISTING_STOCK_NATIVE_COMMIT":"no","OZON_FINANCE_LATEST_READONLY_PROBE":"no"}
N=dt.datetime(2026,12,30,15,5,tzinfo=dt.timezone.utc)
class Recurring(unittest.TestCase):
    def test_hz_proven_existing_tabs_only(self):self.assertEqual(recurring_scope(E,"HOZYAYUSHKA",N),0)
    def test_dom_unproven(self):
        with self.assertRaises(ValueError):recurring_scope(E,"DOM",N)
    def test_no_rerun_or_manual(self):
        for k,v in [("GITHUB_RUN_ATTEMPT","2"),("GITHUB_EVENT_NAME","workflow_dispatch"),("OZON_RECURRING_CANARY_DIGEST","wrong"),("OZON_LISTING_STOCK_NATIVE_COMMIT","yes"),("OZON_FINANCE_LATEST_READONLY_PROBE","yes")]:
            with self.assertRaises(ValueError):recurring_scope({**E,k:v},"HOZYAYUSHKA",N)
    def test_delayed_slot(self):
        with self.assertRaises(ValueError):recurring_scope(E,"HOZYAYUSHKA",dt.datetime(2026,12,30,17,45,tzinfo=dt.timezone.utc))
if __name__=="__main__":unittest.main()
