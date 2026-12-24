"""Read-only Ozon receipt-refusal reason/quantity and exact posting-join proof.

Uses existing Seller API identity. Refusal reason is explicit only; source
logistic.return_date is a return date, not claimed as exact refusal timestamp.
No raw responses, order/return IDs, buyer records, or per-SKU counts in logs.
"""
from __future__ import annotations
from collections import Counter
import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.request

MSK=dt.timezone(dt.timedelta(hours=3))
API="https://api-seller.ozon.ru"
STORES={"DOM","HOZYAYUSHKA"}

def need(ok,code):
    if not ok: raise RuntimeError("OZON_RECEIPT_"+code)

def identifier(value,code):
    need(type(value) is int or (isinstance(value,str) and re.fullmatch(r"[1-9][0-9]{0,19}",value)),code)
    value=int(value)
    need(0<value<=2**64-1,code)
    return str(value)

def positive_qty(value):
    if type(value) is int and value>0:return value
    if isinstance(value,str) and re.fullmatch(r"[1-9][0-9]{0,15}",value):return int(value)
    if type(value) is float and 0<value<=2**53-1 and value.is_integer():return int(value)
    return None

def aware(value):
    if not isinstance(value,str) or not re.search(r"(?:Z|[+-]\d{2}:\d{2})$",value):return None
    try: result=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
    except (ValueError,TypeError):return None
    return result if result.tzinfo is not None else None

def reason_category(value):
    if not isinstance(value,str) or not value.strip():return "missing_reason"
    v=" ".join(value.casefold().replace("ё","е").split())
    # Explicit marketplace terminology only, no generic cancellation/unclaimed.
    if re.match(r"^(?:покупатель|клиент) отказался при (?:вручении|получении)(?:\s*[:.]|$)",v):return "explicit_receipt_ru"
    if re.match(r"^customer refused on receipt(?:\s*[:.]|$)",v):return "explicit_receipt_en"
    if any(x in v for x in ("не забрал","истек срок хранения","истек срок выдачи","unclaimed","not picked up","storage period expired")):return "not_picked_up_or_expired"
    return "other_reason"

def safe_post(client,key,path,body):
    need(path in {"/v1/returns/list","/v2/posting/fbo/get","/v3/posting/fbs/get","/v3/posting/fbo/list","/v4/posting/fbs/list"},"METHOD_SCOPE")
    req=urllib.request.Request(API+path,method="POST",data=json.dumps(body).encode(),
        headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=120) as response:return json.load(response)
    except urllib.error.HTTPError as ex:
        raise RuntimeError("OZON_RECEIPT_HTTP_"+str(ex.code)) from None
    except (urllib.error.URLError,OSError,TimeoutError,ValueError):
        raise RuntimeError("OZON_RECEIPT_NETWORK_OR_JSON") from None

