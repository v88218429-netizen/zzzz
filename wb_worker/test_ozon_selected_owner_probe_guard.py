import datetime as dt,unittest,ast,pathlib
from ozon_selected_owner_probe_guard import require_scope
N=dt.datetime(2026,12,30,14,0,tzinfo=dt.timezone.utc)
E={"GITHUB_REF":"refs/heads/mainggg","GITHUB_EVENT_NAME":"workflow_dispatch","OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT":"no","OZON_LISTING_STOCK_NATIVE_COMMIT":"no"}
class Guard(unittest.TestCase):
    def test_exact(self):self.assertTrue(require_scope("DOM","finance","2026-12-30T13:44:59Z",N,E))
    def test_other(self):self.assertTrue(require_scope("HOZYAYUSHKA","listing_stock","2026-12-30T13:44:59Z",N,E))
    def test_early(self):
        with self.assertRaises(ValueError):require_scope("DOM","finance","2026-12-30T13:55:00Z",N,E)
    def test_stale(self):
        with self.assertRaises(ValueError):require_scope("DOM","finance","2026-12-29T13:00:00Z",N,E)
    def test_commit_disabled(self):
        for k in ("OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT","OZON_LISTING_STOCK_NATIVE_COMMIT"):
            with self.assertRaises(ValueError):require_scope("DOM","finance","2026-12-30T13:40:00Z",N,{**E,k:"yes"})
    def test_scope_and_ref(self):
        with self.assertRaises(ValueError):require_scope("both","finance","2026-12-30T13:40:00Z",N,E)
        with self.assertRaises(ValueError):require_scope("DOM","finance","2026-12-30T13:40:00Z",N,{**E,"GITHUB_REF":"refs/heads/other"})
    def test_time_zone(self):
        with self.assertRaises(ValueError):require_scope("DOM","finance","2026-12-30T13:40:00",N,E)
if __name__=="__main__":unittest.main()
