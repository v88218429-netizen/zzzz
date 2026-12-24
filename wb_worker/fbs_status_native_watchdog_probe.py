"""Read-only native FBS watchdog source identity probe; no timers installed."""
import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

CLIENTS={"SANYCH","AIR","HOZYAYUSHKA"}
def main():
    client=os.environ["FBS_CLIENT"]
    if client not in CLIENTS: raise RuntimeError("FBS_WATCHDOG_CLIENT")
    # Reuse the already configured, authenticated FBS receiver.
    workflow=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",workflow,re.MULTILINE)
    if len(urls)!=1: raise RuntimeError("FBS_WATCHDOG_BRIDGE_CONFIG")
    payload={"token":os.environ["GOOGLE_BRIDGE_KEY"],"action":"fbs_status_watchdog_probe","client":client}
    req=urllib.request.Request(urls[0],method="POST",data=json.dumps(payload).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=355) as response:
            result=json.load(response)
    except urllib.error.HTTPError as ex:
        raise RuntimeError("FBS_WATCHDOG_BRIDGE_HTTP_"+str(ex.code)) from None
    except (urllib.error.URLError,OSError,TimeoutError,ValueError):
        raise RuntimeError("FBS_WATCHDOG_BRIDGE_NETWORK_OR_JSON") from None
    if not isinstance(result,dict) or result.get("ok") is not True or result.get("action")!="fbs_status_watchdog_probe" or result.get("client")!=client:
        error=str(result.get("error","")) if isinstance(result,dict) else ""
        code=re.search(r"\b(?:FBS_WATCHDOG_[A-Z0-9_]+|FBS_POLL_[A-Z0-9_]+|WB_WATCHDOG_[A-Z0-9_]+|UNKNOWN_ACTION|UNAUTHORIZED)\b",error)
        raise RuntimeError("FBS_WATCHDOG_PROBE_REJECTED:"+(code.group(0) if code else "UNCLASSIFIED")) from None
    if result.get("probe") is not True or not 1<=result.get("requested",0)<=3 or result.get("matched")!=result["requested"] or result.get("native_writes")!=0:
        raise RuntimeError("FBS_WATCHDOG_PROBE_MISMATCH")
    print("FBS_STATUS_WATCHDOG_PROBE="+json.dumps({"client":client,"matched":result["matched"],"requested":result["requested"],"scanned":result["scanned"],"native_writes":0}),flush=True)
if __name__=="__main__":
    main()
