import unittest
from copy import deepcopy
import campaign_state_v3_candidate as c
import campaign_v3_probe as p

OLD="2026-12-24T11:00:00Z"
NEW="2026-12-24T11:10:00Z"
def campaign(status=9,unified=False,version=2,stamp=OLD):
    placements=frozenset(("search","recommendations") if unified else ("search",))
    return dict(name="Synthetic",status=status,payment="cpm",currency="RUB",bid_type=("unified" if unified else "manual") if version==2 else None,
                updated=stamp,placements=placements,placements_raw=("combined",) if unified and version==3 else tuple(sorted(placements)))
def listing(status=9):
    return {101:{"status":status,"type":9}}
class CandidateTest(unittest.TestCase):
    def make(self,old=None,new=None,count=None,price=None):
        return c.build("ap",old or ({101:campaign()},{(101,1):{"search":100,"recommendations":0}}),
                       new if new is not None else ({101:campaign(version=3)},{(101,1):{"search":100}}),
                       count if count is not None else listing(),price if price is not None else {1})
    def test_manual_disabled_blank(self):
        rows,keep,reasons,notes=self.make()
        self.assertFalse(any(reasons.values()));self.assertFalse(keep)
        pair=next(r for r in rows if r["nm_id"]==1);self.assertEqual(pair["search_bid"],100)
        self.assertIsNone(pair["recommendation_bid"]);self.assertEqual(notes["inactive_v2_bid_not_synthesized"],1)
    def test_combined(self):
        rows,keep,reasons,_=self.make(old=({101:campaign(unified=True)},{(101,1):{"search":100,"recommendations":100}}),
                                     new=({101:campaign(unified=True,version=3)},{(101,1):{"combined":100}}))
        self.assertFalse(any(reasons.values()));self.assertFalse(keep)
        pair=next(r for r in rows if r["nm_id"]==1)
        self.assertEqual(pair["combined_bid"],100);self.assertIsNone(pair["search_bid"]);self.assertIsNone(pair["recommendation_bid"])
    def test_missing_historical(self):
        _,keep,reasons,_=self.make(old=({101:campaign(status=7)},{(101,1):{"search":100}}),new=({},{}),count=listing(7))
        self.assertFalse(any(reasons.values()));self.assertEqual(len(keep),2)
        self.assertTrue(all(r["quality"]==c.ARCHIVE_QUALITY for r in keep))
    def test_missing_active(self):
        _,keep,reasons,_=self.make(new=({},{}));self.assertEqual(reasons["active_campaign_missing_v3"],1);self.assertEqual(len(keep),2)
    def test_stale_status(self):
        old=({101:campaign(status=7,stamp=NEW)},{(101,1):{"search":100}})
        new=({101:campaign(status=11,version=3,stamp=OLD)},{(101,1):{"search":100}})
        rows,keep,reasons,_=self.make(old,new,listing(7))
        self.assertFalse(rows);self.assertEqual(reasons["stale_v3_status_retained"],1)
        self.assertTrue(all(r["status"]==7 and r["quality"]==c.STALE_QUALITY for r in keep))
    def test_newer_status(self):
        old=({101:campaign(status=7)},{(101,1):{"search":100}})
        new=({101:campaign(status=11,version=3,stamp=NEW)},{(101,1):{"search":100}})
        rows,keep,reasons,_=self.make(old,new,listing(11))
        self.assertFalse(any(reasons.values()));self.assertFalse(keep);self.assertTrue(all(r["status"]==11 for r in rows))
    def test_foreign_active(self):
        _,_,reasons,_=self.make(price={2});self.assertEqual(reasons["active_sku_not_own_catalog"],1)
    def test_listing_unconfirmed(self):
        rows,keep,reasons,_=self.make(count={101:{"status":9,"type":9},102:{"status":11,"type":8}})
        self.assertEqual(reasons["active_listing_no_version"],1)
    def test_readback(self):
        rows,keep,_,_=self.make();rows+=keep
        self.assertTrue(c.validate_private_readback(rows,deepcopy(rows)))
        for alter in (rows[:-1],rows+rows[:1],[dict(r,source=c.V2_SOURCE) for r in rows]):
            with self.assertRaises(ValueError):c.validate_private_readback(rows,alter)
        changed=deepcopy(rows);changed[0]["name"]="other"
        with self.assertRaises(ValueError):c.validate_private_readback(rows,changed)
    def test_parse_count_dupe(self):
        x={"adverts":[{"status":9,"type":9,"advert_list":[{"advertId":101}]}]}
        self.assertEqual(c.parse_count(x)[101]["status"],9)
        x["adverts"]*=2
        with self.assertRaises(ValueError):c.parse_count(x)
