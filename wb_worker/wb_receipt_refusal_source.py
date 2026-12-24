"""WB receipt-refusal source contract. No production writes or runnable workflow.

Official Order Feed: status=cancel, cancelType=receipt (PVZ or courier).
Every linked SRID is a unit. Period selects current status time, not order time.
Only an opaque snapshot walked through an explicit empty page is complete.
The aggregate cube contains no buyer/assembly IDs and preserves both date axes.
"""
from __future__ import annotations
from collections import Counter
import datetime as dt
import hashlib
import json
import re
import time

MSK=dt.timezone(dt.timedelta(hours=3))
ALIASES={"ap","aa","yv"}
ORDER_FEED="https://seller-analytics-api.wildberries.ru/api/analytics/v1/order-feed"
PRICE_CATALOG="https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter"
STATUSES={"created","buyout","cancel","return","returnDefective"}
CANCEL_TYPES={"app","receipt","expire","other"}
LIMIT=10000

def need(ok,code):
    if not ok: raise RuntimeError("WB_RECEIPT_"+code)

def opaque(value,code):
    need(isinstance(value,str) and 0<len(value)<=512 and value==value.strip()
         and not any(ord(c)<32 or ord(c)==127 for c in value),code)
    return value

def identifier(value,code):
    # Decimal identifiers only, never treat bool/float or formatted numbers as IDs.
    need(type(value) is int or (isinstance(value,str) and re.fullmatch(r"[1-9][0-9]{0,19}",value)),code)
    value=int(value)
    need(0<value<=2**64-1,code)
    return str(value)

def timestamp(value,code):
    need(isinstance(value,str) and bool(re.search(r"(?:Z|[+-]\d{2}:\d{2})$",value)),code)
    try: result=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
    except (ValueError,TypeError): raise RuntimeError("WB_RECEIPT_"+code) from None
    need(result.tzinfo is not None,code)
    return result.astimezone(MSK)

def window(now):
    need(isinstance(now,dt.datetime) and now.tzinfo is not None,"NOW_ZONE")
    end=now.astimezone(MSK).replace(microsecond=0)
    start=dt.datetime.combine(end.date()-dt.timedelta(days=30),dt.time(),MSK)
    need(dt.timedelta(0)<=end-start<=dt.timedelta(days=31),"WINDOW")
    return start,end

def scope_digest(alias,own,others):
    need(alias in ALIASES and isinstance(others,dict) and set(others)==ALIASES-{alias},"SCOPE_ALIAS")
    own=[identifier(x,"SCOPE_ID") for x in own]
    normalized={a:[identifier(x,"SCOPE_ID") for x in ids] for a,ids in others.items()}
    need(bool(own) and len(own)==len(set(own)) and all(v and len(v)==len(set(v)) for v in normalized.values()),"SCOPE_DUP_EMPTY")
    return hashlib.sha256(json.dumps({"alias":alias,"own":sorted(own),
        "others":{k:sorted(v) for k,v in sorted(normalized.items())}},sort_keys=True,separators=(",",":")).encode()).hexdigest()

def verify_identity(alias,own,others,catalog):
    digest=scope_digest(alias,own,others)
    known={identifier(x,"SCOPE_ID") for x in own}
    actual={identifier(x,"CATALOG_ID") for x in catalog}
    need(bool(actual) and len(actual&known)>=0.65*len(known) and len(actual&known)>=0.65*len(actual),"ACCOUNT_SCOPE")
    for ids in others.values():
        foreign={identifier(x,"SCOPE_ID") for x in ids}
        need(len(actual&foreign)<0.10*len(actual),"OTHER_ACCOUNT")
    return {"known":known,"catalog":actual,"manifest_sha256":digest,"matched":len(actual&known),"scope_kind":"NATIVE_RNP_MANIFEST"}

def fetch_catalog(get_json):
    offset=0; found=set()
    for _ in range(101):
        raw=get_json("GET",PRICE_CATALOG,params={"limit":1000,"offset":offset})
        goods=raw.get("data",{}).get("listGoods") if isinstance(raw,dict) else None
        need(isinstance(goods,list) and len(goods)<=1000,"CATALOG_SCHEMA")
        ids=[identifier(x.get("nmID") or x.get("nmId") or x.get("nm"),"CATALOG_ID") for x in goods]
        need(len(set(ids))==len(ids) and not (found&set(ids)),"CATALOG_DUP")
        found.update(ids)
        if len(goods)<1000:return found
        offset+=1000
    raise RuntimeError("WB_RECEIPT_CATALOG_PAGE_LIMIT")

