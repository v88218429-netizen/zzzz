from datetime import date
import csv
import json
from pathlib import Path
import tempfile
import unittest

from sanych_rnp_traffic import rows_for


class TestTraffic(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.today = date(2026, 12, 22)
        self.put("status.json", json.dumps({"finishedAt":"2026-12-22T11:00:00+03:00",
                                            "ok":False,"shops":{"ap":{"ok":True},"aa":{"ok":False}}}))
        self.put("campaign_sku_day.csv",
                 "shop,date,advert_id,nm_id,views,clicks,atbs,orders,spend_rub,order_sum_rub\n"
                 "ap,2026-12-21,10,321,40,4,0,1,1.5,20\n"
                 "ap,2026-12-21,11,321,50,5,0,1,2.1,50\n"
                 "aa,2026-12-21,10,321,999,999,99,199,99,999\n")
        self.put("funnel_sku_day.csv",
                 "shop,date,nm_id,open_count,cart_count,order_count,order_sum_rub\n"
                 "ap,2026-12-21,321,22,10,3,200\n"
                 "ap,2026-12-21,322,25,11,3,300\n"
                 "ap,2026-12-21,323,25,12,3,400\n")
        self.put("organic_sku_day.csv",
                 "shop,date,nm_id,total_open_count,paid_clicks,organic_clicks,coverage_status\n"
                 "ap,2026-12-21,321,22,9,13,DERIVED_COMPLETE\n"
                 "ap,2026-12-21,322,25,0,25,DERIVED_COMPLETE\n"
                 "ap,2026-12-21,323,25,,,ADS_COVERAGE_UNKNOWN\n")

    def put(self, name, content):
        (self.root / name).write_text(content, encoding="utf-8")

    def test_scoped_exact_organic_and_unknown(self):
        rows, _ = rows_for(self.root, self.today)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0][3:9], [90,9,0,2,3.6,70])
        self.assertEqual(rows[0][13], 13)
        self.assertEqual(rows[1][3:9], [0,0,0,0,0,0])
        self.assertEqual(rows[2][3:9], [None]*6)
        self.assertIsNone(rows[2][13])

    def test_wrong_organic_fails_closed(self):
        p = self.root / "organic_sku_day.csv"
        p.write_text(p.read_text().replace(",9,13,", ",9,14,"))
        with self.assertRaisesRegex(ValueError, "organic"):
            rows_for(self.root, self.today)

    def test_duplicate_campaign_fails_closed(self):
        p = self.root / "campaign_sku_day.csv"
        content = p.read_text()
        p.write_text(content + content.splitlines()[1] + "\n")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            rows_for(self.root, self.today)

    def test_stale_source_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "not verified"):
            rows_for(self.root, date(2026, 12, 23))

if __name__ == "__main__":
    unittest.main()
