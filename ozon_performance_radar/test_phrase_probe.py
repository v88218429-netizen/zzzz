import datetime as dt, unittest
from phrase_probe import own_scope,pick_campaign,request_body,check_existing,sanitize_phrase_rows,uid,same_request
import phrase_probe as probe
from unittest.mock import patch
from types import SimpleNamespace
import io,contextlib
A="0c159c60-ab92-46d9-9a6b-d225dbf5c7b1"
D="2026-12-29"
C={"id":"100","paymentType":"CPC","placement":"PLACEMENT_TOP_PROMOTION","state":"CAMPAIGN_STATE_RUNNING","advObjectType":"SKU"}
class ProbeTests(unittest.TestCase):
 def test_scope(self):
  env={"GITHUB_EVENT_NAME":"workflow_dispatch","GITHUB_REF":"refs/heads/mainggg","GITHUB_RUN_ATTEMPT":"1","OZON_PHRASE_PROBE":"yes","OZON_STORE":"DOM","OZON_PHRASE_DAY":D}
  now=dt.datetime(2026,12,30,14,tzinfo=dt.timezone.utc)
  self.assertEqual(own_scope(env,now),("DOM",D))
  for k,v in [("GITHUB_EVENT_NAME","schedule"),("GITHUB_RUN_ATTEMPT","2"),("OZON_STORE","BOTH"),("OZON_PHRASE_DAY","2026-12-30")]:
   with self.assertRaises(ValueError):own_scope(dict(env,**{k:v}),now)
 def test_eligible(self):
  self.assertEqual(pick_campaign([C,dict(C,id="50"),dict(C,id="8",paymentType="CPO"),dict(C,id="9",placement="PLACEMENT_SEARCH_AND_CATEGORY")]),("50",2))
  self.assertEqual(pick_campaign([dict(C,placement="PLACEMENT_SEARCH_AND_CATEGORY")]),(None,0))
  with self.assertRaises(ValueError):pick_campaign([C,C])
 def test_existing(self):
  body=request_body("100",D)
  self.assertIsNone(check_existing([],body))
  self.assertEqual(check_existing([{"UUID":A,"kind":"SEARCH_PHRASES","state":"OK","request":body}],body),A)
  for state,kind,req in [("IN_PROGRESS","STATS",{}),("ERROR","SEARCH_PHRASES",body),("OK","SEARCH_PHRASES",{}),("OK","SEARCH_PHRASES",dict(body,campaigns=["100","101"]))]:
   with self.assertRaises(ValueError):check_existing([{"UUID":A,"kind":kind,"state":state,"request":req}],body)
 def test_status_scope(self):
  body=request_body("100",D)
  self.assertTrue(same_request(body,body))
  self.assertFalse(same_request(dict(body,dateTo="2026-12-30"),body))
  self.assertFalse(same_request(dict(body,campaigns=["101"]),body))
 def test_one_post_pending_no_replay(self):
  calls=[];body=request_body("100",D)
  def api(session,method,path,**kw):
   calls.append((method,path))
   if path.endswith("/token"):return {"access_token":"fake"}
   if path.endswith("/phrases/json"):return {"UUID":A,"vendor":False}
   if path.endswith(A):return {"UUID":A,"kind":"SEARCH_PHRASES","state":"IN_PROGRESS","request":body}
   raise AssertionError("unexpected path")
  with patch.object(probe,"own_scope",return_value=("DOM",D)),patch.object(probe.requests,"Session",return_value=SimpleNamespace(headers={}),create=True),patch.object(probe,"api_json",side_effect=api),patch.object(probe,"campaign_roster",return_value=[C]),patch.object(probe,"report_roster",return_value=[]),patch.object(probe.time,"sleep"),contextlib.redirect_stdout(io.StringIO()):
   self.assertEqual(probe.run({"OZON_PERF_CLIENT_ID":"id","OZON_PERF_CLIENT_SECRET":"secret"}),3)
  self.assertEqual(sum(m=="POST" and p.endswith("/phrases/json") for m,p in calls),1)
  self.assertEqual(sum(m=="GET" and p.endswith(A) for m,p in calls),3)
 def test_sanitize_exact_zero_unknown(self):
  b=request_body("100",D)
  q=sanitize_phrase_rows({"rows":[{"phrase":"ведро","clicks":"0","orders":"2","unknown":"private"}]},b)
  self.assertEqual(q["rows"][0]["metrics"],{"clicks":"0","orders":"2"})
  self.assertIsNone(q["rows"][0]["sku"])
  self.assertNotIn("unknown",q["rows"][0])
 def test_sanitize_pii_and_conflict(self):
  b=request_body("100",D)
  r=sanitize_phrase_rows([{"phrase":"email@example.org","clicks":1},{"phrase":"ваза","views":"1"}],b)
  self.assertEqual((r["redacted"],len(r["rows"])),(1,1))
  for row in [{"phrase":"ваза","clicks":1,"campaignId":"9"},{"phrase":"ваза","clicks":1,"date":"2026-12-28"},{"phrase":"ваза","clicks":-1},{"phrase":"ваза","orders":True}]:
   with self.assertRaises(ValueError):sanitize_phrase_rows([row],b)
  with self.assertRaises(ValueError):sanitize_phrase_rows([{"phrase":"ваза","clicks":1}]*2,b)
  self.assertIsNone(sanitize_phrase_rows({"undocumented":[]},b))
if __name__=="__main__":unittest.main()
