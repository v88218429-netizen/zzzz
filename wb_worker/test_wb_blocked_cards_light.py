"""Offline contract tests. All records and credentials here are synthetic."""
import base64, json, time, unittest
from unittest.mock import patch
import wb_blocked_cards_light as m
class BlockedTests(unittest.TestCase):
    def item(self,**changes):
        return dict(nmId=123,title="synthetic",vendorCode="demo",brand="demo",reason="Тестовая причина",**{})|changes
    def jwt(self,acc=3):
        data={"sid":"12345678-1234-4abc-8def-123456789abc","exp":int(time.time())+600,"s":4,"acc":acc,"t":False}
        return "x."+base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")+".x"
    def test_complete_and_duplicate(self):
        a=self.item()
        self.assertEqual(m.normalize({"report":[]}),[])
        self.assertEqual(m.normalize({"report":[a,a]}),[a])
        with self.assertRaises(ValueError): m.normalize({"report":[a,self.item(title="different")]})
    def test_fail_closed(self):
        for body in ({}, {"report":None}, {"report":[],"nextPage":1},{"report":[self.item(reason="")]},{"report":[self.item(nmId=True)]}):
            with self.assertRaises(ValueError):m.normalize(body)
    def test_base_cadence(self):
        with patch.object(m.httpx,"Client",side_effect=AssertionError("must not request")):
            sid,receipt=m.source("aa",self.jwt(1),True)
        self.assertEqual(sid,"12345678-1234-4abc-8def-123456789abc")
        self.assertIsNone(receipt)
    def test_hmac_scope(self):
        r={"cabinet":"AA","checkedAt":"2026-01-01T10:00:00.000Z","http":200,"complete":True,"source":"WB_BANNED_PRODUCTS_BLOCKED","report":[self.item()]}
        sid="12345678-1234-4abc-8def-123456789abc"
        p=m.proof("synthetic-secret","aa",sid,r)
        self.assertEqual(len(p),64)
        self.assertEqual(p,m.proof("synthetic-secret","aa",sid,dict(reversed(list(r.items())))))
        self.assertNotEqual(p,m.proof("synthetic-secret","ap",sid,r))
        self.assertNotEqual(p,m.proof("synthetic-secret","aa",sid,{**r,"report":[]}))
if __name__=="__main__":unittest.main()
