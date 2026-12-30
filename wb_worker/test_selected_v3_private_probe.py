import asyncio,unittest
from datetime import datetime,timezone
from unittest.mock import patch
import selected_v3_private_probe as s
import campaign_v3_probe as probe
NOW=datetime(2026,12,30,15,0,tzinfo=timezone.utc)
STAMP="2026-12-30T14:40:00Z"
class Client:
 def __init__(self,**k):pass
 async def __aenter__(self):return self
 async def __aexit__(self,*x):pass
class T(unittest.IsolatedAsyncioTestCase):
 async def test_exact_selected(self):
  calls=[]
  async def prepare(c,a,t):calls.append(("prepare",a,t));return {"alias":a,"mode":"PROBE","action":"wb_campaign_settings_v3_candidate_probe"},set(),set()
  def call(p):calls.append(("call",p["alias"]));return {"retention_preflight_ready":True}
  old=probe.read
  a=await s.selected("ap",STAMP,env={"WB_API_TOKEN_AP":"a","WB_API_TOKEN_AA":"b","WB_API_TOKEN_YV":"c"},now=NOW,client_factory=Client,prepare=prepare,call=call)
  self.assertEqual(calls,[("prepare","ap","a"),("call","ap")]);self.assertFalse(a["native_write"]);self.assertFalse(a["migration_ready"]);self.assertFalse(a["cross_account_campaign_ids_tested"]);self.assertIs(probe.read,old)
 async def test_aa_selected(self):
  async def prepare(c,a,t):self.assertEqual((a,t),("aa","b"));return {"alias":a,"mode":"PROBE","action":"wb_campaign_settings_v3_candidate_probe"},set(),set()
  await s.selected("aa",STAMP,env={"WB_API_TOKEN_AP":"a","WB_API_TOKEN_AA":"b"},now=NOW,client_factory=Client,prepare=prepare,call=lambda p:{"retention_preflight_ready":True})
 async def test_cooldown(self):
  with self.assertRaisesRegex(ValueError,"SOURCE_COOLDOWN"):await s.selected("ap","2026-12-30T14:59:00Z",env={},now=NOW)
 async def test_bad_stamp(self):
  with self.assertRaisesRegex(ValueError,"SOURCE_TIMESTAMP"):await s.selected("ap","2026-12-30T14:00:00+03:00",env={},now=NOW)
 async def test_no_token(self):
  with self.assertRaisesRegex(ValueError,"TOKEN_MISSING"):await s.selected("yv",STAMP,env={"WB_API_TOKEN_AP":"a"},now=NOW)
 async def test_bad_store(self):
  with self.assertRaisesRegex(ValueError,"STORE"):await s.selected("all",STAMP,env={},now=NOW)
 async def test_bad_payload(self):
  async def prepare(c,a,t):return {"alias":"yv","mode":"PROBE","action":"wb_campaign_settings_v3_candidate_probe"},set(),set()
  with self.assertRaisesRegex(ValueError,"SELECTED_PAYLOAD_SCOPE"):await s.selected("ap",STAMP,env={"WB_API_TOKEN_AP":"a"},now=NOW,client_factory=Client,prepare=prepare,call=lambda p:self.fail("must not call"))
 async def test_retention_false(self):
  async def prepare(c,a,t):return {"alias":a,"mode":"PROBE","action":"wb_campaign_settings_v3_candidate_probe"},set(),set()
  result=await s.selected("ap",STAMP,env={"WB_API_TOKEN_AP":"a"},now=NOW,client_factory=Client,prepare=prepare,call=lambda p:{"retention_preflight_ready":False})
  self.assertFalse(result["counts"]["retention_preflight_ready"]);self.assertFalse(result["migration_ready"]);self.assertFalse(result["native_write"])
 async def test_no_retry_429(self):
  class R:
   status_code=429;is_success=False
  class C:
   calls=0
   async def get(self,*a,**k):self.calls+=1;return R()
  c=C();r=s.StrictRead()
  with self.assertRaisesRegex(ValueError,"HTTP_429"):await r(c,"token",probe.PROMO,"/api/advert/v2/adverts",{})
  self.assertEqual(c.calls,1)
  with self.assertRaisesRegex(ValueError,"REQUEST_CAP"):await r(c,"token",probe.PROMO,"/api/advert/v2/adverts",{})
  self.assertEqual(c.calls,1)
 async def test_wrong_host(self):
  with self.assertRaisesRegex(ValueError,"SCOPE_ENDPOINT"):await s.StrictRead()(None,"x","https://example.com","/api/advert/v2/adverts",{})
if __name__=="__main__":unittest.main()
