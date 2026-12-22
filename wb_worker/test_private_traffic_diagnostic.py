import os,pathlib,tempfile,types,unittest,json,io,contextlib
from unittest.mock import patch
import wb_private_traffic_diagnostic as d
class Tests(unittest.TestCase):
 def test_kind(self):
  for code,k in [(401,"AUTH"),(403,"AUTH"),(429,"RATE_LIMIT"),(503,"TRANSIENT_SERVER"),(400,"CLIENT_ERROR")]:
   self.assertEqual(d.classify(f"HTTPStatusError: Client error '{code} X' for url 'https://secret/path?token=secret'"),k)
  for raw,k in [("ReadTimeout: SECRET","TIMEOUT"),("ConnectError: SECRET","NETWORK"),("JSONDecodeError: SECRET","SOURCE_SCHEMA"),("token not configured","TOKEN_UNCONFIGURED"),("SECRET","UNKNOWN")]:
   self.assertEqual(d.classify(raw),k)
 def test_no_leak(self):
  s={"ok":False,"shops":{"aa":{"ok":True,"rows":[123],"unknown":"SECRET"},"yv":{"ok":False,"errors":{"promotion":"HTTPStatusError: Client error '429 X' url SECRET","arbitrary-SECRET":"SECRET"}},"ap":{"ok":False,"error":"token not configured"},"SECRET":{"ok":False}}}
  out=d.summarize(s);text=json.dumps(out);self.assertNotIn("SECRET",text);self.assertNotIn("123",text);self.assertEqual(out["source_health"]["yv"]["failures"],{"promotion":"RATE_LIMIT"})
 def test_missing(self):
  self.assertEqual(d.summarize({})["source_health"]["aa"]["failures"],{"collector":"MISSING_STATUS"})
 def test_scope_config(self):
  self.assertEqual(d.summarize({"shops":{"aa":{"ok":False,"errors":{"campaign_scope":"SECRET"}}}})["source_health"]["aa"]["failures"],{"campaign_scope":"SCOPE_CONFIG"})
 def test_status_offline(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   (p/"traffic/status.json").write_text('{"ok":true,"shops":{}}')
   self.assertTrue(d.run("status",p,root,loader=lambda _:self.fail("network module loaded"))["ok"])
 def test_collect_guard(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   with patch.dict(os.environ,{},clear=True):
    with self.assertRaises(ValueError):d.run("collect",p,root,loader=lambda _:self.fail("network module loaded"))
 def test_collect_isolation(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   calls=[]
   async def fake():
    calls.append(1);print("SECRET");return {"ok":True,"shops":{}}
   m=types.SimpleNamespace(DATA_DIR=p/"traffic",sync_once=fake)
   out=io.StringIO()
   with patch.dict(os.environ,{"WB_PRIVATE_DIAGNOSTIC_ALLOW_COLLECT":"one-read-only-run"},clear=True),contextlib.redirect_stdout(out):
    self.assertTrue(d.run("collect",p,root,loader=lambda _:m)["ok"])
   self.assertEqual(calls,[1]);self.assertEqual(out.getvalue(),"")
 def test_probe_success(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   (p/"traffic/status.json").write_text('{"ok":true}')
   calls=[]
   sender=types.SimpleNamespace(prepare=lambda read:{a:{"alias":a,"operation":"v2-probe"} for a in d.ALIASES},transmit=lambda u,k,b:(calls.append((b["alias"],b["operation"])) or "V2_PROBE_VERIFIED"))
   with patch.dict(os.environ,{"WB_RX_ENDPOINT":"dummy","WB_RX_SECRET":"dummy"}),contextlib.redirect_stdout(io.StringIO()):
    d.dry_probe(p,root,loader=lambda _:sender)
   self.assertEqual(calls,[(a,"v2-probe") for a in d.ALIASES])
 def test_probe_failed_source(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   (p/"traffic/status.json").write_text('{"ok":false}')
   with self.assertRaises(ValueError):d.dry_probe(p,root,loader=lambda _:self.fail("probe loaded on failed source"))
 def test_probe_stale(self):
  with tempfile.TemporaryDirectory() as root:
   p=pathlib.Path(root)/"wb-traffic-diagnostic-test";(p/"traffic").mkdir(parents=True)
   (p/"traffic/status.json").write_text('{"ok":true}')
   def stale(_):raise ValueError("stale")
   sender=types.SimpleNamespace(prepare=stale,transmit=lambda *_:self.fail("stale archive transmitted"))
   with self.assertRaises(ValueError):d.dry_probe(p,root,loader=lambda _:sender)
 def test_wrong_path(self):
  with tempfile.TemporaryDirectory() as root:
   with self.assertRaises(ValueError):d.checked_dir(root,root)
if __name__=="__main__":unittest.main()
