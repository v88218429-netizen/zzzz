import asyncio
import unittest
from unittest.mock import patch
import campaign_v3_probe as p

def v2(ad=1,nm=10,status=9):
    return {"adverts":[{"id":ad,"status":status,"bid_type":"manual","settings":{"payment_type":"cpm","placements":{"search":True,"recommendations":True}},"nm_settings":[{"nm_id":nm,"bids_kopecks":{"search":100,"recommendations":100}}]}]}
def v3(ad=1,nm=10,status=9,next=""):
    return {"adverts":[{"advertId":ad,"status":status,"bidType":"manual","settings":{"paymentType":"cpm","placements":["combined"]},"nms":[{"nmId":nm,"bids":[{"type":"combined","value":100}]}]}],"next":next}

class CoverageTest(unittest.TestCase):
    def test_exact_common_campaign_sku_status_and_combined_semantics(self):
        old=p.parse_page(v2(),2);new=p.parse_page(v3(),3);s=p.compare(old,new)
        self.assertEqual(s["campaign_overlap"],1)
        self.assertEqual(s["pair_overlap"],1)
        self.assertEqual(s["status_mismatch"],0)
        self.assertEqual(s["placement_mismatch"],0)
        self.assertEqual(s["bid_comparable"],1)
        self.assertEqual(s["bid_mismatch"],0)
    def test_no_missing_or_duplicate_ids_hidden(self):
        old=p.parse_page(v2(),2);new=p.parse_page(v3(2,20),3);s=p.compare(old,new)
        self.assertEqual(s["campaign_missing"],1);self.assertEqual(s["pair_missing"],1)
        bad=v3();bad["adverts"].append(bad["adverts"][0])
        with self.assertRaisesRegex(ValueError,"DUP_OR_STATUS"):p.parse_page(bad,3)
        bad=v3();bad["adverts"][0]["nms"].append(bad["adverts"][0]["nms"][0])
        with self.assertRaisesRegex(ValueError,"DUP_SKU"):p.parse_page(bad,3)
    def test_next_pagination_until_empty(self):
        calls=[]
        async def fake(client,token,host,path,params):
            calls.append(params)
            return v3(1,10,next="page2") if len(calls)==1 else v3(2,20)
        with patch.object(p,"read",fake):
            result,pages=asyncio.run(p.v3_pages(None,"synthetic"))
        self.assertEqual(pages,2);self.assertNotIn("next",calls[0]);self.assertEqual(calls[1]["next"],"page2")
        self.assertEqual(len(result[0]),2)
    def test_repeated_cursor_or_foreign_targeted_rejected(self):
        calls=[]
        async def repeat(client,token,host,path,params):
            calls.append(params);return v3(len(calls),10+len(calls),next="same")
        with patch.object(p,"read",repeat):
            with self.assertRaisesRegex(ValueError,"CURSOR_REPEAT"):asyncio.run(p.v3_pages(None,"synthetic"))
        async def foreign(client,token,host,path,params):
            self.assertEqual(set(params),{"advertIds"});return v3(99,99)
        with patch.object(p,"read",foreign):
            with self.assertRaisesRegex(ValueError,"FOREIGN_TARGETED_ID"):asyncio.run(p.recover(None,"synthetic",p.parse_page(v2(),2),p.parse_page(v3(2,20),3)))
    def test_missing_fields_never_synthesized_as_equal(self):
        old=p.parse_page(v2(),2);raw=v3();raw["adverts"][0].pop("bidType");new=p.parse_page(raw,3)
        self.assertEqual(p.compare(old,new)["bid_type_mismatch"],1)
    def test_sanitized_combined_shape_and_status_timestamp_relation(self):
        old=v2(status=7);new=v3(status=9)
        old["adverts"][0]["bid_type"]="unified"
        old["adverts"][0]["nm_settings"][0]["bids_kopecks"]={"search":100}
        old["adverts"][0]["timestamps"]={"updated":"2026-12-24T11:00:00+03:00"}
        new["adverts"][0].pop("bidType")
        new["adverts"][0]["timestamps"]={"updated":"2026-12-24T11:01:00+03:00"}
        summary=p.shape_summary(p.parse_page(old,2),p.parse_page(new,3))
        self.assertEqual(summary["v3_bid_type_present"],0)
        self.assertEqual(summary["semantic_type_mapping"],{"unified->unified":1})
        self.assertEqual(summary["combined_old_shape"],{"search_equal_rec_missing":1})
        self.assertEqual(summary["status_transitions"],{"7->9:newer":1})
if __name__=="__main__":unittest.main()
