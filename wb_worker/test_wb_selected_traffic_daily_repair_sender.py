import unittest,json
from wb_selected_traffic_daily_repair_sender import prepare
from wb_closed_traffic_archive_probe import SCHEMAS
def fixture():
    f={"status.json":json.dumps({"ok":True,"finishedAt":"2026-12-30T13:10:04+03:00","shops":{"aa":{"ok":True},"yv":{"ok":True}}})}
    for _,(name,headers) in SCHEMAS.items():
        rows=[",".join(headers)]
        for d in ("2026-12-28","2026-12-29","2026-12-30"):
            for shop in ("aa","yv"):
                v={k:"" for k in headers}
                v.update(shop=shop,date=d,nm_id="2",advert_id="1",views="100",clicks="5",atbs="1",orders="1",spend_rub="20",order_sum_rub="100",open_count="8",cart_count="2",order_count="1",total_open_count="8",paid_clicks="5",organic_clicks="3",coverage_status="DERIVED_COMPLETE")
                rows.append(",".join(v[k] for k in headers))
        f[name]="\n".join(rows)+"\n"
    return f
class Sender(unittest.TestCase):
    def test_selected(self):
        p=prepare(fixture().__getitem__,"air_wb","a"*64,"PLAN_ONLY")
        self.assertEqual(p["store_alias"],"aa")
        self.assertTrue(all(r[0]=="aa" for rows in p["datasets"].values() for r in rows))
        self.assertEqual(p["sync_status"]["shops"],{"aa":{"ok":True}})
    def test_apply_exact(self):
        f=fixture();p=prepare(f.__getitem__,"air_wb","a"*64,"PLAN_ONLY")
        ap=prepare(f.__getitem__,"air_wb","a"*64,"APPLY_SCOPED","b"*64,p["source_digest"])
        self.assertEqual(ap["expected_plan"],"b"*64)
        with self.assertRaises(ValueError):prepare(f.__getitem__,"air_wb","a"*64,"APPLY_SCOPED","b"*64,"c"*64)
    def test_wrong_scope_and_missing_plan(self):
        f=fixture()
        with self.assertRaises(ValueError):prepare(f.__getitem__,"both","a"*64,"PLAN_ONLY")
        with self.assertRaises(ValueError):prepare(f.__getitem__,"air_wb","a"*64,"APPLY_SCOPED")
if __name__=="__main__":unittest.main()
