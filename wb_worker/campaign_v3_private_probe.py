"""Trusted-main read-only private canonical candidate receiver proof; no apply action."""
from __future__ import annotations
import asyncio,json,os,re,sys,urllib.request
from datetime import datetime,timezone
import httpx
import campaign_v3_probe as probe
import campaign_state_v3_candidate as candidate
from wb_current_watchdog_admin import deployment_config
from wb_current_funnel_light import GoogleResponseRedirect

COUNTS=("catalog_count","matched_catalog","listing_campaigns","active_campaigns","candidate_rows","retained_rows","retained_legacy_pass",
        "retained_legacy_missing","retained_legacy_mismatch","legacy_historical_outside","legacy_active_outside","native_matches",
        "native_mismatch","native_missing","native_outside")
FLAGS=("native_present","retention_preflight_ready")
CODES=set(("MODE FRESHNESS ID ARRAY CATALOG_DUP ACCOUNT_SCOPE FOREIGN_CATALOG LISTING_ROW LISTING_DUP V3_EVIDENCE V3_TIMESTAMP ROW_SCHEMA ROW_STATUS_TIME NAME SEMANTIC PLACEMENT BID CAMPAIGN_BID V3_PROVENANCE COMBINED ACTIVE_BID MANUAL DISABLED_BID ACTIVE_STATUS ACTIVE_FOREIGN_SKU RETAIN_PROVENANCE RETAIN_NOT_CLOSED STALE_EVIDENCE MISSING_CAMPAIGN_EVIDENCE ROW_DUP EMPTY CAMPAIGN_HEAD ACTIVE_HEAD ACTIVE_COVERAGE V3_CAMPAIGN_MISSING LEGACY_PROVENANCE NATIVE_DUP ALIAS LEGACY_HEADER NATIVE_HEADER NATIVE_PLACEMENTS").split())
def need(ok,code):probe.need(ok,code)
async def prepare(client,alias,token):
    price=await probe.catalog(client,token)
    old=probe.parse_page(await probe.read(client,token,probe.PROMO,"/api/advert/v2/adverts",{"statuses":"4,7,9,11"}),2)
    need(bool(old[0]),"V2_EMPTY")
    new,_=await probe.v3_pages(client,token)
    recovered,*_=await probe.recover(client,token,old,new)
    listing=candidate.parse_count(await probe.read(client,token,probe.PROMO,"/adv/v1/promotion/count",{}))
    current,retained,reasons,_=candidate.build(alias,old,recovered,listing,price)
    need(not any(n for k,n in reasons.items() if k!="stale_v3_status_retained"),"CANDIDATE_COVERAGE")
    candidate.validate_private_readback(current+retained,current+retained)
    payload={"action":"wb_campaign_settings_v3_candidate_probe","alias":alias,"mode":"PROBE","source":"WB_CAMPAIGN_V3_CANDIDATE_V1",
             "observed_at":datetime.now(timezone.utc).isoformat(),"catalog":sorted(price),
             "listing":[[key,value["status"]] for key,value in sorted(listing.items())],
             "v3_campaigns":[[key,value["status"],value["updated"]] for key,value in sorted(recovered[0].items())],
             "rows":current+retained}
    return payload,price,set(old[0])|set(recovered[0])
def call(payload):
    secret=os.environ.get("WEBHOOK_SECRET","")
    need(bool(secret),"BRIDGE_CONFIGURATION")
    # Same private existing receiver configuration; no identifier or credential duplication.
    request=urllib.request.Request("https://script.google.com/macros/s/"+deployment_config()+"/exec",
        data=json.dumps(dict(payload,token=secret),separators=(",",":"),ensure_ascii=False).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(request,timeout=420) as response:
        raw=response.read(32769);need(len(raw)<=32768,"BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(raw)
    if not (result.get("ok") is True and result.get("action")==payload["action"] and result.get("alias")==payload["alias"]):
        for code in re.findall(r"\bWB_CAMPAIGN_V3_([A-Z0-9_]{1,60})\b",str(result.get("error",""))):
            if code in CODES:need(False,"WB_CAMPAIGN_V3_"+code)
        need(False,"BRIDGE_REJECTED")
    need(result.get("probe") is True and result.get("native_write") is False and result.get("migration_ready") is False,"BRIDGE_MODE")
    need(all(type(result.get(k)) is int and result[k]>=0 for k in COUNTS),"BRIDGE_COUNTS")
    need(all(type(result.get(k)) is bool for k in FLAGS),"BRIDGE_FLAGS")
    need(result["candidate_rows"]==len(payload["rows"]),"BRIDGE_COUNT_MISMATCH")
    return {k:result[k] for k in COUNTS+FLAGS}
def safe_error(exc):
    if isinstance(exc,ValueError):
        s=str(exc)
        if s.startswith("WB_CAMPAIGN_V3_") and s[len("WB_CAMPAIGN_V3_"):] in CODES:return s
        if s in {"CANDIDATE_COVERAGE","BRIDGE_CONFIGURATION","BRIDGE_RESPONSE_TOO_LARGE","BRIDGE_REJECTED","BRIDGE_MODE","BRIDGE_COUNTS","BRIDGE_FLAGS","BRIDGE_COUNT_MISMATCH","CROSS_SCOPE"}:return s
    return probe.safe_error(exc)
async def main():
    all_results={};failed=False
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias,key in probe.SHOPS.items():
            try:
                token=os.environ.get(key,"").strip();need(bool(token),"TOKEN_MISSING")
                all_results[alias]=await prepare(client,alias,token)
            except Exception as e:
                print("WB_V3_PRIVATE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    if failed:return 1
    for alias,(payload,price,ids) in all_results.items():
        try:
            need(all(not(price&x[1] or ids&x[2]) for k,x in all_results.items() if k!=alias),"CROSS_SCOPE")
            result=await asyncio.to_thread(call,payload)
            print("WB_V3_PRIVATE_"+alias.upper()+"_PROBE="+json.dumps(result,sort_keys=True,separators=(",",":")),flush=True)
        except Exception as e:
            print("WB_V3_PRIVATE_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_V3_PRIVATE_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
