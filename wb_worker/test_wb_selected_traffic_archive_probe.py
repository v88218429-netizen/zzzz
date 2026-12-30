import unittest,json
from wb_selected_traffic_archive_probe import extract
def fixture():
    return {
      "status.json":json.dumps({"ok":False,"finishedAt":"2026-12-30T10:00:00Z","shops":{"aa":{"ok":True},"yv":{"ok":False}}}),
      "campaign_sku_day.csv":"shop,date,advert_id,nm_id,views,clicks,atbs,orders,spend_rub,order_sum_rub\naa,2026-12-28,10,1,7,2,1,1,20,100\nyv,2026-12-28,99,77,5,1,0,0,2,0\n",
      "funnel_sku_day.csv":"shop,date,nm_id,open_count,cart_count,order_count,order_sum_rub\naa,2026-12-28,1,3,2,1,100\naa,2026-12-30,1,2,0,0,0\n",
      "organic_sku_day.csv":"shop,date,nm_id,total_open_count,paid_clicks,organic_clicks,coverage_status\naa,2026-12-28,1,3,2,1,DERIVED_COMPLETE\naa,2026-12-30,1,2,,,UNKNOWN\n"
    }
class Proof(unittest.TestCase):
    def test_selected_no_other_seller(self):
        d=fixture();v=extract(d.__getitem__,"air_wb")
        self.assertEqual(v["coverage"]["2026-12-28"]["ads"]["rows"],1)
        self.assertEqual(v["coverage"]["2026-12-29"]["missing_datasets"],["ads","funnel","organic"])
        self.assertEqual(v["coverage"]["2026-12-30"]["observation"],"CURRENT_PARTIAL")
        self.assertFalse(v["archive_global_ok"]);self.assertFalse(v["full_roster_claimed"])
        self.assertEqual(v["native_writes"],0);self.assertEqual(v["marketplace_calls"],0)
        self.assertNotIn("77",json.dumps(v))
    def test_other_seller_not_verified(self):
        with self.assertRaises(ValueError):extract(fixture().__getitem__,"hozyayushka_wb")
    def test_duplicate(self):
        d=fixture();d["campaign_sku_day.csv"]+="aa,2026-12-28,10,1,7,2,1,1,20,100\n"
        with self.assertRaises(ValueError):extract(d.__getitem__,"air_wb")
    def test_bad_organic(self):
        d=fixture();d["organic_sku_day.csv"]=d["organic_sku_day.csv"].replace("3,2,1,DERIVED","3,2,2,DERIVED")
        with self.assertRaises(ValueError):extract(d.__getitem__,"air_wb")
    def test_stale(self):
        d=fixture();d["status.json"]=d["status.json"].replace("2026-12-30","2026-12-29")
        with self.assertRaises(ValueError):extract(d.__getitem__,"air_wb")
    def test_negative(self):
        d=fixture();d["campaign_sku_day.csv"]=d["campaign_sku_day.csv"].replace(",20,100",",-20,100")
        with self.assertRaises(ValueError):extract(d.__getitem__,"air_wb")
    def test_unapproved(self):
        with self.assertRaises(ValueError):extract(fixture().__getitem__,"sanych_wb")
if __name__=="__main__":unittest.main()
