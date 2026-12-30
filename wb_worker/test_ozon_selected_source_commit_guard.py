import unittest,datetime as dt
from ozon_selected_source_commit_guard import scope,cooldown,plan_guard
BASE={"GITHUB_EVENT_NAME":"workflow_dispatch","GITHUB_REF":"refs/heads/mainggg","OZON_FINANCE_SELECTED_SOURCE_COMMIT":"yes","OZON_SELECTED_COMMIT_STORE":"DOM","OZON_SELECTED_COMMIT_PROBE_RUN":"52762314385","OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT":"yes","OZON_SKU_ACCRUAL_TWO_DAY_READONLY":"yes","OZON_FINANCE_LATEST_READONLY_PROBE":"no","OZON_LISTING_STOCK_NATIVE_COMMIT":"no","OZON_SELECTED_SOURCE_OBSERVED_AT":"2026-12-30T13:43:39.8368247Z"}
class Guard(unittest.TestCase):
    def test_dom(self):self.assertEqual(scope(BASE,"DOM")[0],3)
    def test_hz(self):self.assertEqual(scope({**BASE,"OZON_SELECTED_COMMIT_STORE":"HOZYAYUSHKA","OZON_SELECTED_COMMIT_PROBE_RUN":"52762322594","OZON_SELECTED_SOURCE_OBSERVED_AT":"2026-12-30T13:43:53.8240488Z"},"HOZYAYUSHKA")[0],0)
    def test_no_broad_push(self):
        for k,v in [("GITHUB_EVENT_NAME","push"),("GITHUB_EVENT_NAME","schedule"),("OZON_SELECTED_COMMIT_STORE","both"),("OZON_SELECTED_COMMIT_PROBE_RUN","other"),("OZON_LISTING_STOCK_NATIVE_COMMIT","yes"),("OZON_FINANCE_LATEST_READONLY_PROBE","yes"),("OZON_SELECTED_SOURCE_OBSERVED_AT","2026-12-30T12:00:00Z")]:
            with self.assertRaises(ValueError):scope({**BASE,k:v},"DOM")
    def test_cooldown(self):
        _,obs=scope(BASE,"DOM")
        with self.assertRaises(ValueError):cooldown(obs,dt.datetime(2026,12,30,13,50,tzinfo=dt.timezone.utc))
        cooldown(obs,dt.datetime(2026,12,30,14,0,tzinfo=dt.timezone.utc))
    def test_exact_plan(self):
        p={"ok":True,"probe":True,"native_writes":0,"latest_by_date":True,"idempotent":False,"planned_only":True,"new_tabs":3}
        self.assertEqual(plan_guard(p,3),"PLANNED")
        with self.assertRaises(ValueError):plan_guard(p,0)
        with self.assertRaises(ValueError):plan_guard({**p,"latest_by_date":False},3)
        with self.assertRaises(ValueError):plan_guard({**p,"native_writes":1},3)
    def test_idempotent(self):
        p={"ok":True,"probe":True,"native_writes":0,"latest_by_date":True,"idempotent":True,"readback":True,"existing_readback_verified":True}
        self.assertEqual(plan_guard(p,3),"ALREADY_VERIFIED")
        with self.assertRaises(ValueError):plan_guard({**p,"existing_readback_verified":False},3)
if __name__=="__main__":unittest.main()

class PublicLogPrivacyTests(unittest.TestCase):
    def test_public_day_receipt_contains_no_money_raw_rows_or_private_identifiers(self):
        import json
        from ozon_selected_source_commit_guard import public_day_receipt
        report={"date":"2026-01-01","source_rows":{"source_rows":3},"sku_rows":[{"sku":"SYNTHETIC_PRIVATE_SKU","amount":"123456789.99"}],"amounts":{"store_top":"987654321.99","POSTING_attributed":"123456789.99"}}
        result=public_day_receipt("HOZYAYUSHKA",report)
        self.assertEqual(set(result),{"store","date","source_rows","sku_rows","component_reconciled","monetary_values_logged","source_readback","profit_claimed","retained_buyout_claimed"})
        encoded=json.dumps(result)
        for forbidden in ("987654321","123456789","SYNTHETIC_PRIVATE_SKU","store_top","POSTING_attributed"):
            self.assertNotIn(forbidden,encoded)
        self.assertTrue(result["component_reconciled"])
        self.assertFalse(result["monetary_values_logged"])
