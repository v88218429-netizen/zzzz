"""Build the private aggregate-only Ozon source contract, no runnable writer.

Receipt date is logistic.return_date MSK; original order processing date
requires exact own posting/SKU/order join. Mature posting status counts are
not called net buyout. No posting, return, buyer, or order IDs in payload.
"""
from __future__ import annotations
from collections import Counter
import datetime as dt
import hashlib
import hmac
import json
import ozon_receipt_refusal_read_only_proof as proof

ACCOUNTS={"DOM":"1","HOZYAYUSHKA":"2"}
SCHEMA="OZON_RECEIPT_COHORT_AGGREGATE_V1"
def canonical_json(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"))
def exact_original_dates(fetch,rows):
    cache={};dates={};missing=0
    for r in rows:
        key=(r["posting"],r["schema"])
        if key not in cache:
            path={"fbo":"/v2/posting/fbo/get","fbs":"/v3/posting/fbs/get","rfbs":"/v3/posting/fbs/get"}.get(r["schema"])
            if path is None:cache[key]=None
            else:
                try:
                    response=fetch(path,{"posting_number":r["posting"],"with":{"analytics_data":False,"financial_data":False}})
                    cache[key]=response.get("result") if isinstance(response,dict) else None
                except RuntimeError as exc:
                    # Missing originals may be separately labelled; do not
                    # fabricate dates or discard exact source return counts.
                    if str(exc) not in {"OZON_RECEIPT_HTTP_400","OZON_RECEIPT_HTTP_404"}:raise
                    cache[key]=None
        p=cache[key]
        day=""
        if isinstance(p,dict) and p.get("posting_number")==r["posting"]:
            own_order=r.get("order_id")
            order_ok=own_order is not None and p.get("order_id") is not None and str(p["order_id"])==str(own_order)
            items=p.get("products")
            exact=order_ok and isinstance(items,list) and any(isinstance(i,dict) and str(i.get("sku"))==r["sku"] for i in items)
            ts=proof.aware(p.get("in_process_at") or p.get("created_at"))
            if exact and ts is not None and ts<=r["return_date"]:
                day=ts.astimezone(proof.MSK).date().isoformat()
        dates[(r["posting"],r["sku"],r["return_date"].isoformat())]=day
        if not day:missing+=r["qty"]
    return dates,missing
def make_payload(store,client_id,secret,fetch,now,mode="PROBE"):
    proof.need(store in ACCOUNTS and mode in {"PROBE","COMPACT_LIVE"},"AGG_SCOPE")
    proof.need(isinstance(secret,str) and bool(secret),"AGG_AUTH")
    client_id=proof.identifier(client_id,"CLIENT_ID")
    end=now.astimezone(dt.timezone.utc).replace(microsecond=0)
    first=end.astimezone(proof.MSK).date()-dt.timedelta(days=30)
    start=dt.datetime.combine(first,dt.time(),proof.MSK).astimezone(dt.timezone.utc)
    result,selected=proof.collect_returns(fetch,client_id,start,end)
    explicit=sum(v for k,v in result["reason_categories"].items() if k.startswith("explicit_receipt_"))
    proof.need(result["source_rows"]==result["company_verified_rows"] and explicit==len(selected)
               and result["explicit_receipt_valid_rows"]==len(selected),"AGG_RECEIPT_COVERAGE")
    # Exact original-date join is fully attempted; missing is separately
    # tracked and never inferred from the source return date.
    dates,missing_original=exact_original_dates(fetch,selected)
    cube=Counter()
    for r in selected:
        event=r["return_date"].astimezone(proof.MSK).date().isoformat()
        original=dates[(r["posting"],r["sku"],r["return_date"].isoformat())]
        cube[(event,original,r["sku"])]+=r["qty"]
    receipt_rows=[[e,o,sku,n] for (e,o,sku),n in sorted(cube.items())]
    receipt_coverage=[];day=first;today=end.astimezone(proof.MSK).date()
    while day<=today:
        ds=day.isoformat();part=[r for r in receipt_rows if r[0]==ds]
        total=sum(r[3] for r in part);known=sum(r[3] for r in part if r[1])
        receipt_coverage.append([ds,"FULL_CLOSED" if day<today else "CURRENT_PARTIAL",total,known,total-known])
        day+=dt.timedelta(days=1)
    proof.need(sum(r[3] for r in receipt_rows)==result["explicit_receipt_valid_units"]
               and sum(r[4] for r in receipt_coverage)==missing_original,"AGG_RECEIPT_RECONCILE")
    cohort=proof.collect_cohorts(fetch,end,selected,{"valid_rows":len(selected)},include_cube=True)
    stats=[result["source_rows"],result["company_verified_rows"],len(selected),result["explicit_receipt_valid_units"],missing_original,
           cohort["cohort_postings"],cohort["duplicate_postings_merged"],cohort["receipt_join_mismatch"]]
    # Explicit aggregate only; no private record-level identifiers (SKU is
    # the business grouping key inside the authorized private book).
    canonical=[SCHEMA,ACCOUNTS[store],first.isoformat(),today.isoformat(),
               cohort["mature_order_date_from"],cohort["mature_order_date_to"],stats,
               receipt_rows,receipt_coverage,cohort["cohort_rows"],cohort["cohort_coverage"]]
    digest=hashlib.sha256(canonical_json(canonical).encode()).hexdigest()
    observed=dt.datetime.now(dt.timezone.utc).isoformat()
    signature=hmac.new(secret.encode(),(digest+"|"+observed+"|"+mode).encode(),hashlib.sha256).hexdigest()
    return {"action":"publish_ozon_receipt_cohort_aggregate","mode":mode,"token":secret,
            "source":SCHEMA,"target_cabinet":ACCOUNTS[store],"complete":True,"completed_accounts":[ACCOUNTS[store]],
            "observed_at":observed,"source_digest":digest,"signature":signature,
            "canonical":canonical}


def prepare_initial_live_payload(probe_payload,probe_result,secret):
    """Pure future client preparation; no network/write; dispatcher remains PROBE-only.

    Only reuse the exact same private canonical snapshot and server-native
    authorized preflight. Never refetch or manufacture a new payload between
    preflight and apply. Caller must separately be authorized for live mode.
    """
    import copy
    import re
    p=probe_payload;r=probe_result
    proof.need(p.get("mode")=="PROBE" and p.get("request_initial_apply_preflight") is True
               and p.get("token")==secret and isinstance(secret,str) and bool(secret),"INITIAL_CLIENT_SCOPE")
    digest=hashlib.sha256(canonical_json(p["canonical"]).encode()).hexdigest()
    expected=sum(len(p["canonical"][i]) for i in [7,8,9,10])
    proof.need(p.get("source_digest")==digest and r.get("ok") is True and r.get("action")==p.get("action")
               and r.get("cabinet")==p.get("target_cabinet") and r.get("source_digest")==digest
               and r.get("probe") is True and r.get("readback") is False and r.get("native_writes")==0
               and r.get("idempotent") is False and r.get("initial_apply_possible") is True
               and r.get("authorized_private_preflight") is True and r.get("new_rows")==expected
               and 0<expected<=1200,"INITIAL_CLIENT_PREFLIGHT")
    proof.need(isinstance(r.get("initial_apply_permit_id"),str) and re.fullmatch(r"[A-Za-z0-9_-]{20,100}",r["initial_apply_permit_id"])
               and isinstance(r.get("preflight_sha256"),str) and re.fullmatch(r"[a-f0-9]{64}",r["preflight_sha256"]),"INITIAL_CLIENT_PERMIT")
    out=copy.deepcopy(p)
    out.pop("request_initial_apply_preflight",None)
    out.update(mode="COMPACT_LIVE",initial_apply_permit_id=r["initial_apply_permit_id"],
               preflight_sha256=r["preflight_sha256"],preflight_new_rows=expected)
    out["signature"]=hmac.new(secret.encode(),(digest+"|"+out["observed_at"]+"|COMPACT_LIVE").encode(),hashlib.sha256).hexdigest()
    return out
