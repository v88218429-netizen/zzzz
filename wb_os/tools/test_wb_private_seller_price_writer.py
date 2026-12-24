#!/usr/bin/env python3
"""Synthetic owner-private price writer tests. No API/token/network or real data."""
import unittest
from unittest.mock import patch
import wb_private_seller_price_writer as m
NOW='2026-01-01T10:00:00Z'
def roster(ids=('101','102'),account='AP'):
    return {'account':account,'source_revision':'synthetic','nmIds':list(ids),
      'roster_sha256':m.digest(sorted(ids)),'observed_at_utc':'2026-01-01T09:00:00Z'}
def item(nm=101,sizes=None,price=100):
    return {'nmID':nm,'vendorCode':'test','currency':'RUB','discount':10,'clubDiscount':5,
      'sizes':sizes if sizes is not None else [{'sizeID':1,'techSizeName':'A','price':price,'discountedPrice':90,'clubDiscountedPrice':85.5}]}
def stage(goods=None):return m.normalize_goods(goods if goods is not None else [item(),item(102)],'AP',roster(),NOW)
class TestPrice(unittest.TestCase):
    def test_owner_only_acl(self):
        self.assertTrue(m.owner_private({'shared':False,'permissions':[{'type':'user','role':'owner'}]}))
        for bad in [{'shared':True,'permissions':[{'type':'anyone','role':'writer'},{'type':'user','role':'owner'}]},
                    {'shared':False,'driveId':'test','permissions':[{'type':'user','role':'owner'}]},
                    {'shared':False,'permissions':[]}]:self.assertFalse(m.owner_private(bad))
    def test_exact_roster_digest_account_freshness(self):
        self.assertEqual(m.roster_keys(roster(),'AP',NOW),{'101','102'})
        for bad in [{**roster(),'account':'AA'},{**roster(),'roster_sha256':'invalid'},{**roster(),'observed_at_utc':'2025-12-30T09:00:00Z'}]:
            with self.assertRaises(ValueError):m.roster_keys(bad,'AP',NOW)
    def test_all_sizes_not_first_only(self):
        a=item(sizes=[{'sizeID':1,'techSizeName':'A','price':100,'discountedPrice':90},
          {'sizeID':2,'techSizeName':'B','price':200,'discountedPrice':180}])
        s=stage([a,item(102)]);self.assertEqual(len(s['rows']),3)
        self.assertEqual(sorted(r[9] for r in s['rows']),[100,100,200])
        self.assertEqual(s['received_nmIds'],2)
    def test_multi_size_missing_id_refused(self):
        a=item(sizes=[{'techSizeName':'A','price':100,'discountedPrice':90},
          {'techSizeName':'B','price':200,'discountedPrice':180}])
        with self.assertRaisesRegex(ValueError,'MULTI_SIZE_ID'):stage([a,item(102)])
    def test_missing_extra_duplicate_roster_refused(self):
        for goods in [[item()],[item(),item(102),item(103)],[item(),item()]]:
            with self.assertRaises(ValueError):stage(goods)
    def test_missing_discounted_price_not_reconstructed(self):
        a=item(sizes=[{'sizeID':1,'price':100}])
        with self.assertRaisesRegex(ValueError,'PRICE_FIELD_MISSING'):stage([a,item(102)])
    def test_optional_club_missing_not_zero(self):
        a=item(sizes=[{'sizeID':1,'price':100,'discountedPrice':90}])
        s=stage([a,item(102)]);r=next(r for r in s['rows'] if r[4]=='101')
        self.assertEqual(r[14],'');self.assertEqual(r[15],'NOT_PROVIDED')
    def test_incremental_changed_only_and_manifest_current(self):
        s=stage();p=m.plan(s,s['rows'],500)
        self.assertEqual(len(p['changes']),0);self.assertEqual(p['manifest'][15],2)
        new=m.normalize_goods([item(price=110),item(102)],'AP',roster(),'2026-01-01T10:05:00Z')
        p=m.plan(new,s['rows'],500);self.assertEqual(len(p['changes']),1)
        self.assertEqual(p['manifest'][14],1);self.assertEqual(p['manifest'][15],1)
        unchanged=next(r for r in p['expected'].values() if r[4]=='102')
        self.assertEqual(unchanged[0],NOW);self.assertEqual(p['manifest'][3],'2026-01-01T10:05:00Z')
    def test_capacity_retired_and_tampered_source_refused(self):
        s=stage()
        with self.assertRaisesRegex(ValueError,'NO_SAFE_CAPACITY'):m.plan(s,[],2)
        old=[list(r) for r in s['rows']];old[0][9]=999
        with self.assertRaisesRegex(ValueError,'CURRENT_SOURCE_INVALID'):m.plan(s,old,500)
        smaller=m.normalize_goods([item()],'AP',roster(('101',)),NOW)
        with self.assertRaisesRegex(ValueError,'RETIRED_KEYS'):m.plan(smaller,s['rows'],500)
    def test_private_preflight_and_roster_before_wb_call(self):
        with patch.object(m,'google_token',return_value='synthetic'),patch.object(m,'read_destination',side_effect=ValueError('PRIVATE_DEST_ACL_REFUSED')),patch.object(m,'fetch_goods') as fetch:
            with self.assertRaisesRegex(ValueError,'ACL_REFUSED'):m.execute('AP','synthetic',roster())
            fetch.assert_not_called()
        with patch.object(m,'google_token',return_value='synthetic'),patch.object(m,'read_destination',return_value={}),patch.object(m,'utcnow',return_value=NOW),patch.object(m,'fetch_goods') as fetch:
            with self.assertRaisesRegex(ValueError,'ROSTER_SCOPE_INVALID'):m.execute('AP','synthetic',roster(account='AA'))
            fetch.assert_not_called()
if __name__=='__main__':unittest.main()
