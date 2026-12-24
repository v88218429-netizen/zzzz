"""Order Feed live READ-ONLY proof per already authorized WB account.

Reuse the identical current-funnel token/catalog and native probe route for
account identity. No publish/apply action, no raw row/ID output, no artifacts.
A later private native manifest is needed for exact RNP SKU mapping.
"""
import asyncio
import datetime as dt
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
import wb_current_funnel_light as current
import wb_receipt_refusal_source as receipt

def run(alias):
    if alias not in current.SHOPS: raise RuntimeError("WB_RECEIPT_ACCOUNT_SCOPE")
    token=os.environ.get(current.SHOPS[alias][1],"")
    if not token: raise RuntimeError("WB_RECEIPT_TOKEN_MISSING")
    workflow=(Path(__file__).resolve().parents[1]/".github/workflows/wb-current-funnel-light.yml").read_text()
    deployments=re.findall(r"^\s+WEBAPP_DEPLOYMENT_ID:\s*([A-Za-z0-9_-]+)\s*$",workflow,re.MULTILINE)
    if len(deployments)!=1: raise RuntimeError("WB_RECEIPT_BRIDGE_CONFIG")
    os.environ["WEBAPP_DEPLOYMENT_ID"]=deployments[0]
    source=asyncio.run(current.collect(alias,token))
    account=current.bridge_retry(alias,source,probe=True)
    if account.get("probe") is not True or account.get("readback") is not False or account.get("matched",0)<=0:
        raise RuntimeError("WB_RECEIPT_ACCOUNT_PROBE")
    catalog={str(n) for n in source["catalog"]}
    # Scope is verified current catalog, not native RNP SKU manifest. This is
    # a proof only; unknown RNP coverage remains unclaimed until private relay.
    identity={"known":catalog,"catalog":catalog,"scope_kind":"VERIFIED_CATALOG_ONLY",
        "manifest_sha256":hashlib.sha256(json.dumps(sorted(catalog),separators=(",",":")).encode()).hexdigest(),
        "matched":account["matched"]}
    start,end=receipt.window(dt.datetime.now(dt.timezone.utc))
    n=0
    def page(body):
        nonlocal n
        if n:time.sleep(61)
        n+=1
        req=urllib.request.Request(receipt.ORDER_FEED,method="POST",data=json.dumps(body).encode(),
            headers={"Authorization":token,"Content-Type":"application/json","Accept":"application/json"})
        try:
            with urllib.request.urlopen(req,timeout=120) as resp:return json.load(resp)
        except urllib.error.HTTPError as ex:
            raise RuntimeError("WB_RECEIPT_HTTP_"+str(ex.code)) from None
        except (urllib.error.URLError,OSError,TimeoutError,ValueError):
            raise RuntimeError("WB_RECEIPT_NETWORK_OR_JSON") from None
    data=receipt.collect_pages(page,alias,start,end,identity)
    print("WB_RECEIPT_READ_ONLY_PROOF="+json.dumps({"account":alias,"native_account_match":account["matched"],
        "verified_catalog":len(catalog),"complete":data["complete"],"pages":data["pages"],
        "source_rows":data["source_rows"],"linked_unique":data["linked_unique"],
        "unlinked_defects":data["unlinked_defects"],"receipt_count":data["receipt_count"],
        "outside_verified_catalog":data["unknown_scope_receipts"],"closed_days":sum(x["closed"] for x in data["coverage"]),
        "current_day_partial":True,"native_writes":0,"snapshot_timestamp":data["snapshot_timestamp"]}),flush=True)
def main():
    alias=os.environ.get("WB_RECEIPT_ACCOUNT","")
    try: run(alias)
    except Exception as exc:
        # Never output exception details containing raw source/HTTP response.
        value=str(exc)
        code=value if re.fullmatch(r"(?:WB_RECEIPT|WB_CURRENT)_[A-Z0-9_]{1,60}",value) else current.safe_error(exc)
        if not re.fullmatch(r"[A-Za-z0-9_]{1,100}",code):code="UNCLASSIFIED"
        print("WB_RECEIPT_READ_ONLY_BLOCKED="+json.dumps({"account":alias if alias in current.SHOPS else "unknown","code":code}),flush=True)
        return 1
    return 0
if __name__=="__main__":
    raise SystemExit(main())
