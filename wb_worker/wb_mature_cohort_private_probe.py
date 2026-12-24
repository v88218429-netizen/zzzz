"""Private native read-only mature period plan proof, no report generation or writes."""
from __future__ import annotations
import asyncio,json,os,re,sys,urllib.request
from datetime import datetime,timezone
import httpx
import campaign_v3_probe as probe
import wb_mature_cohort_probe as mature
from wb_current_watchdog_admin import deployment_config
from wb_current_funnel_light import GoogleResponseRedirect

COUNTS=("catalog_count","matched_catalog","observed_skus","valid_skus","missing_skus","missing_fields_skus","forecast_eligible_skus",
        "forecast_fallback_skus","planned_rows","native_history_rows","native_exact_matches","native_exact_missing")
FLAGS=("source_complete","native_present","native_readback_complete")
CODES=set(("SCOPE FRESHNESS ID CATALOG DUP_CATALOG ACCOUNT_SCOPE FOREIGN_CATALOG FOREIGN_OBSERVED ROWS ROW FOREIGN_OR_DUP NUMERIC BALANCE NATIVE_HEADER NATIVE_SCOPE NATIVE_KEY NATIVE_DUP_SNAPSHOT NATIVE_NEWER NATIVE_SAME_SNAPSHOT_MISMATCH ALIAS DESTINATION").split())
def need(ok,code):probe.need(ok,code)
def call(payload):
    secret=os.environ.get("WEBHOOK_SECRET","");need(bool(secret),"BRIDGE_CONFIGURATION")
    req=urllib.request.Request("https://script.google.com/macros/s/"+deployment_config()+"/exec",
      data=json.dumps(dict(payload,token=secret),separators=(",",":")).encode(),
      headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(req,timeout=420) as response:
        raw=response.read(32769);need(len(raw)<=32768,"BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(raw)
    if not(result.get("ok") is True and result.get("action")==payload["action"] and result.get("alias")==payload["alias"]):
        for code in re.findall(r"\bWB_MATURE_COHORT_([A-Z0-9_]{1,60})\b",str(result.get("error",""))):
            if code in CODES:need(False,"WB_MATURE_COHORT_"+code)
        need(False,"BRIDGE_REJECTED")
    need(result.get("probe") is True and result.get("native_write") is False,"BRIDGE_MODE")
    need(all(type(result.get(k)) is int and result[k]>=0 for k in COUNTS),"BRIDGE_COUNTS")
    need(all(type(result.get(k)) is bool for k in FLAGS),"BRIDGE_FLAGS")
    need(result["planned_rows"]==len(payload["catalog"]) and result["valid_skus"]==len(payload["rows"]),"BRIDGE_COUNT_MISMATCH")
    return {k:result[k] for k in COUNTS+FLAGS}
def safe_error(e):
    if isinstance(e,ValueError):
        s=str(e)
        if s.startswith("WB_MATURE_COHORT_") and s[len("WB_MATURE_COHORT_"):] in CODES:return s
        if s in {"BRIDGE_CONFIGURATION","BRIDGE_RESPONSE_TOO_LARGE","BRIDGE_REJECTED","BRIDGE_MODE","BRIDGE_COUNTS","BRIDGE_FLAGS","BRIDGE_COUNT_MISMATCH","CROSS_SCOPE"}:return s
    return mature.safe_error(e)
async def main():
    all_results={};failed=False
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias in mature.ALIASES:
            try:
                token=os.environ.get(probe.SHOPS[alias],"").strip();need(bool(token),"TOKEN_MISSING")
                stats,catalog,private=await mature.one(client,alias,token,return_private=True)
                payload={"action":"wb_mature_cohort_private_probe","mode":"PROBE","alias":alias,
                  "source":"WB_ANALYTICS_ORDER_DATE_COHORT_PERIOD_V1","start":mature.START,"end":mature.END,
                  "observed_at":datetime.now(timezone.utc).isoformat(),"catalog":sorted(catalog),
                  "observed_catalog":sorted(private["observed_ids"]),
                  "rows":[[nm,*v] for nm,v in sorted(private["rows"].items())]}
                all_results[alias]=(payload,catalog)
            except Exception as e:
                print("WB_MATURE_PRIVATE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    if failed:return 1
    for alias,(payload,catalog) in all_results.items():
        try:
            need(all(not(catalog&other[1]) for k,other in all_results.items() if k!=alias),"CROSS_SCOPE")
            result=await asyncio.to_thread(call,payload)
            print("WB_MATURE_PRIVATE_"+alias.upper()+"_PROBE="+json.dumps(result,sort_keys=True,separators=(",",":")),flush=True)
        except Exception as e:
            print("WB_MATURE_PRIVATE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_MATURE_PRIVATE_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