def collect_pages(get_page,alias,start,end,identity,limit=LIMIT,page_observed=None,allow_observed_terminal_replay=False):
    need(alias in ALIASES and 1<=limit<=LIMIT,"SCOPE_ALIAS")
    need(start.tzinfo is not None and end.tzinfo is not None and start<=end and end-start<=dt.timedelta(days=31),"WINDOW")
    start,end=start.astimezone(MSK),end.astimezone(MSK)
    need(start.time()==dt.time(),"WINDOW_START")
    snapshot=None; seen=set(); cube=Counter(); source_days=Counter(); receipt_days=Counter()
    source_rows=0; unlinked_defects=0; unknown_receipts=0; last_updated=None
    excluded=Counter();offset=0;requests=0;observed_without_echo=False;must_end=False;prior_full=True
    for index in range(100):
        pagination={"offset":offset,"limit":limit}
        if snapshot is not None: pagination["snapshotTime"]=snapshot
        period={"start":start.isoformat(),"end":end.isoformat()}
        requests+=1
        response=get_page({"selectedPeriod":period,"pagination":pagination})
        data=response.get("data") if isinstance(response,dict) else None
        need(isinstance(data,dict) and data.get("currency")=="RUB","SOURCE_SCHEMA")
        records=data.get("orders")
        need(isinstance(records,list) and len(records)<=limit,"SOURCE_SCHEMA")
        if page_observed is not None:
            echo=data.get("snapshotTime")
            page_observed({"page_index":index+1,"rows":len(records),"snapshot_echo_present":echo is not None and echo!="",
                "snapshot_echo_type":type(echo).__name__,"established_snapshot":snapshot is not None,
                "same_echo":snapshot is not None and echo==snapshot})
        # The final empty page may omit the echo after a valid snapshot was
        # established. Every request after page one still carries that token.
        # Missing first or nonempty echo, or any changed nonempty echo, fails.
        echo=data.get("snapshotTime")
        if must_end:need(not records,"OBSERVED_REPLAY_NOT_TERMINAL")
        accepted_observed=False
        if not records and snapshot is not None and echo in (None,""):
            pages=requests
            break
        if records and snapshot is not None and echo in (None,"") and len(records)<limit:
            # Known service defect: short final nonempty page omits echo.
            # Do not accept it; re-request identical offset and established
            # snapshot with the exact returned count as limit, then require
            # identical complete record array and an actual matching echo.
            requests+=1
            reproof=get_page({"selectedPeriod":period,"pagination":{"offset":offset,"limit":len(records),"snapshotTime":snapshot}})
            check=reproof.get("data") if isinstance(reproof,dict) else None
            need(isinstance(check,dict) and check.get("currency")=="RUB","SHORT_PAGE_REPROOF_SCHEMA")
            same_rows=isinstance(check.get("orders"),list) and json.dumps(check["orders"],sort_keys=True,ensure_ascii=False,separators=(",",":"))==json.dumps(records,sort_keys=True,ensure_ascii=False,separators=(",",":"))
            proof_echo=check.get("snapshotTime")
            if page_observed is not None:page_observed({"page_index":index+1,"short_page_reproof":True,"rows":len(records),
                "identical_rows":same_rows,"snapshot_echo_present":proof_echo is not None and proof_echo!="","same_echo":proof_echo==snapshot})
            need(same_rows,"SHORT_PAGE_REPROOF_CHANGED_ROWS")
            if proof_echo in (None,"") and allow_observed_terminal_replay:
                need(prior_full,"OBSERVED_REPLAY_PRIOR_SHORT_PAGE")
                # Separate observed quality only. Keep the established token,
                # do not manufacture a response echo or claim exact coverage.
                observed_without_echo=True;must_end=True;accepted_observed=True
            else:
                echo=opaque(proof_echo,"SHORT_PAGE_REPROOF_MISSING_ECHO")
                need(echo==snapshot,"SHORT_PAGE_REPROOF_CHANGED_ECHO")
            records=check["orders"]
        if not accepted_observed:
            current_snapshot=opaque(echo,"SNAPSHOT_SCHEMA")
            need(snapshot is None or snapshot==current_snapshot,"SNAPSHOT_CHANGED")
            snapshot=current_snapshot
        if not records:
            pages=requests
            break
        for row in records:
            need(isinstance(row,dict),"ROW_SCHEMA")
            status=row.get("status")
            need(status in STATUSES,"STATUS_UNKNOWN")
            cancel_type=row.get("cancelType")
            if status=="cancel": need(cancel_type in CANCEL_TYPES,"CANCEL_TYPE_UNKNOWN")
            else: need(cancel_type in (None,""),"CANCEL_TYPE_NONCANCEL")
            updated=timestamp(row.get("updatedAt"),"UPDATED_TIME")
            created=timestamp(row.get("createdAt"),"CREATED_TIME")
            need(start<=updated<=end and created<=updated,"DATE_SCOPE")
            need(last_updated is None or updated<=last_updated,"SORT_ORDER")
            last_updated=updated
            event_day=updated.date().isoformat()
            order_day=created.date().isoformat()
            source_rows+=1;source_days[event_day]+=1
            srid=row.get("srid")
            # Explicit unlinked defect records are not receipt events. No
            # inference about their identity; receipt rows must be exact.
            if status=="returnDefective" and (srid is None or srid==""):
                unlinked_defects+=1;excluded["returnDefective"]+=1;continue
            srid=opaque(srid,"SRID")
            need(srid not in seen,"DUP_SRID")
            seen.add(srid)
            nm=identifier(row.get("nmId"),"NMID")
            identifier(row.get("chrtId"),"CHRTID")
            if status!="cancel" or cancel_type!="receipt":
                excluded[cancel_type if status=="cancel" else status]+=1
                continue
            if nm not in identity["known"]: unknown_receipts+=1
            cube[(event_day,order_day,nm)]+=1
            receipt_days[event_day]+=1
        prior_full=prior_full and len(records)==limit
        offset+=len(records)
    else: raise RuntimeError("WB_RECEIPT_PAGE_LIMIT")
    digest=hashlib.sha256(snapshot.encode()).hexdigest()
    rows=[{"account":alias,"event_date":e,"order_date":o,"nmId":nm,"receipt_count":n} for (e,o,nm),n in sorted(cube.items())]
    days=[]; day=start.date()
    while day<=end.date():
        d=day.isoformat()
        days.append({"date":d,"closed":day<end.date(),"coverage":("OBSERVED_IDENTICAL_REPLAY_NO_ECHO_CLOSED_DAY" if day<end.date() else "OBSERVED_IDENTICAL_REPLAY_NO_ECHO_CURRENT_PARTIAL") if observed_without_echo else ("FULL_CLOSED" if day<end.date() else "CURRENT_PARTIAL"),"source_rows":source_days[d],"receipt_count":receipt_days[d]})
        day+=dt.timedelta(days=1)
    need(sum(cube.values())==sum(receipt_days.values()) and sum(source_days.values())==source_rows
         and sum(excluded.values())+sum(cube.values())==source_rows,"AGGREGATE_RECONCILE")
    return {"schema":"WB_RECEIPT_REFUSAL_CUBE_V1","account":alias,"alias":alias,"from":start.isoformat(),"to":end.isoformat(),
            "snapshot_sha256":digest,"snapshot_timestamp":dt.datetime.now(dt.timezone.utc).isoformat(),"source":"WB_ORDER_FEED_V1",
            "manifest_sha256":identity["manifest_sha256"],"scope_kind":identity.get("scope_kind","NATIVE_RNP_MANIFEST"),"complete":not observed_without_echo,
            "quality":"OBSERVED_IDENTICAL_REPLAY_NO_ECHO" if observed_without_echo else "EXACT_SNAPSHOT",
            "observed_terminal":True,
            "pages":pages,"source_rows":source_rows,"linked_unique":len(seen),"unlinked_defects":unlinked_defects,
            "excluded_counts":dict(excluded),"receipt_count":sum(cube.values()),"unknown_scope_receipts":unknown_receipts,
            "known_catalog_match":identity["matched"],"cube":rows,"coverage":days,
            "definition":"status=cancel,cancelType=receipt; refusal at receipt (PVZ/or courier)",
            "original_date_semantics":"event-window receipt counts by original order date; preserve event-date cube across windows"}


