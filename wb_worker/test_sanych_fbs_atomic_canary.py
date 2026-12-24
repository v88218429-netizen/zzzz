"""Offline-only checks for the scheduled sender. No WB or bridge request."""
import os
import unittest
from unittest.mock import patch
os.environ.setdefault("GOOGLE_BRIDGE_URL","https://example.invalid")
os.environ.setdefault("GOOGLE_BRIDGE_KEY","synthetic")
import sanych_fbs_recovery as mod
def rows(n=1):
    return [{"id":str(100000+i),"_fbsSheetLastRow":100,"_fbsAltSheetLastRow":200} for i in range(n)]
def reply(n,atomic=False):
    return {"ok":True,"action":"fbs_ingest_batch","result":{"ok":True,"received":n,"inserted":0,"existing":n,"changed":n,"events":n,
        "alternateCopy":{"inserted":0},"atomic_canary":atomic,"atomic_native_batches":1,"atomic_subrequests":4,"state_readback":True,"history_readback":True}}
class CanarySender(unittest.TestCase):
    def env(self,grant="",event="schedule"):
        return patch.dict(os.environ,{"FBS_ATOMIC_CANARY_GRANT":grant,"GITHUB_EVENT_NAME":event,"GITHUB_RUN_ID":"1234"})
    def test_default_and_non_schedule(self):
        for grant,event in [("","schedule"),("g"*24,"workflow_dispatch")]:
            with self.env(grant,event),patch.object(mod,"request",return_value=reply(1)) as req:
                self.assertEqual(mod.ingest("SANYCH",rows())["events"],1)
                self.assertNotIn("atomicCanary",req.call_args.kwargs["body"])
    def test_only_first_existing_scheduled_batch(self):
        with self.env("g"*24),patch.object(mod,"BATCH_SIZE",10),patch.object(mod,"request",side_effect=[reply(10,True),reply(1)]) as req:
            self.assertEqual(mod.ingest("SANYCH",rows(11))["events"],11)
            self.assertEqual(req.call_count,2)
            self.assertIn("atomicCanary",req.call_args_list[0].kwargs["body"])
            self.assertNotIn("atomicCanary",req.call_args_list[1].kwargs["body"])
    def test_transport_or_rejection_never_retries(self):
        with self.env("g"*24),patch.object(mod,"request",side_effect=RuntimeError("NETWORK_RETRY_EXHAUSTED")) as req:
            with self.assertRaisesRegex(RuntimeError,"TRANSPORT_HALT"):mod.ingest("SANYCH",rows())
            self.assertEqual(req.call_count,1)
        with self.env("g"*24),patch.object(mod,"request",return_value={"ok":False,"error":"GITHUB_FBS_LOCK_BUSY"}) as req:
            with self.assertRaisesRegex(RuntimeError,"REJECTION_HALT"):mod.ingest("SANYCH",rows())
            self.assertEqual(req.call_count,1)
    def test_actual_proof_required_when_atomic(self):
        r=reply(1,True);r["result"]["history_readback"]=False
        with self.env("g"*24),patch.object(mod,"request",return_value=r) as req:
            with self.assertRaisesRegex(RuntimeError,"READBACK_HALT"):mod.ingest("SANYCH",rows())
            self.assertEqual(req.call_count,1)
if __name__=="__main__":unittest.main()