def collect_returns(fetch,expected_company,start,end):
    seen=set();cursors=set();cursor=0
    counts=Counter();schema_counts=Counter();selected=[];units=0;bad_quantity=0;bad_date=0;bad_sku=0;bad_posting=0;company_matches=0
    for page in range(1,201):
        response=fetch("/v1/returns/list",{"filter":{"logistic_return_date":{"time_from":start.isoformat(),"time_to":end.isoformat()}},"limit":500,"last_id":cursor})
        need(isinstance(response,dict) and isinstance(response.get("returns"),list) and type(response.get("has_next")) is bool,"SOURCE_SCHEMA")
        rows=response["returns"];need(len(rows)<=500,"SOURCE_SCHEMA")
        for r in rows:
            need(isinstance(r,dict),"ROW_SCHEMA")
            rid=identifier(r.get("id"),"RETURN_ID")
            need(rid not in seen,"DUP_RETURN_ID");seen.add(rid)
            company=identifier(r.get("company_id"),"COMPANY_ID")
            need(company==expected_company,"OTHER_COMPANY");company_matches+=1
            category=reason_category(r.get("return_reason_name"));counts[category]+=1
            schema=str(r.get("schema","")).casefold()
            schema_counts[schema if schema in {"fbo","fbs","rfbs"} else "unknown"]+=1
            if not category.startswith("explicit_receipt_"):continue
            product=r.get("product")
            if not isinstance(product,dict):bad_sku+=1;continue
            try: sku=identifier(product.get("sku"),"SKU")
            except RuntimeError:bad_sku+=1;continue
            qty=positive_qty(product.get("quantity"))
            if qty is None:bad_quantity+=1;continue
            logistic=r.get("logistic")
            date=aware(logistic.get("return_date")) if isinstance(logistic,dict) else None
            if date is None or not start<=date<=end:bad_date+=1;continue
            posting=r.get("posting_number")
            if not isinstance(posting,str) or not re.fullmatch(r"[A-Za-z0-9-]{1,100}",posting):bad_posting+=1;continue
            # IDs only internal to the read-only proof, never returned as logs.
            selected.append({"posting":posting,"order_id":r.get("order_id"),"schema":schema,"sku":sku,"qty":qty,"return_date":date})
            units+=qty
        if not response["has_next"]:break
        need(bool(rows),"EMPTY_PAGE_HAS_NEXT")
        cursor=int(identifier(rows[-1].get("id"),"CURSOR"))
        need(cursor not in cursors,"DUP_CURSOR");cursors.add(cursor)
    else:raise RuntimeError("OZON_RECEIPT_PAGE_LIMIT")
    return {"source_rows":len(seen),"company_verified_rows":company_matches,"pages":page,
            "reason_categories":dict(counts),"schema_categories":dict(schema_counts),
            "explicit_receipt_valid_rows":len(selected),"explicit_receipt_valid_units":units,
            "explicit_missing_quantity":bad_quantity,"explicit_missing_date":bad_date,
            "explicit_missing_sku":bad_sku,"explicit_missing_posting":bad_posting,
            "source_return_date_not_exact_refusal_time":True},selected

def posting_join(fetch,selected,max_records=12):
    fields=Counter();matched=0;attempted=0;errors=Counter();seen=set()
    for r in selected:
        key=(r["posting"],r["sku"])
        if key in seen:continue
        seen.add(key)
        if attempted>=max_records:break
        attempted+=1
        path={"fbo":"/v2/posting/fbo/get","fbs":"/v3/posting/fbs/get","rfbs":"/v3/posting/fbs/get"}.get(r["schema"])
        if path is None:errors["unknown_schema"]+=1;continue
        try: response=fetch(path,{"posting_number":r["posting"],"with":{"analytics_data":False,"financial_data":False}})
        except RuntimeError as exc:
            code=str(exc);errors[code if re.fullmatch(r"OZON_RECEIPT_HTTP_[0-9]{3}",code) else "source_error"]+=1;continue
        row=response.get("result") if isinstance(response,dict) else None
        if not isinstance(row,dict) or row.get("posting_number")!=r["posting"]:errors["posting_mismatch"]+=1;continue
        if r["order_id"] is not None and row.get("order_id") is not None and str(row["order_id"])!=str(r["order_id"]):
            errors["order_id_mismatch"]+=1;continue
        products=row.get("products")
        if not isinstance(products,list) or not any(isinstance(p,dict) and str(p.get("sku"))==r["sku"] for p in products):
            errors["sku_mismatch"]+=1;continue
        # Same order-date basis as existing Ozon summary: start of processing
        # when available, otherwise explicit shipment creation. Not assumed
        # to be the exact customer checkout timestamp.
        field="in_process_at" if row.get("in_process_at") else "created_at"
        date=aware(row.get(field))
        if date is None or date>r["return_date"]:errors["order_date_missing_or_later"]+=1;continue
        fields[field]+=1;matched+=1
    return {"posting_join_sample_attempted":attempted,"posting_join_exact_matched":matched,
            "order_date_source_fields":dict(fields),"posting_join_errors":dict(errors)}

