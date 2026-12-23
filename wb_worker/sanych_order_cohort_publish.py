"""Publish the validated AP cohort report to the separately scoped owner bridge."""
import json, os, re, sys, time, urllib.error, urllib.request
from pathlib import Path
from datetime import date

# Apps Script execution quota is 6 minutes; leave 30 seconds for the HTTP
# response/redirect. A timeout is still ambiguous and must never retry the write.
PUBLISH_TIMEOUT_SECONDS = 390

def main():
    report=Path(sys.argv[1])
    payload=json.loads(report.read_text(encoding="utf-8"))
    did=os.environ.get("SANYCH_ORDER_COHORT_BRIDGE_ID","")
    secret=os.environ.get("SANYCH_ORDER_COHORT_BRIDGE_TOKEN","")
    if not re.fullmatch(r"[A-Za-z0-9_-]{30,200}",did) or not re.fullmatch(r"[A-Za-z0-9_-]{32,120}",secret):
        raise RuntimeError("CLOUD_SCOPED_CONFIG_MISSING")
    if (date.fromisoformat(payload["end"])-date.fromisoformat(payload["start"])).days!=44:
        raise RuntimeError("CLOUD_WINDOW_INVALID")
    req=urllib.request.Request("https://script.google.com/macros/s/"+did+"/exec",
        data=json.dumps({"token":secret,"action":"cohort_99_refresh","payload":payload}).encode("utf-8"),
        headers={"Content-Type":"application/json"},method="POST")
    for wait in (20, 35, None):
        try:
            # Retry a confirmed pre-write lease refusal only; transport ambiguity never retries blindly.
            with urllib.request.urlopen(req,timeout=PUBLISH_TIMEOUT_SECONDS) as response:
                result=json.load(response)
        except (OSError,ValueError):
            raise RuntimeError("NATIVE_WRITE_UNCONFIRMED_NO_BLIND_RETRY") from None
        if result.get("ok") is False and result.get("error")=="LEASE_BUSY" and wait is not None:
            time.sleep(wait)
            continue
        break
    if not (result.get("ok") is True and result.get("action")=="cohort_99_refresh" and
            result.get("result",{}).get("written") is True and result.get("result",{}).get("verified",0)>0):
        err=str(result.get("error",""))
        raise RuntimeError(err if re.fullmatch(r"[A-Z_]{1,60}",err) else "NATIVE_WRITE_REJECTED")
    print("SANYCH_ORDER_COHORT_NATIVE_READBACK=PASS")
if __name__=="__main__":
    try: main()
    except Exception as error:
        print(str(error) if isinstance(error,RuntimeError) and re.fullmatch(r"[A-Z_]{1,80}",str(error))
              else "SANYCH_ORDER_COHORT_PUBLISH_UNCONFIRMED",file=sys.stderr)
        sys.exit(1)
