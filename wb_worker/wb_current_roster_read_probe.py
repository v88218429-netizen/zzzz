"""Read-only native roster read timing comparison, no WB external source requests."""
import json,os,re,sys,urllib.request
from wb_current_watchdog_admin import deployment_config
from wb_current_funnel_light import GoogleResponseRedirect
def main():
    key=os.environ.get("WEBHOOK_SECRET","")
    if not key:raise RuntimeError("BRIDGE_CONFIGURATION")
    req=urllib.request.Request("https://script.google.com/macros/s/"+deployment_config()+"/exec",
      data=json.dumps({"token":key,"action":"wb_current_roster_read_probe","mode":"PROBE"}).encode(),
      headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(req,timeout=420) as response:
        raw=response.read(32769)
        if len(raw)>32768:raise RuntimeError("BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(raw)
    if not(result.get("ok") is True and result.get("action")=="wb_current_roster_read_probe" and result.get("probe") is True and result.get("native_write") is False and result.get("source_api") is False):
        safe=set(("WB_CURRENT_ROSTER_PROBE_MODE WB_CURRENT_ROSTER_ADVANCED_RANGE WB_CURRENT_ROSTER_ADVANCED_WIDTH WB_CURRENT_ROSTER_COMPARE_MISMATCH WB_CURRENT_DUP_RNP_SKU WB_CURRENT_EMPTY_RNP WB_CURRENT_RNP_TAB").split())
        for code in re.findall(r"\bWB_CURRENT_[A-Z0-9_]{1,60}\b",str(result.get("error",""))):
            if code in safe:raise RuntimeError(code)
        raise RuntimeError("BRIDGE_REJECTED")
    rows=result.get("results")
    if not isinstance(rows,list) or len(rows)!=3 or {x.get("alias") for x in rows}!={"ap","aa","yv"}:raise RuntimeError("BRIDGE_SCOPE")
    for x in rows:
        if x.get("exact") is not True or not all(type(x.get(k)) is int and x[k]>=0 for k in ("rows","value_cells","sku_count","native_ms","advanced_ms")):raise RuntimeError("BRIDGE_PROOF")
        print("WB_ROSTER_READ_COMPARE="+json.dumps({k:x[k] for k in ("alias","rows","value_cells","sku_count","native_ms","advanced_ms","exact")},sort_keys=True),flush=True)
if __name__=="__main__":
    try:main()
    except Exception as e:
        s=str(e)
        print("WB_ROSTER_READ_COMPARE_BLOCKED="+s if isinstance(e,RuntimeError) and re.fullmatch(r"(?:BRIDGE|WB_CURRENT)_[A-Z0-9_]+",s) else "WB_ROSTER_READ_COMPARE_BLOCKED="+type(e).__name__,flush=True)
        sys.exit(1)
