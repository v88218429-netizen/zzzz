"""Read-only native watchdog proof, then explicitly authorized scoped timer installation.
No source business rows, credentials, spreadsheet IDs, or HTTP bodies in logs.
"""
from __future__ import annotations
import argparse, json, os, re, sys, urllib.request
from pathlib import Path
from wb_current_funnel_light import GoogleResponseRedirect, BRIDGE_CODES

ALIASES=("ap","aa","yv")
WATCHDOG_CODES={"WB_WATCHDOG_"+s for s in (
    "ALIAS ROUTE TOKEN_SCOPE TOKEN_MISSING RAW_HEADER VIEW_HEADER RAW_SCOPE RAW_DUP RAW_TIMESTAMP STORE_ROW DUP_STORE VIEW_TIMESTAMP DESTINATION SOURCE_MISSING SOURCE_TIMEOUT NETWORK JSON HTTP_400 HTTP_401 HTTP_403 HTTP_429 HTTP_500 HTTP_502 HTTP_503 HTTP_504 HTTP_OTHER NUMERIC TEXT PERIOD_RESPONSE PERIOD_SHAPE PERIOD_SCOPE PRICE_RESPONSE PRICE_DUP PAGINATION SOURCE_UNVERIFIED PROBE_FAILED MODE INSTALL_CONFIRM INSTALL_BUSY DUP_TRIGGER INSTALL_FAILED READBACK INTERNAL").split()}
SAFE_CODES=WATCHDOG_CODES|BRIDGE_CODES|{"WB_CURRENT_BATCH_"+x for x in ("DATE VALUE WIDTH EMPTY READBACK_COUNT READBACK_HEIGHT READBACK_WIDTH READBACK_CELL PROBE_MODE PROBE_FAILED").split()}

def fail(code):
    raise ValueError(code)
def deployment_config():
    # Reuse the already-approved current WB workflow deployment config; no duplicate ID.
    configured=os.environ.get("WEBAPP_DEPLOYMENT_ID","")
    if configured:
        if not re.fullmatch(r"[A-Za-z0-9_-]+",configured):fail("BRIDGE_CONFIGURATION")
        return configured
    source=Path(__file__).resolve().parents[1]/".github/workflows/wb-current-funnel-light.yml"
    matches=re.findall(r"^\s+WEBAPP_DEPLOYMENT_ID:\s*([A-Za-z0-9_-]+)\s*$",source.read_text(),re.MULTILINE)
    if len(matches)!=1:fail("BRIDGE_CONFIGURATION")
    return matches[0]
def call(alias,mode):
    deployment=deployment_config()
    secret=os.environ.get("WEBHOOK_SECRET","")
    if not secret: fail("BRIDGE_CONFIGURATION")
    action="wb_current_watchdog_"+mode.lower()
    payload={"token":secret,"action":action,"alias":alias,"mode":mode}
    if mode=="INSTALL":payload["confirm"]="WB_CURRENT_WATCHDOG_V1"
    req=urllib.request.Request("https://script.google.com/macros/s/"+deployment+"/exec",
        data=json.dumps(payload,separators=(",",":")).encode(),headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(req,timeout=420) as response:
        raw=response.read(32769)
        if len(raw)>32768:fail("BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(raw)
    if not (result.get("ok") is True and result.get("action")==action and result.get("alias")==alias):
        for code in re.findall(r"\bWB_(?:CURRENT|WATCHDOG)_[A-Z0-9_]{1,60}\b",str(result.get("error",""))):
            if code in SAFE_CODES:fail(code)
        fail("BRIDGE_REJECTED")
    return result

def safe_error(exc):
    if isinstance(exc,ValueError) and (str(exc) in SAFE_CODES or str(exc) in {"BRIDGE_CONFIGURATION","BRIDGE_RESPONSE_TOO_LARGE","BRIDGE_REJECTED","BRIDGE_PROOF_MISMATCH","BRIDGE_INSTALL_MISMATCH","BRIDGE_STATUS_MISMATCH"}):
        return str(exc)
    return type(exc).__name__

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--mode",choices=("probe","probe_install","status","batch_plan_probe"),default="probe")
    parser.add_argument("--scope",choices=("all",*ALIASES),default="all")
    args=parser.parse_args()
    failed=False
    for alias in ALIASES if args.scope=="all" else (args.scope,):
        tag="WB_WATCHDOG_"+alias.upper()
        try:
            if args.mode=="status":
                v=call(alias,"STATUS")
                count=v.get("trigger_count")
                if type(count) is not int or count<0 or type(v.get("enabled")) is not bool:fail("BRIDGE_STATUS_MISMATCH")
                last=v.get("last") or {}
                status=last.get("status","NONE")
                if status not in SAFE_CODES|{"NONE","READBACK_PASS","SKIPPED_FRESH","SKIPPED_FRESH_UNDER_LEASE","SKIPPED_AUTH_BACKOFF","DISABLED"}:status="UNKNOWN"
                print(f"{tag}_STATUS=triggers:{count} enabled:{v['enabled']} last:{status}",flush=True)
                continue
            if args.mode=="batch_plan_probe":
                result=call(alias,"BATCH_PLAN_PROBE")
                plan=result.get("plan") or {}
                if (result.get("probe") is not True or result.get("native_write") is not False or
                    not all(type(result.get(k)) is int and result[k]>0 for k in ("source_rows","requested","matched")) or
                    type(result.get("sourceMs")) is not int or result["sourceMs"]<0 or
                    not all(type(plan.get(k)) is int and plan[k]>=0 for k in ("requestCount","readRanges","valueCells","planningMs")) or
                    type(plan.get("gridGrowth")) is not bool):fail("BRIDGE_PROOF_MISMATCH")
                # Timing and plan size only, no raw rows or values.
                print(f"{tag}_BATCH_PLAN=PASS source_ms:{result['sourceMs']} planning_ms:{plan['planningMs']} read_ranges:{plan['readRanges']} request_count:{plan['requestCount']} value_cells:{plan['valueCells']} grid_growth:{plan['gridGrowth']}",flush=True)
                continue
            result=call(alias,"PROBE")
            if result.get("probe") is not True or not all(type(result.get(k)) is int and result[k]>0 for k in ("source_rows","requested","matched")):fail("BRIDGE_PROOF_MISMATCH")
            print(f"{tag}_PROBE=PASS scope={result['matched']} coverage={result['source_rows']}/{result['requested']}",flush=True)
            if args.mode=="probe_install":
                # Server independently repeats native read-only proof before creating its exact trigger.
                installed=call(alias,"INSTALL")
                if installed.get("trigger_count")!=1 or installed.get("interval_minutes")!=15 or installed.get("stale_minutes")!=45:fail("BRIDGE_INSTALL_MISMATCH")
                print(f"{tag}_INSTALL=PASS triggers=1 check=15min stale=45min",flush=True)
        except Exception as exc:
            print(f"{tag}_BLOCKED={safe_error(exc)}",flush=True)
            failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(main())
    except Exception as exc:
        print("WB_WATCHDOG_SETUP_BLOCKED="+safe_error(exc))
        sys.exit(1)
