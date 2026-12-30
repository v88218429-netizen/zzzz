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

from wb_selected_traffic_archive_probe import extract_closed,closed_digest,CLOSED_DAYS
def closed_fixture():
    d=fixture()
    d["status.json"]=json.dumps({"ok":True,"finishedAt":"2026-12-30T10:00:00Z","shops":{"aa":{"ok":True,"funnel_nm_ids":12,"funnel_missing_closed_day_products":0},"yv":{"ok":False}}})
    d["funnel_sku_day.csv"]="shop,date,nm_id,open_count,cart_count,order_count,order_sum_rub\n"
    d["funnel_sku_day.csv"]+="".join("aa,%s,%s,3,2,%s,100\n"%(day,nm,nm%3) for day in CLOSED_DAYS for nm in range(1001,1013))
    d["funnel_sku_day.csv"]+="yv,2026-12-29,999999,3,1,1,1\n"
    return d

class ClosedProof(unittest.TestCase):
    def test_exact_zero_included_and_sorted(self):
        d=closed_fixture(); v=extract_closed(d.__getitem__,"air_wb")
        self.assertTrue(v["candidate_expected_roster_count"]);self.assertFalse(v["full_roster_claimed"])
        self.assertFalse(v["created_cohort_complete"])
        day=CLOSED_DAYS[0]
        self.assertEqual(v["coverage"][day]["gross_sha256"],closed_digest("aa",day,{nm:nm%3 for nm in range(1001,1013)}))
        self.assertEqual(len(v["coverage"]),7)
        self.assertNotIn("999999",json.dumps(v))
        lines=d["funnel_sku_day.csv"].splitlines()
        d["funnel_sku_day.csv"]="\n".join([lines[0]]+list(reversed(lines[1:])))+"\n"
        self.assertEqual(extract_closed(d.__getitem__,"air_wb"),v)
    def test_missing_is_not_zero(self):
        d=closed_fixture();d["funnel_sku_day.csv"]=d["funnel_sku_day.csv"].replace("aa,2026-12-23,1002,3,2,0,100\n","")
        v=extract_closed(d.__getitem__,"air_wb");self.assertFalse(v["candidate_expected_roster_count"])
        self.assertEqual(v["coverage"]["2026-12-23"]["sku_keys"],11)
        self.assertNotEqual(v["coverage"]["2026-12-23"]["gross_sha256"],extract_closed(closed_fixture().__getitem__,"air_wb")["coverage"]["2026-12-23"]["gross_sha256"])
    def test_absent_health_unknown(self):
        d=closed_fixture();d["status.json"]=fixture()["status.json"]
        v=extract_closed(d.__getitem__,"air_wb");self.assertFalse(v["candidate_expected_roster_count"])
    def test_duplicate_rejected(self):
        d=closed_fixture();d["funnel_sku_day.csv"]+="aa,2026-12-23,1002,3,2,0,100\n"
        with self.assertRaises(ValueError):extract_closed(d.__getitem__,"air_wb")
    def test_small_group_digest_not_emitted(self):
        d=fixture();v=extract_closed(d.__getitem__,"air_wb");self.assertIsNone(v["coverage"]["2026-12-28"]["gross_sha256"])
    def test_no_other_seller(self):
        with self.assertRaises(ValueError):extract_closed(closed_fixture().__getitem__,"hozyayushka_wb")

if __name__=="__main__":unittest.main()
