"""Private archive schema/plan proof; no writes or property binding.
Destination proof precedes any read-only WB source call.
"""
from __future__ import annotations
import asyncio,json,os,re,sys,urllib.request
import httpx
import campaign_v3_probe as probe
from campaign_v3_private_probe import prepare,safe_error as candidate_error
from wb_current_watchdog_admin import deployment_config
from wb_current_funnel_light import GoogleResponseRedirect

COUNTS=("planned","retained","prior_rows","prior_outside","exact_snapshot_matches","newer_existing","same_timestamp_conflict")
CODES=set(("DESTINATION_NOT_CONFIGURED DESTINATION_SCOPE MANIFEST HEADER MODE DUP_PLAN HISTORY_SCOPE HISTORY_KEY HISTORY_TIME DUP_HISTORY SAME_SNAPSHOT_MISMATCH CANDIDATE_SCOPE").split())
def need(ok,code):probe.need(ok,code)
def request(payload):
    secret=os.environ.get("WEBHOOK_SECRET","");need(bool(secret),"BRIDGE_CONFIGURATION")
    req=urllib.request.Request("https://script.google.com/macros/s/"+deployment_config()+"/exec",
      data=json.dumps(dict(payload,token=secret),ensure_ascii=False,separators=(",",":")).encode(),
      headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(req,timeout=420) as response:
        data=response.read(32769);need(len(data)<=32768,"BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(data)
    if not(result.get("ok") is True and result.get("action")==payload["action"] and result.get("probe") is True and result.get("native_write") is False):
        for code in re.findall(r"\bWB_CAMPAIGN_ARCHIVE_([A-Z0-9_]{1,60})\b",str(result.get("error",""))):
            if code in CODES:need(False,"WB_CAMPAIGN_ARCHIVE_"+code)
        need(False,"BRIDGE_REJECTED")
    return result
def preflight():
    r=request({"action":"wb_campaign_v3_archive_destination_probe","mode":"PROBE"})
    scope=r.get("scope")
    need(r.get("source_api") is False and isinstance(scope,list) and len(scope)==3 and {x.get("alias") for x in scope}==set(probe.SHOPS),"BRIDGE_SCOPE")
    need(all(type(x.get(k)) is int and x[k]>=0 for x in scope for k in ("head_rows","sku_rows")),"BRIDGE_COUNTS")
    print("WB_V3_ARCHIVE_DESTINATION_PROBE="+json.dumps(scope,sort_keys=True,separators=(",",":")),flush=True)
def archive_plan(payload):
    payload=dict(payload,action="wb_campaign_v3_archive_plan_probe")
    r=request(payload)
    need(r.get("alias")==payload["alias"] and r.get("source_capture_persisted") is False and r.get("migration_ready") is False and r.get("retention_preflight_ready") is False,"BRIDGE_SCOPE")
    result={}
    for part in ("heads","pairs"):
        x=r.get(part);need(isinstance(x,dict) and all(type(x.get(k)) is int and x[k]>=0 for k in COUNTS),"BRIDGE_COUNTS")
        result[part]={k:x[k] for k in COUNTS}
    need(result["heads"]["planned"]+result["pairs"]["planned"]==len(payload["rows"]),"BRIDGE_COUNT_MISMATCH")
    for k in ("legacy_retained_missing","legacy_retained_pass","legacy_retained_mismatch"):
        need(type(r.get(k)) is int and r[k]>=0,"BRIDGE_COUNTS");result[k]=r[k]
    return result
def safe_error(e):
    if isinstance(e,ValueError):
        s=str(e)
        if s.startswith("WB_CAMPAIGN_ARCHIVE_") and s[len("WB_CAMPAIGN_ARCHIVE_"):] in CODES:return s
        if s in {"BRIDGE_CONFIGURATION","BRIDGE_RESPONSE_TOO_LARGE","BRIDGE_REJECTED","BRIDGE_SCOPE","BRIDGE_COUNTS","BRIDGE_COUNT_MISMATCH","CROSS_SCOPE"}:return s
    return candidate_error(e)
async def main():
    # Abort before accessing any WB token/API if the independently approved private destination is absent.
    try:preflight()
    except Exception as e:print("WB_V3_ARCHIVE_DESTINATION_BLOCKED="+safe_error(e),flush=True);return 1
    all_results={};failed=False
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias,key in probe.SHOPS.items():
            try:
                token=os.environ.get(key,"").strip();need(bool(token),"TOKEN_MISSING")
                all_results[alias]=await prepare(client,alias,token)
            except Exception as e:
                print("WB_V3_ARCHIVE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    if failed:return 1
    for alias,(payload,price,ids) in all_results.items():
        try:
            need(all(not(price&x[1] or ids&x[2]) for k,x in all_results.items() if k!=alias),"CROSS_SCOPE")
            result=await asyncio.to_thread(archive_plan,payload)
            print("WB_V3_ARCHIVE_"+alias.upper()+"_PLAN="+json.dumps(result,sort_keys=True,separators=(",",":")),flush=True)
        except Exception as e:
            print("WB_V3_ARCHIVE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_V3_ARCHIVE_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
