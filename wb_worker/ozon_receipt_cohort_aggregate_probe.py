"""Ozon private aggregate PROBE only. Never calls COMPACT_LIVE."""
import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
import ozon_receipt_refusal_read_only_proof as proof
import ozon_receipt_cohort_aggregate as aggregate

def run(store):
    proof.need(store in aggregate.ACCOUNTS,"PROBE_SCOPE")
    client=proof.identifier(os.environ.get("OZON_"+store+"_CLIENT_ID"),"CLIENT_ID")
    key=os.environ.get("OZON_"+store+"_API_KEY","")
    secret=os.environ.get("GOOGLE_BRIDGE_KEY","")
    proof.need(bool(key) and bool(secret),"PROBE_AUTH")
    def fetch(path,body):
        time.sleep(0.25)
        return proof.safe_post(client,key,path,body)
    body=aggregate.make_payload(store,client,secret,fetch,dt.datetime.now(dt.timezone.utc),mode="PROBE")
    proof.need(body.get("mode")=="PROBE","PROBE_MODE")
    workflow=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",workflow,re.MULTILINE)
    proof.need(len(urls)==1,"PROBE_BRIDGE_CONFIG")
    req=urllib.request.Request(urls[0],method="POST",data=json.dumps(body,separators=(",",":")).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=355) as response:
            result=json.load(response)
    except urllib.error.HTTPError as ex:
        raise RuntimeError("OZON_RECEIPT_PROBE_HTTP_"+str(ex.code)) from None
    except (urllib.error.URLError,OSError,TimeoutError,ValueError):
        raise RuntimeError("OZON_RECEIPT_PROBE_NETWORK_OR_JSON") from None
    if not isinstance(result,dict) or result.get("ok") is not True:
        error=str(result.get("error","")) if isinstance(result,dict) else ""
        code=re.search(r"\b(?:OZON_RC_[A-Z0-9_]+|OZON_SUMMARY_WRITER_[A-Z0-9_]+|UNKNOWN_ACTION|UNAUTHORIZED)\b",error)
        raise RuntimeError("OZON_RECEIPT_PROBE_REJECTED_"+(code.group(0) if code else "UNCLASSIFIED")) from None
    proof.need(result.get("action")==body["action"] and result.get("cabinet")==body["target_cabinet"]
               and result.get("source_digest")==body["source_digest"] and result.get("probe") is True
               and result.get("readback") is False and result.get("native_writes")==0 and type(result.get("new_rows")) is int,"PROBE_READBACK_CONTRACT")
    a=body["canonical"];expected=sum(len(a[i]) for i in (7,8,9,10))
    if result.get("idempotent") is True:
        proof.need(result["new_rows"]==0 and result.get("existing_readback_verified") is True,"PROBE_IDEMPOTENT_CONTRACT")
    else:
        proof.need(result.get("idempotent") is False and result["new_rows"]==expected,"PROBE_ROW_COUNT")
    stats=a[6]
    print("OZON_PRIVATE_AGGREGATE_PROBE="+json.dumps({"store":store,"account_schema_digest_verified":True,
        "company_verified_source_rows":stats[1],"receipt_units":stats[3],"receipt_original_date_missing_units":stats[4],
        "cohort_postings":stats[5],"cohort_units":{"delivered":sum(r[2] for r in a[9]),"canceled":sum(r[3] for r in a[9]),"unresolved":sum(r[4] for r in a[9])},
        "receipt_coverage_days":len(a[8]),"cohort_coverage_days":len(a[10]),"planned_hidden_rows":result["new_rows"],"scope_rows":expected,"existing_snapshot_verified":result.get("existing_readback_verified") is True,"native_writes":0}),flush=True)
if __name__=="__main__":
    try:run(os.environ.get("OZON_STORE",""))
    except Exception as exc:
        v=str(exc);code=v if re.fullmatch(r"OZON_(?:RECEIPT|RC)_[A-Z0-9_]{1,120}",v) else "UNCLASSIFIED"
        print("OZON_PRIVATE_AGGREGATE_PROBE_BLOCKED="+json.dumps({"code":code}),flush=True)
        raise SystemExit(1) from None