def collect_cohorts(fetch,now,receipt_rows,return_coverage,include_cube=False):
    # Mature original-order-date basis is the existing Ozon summary's
    # in_process_at / created_at, not the later delivery or return date.
    today=now.astimezone(MSK).date()
    first=today-dt.timedelta(days=30);last=today-dt.timedelta(days=14)
    start=dt.datetime.combine(first,dt.time(),MSK).astimezone(dt.timezone.utc)
    end=(dt.datetime.combine(last+dt.timedelta(days=1),dt.time(),MSK)-dt.timedelta(microseconds=1)).astimezone(dt.timezone.utc)
    postings={};pages=Counter();duplicates=0
    fields=Counter();status_units=Counter();status_postings=Counter()
    for flow,path in (("FBO","/v3/posting/fbo/list"),("FBS","/v4/posting/fbs/list")):
        cursor="";seen_cursors=set()
        filter_={"since":start.isoformat(),"to":end.isoformat()}
        if flow=="FBS":filter_["status"]=""
        for _ in range(600):
            response=fetch(path,{"dir":"DESC","filter":filter_,"limit":100,"cursor":cursor,
                                "with":{"analytics_data":False,"financial_data":False}})
            need(isinstance(response,dict),"COHORT_PAGE")
            data=response.get("result",response)
            need(isinstance(data,dict) and isinstance(data.get("postings"),list),"COHORT_PAGE")
            page=data["postings"];more=data.get("has_next",response.get("has_next"))
            need(type(more) is bool and len(page)<=100,"COHORT_PAGE")
            pages[flow]+=1
            for row in page:
                need(isinstance(row,dict),"COHORT_ROW")
                posting=row.get("posting_number")
                need(isinstance(posting,str) and re.fullmatch(r"[A-Za-z0-9-]{1,100}",posting),"COHORT_POSTING")
                order=identifier(row.get("order_id"),"COHORT_ORDER")
                field="in_process_at" if row.get("in_process_at") else "created_at"
                stamp=aware(row.get(field))
                need(stamp is not None and start<=stamp<=end,"COHORT_DATE")
                status=row.get("status")
                need(isinstance(status,str) and bool(status.strip()),"COHORT_STATUS")
                status=status.casefold().strip()
                bucket="delivered" if status=="delivered" else ("canceled" if status in {"cancelled","canceled"} else "unresolved")
                products=row.get("products")
                need(isinstance(products,list) and bool(products),"COHORT_PRODUCTS")
                sku_qty=Counter()
                for p in products:
                    need(isinstance(p,dict),"COHORT_PRODUCT")
                    sku=identifier(p.get("sku"),"COHORT_SKU");qty=positive_qty(p.get("quantity"))
                    need(qty is not None,"COHORT_QUANTITY")
                    sku_qty[sku]+=qty
                signature=(order,stamp.isoformat(),status,tuple(sorted(sku_qty.items())))
                if posting in postings:
                    need(postings[posting]["signature"]==signature,"COHORT_DUP_CONFLICT")
                    duplicates+=1;continue
                postings[posting]={"signature":signature,"order":order,"status":bucket,"qty":dict(sku_qty),"day":stamp.astimezone(MSK).date().isoformat()}
                fields[field]+=1;status_postings[bucket]+=1
                status_units[bucket]+=sum(sku_qty.values())
            if not more:break
            need(bool(page),"COHORT_EMPTY_NEXT")
            nxt=str(data.get("cursor") or data.get("next_cursor") or response.get("cursor") or response.get("next_cursor") or "")
            need(nxt and nxt!=cursor and nxt not in seen_cursors,"COHORT_CURSOR")
            seen_cursors.add(nxt);cursor=nxt
        else:raise RuntimeError("OZON_RECEIPT_COHORT_PAGE_LIMIT")
    refused=Counter();join_rows=0;join_mismatch=0;outside=0;by_key=Counter();receipt_cube=Counter()
    for r in receipt_rows:
        posting=postings.get(r["posting"])
        if posting is None:outside+=1;continue
        if r["order_id"] is not None and str(r["order_id"])!=posting["order"]:
            join_mismatch+=1;continue
        qty=posting["qty"].get(r["sku"])
        if qty is None or by_key[(r["posting"],r["sku"])]+r["qty"]>qty:
            join_mismatch+=1;continue
        by_key[(r["posting"],r["sku"])]+=r["qty"];join_rows+=1
        refused[posting["status"]]+=r["qty"]
        receipt_cube[(posting["day"],r["sku"],posting["status"])]+=r["qty"]
    need(sum(status_postings.values())==len(postings),"COHORT_RECONCILE")
    result={"mature_order_date_from":first.isoformat(),"mature_order_date_to":last.isoformat(),"minimum_age_days":14,
            "cohort_source_pages":dict(pages),"cohort_postings":len(postings),"duplicate_postings_merged":duplicates,
            "cohort_units_by_current_status":dict(status_units),"cohort_postings_by_current_status":dict(status_postings),
            "cohort_order_date_fields":dict(fields),"receipt_join_exact_rows":join_rows,"receipt_join_mismatch":join_mismatch,
            "receipt_rows_outside_cohort_posting_set":outside,"receipt_units_by_posting_status":dict(refused),
            "return_source_coverage":return_coverage,
            "buyout_ratio_not_computed":True,
            "interpretation":"current posting status, not proven net purchase; no unresolved/partial-return proxy"}
    if include_cube:
        cube=Counter();daily_postings=Counter()
        for p in postings.values():
            daily_postings[p["day"]]+=1
            for sku,qty in p["qty"].items():cube[(p["day"],sku,p["status"])]+=qty
        rows=[]
        for day,sku in sorted({(d,n) for d,n,_ in cube}):
            vals=[cube[(day,sku,s)] for s in ("delivered","canceled","unresolved")]
            receipt_vals=[receipt_cube[(day,sku,s)] for s in ("delivered","canceled","unresolved")]
            need(all(a<=b for a,b in zip(receipt_vals,vals)),"COHORT_RECEIPT_EXCEEDS_POSTING")
            rows.append([day,sku,*vals,*receipt_vals])
        coverage=[];day=first
        while day<=last:
            d=day.isoformat();part=[r for r in rows if r[0]==d]
            coverage.append([d,daily_postings[d],*[sum(r[i] for r in part) for i in range(2,8)]])
            day+=dt.timedelta(days=1)
        need(sum(sum(r[2:5]) for r in rows)==sum(status_units.values()),"COHORT_CUBE_RECONCILE")
        result["cohort_rows"]=rows;result["cohort_coverage"]=coverage
    return result

