"""Explicit install and read-only timed verification of proven FBS watchdogs."""
import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
CLIENTS=("SANYCH","AIR","HOZYAYUSHKA")
ALLOWED={"READBACK_PASS","PARTIAL_SOURCE","NO_STALE_CANDIDATES_IN_PAGE","SKIPPED_ACTIVE_LEASE","SKIPPED_ACTIVE_INGEST"}
def call(client,mode):
    if client not in CLIENTS or mode not in {"install","status"}: raise RuntimeError("FBS_WATCHDOG_ADMIN_SCOPE")
    workflow=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",workflow,re.MULTILINE)
    if len(urls)!=1: raise RuntimeError("FBS_WATCHDOG_BRIDGE_CONFIG")
    action="fbs_status_watchdog_"+mode
    body={"token":os.environ["GOOGLE_BRIDGE_KEY"],"action":action,"client":client}
    if mode=="install":body["confirm"]="FBS_STATUS_WATCHDOG_V1"
    req=urllib.request.Request(urls[0],method="POST",data=json.dumps(body).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=355) as response:
            result=json.load(response)
    except urllib.error.HTTPError as ex:
        raise RuntimeError("FBS_WATCHDOG_BRIDGE_HTTP_"+str(ex.code)) from None
    except (urllib.error.URLError,OSError,TimeoutError,ValueError):
        raise RuntimeError("FBS_WATCHDOG_BRIDGE_NETWORK_OR_JSON") from None
    if not isinstance(result,dict) or result.get("ok") is not True or result.get("action")!=action or result.get("client")!=client:
        error=str(result.get("error","")) if isinstance(result,dict) else ""
        code=re.search(r"\b(?:FBS_WATCHDOG_[A-Z0-9_]+|FBS_POLL_[A-Z0-9_]+|WB_WATCHDOG_[A-Z0-9_]+|UNKNOWN_ACTION|UNAUTHORIZED)\b",error)
        raise RuntimeError("FBS_WATCHDOG_ADMIN_REJECTED:"+(code.group(0) if code else "UNCLASSIFIED")) from None
    return result
def install(client):
    result=call(client,"install")
    if result.get("trigger_count")!=1 or result.get("interval_minutes")!=15 or result.get("stale_minutes")!=45:
        raise RuntimeError("FBS_WATCHDOG_INSTALL_MISMATCH")
    print("FBS_STATUS_WATCHDOG_INSTALL="+json.dumps({"client":client,"trigger_count":1,"interval_minutes":15,"stale_minutes":45}),flush=True)
def status(client):
    result=call(client,"status")
    if result.get("trigger_count")!=1 or result.get("enabled") is not True:
        raise RuntimeError("FBS_WATCHDOG_STATUS_MISMATCH")
    last=result.get("last")
    if last is None:return {"client":client,"status":"WAITING_FIRST_EXECUTION"}
    if not isinstance(last,dict):raise RuntimeError("FBS_WATCHDOG_STATUS_SCHEMA")
    value=last.get("status")
    if value not in ALLOWED and not (isinstance(value,str) and re.fullmatch(r"(?:FBS_WATCHDOG|FBS_POLL)_[A-Z0-9_]{1,60}",value)):
        value="UNCLASSIFIED"
    stamp=last.get("observed_at")
    try:
        observed=dt.datetime.fromisoformat(stamp.replace("Z","+00:00"))
        if observed.tzinfo is None:raise ValueError()
    except (TypeError,AttributeError,ValueError):raise RuntimeError("FBS_WATCHDOG_STATUS_TIMESTAMP") from None
    out={"client":client,"status":value,"observed_at":observed.astimezone(dt.timezone.utc).isoformat()}
    for key in ("scanned","selected","checked","changed","missing"):
        count=last.get(key)
        if type(count) is not int or count<0:raise RuntimeError("FBS_WATCHDOG_STATUS_COUNT")
        out[key]=count
    return out
def verify():
    passes={k:set() for k in CLIENTS};readbacks={k:set() for k in CLIENTS}
    began=dt.datetime.now(dt.timezone.utc)
    for attempt in range(1,5):
        time.sleep(17*60)
        for client in CLIENTS:
            try:
                value=status(client)
                stamp=value.get("observed_at")
                if stamp and dt.datetime.fromisoformat(stamp)>=began:
                    if value["status"] in {"NO_STALE_CANDIDATES_IN_PAGE","READBACK_PASS","PARTIAL_SOURCE"}:
                        passes[client].add(stamp)
                    if value["status"] in {"READBACK_PASS","PARTIAL_SOURCE"} and value.get("checked",0)>0:
                        readbacks[client].add(stamp)
                print("FBS_STATUS_WATCHDOG_AUTONOMOUS="+json.dumps({"poll":attempt,**value}),flush=True)
            except RuntimeError as exc:
                print("FBS_STATUS_WATCHDOG_STATUS_BLOCKED="+json.dumps({"client":client,"code":str(exc)}),flush=True)
        if all(len(readbacks[k])>=2 for k in CLIENTS):break
    results={k:{"autonomous_observed":len(passes[k]),"native_readback_observed":len(readbacks[k])} for k in CLIENTS}
    print("FBS_STATUS_WATCHDOG_VERIFICATION="+json.dumps(results),flush=True)
    if not all(len(readbacks[k])>=2 for k in CLIENTS):
        raise RuntimeError("FBS_WATCHDOG_TWO_NATIVE_PASSES_NOT_YET_OBSERVED")
def main():
    mode=os.environ.get("FBS_WATCHDOG_MODE","status")
    if mode=="verify":verify()
    elif mode=="install":install(os.environ["FBS_CLIENT"])
    elif mode=="status":print("FBS_STATUS_WATCHDOG_STATUS="+json.dumps(status(os.environ["FBS_CLIENT"])),flush=True)
    else:raise RuntimeError("FBS_WATCHDOG_ADMIN_SCOPE")
if __name__=="__main__":
    main()
