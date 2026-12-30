import unittest
from decimal import Decimal
from traffic_v4_candidate import normalize_v4
def r(ad=10,nm=20,d="2026-09-05",p="search",c="direct",views=260,clicks=5,spend=165.1,atbs=1,orders=1,revenue=500,pos=24):
    z=dict(advertId=ad,nmId=nm,date=d,placement=p,conversionType=c,currency="RUB",views=views,clicks=clicks,sum=spend,atbs=atbs,orders=orders,shks=orders,sumPrice=revenue,canceled=0)
    if pos is not None:z["avgPos"]=pos
    return z
def norm(rows,ids=(10,)):return normalize_v4({"rows":rows},ids,"2026-09-05","2026-09-05","ap")
class T(unittest.TestCase):
    def test_exact_grain_placement_and_conversion(self):
        x=norm([r(),r(nm=20,p="recommendations",views=100,clicks=10,spend=30,pos=None),r(nm=20,c="multicard",views=0,clicks=0,spend=0,orders=2,revenue=900,pos=None)])
        self.assertEqual(len(x["raw"]),3);self.assertEqual(len(x["zones"]),2)
        self.assertEqual(x["rollup"][0]["paid"]["views"],360)
        self.assertEqual(x["rollup"][0]["paid"]["sum"],Decimal("195.1"))
        self.assertEqual(x["rollup"][0]["attribution"]["orders"],4)
    def test_associated_target_not_fake_paid_zero(self):
        x=norm([r(),r(nm=21,c="associated",views=0,clicks=0,spend=0,orders=2,revenue=1400,pos=None)])
        self.assertIsNone(x["rollup"][1]["paid"]["views"])
        self.assertEqual(x["rollup"][1]["attribution"]["orders"],2)
    def test_empty_rows_unknown(self):
        x=norm([],ids=(10,11));self.assertEqual(x["missing_unconfirmed"],[10,11]);self.assertEqual(x["confirmed_empty"],[]);self.assertFalse(x["campaign_response_complete"])
    def test_missing_campaign_scope(self):
        x=norm([r()],ids=(10,11));self.assertEqual(x["missing_unconfirmed"],[11]);self.assertFalse(x["fact_coverage_complete"])
    def test_duplicate_rejected(self):
        with self.assertRaisesRegex(ValueError,"DUPLICATE_RAW_KEY"):norm([r(),r()])
    def test_wrong_campaign_rejected(self):
        with self.assertRaisesRegex(ValueError,"UNEXPECTED_CAMPAIGN"):norm([r(ad=11)])
    def test_wrong_date_rejected(self):
        with self.assertRaisesRegex(ValueError,"UNEXPECTED_DATE"):norm([r(d="2026-09-06")])
    def test_unknown_placement_rejected(self):
        with self.assertRaisesRegex(ValueError,"UNKNOWN_GRAIN"):norm([r(p="catalog")])
    def test_non_direct_positive_spend_rejected(self):
        with self.assertRaisesRegex(ValueError,"NON_DIRECT_SPEND"):norm([r(c="associated",pos=None)])
    def test_click_anomaly_no_fake_ctr(self):
        x=norm([r(views=1,clicks=2)]);self.assertEqual(x["zones"][0]["quality"],"WB_CLICK_GT_VIEW");self.assertIsNone(x["zones"][0]["ctr"])
    def test_missing_metric_unknown(self):
        z=r();del z["views"];x=norm([z]);self.assertIsNone(x["zones"][0]["views"]);self.assertIsNone(x["rollup"][0]["paid"]["views"])
    def test_no_avg_pos_outside_search(self):
        with self.assertRaisesRegex(ValueError,"AVG_POS_WRONG_GRAIN"):norm([r(p="recommendations")])
    def test_live_singular_recommendation_canonical(self):
        x=norm([r(p="recommendation",pos=None)])
        self.assertEqual(x["raw"][0]["key"][4],"recommendations")
        self.assertEqual(x["zones"][0]["key"][4],"recommendations")
        self.assertEqual(x["rollup"][0]["paid"]["sum"],Decimal("165.1"))
    def test_singular_plural_same_grain_not_double_counted(self):
        with self.assertRaisesRegex(ValueError,"DUPLICATE_RAW_KEY"):
            norm([r(p="recommendation",pos=None),r(p="recommendations",pos=None)])
    def test_singular_wrong_pos_still_rejected(self):
        with self.assertRaisesRegex(ValueError,"AVG_POS_WRONG_GRAIN"):
            norm([r(p="recommendation")])
if __name__=="__main__":unittest.main()

