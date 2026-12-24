"""Authenticated read-only canary capability proof. No ARM/DEARM/source/write."""
import json
import os
import re
import sys
import urllib.request
from pathlib import Path
def need(ok,code):
    if not ok:raise RuntimeError("FBS_ATOMIC_ADMIN_PROOF_"+code)
def validate(r):
    need(isinstance(r,dict) and r.get("ok") is True and r.get("action")=="fbs_atomic_canary_admin","SCOPE")
    x=r.get("result")
    need(isinstance(x,dict) and x.get("ok") is True and x.get("client")=="SANYCH" and x.get("mode")=="PROBE","MODE")
    need(x.get("canonical_scope_verified") is True and x.get("soft_cap")==11_000_000 and type(x.get("headroom")) is int and x["headroom"]>=0,"CAP")
    need(x.get("timer_count")==1 and x.get("timer_enabled") is True and type(x.get("active_writer")) is bool,"TIMER")
    need(x.get("permit_delivery")=="EXISTING_AUTHENTICATED_STATUS_READ" and x.get("state") in {"ABSENT","ARMED","RUNNING","CANONICAL_VERIFIED","DONE","HALT","CANCELLED"},"PERMIT")
    need(all(x.get(k)==0 for k in ("native_writes","source_requests","property_writes")),"READ_ONLY")
    need(not any(k in x for k in ("grant","book","journal","runId","approvalEpoch")),"PRIVATE")
    return {k:x[k] for k in ("client","mode","soft_cap","headroom","timer_count","timer_enabled","active_writer","permit_delivery","state","native_writes","source_requests","property_writes")}
def run():
    secret=os.environ.get("GOOGLE_BRIDGE_KEY","")
    need(bool(secret),"AUTH")
    src=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",src,re.M)
    need(len(urls)==1,"BRIDGE_CONFIG")
    req=urllib.request.Request(urls[0],method="POST",data=json.dumps({"token":secret,"action":"fbs_atomic_canary_admin","client":"SANYCH","mode":"PROBE"}).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=120) as resp:r=json.load(resp)
    except Exception:raise RuntimeError("FBS_ATOMIC_ADMIN_PROOF_NETWORK") from None
    print("FBS_ATOMIC_ADMIN_PROOF="+json.dumps(validate(r)),flush=True)
def check():
    x={"ok":True,"client":"SANYCH","mode":"PROBE","canonical_scope_verified":True,"soft_cap":11000000,"headroom":500000,"timer_count":1,"timer_enabled":True,
       "active_writer":False,"permit_delivery":"EXISTING_AUTHENTICATED_STATUS_READ","state":"ABSENT","native_writes":0,"source_requests":0,"property_writes":0}
    assert validate({"ok":True,"action":"fbs_atomic_canary_admin","result":x})["property_writes"]==0
    for bad in [{"mode":"ARM"},{"property_writes":1},{"native_writes":1},{"soft_cap":10000000},{"grant":"private"},{"client":"AIR"},{"timer_count":2}]:
        try:validate({"ok":True,"action":"fbs_atomic_canary_admin","result":{**x,**bad}})
        except RuntimeError:pass
        else:raise AssertionError("reject bad proof")
if __name__=="__main__":
    try:
        if sys.argv[1:]==["--check"]:check()
        elif not sys.argv[1:]:run()
        else:raise RuntimeError("FBS_ATOMIC_ADMIN_PROOF_MODE")
    except Exception as e:
        c=str(e);print("FBS_ATOMIC_ADMIN_PROOF_BLOCKED="+(c if re.fullmatch(r"FBS_ATOMIC_ADMIN_PROOF_[A-Z_]{1,60}",c) else "UNCLASSIFIED"),flush=True)
        raise SystemExit(1) from None
