import datetime as dt,unittest,copy,json
from unittest.mock import patch
from selected_source_only import selected_scope,exact_client,prepare,main
DAY='2026-01-03';NOW=dt.datetime(2026,1,3,12,tzinfo=dt.timezone.utc)
E={'GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_REF':'refs/heads/mainggg','GITHUB_RUN_ATTEMPT':'1','OZON_SELECTED_SOURCE_ONLY':'yes','OZON_PROVIDER_LEASE_READY':'yes','OZON_STORE':'DOM','OZON_SOURCE_DAY':DAY}
B={'store':'DOM','period_start':DAY,'period_end':DAY,'sku_date':DAY,'errors':[],'sku_errors':[],'sku_complete':True,'sku_campaign_diagnostic':{'complete':True},'sku_requested_campaign_ids':['11'],'sku_confirmed_campaign_ids':['11'],'sku_rows':[{'date':DAY,'campaignId':'11','sku':'123','expense':12,'secret':'do-not-copy'}],'sku_state':'COMPLETE','daily':[{'response':{'rows':[{'date':DAY,'id':'11','views':100,'moneySpent':12,'secret':'do-not-copy'}]}}],'campaign_product':[{'from':DAY,'to':DAY,'response':{'rows':[{'id':'11','views':100}]}}]}
class Source(unittest.TestCase):
 def test_selected(self):
  self.assertEqual(selected_scope(E,NOW)[0],'DOM'); self.assertEqual(selected_scope({**E,'OZON_STORE':'HOZYAIKA','OZON_SOURCE_DAY':'2026-01-02'},NOW)[0],'HOZYAIKA')
  for k,v in [('OZON_STORE','ALL'),('OZON_SOURCE_DAY','2026-01-01'),('GITHUB_EVENT_NAME','schedule'),('GITHUB_RUN_ATTEMPT','2'),('OZON_PROVIDER_LEASE_READY','no')]:
   with self.assertRaises(ValueError):selected_scope({**E,k:v},NOW)
 def test_exact_client(self):
  c='          - store: DOM\n            client_id: "synthetic1"\n          - store: HOZYAIKA\n            client_id: "synthetic2"\n';self.assertEqual(exact_client('DOM',c),'synthetic1');self.assertEqual(exact_client('HOZYAIKA',c),'synthetic2')
  with self.assertRaises(ValueError):exact_client('DOM',c+c)
 def test_exact_encrypted_payload_no_raw_log(self):
  b,r=prepare(B,'DOM',DAY,NOW.isoformat());self.assertEqual(b['daily_rows'][0]['moneySpent'],12);self.assertEqual(b['sku_rows'][0]['expense'],12);self.assertNotIn('secret',json.dumps(b));self.assertNotIn('moneySpent',json.dumps(r));self.assertEqual(r['native_writes'],0);self.assertEqual(len(r['digest']),64)
 def test_partial_and_wrong_scope_fails(self):
  for k,v in [('store','HOZYAIKA'),('sku_complete',False),('errors',[{}]),('sku_confirmed_campaign_ids',[]),('sku_date','other')]:
   with self.assertRaises(ValueError):prepare({**B,k:v},'DOM',DAY,NOW.isoformat())
  d=copy.deepcopy(B);d['sku_rows']*=2
  with self.assertRaises(ValueError):prepare(d,'DOM',DAY,NOW.isoformat())
 def test_no_provider_without_guard(self):
  with patch.dict('os.environ',{},clear=True),patch('worker.collect_store') as provider,patch('worker.post_publish') as native:
   with self.assertRaises(SystemExit):main()
   provider.assert_not_called();native.assert_not_called()
 def test_existing_encryption_envelope(self):
  import base64,worker
  body,_=prepare(B,'DOM',DAY,NOW.isoformat());enc=worker.encrypt_bundle(body);outer=json.loads(base64.urlsafe_b64decode(enc));self.assertEqual(set(outer),{'v','k','n','c'});self.assertEqual(outer['v'],1);self.assertEqual(len(base64.b64decode(outer['n'])),12);self.assertNotIn('moneySpent',json.dumps(outer));self.assertNotIn('do-not-copy',json.dumps(outer))
