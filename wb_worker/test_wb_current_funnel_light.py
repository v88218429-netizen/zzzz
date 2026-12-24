import unittest
from datetime import datetime
import wb_current_funnel_light as m

NOW=datetime.fromisoformat("2026-12-24T11:00:00+03:00")
OBS="2026-12-24T10:59:00+03:00"
def view(*rows): return [["title"],[],[],m.HEADER]+list(rows)
def source(rows=None):
    return {"day":"2026-12-24","observed":OBS,"catalog":{100,101,102},"rows":rows or {100:[2,350,10,3],101:[1,150,6,2]}}
def row(day,name,n="",status="",vals=None):
    return [day,n,name,*(vals or [""]*4),*([""]*4),18,23470,2,3986,1276,"","",status]

class Tests(unittest.TestCase):
    def test_exact_today_only(self):
        raw=[{"product":{"nmId":100},"history":[{"date":"2026-12-23","orderCount":42},
            {"date":"2026-12-24","orderCount":0,"orderSum":0,"openCount":2,"cartCount":0}]},
             {"product":{"nmId":101},"history":[{"date":"2026-12-24","orderCount":2}]}]
        self.assertEqual(m.extract(raw,{100,101},"2026-12-24"),{100:[0,0.0,2,0]})
    def test_exact_period_and_incomplete(self):
        def item(n, start="2026-12-24", count=2):
            return {"product":{"nmId":n},"statistic":{"selected":{"period":{"start":start,"end":"2026-12-24"},"orderCount":count,"orderSum":100,"openCount":10,"cartCount":4}}}
        p={"data":{"currency":"RUB","products":[item(100),item(101,count=None)]}}
        self.assertEqual(m.extract_period(p,"2026-12-24"),({100:[2,100.0,10,4]},{100,101},{100:["",""],101:["",""]}))
        p["data"]["products"]=[item(100,start="2026-12-23")]
        with self.assertRaises(ValueError): m.extract_period(p,"2026-12-24")
    def test_foreign_rejected(self):
        with self.assertRaises(ValueError): m.extract([{"product":{"nmId":999}}],{100},"2026-12-24")
    def test_current_only_preserves_sm_and_history(self):
        v=view(row("23.12.2026","ВСЕ",status="historical",vals=[99,99,99,99]),
               row("24.12.2026","Весь магазин",status="SM 08:56"),
               row("24.12.2026","SKU",100,status="SM distinct"))
        plan,matched,seen,requested=m.build_plan(v,{100:"SKU",101:"another"},source(),NOW)
        by={x["range"].split("!")[-1]:x["values"][0] for x in plan}
        self.assertEqual(by["D6:G6"],[3,500,16,5])
        self.assertEqual(by["D7:G7"],[2,350,10,3])
        self.assertEqual(by["A8:G8"],["2026-12-24",101,"another",1,150,6,2])
        self.assertTrue(by["S6"][0].startswith("SM 08:56"))
        self.assertFalse(any("5" in k for k in by))
        self.assertEqual((matched,seen,requested),(2,2,3))
    def test_existing_unversioned_wb_blocked(self):
        with self.assertRaises(ValueError):
            m.build_plan(view(row("24.12.2026","Весь магазин",vals=[9,2,4,0])),
                         {100:"SKU"},source(),NOW)
    def test_existing_known_earlier_wb_can_refresh(self):
        plan,*_=m.build_plan(view(row("24.12.2026","Весь магазин",status="ВБ API 07:01 МСК",vals=[9,2,4,0])),
                             {100:"SKU"},source(),NOW)
        self.assertEqual(plan[0]["values"],[[3,500,16,5]])
    def test_newer_wb_blocked(self):
        with self.assertRaises(ValueError):
            m.build_plan(view(row("24.12.2026","Весь магазин",status="WB API 12:00 МСК",vals=[9,2,4,0])),
                         {100:"SKU"},source(),NOW)
    def test_scope_and_cross_scope(self):
        self.assertEqual(m.route_gate({1,2,3},{1,2,3},[{10,20}]),{1,2,3})
        with self.assertRaises(ValueError): m.route_gate({1,2,3},{4,5,6},[])
        with self.assertRaises(ValueError): m.route_gate({1,2,3},{1,2,3},[{1}])
    def test_bridge_stack_returns_only_allowlisted_code(self):
        self.assertEqual(m.bridge_code('Error: WB_CURRENT_ACCOUNT_SCOPE\n at private path 123'), 'WB_CURRENT_ACCOUNT_SCOPE')
        self.assertEqual(m.bridge_code('Error: WB_CURRENT_PRIVATE_UNLISTED\n private data'), 'BRIDGE_REJECTED')
    def test_bad_header_blocked(self):
        with self.assertRaises(ValueError): m.build_plan([[]]*4,{100:"SKU"},source(),NOW)
    def test_stale_blocked(self):
        with self.assertRaises(ValueError):
            m.build_plan(view(),{100:"SKU"},source(),datetime.fromisoformat("2026-12-24T12:00:00+03:00"))
