import unittest
from ozon_dom_stage_telemetry_shadow import stage_post,stage_validated,UnverifiedReceipt
class Test(unittest.TestCase):
 def test_both_stage_failures_distinguished_and_no_secret(self):
  for stage in ("PLAN","APPLY"):
   events=[]; calls=[]
   def post(x):
    calls.append(x)
    raise TimeoutError("PRIVATE")
   with self.assertRaisesRegex(UnverifiedReceipt,"OZDOM_ATOMIC_"+stage+"_RESPONSE_UNVERIFIED"):
    stage_post(stage,{"token":"PRIVATE"},post,events.append)
   self.assertEqual(len(calls),1)
   self.assertNotIn("PRIVATE",str(events));self.assertIn(stage+";state=RESPONSE_UNVERIFIED",events[-1])
 def test_received_is_not_verified_and_explicit_validation(self):
  events=[]
  result=stage_post("PLAN",{"token":"PRIVATE"},lambda _ : {"secret":"PRIVATE"},events.append)
  self.assertEqual(result,{"secret":"PRIVATE"})
  self.assertFalse(any("state=VERIFIED" in s for s in events))
  stage_validated("PLAN",events.append)
  self.assertIn("state=VERIFIED",events[-1]);self.assertNotIn("PRIVATE",str(events))
if __name__=="__main__":unittest.main()
