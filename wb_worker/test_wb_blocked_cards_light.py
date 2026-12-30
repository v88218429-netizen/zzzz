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
class ReceiverDeliveryTests(unittest.TestCase):
    def test_same_receipt_busy_only(self):
        r={"cabinet":"AP","checkedAt":"2026-01-01T10:00:00.000Z","http":200,"complete":True,"source":"WB_BANNED_PRODUCTS_BLOCKED","report":[]}
        args=("ap","synthetic-sid",r,"synthetic-key","synthetic-deploy")
        with patch.object(m,"publish",side_effect=[ValueError("WB_BLOCK_BUSY"),ValueError("WB_BLOCK_BUSY"),None]) as pub, patch.object(m.time,"sleep") as sl:
            m.publish_busy_retry(*args)
            self.assertEqual(pub.call_count,3)
            self.assertTrue(all(c.args==args and c.args[2] is r for c in pub.call_args_list))
            self.assertEqual([x.args[0] for x in sl.call_args_list],[2,5])
        for error in (ValueError("RECEIVER_NOT_VERIFIED"),TimeoutError(),ValueError("WB_BLOCK_ACCOUNT_PROOF")):
            with patch.object(m,"publish",side_effect=error) as pub, patch.object(m.time,"sleep") as sl:
                with self.assertRaises(type(error)): m.publish_busy_retry(*args)
                self.assertEqual(pub.call_count,1)
                sl.assert_not_called()
        with patch.object(m,"publish",side_effect=ValueError("WB_BLOCK_BUSY")) as pub, patch.object(m.time,"sleep") as sl:
            with self.assertRaises(ValueError): m.publish_busy_retry(*args)
            self.assertEqual(pub.call_count,3)

    def test_serial_receiver_one_source_per_store(self):
        import contextlib,io,sys
        receipts={a:{"cabinet":a.upper(),"http":200,"complete":True,"report":[{"nmId":123,"title":"PRIVATE_TEST"}]} for a in ("ap","aa","yv")}
        calls=[]; outputs=io.StringIO()
        def source(a,t,skip):
            calls.append(("source",a))
            return ("synthetic-sid",receipts[a])
        def publish(a,sid,r,key,dep):
            self.assertIs(r,receipts[a])
            calls.append(("publish",a))
        with patch.object(m,"source",side_effect=source),patch.object(m,"publish",side_effect=publish),patch.object(sys,"argv",["blocked","--apply"]),contextlib.redirect_stdout(outputs):
            self.assertEqual(m.main(),0)
        self.assertEqual([v for k,v in calls if k=="publish"],["ap","aa","yv"])
        self.assertEqual(sorted(v for k,v in calls if k=="source"),["aa","ap","yv"])
        self.assertNotIn("PRIVATE_TEST",outputs.getvalue())
        self.assertEqual(outputs.getvalue().count("_SOURCE_HTTP_200_COMPLETE_ROWS_1"),3)
        self.assertEqual(outputs.getvalue().count("_VERIFIED_RECEIPT"),3)

    def test_diagnostics_scope(self):
        self.assertEqual(m.source_diagnostic("aa",None),"WB_BLOCKED_AA_SOURCE_DEFERRED_BASE")
        self.assertIn("HTTP_429_UNKNOWN_WB_HTTP_429",m.source_diagnostic("ap",{"http":429,"complete":False,"reason":"WB_HTTP_429"}))
        self.assertNotIn("PRIVATE",m.source_diagnostic("ap",{"http":None,"complete":False,"reason":"PRIVATE VALUE"}))

if __name__=="__main__":unittest.main()