def main():
    store=os.environ.get("OZON_STORE","")
    need(store in STORES,"STORE_SCOPE")
    client=identifier(os.environ.get("OZON_"+store+"_CLIENT_ID"),"CLIENT_ID")
    key=os.environ.get("OZON_"+store+"_API_KEY","");need(bool(key),"TOKEN")
    end=dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    start=dt.datetime.combine(end.astimezone(MSK).date()-dt.timedelta(days=30),dt.time(),MSK).astimezone(dt.timezone.utc)
    def fetch(path,body):
        time.sleep(0.25)
        return safe_post(client,key,path,body)
    result,selected=collect_returns(fetch,client,start,end)
    proof=posting_join(fetch,selected)
    return_coverage={"explicit_receipt_rows":sum(v for k,v in result["reason_categories"].items() if k.startswith("explicit_receipt_")),"valid_rows":result["explicit_receipt_valid_rows"],"source_return_date_not_exact_refusal_time":True}
    cohort=collect_cohorts(fetch,end,selected,return_coverage)
    print("OZON_RECEIPT_READ_ONLY_PROOF="+json.dumps({"store":store,**result,**proof,**cohort,"native_writes":0,
        "source_complete_pagination":True,"observed_at":dt.datetime.now(dt.timezone.utc).isoformat()}),flush=True)

if __name__=="__main__":
    try:main()
    except Exception as exc:
        value=str(exc)
        code=value if re.fullmatch(r"OZON_RECEIPT_[A-Z0-9_]{1,80}",value) else "UNCLASSIFIED"
        print("OZON_RECEIPT_READ_ONLY_BLOCKED="+json.dumps({"code":code}),flush=True)
        raise SystemExit(1) from None