def collect_validated_prefix(response,alias,start,end,identity,limit):
    """Complete event-day coverage only strictly after validated prefix boundary.

    Official current-status descending ordering + full first page + actual
    snapshot token imply older unseen pages cannot contain events on strictly
    newer calendar days. Never claim boundary day, older days, full snapshot,
    or a complete original-order-date cohort.
    """
    need(alias in ALIASES and 1<=limit<=LIMIT,"SCOPE_ALIAS")
    need(start.tzinfo is not None and end.tzinfo is not None and start<=end and end-start<=dt.timedelta(days=31),"WINDOW")
    start,end=start.astimezone(MSK),end.astimezone(MSK)
    need(start.time()==dt.time(),"WINDOW_START")
    data=response.get("data") if isinstance(response,dict) else None
    need(isinstance(data,dict) and data.get("currency")=="RUB","PREFIX_SCHEMA")
    snapshot=opaque(data.get("snapshotTime"),"PREFIX_SNAPSHOT")
    records=data.get("orders")
    need(isinstance(records,list) and len(records)==limit,"PREFIX_NOT_FULL")
    seen=set();cube=Counter();days=Counter();last=None;unlinked_defects=0
    for row in records:
        need(isinstance(row,dict),"ROW_SCHEMA")
        status=row.get("status");need(status in STATUSES,"STATUS_UNKNOWN")
        reason=row.get("cancelType")
        if status=="cancel":need(reason in CANCEL_TYPES,"CANCEL_TYPE_UNKNOWN")
        else:need(reason in (None,""),"CANCEL_TYPE_NONCANCEL")
        updated=timestamp(row.get("updatedAt"),"UPDATED_TIME");created=timestamp(row.get("createdAt"),"CREATED_TIME")
        need(start<=updated<=end and created<=updated,"DATE_SCOPE")
        need(last is None or updated<=last,"SORT_ORDER");last=updated
        day=updated.date().isoformat();days[day]+=1
        srid=row.get("srid")
        if status=="returnDefective" and (srid is None or srid==""):
            unlinked_defects+=1;continue
        srid=opaque(srid,"SRID");need(srid not in seen,"DUP_SRID");seen.add(srid)
        nm=identifier(row.get("nmId"),"NMID");identifier(row.get("chrtId"),"CHRTID")
        if status=="cancel" and reason=="receipt":cube[(day,created.date().isoformat(),nm)]+=1
    boundary=last.date()
    covered_first=boundary+dt.timedelta(days=1)
    need(covered_first<=end.date(),"PREFIX_NO_NEWER_DAY")
    coverage=[];day=covered_first
    accepted={k:n for k,n in cube.items() if dt.date.fromisoformat(k[0])>boundary}
    while day<=end.date():
        d=day.isoformat()
        coverage.append({"date":d,"closed":day<end.date(),"coverage":"VALIDATED_PREFIX_FULL_CLOSED_DAY" if day<end.date() else "VALIDATED_PREFIX_CURRENT_PARTIAL",
                         "source_rows":days[d],"receipt_count":sum(n for (e,_,_),n in accepted.items() if e==d)})
        day+=dt.timedelta(days=1)
    rows=[{"account":alias,"event_date":e,"order_date":o,"nmId":nm,"receipt_count":n} for (e,o,nm),n in sorted(accepted.items())]
    need(sum(r["receipt_count"] for r in coverage)==sum(accepted.values()),"PREFIX_RECONCILE")
    return {"quality":"VALIDATED_PREFIX_COMPLETE_EVENT_DAYS","complete_window":False,"original_date_cohort_complete":False,
            "account":alias,"first_page_rows":len(records),"linked_unique":len(seen),"unlinked_defects":unlinked_defects,
            "boundary_day_excluded":boundary.isoformat(),"covered_from":covered_first.isoformat(),"covered_to":end.date().isoformat(),
            "snapshot_sha256":hashlib.sha256(snapshot.encode()).hexdigest(),"snapshot_timestamp":dt.datetime.now(dt.timezone.utc).isoformat(),
            "receipt_count":sum(accepted.values()),"unknown_scope_receipts":sum(n for (e,o,nm),n in accepted.items() if nm not in identity["known"]),
            "coverage":coverage,"cube":rows,"source":"WB_ORDER_FEED_V1","definition":"cancel+receipt only; current-status event days strictly newer than boundary"}

def collect_account(alias,own,others,get_json,now,sleep=time.sleep):
    # get_json must be the already authorized, sanitized, account-scoped
    # read-only client. No secrets passed to output or logs.
    catalog=fetch_catalog(get_json)
    identity=verify_identity(alias,own,others,catalog)
    start,end=window(now)
    count=0
    def page(body):
        nonlocal count
        if count:sleep(61) # official per-account one request/minute for this method
        count+=1
        return get_json("POST",ORDER_FEED,json=body)
    return collect_pages(page,alias,start,end,identity)
