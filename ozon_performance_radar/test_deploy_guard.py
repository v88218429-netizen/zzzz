import unittest
from deploy_guard import relevant, WORKER, BEGIN, END

def worker(body, extra=""):
    return extra + "\n" + BEGIN + "\n" + body + "\n" + END

class DeployGuardTest(unittest.TestCase):
    def test_unrelated_WB_worker_change(self):
        self.assertFalse(relevant([WORKER], worker("same", "wb_old"), worker("same", "wb_new"), "WB fix"))
    def test_performance_code_change(self):
        self.assertTrue(relevant([WORKER], worker("old"), worker("new"), "worker patch"))
    def test_route_change(self):
        self.assertTrue(relevant([WORKER], worker("same", "return ozPerfLightPublish_(body, old);"),
                                  worker("same", "return ozPerfLightPublish_(body, new);"), "route"))
    def test_client_or_patch_change(self):
        self.assertTrue(relevant(["ozon_performance_radar/worker.py"], "", "", "client"))
        self.assertTrue(relevant(["sellmonitor_github_worker/patch_ozon_sku_stats.py"], "", "", "patch"))
    def test_order_only_and_test_only_changes(self):
        self.assertFalse(relevant([".github/workflows/ozon-summary-orders-sync.yml"], "", "", "orders"))
        self.assertFalse(relevant(["ozon_performance_radar/test_light_ads.cjs"], "", "", "test"))
    def test_explicit_marker(self):
        self.assertTrue(relevant([WORKER], worker("same"), worker("same"), "[ozon-performance] verify"))
    def test_malformed_section_fails_closed(self):
        with self.assertRaises(ValueError):
            relevant([WORKER], worker("same"), BEGIN + "broken", "bad")

if __name__ == "__main__":
    unittest.main()