class RetryTests(unittest.IsolatedAsyncioTestCase):
    async def test_transport_bound_and_independent_retry(self):
        import httpx
        from unittest.mock import AsyncMock,patch
        client=AsyncMock()
        req=httpx.Request("GET","https://example.invalid")
        client.request.side_effect=[httpx.ConnectTimeout("test"),httpx.Response(503,request=req),httpx.Response(200,json={"ok":True},request=req)]
        with patch.object(m.asyncio,"sleep",AsyncMock()):
            self.assertEqual(await m.read_json(client,"synthetic","GET","https://example.invalid"),{"ok":True})
        self.assertEqual(client.request.await_count,3)
    async def test_429_wait_beyond_bound_does_not_spam(self):
        import httpx
        from unittest.mock import AsyncMock,patch
        client=AsyncMock()
        req=httpx.Request("GET","https://example.invalid")
        client.request.return_value=httpx.Response(429,headers={"Retry-After":"60"},request=req)
        with patch.object(m.asyncio,"sleep",AsyncMock()):
            with self.assertRaises(httpx.HTTPStatusError):
                await m.read_json(client,"synthetic","GET","https://example.invalid")
        self.assertEqual(client.request.await_count,1)
class LeaseRetryTests(unittest.TestCase):
    def fresh_source(self):
        stamp=datetime.now(m.MOS)
        return {"day":stamp.date().isoformat(),"observed":stamp.isoformat()}
    def test_only_prewrite_busy_retried(self):
        from unittest.mock import patch
        with patch.object(m,"bridge",side_effect=[ValueError("WB_CURRENT_BUSY"),ValueError("WB_CURRENT_BUSY"),{"ok":True}]) as b, patch.object(m.time,"sleep") as sleep:
            self.assertEqual(m.bridge_retry("aa",self.fresh_source(),False),{"ok":True})
            self.assertEqual(b.call_count,3)
            self.assertEqual([x.args[0] for x in sleep.call_args_list],[10,20])
    def test_uncertain_write_or_schema_not_retried(self):
        from unittest.mock import patch
        for err in (ValueError("WB_CURRENT_READBACK_CELL"),ValueError("WB_CURRENT_VIEW_HEADER"),TimeoutError()):
            with patch.object(m,"bridge",side_effect=err) as b, patch.object(m.time,"sleep"):
                with self.assertRaises(type(err)): m.bridge_retry("aa",self.fresh_source(),False)
                self.assertEqual(b.call_count,1)
    def test_stale_not_sent(self):
        from unittest.mock import patch
        stale=datetime.now(m.MOS)-m.timedelta(minutes=21)
        with patch.object(m,"bridge") as b:
            with self.assertRaisesRegex(ValueError,"SOURCE_STALE"):
                m.bridge_retry("aa",{"day":stale.date().isoformat(),"observed":stale.isoformat()},False)
            b.assert_not_called()
if __name__=="__main__": unittest.main()
