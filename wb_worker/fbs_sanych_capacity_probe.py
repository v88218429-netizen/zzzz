"""Read-only native Sanych capacity/status check after dedicated worker deploy.
No WB token, status poll, native write, timer install, cursor or lease change.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
def need(ok,code):
    if not ok:raise RuntimeError("FBS_CAPACITY_PROOF_"+code)
def validate(r):
    need(isinstance(r,dict) and r.get("ok") is True and r.get("action")=="fbs_status_capacity_probe" and r.get("client")=="SANYCH","SCOPE")
    need(r.get("native_writes")==0 and r.get("source_requests")==0,"READ_ONLY")
    keys=["allocated_cells","headroom","order_rows","order_columns","history_rows","history_columns","reserve_cells","max_events","soft_cap","performance_warning_threshold"]
    need(all(type(r.get(k)) is int and r[k]>=0 for k in keys),"METRICS")
    need(r["soft_cap"]==11_000_000 and r["performance_warning_threshold"]==9_950_000 and r["headroom"]==max(0,r["soft_cap"]-r["allocated_cells"]) and r["reserve_cells"]==10000
         and r["history_columns"]>=12 and r["order_columns"]>=23 and r["tail_proof"]=="CONSERVATIVE_FULL_GRID","GRID")
    need(r["max_events"]==max(0,r["headroom"]-r["reserve_cells"])//r["history_columns"]
         and type(r.get("warning")) is bool and r["warning"]==(r["headroom"]<=50000)
         and type(r.get("performance_warning")) is bool and r["performance_warning"]==(r["allocated_cells"]>=r["performance_warning_threshold"]),"BUDGET")
    need(r.get("trigger_count")==1 and r.get("enabled") is True,"EXISTING_TIMER")
    status=r.get("last_status")
    need(status is None or isinstance(status,str) and re.fullmatch(r"[A-Z0-9_]{1,70}",status),"STATUS")
    observed=r.get("last_observed_at")
    need(observed is None or isinstance(observed,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T[0-9:.]+Z",observed),"STAMP")
    return {"client":"SANYCH","headroom":r["headroom"],"reserve_cells":r["reserve_cells"],"max_events":r["max_events"],"warning":r["warning"],"soft_cap":r["soft_cap"],"performance_warning":r["performance_warning"],"performance_warning_threshold":r["performance_warning_threshold"],"tail_proof":r["tail_proof"],
            "trigger_count":1,"enabled":True,"last_status":status,"last_observed_at":observed,"native_writes":0,"source_requests":0}
def sanitized_response(r):
    # doPost can return an error stack. Never print raw error, stack, actual
    # action/client value, HTTP body, token, or any native workbook identifier.
    obj=isinstance(r,dict)
    err=str(r.get("error","")) if obj else ""
    allowed=("FBS_POLL_GRID_SCOPE","FBS_POLL_GRID_SCHEMA","FBS_POLL_GRID_CAPACITY",
             "FBS_WATCHDOG_CAPACITY_SCOPE","FBS_WATCHDOG_CLIENT","FBS_WATCHDOG_ROUTE",
             "FBS_POLL_TARGET_OR_TIMEZONE","FBS_POLL_SCHEMA","FBS_POLL_SHEETS_MISSING",
             "FBS_WATCHDOG_INTERNAL","UNKNOWN_ACTION","UNAUTHORIZED","SELLMONITOR_WEBHOOK_HASH_NOT_COMPILED")
    code=next((x for x in allowed if re.search(r"\b"+re.escape(x)+r"\b",err)),"")
    if not code:
        if re.search(r"\bTypeError\b",err):code="TYPE_ERROR"
        elif re.search(r"\bReferenceError\b",err):code="REFERENCE_ERROR"
        elif re.search(r"GoogleJsonResponseException|Service Spreadsheets failed|API call to sheets\.",err,re.I):code="SHEETS_SERVICE_ERROR"
        elif re.search(r"authorization is required|permission to call|not have permission",err,re.I):code="SERVICE_AUTHORIZATION_ERROR"
        else:code="OTHER_SERVER_ERROR" if err else "NO_ERROR_FIELD"
    return {"response_object":obj,"ok_true":obj and r.get("ok") is True,
            "action_matched":obj and r.get("action")=="fbs_status_capacity_probe",
            "client_matched":obj and r.get("client")=="SANYCH",
            "server_error_code":code}
def run(diagnostic=False):
    secret=os.environ.get("GOOGLE_BRIDGE_KEY","")
    need(bool(secret),"AUTH")
    workflow=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",workflow,re.MULTILINE)
    need(len(urls)==1,"BRIDGE_CONFIG")
    req=urllib.request.Request(urls[0],method="POST",data=json.dumps({"token":secret,"action":"fbs_status_capacity_probe","client":"SANYCH"}).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=120) as resp:r=json.load(resp)
    except urllib.error.HTTPError as ex:
        if diagnostic:print("FBS_SANYCH_CAPACITY_DIAGNOSTIC="+json.dumps({"http_status":int(ex.code)}),flush=True)
        raise RuntimeError("FBS_CAPACITY_PROOF_NETWORK") from None
    except (urllib.error.URLError,OSError,TimeoutError,ValueError):
        raise RuntimeError("FBS_CAPACITY_PROOF_NETWORK") from None
    try:out=validate(r)
    except RuntimeError:
        if diagnostic:print("FBS_SANYCH_CAPACITY_DIAGNOSTIC="+json.dumps(sanitized_response(r)),flush=True)
        raise
    print("FBS_SANYCH_CAPACITY_PROOF="+json.dumps(out),flush=True)
def check_push_path_isolation():
    import fnmatch
    root=Path(__file__).resolve().parents[1]
    changed=("wb_worker/fbs_sanych_capacity_probe.py",".github/workflows/wb-fbs-capacity-proof-diagnostic.yml")
    production=("sellmonitor-github-deploy.yml","wb-github-runtime.yml","ozon-summary-orders-sync.yml",
                "wb-sellmonitor-finance-publish.yml","wb-content-manager-sync.yml","wb-current-funnel-light.yml",
                "wb-fbs-github-recovery.yml","wb-fbs-supply-sync.yml","wb-fbs-status-only-autonomous.yml")
    for name in production:
        text=(root/".github/workflows"/name).read_text()
        match=re.search(r"^  push:\s*\n([\s\S]*?)(?=^  [A-Za-z_][A-Za-z_0-9-]*:|^permissions:|^jobs:|\Z)",text,re.M)
        if not match:continue
        block=match.group(1)
        paths=re.search(r"^    paths:\s*\n((?:      -[^\n]*\n?)+)",block,re.M)
        need(paths is not None,"DIAGNOSTIC_PATH_GUARD")
        patterns=[x.strip().strip('"').strip("'") for x in re.findall(r"^      -\s*(.+)$",paths.group(1),re.M)]
        need(not any(fnmatch.fnmatch(path,pattern) for path in changed for pattern in patterns),"DIAGNOSTIC_PATH_GUARD")
def check():
    check_push_path_isolation()
    r={"ok":True,"action":"fbs_status_capacity_probe","client":"SANYCH","native_writes":0,"source_requests":0,
        "allocated_cells":10_950_000,"headroom":50_000,"soft_cap":11_000_000,"performance_warning_threshold":9_950_000,"performance_warning":True,"order_rows":50000,"order_columns":80,"history_rows":100000,
        "history_columns":20,"reserve_cells":10000,"max_events":2000,"tail_proof":"CONSERVATIVE_FULL_GRID","warning":True,
        "trigger_count":1,"enabled":True,"last_status":"READBACK_PASS","last_observed_at":"2026-12-24T15:00:00.000Z"}
    assert validate(r)["max_events"]==2000
    assert "order_rows" not in validate(r) and "allocated_cells" not in validate(r) and "history_rows" not in validate(r)
    d=sanitized_response({"ok":False,"error":"Error: FBS_POLL_GRID_SCOPE at PRIVATE-SYNTHETIC-ID and sensitive body"})
    assert d["server_error_code"]=="FBS_POLL_GRID_SCOPE" and "PRIVATE-SYNTHETIC-ID" not in json.dumps(d)
    assert sanitized_response({"ok":False,"error":"ReferenceError: private value"})["server_error_code"]=="REFERENCE_ERROR"
    assert sanitized_response({"ok":False,"error":"Error: UNKNOWN_ACTION: private action"})["server_error_code"]=="UNKNOWN_ACTION"
    for bad in [{"native_writes":1},{"source_requests":1},{"client":"AIR"},{"max_events":9999},{"trigger_count":2},{"soft_cap":10_000_000},{"performance_warning":False},{"performance_warning_threshold":10_000_000}]:
        try:validate({**r,**bad})
        except RuntimeError:pass
        else:raise AssertionError("reject bad proof")
if __name__=="__main__":
    try:
        if sys.argv[1:]==["--check"]:check()
        elif sys.argv[1:]==["--diagnostic"]:run(diagnostic=True)
        elif not sys.argv[1:]:run()
        else:raise RuntimeError("FBS_CAPACITY_PROOF_MODE")
    except Exception as exc:
        v=str(exc);code=v if re.fullmatch(r"FBS_CAPACITY_PROOF_[A-Z0-9_]{1,80}",v) else "UNCLASSIFIED"
        print("FBS_SANYCH_CAPACITY_PROOF_BLOCKED="+json.dumps({"code":code}),flush=True)
        raise SystemExit(1) from None
