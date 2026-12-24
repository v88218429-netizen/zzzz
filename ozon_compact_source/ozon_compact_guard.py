"""Ozon compact source, independent of legacy writer and SellMonitor. No live dispatch."""
import datetime as dt, json, hashlib, hmac, os, time
from decimal import Decimal
from zoneinfo import ZoneInfo
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

MSK=ZoneInfo("Europe/Moscow")
UTC=dt.timezone.utc
HOST="https://api-seller.ozon.ru"
ROUTES={"/v3/posting/fbo/list","/v4/posting/fbs/list","/v1/finance/accrual/by-day"}
class Gate(ValueError): pass
def require(cond, msg):
    if not cond: raise Gate(msg)
def closed_window(day, now):
    require(isinstance(now,dt.datetime) and now.tzinfo is not None,"NOW_TZ")
    d=dt.date.fromisoformat(day)
    today=now.astimezone(MSK).date()
    require(d<=today,"FUTURE_DATE")
    start=dt.datetime.combine(d, dt.time.min, MSK)
    end=min(dt.datetime.combine(d+dt.timedelta(days=1),dt.time.min,MSK)-dt.timedelta(seconds=1),now)
    require(end>=start,"EMPTY_INTERVAL")
    return {"since":start.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00","Z"),"to":end.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00","Z")}, d<today
def target_guard(cabinet, actual, expected_hash):
    require(cabinet in ("1","2"),"CABINET_NOT_ALLOWED")
    expected=str(expected_hash or "")
    require(len(expected)==64 and all(x in "0123456789abcdef" for x in expected),"EXPECTED_ID_NOT_PROVEN")
    require(str(actual).isdigit(),"ACCOUNT_ID_INVALID")
    actual_hash=hashlib.sha256(str(actual).encode()).hexdigest()
    require(hmac.compare_digest(actual_hash,expected),"ACCOUNT_ID_MISMATCH")
def money(x):
    require(x is not None and x!="","ACCRUAL_AMOUNT_MISSING")
    if isinstance(x,dict):
        require(str(x.get("currency") or x.get("currency_code") or x.get("currencyCode") or "").upper() in ("RUB","RUR","643"),"CURRENCY")
        if "amount" in x: x=x["amount"]
        elif "value" in x: x=x["value"]
        elif "units" in x and "nanos" in x: x=Decimal(str(x["units"]))+Decimal(str(x["nanos"]))/Decimal(10**9)
        else: raise Gate("ACCRUAL_AMOUNT_MISSING")
    d=Decimal(str(x).replace(",","."))
    require(d.is_finite(),"ACCRUAL_AMOUNT_INVALID")
    return d.quantize(Decimal(".01"))
def page_obj(r):
    require(isinstance(r,dict),"PAGE_NOT_OBJECT")
    p=r.get("result",r)
    require(isinstance(p,dict),"RESULT_NOT_OBJECT")
    return p
def posting_rows(call,route,day,window,cabinet):
    seen_pages=set(); seen={}; rows={}; cursor=""
    flow="FBO" if "/fbo/" in route else "FBS"
    for _ in range(500):
        f=dict(window)
        if flow=="FBS": f["status"]=""
        result=call(route,{"dir":"DESC","filter":f,"limit":100,"cursor":cursor,"with":{"analytics_data":False,"financial_data":False}})
        p=page_obj(result); pp=p.get("postings")
        require(isinstance(pp,list),"POSTINGS_MISSING")
        hasnext=p.get("has_next",result.get("has_next"))
        require(isinstance(hasnext,bool),"POSTINGS_NEXT_MISSING")
        for a in pp:
            t=dt.datetime.fromisoformat(str(a.get("in_process_at") or a.get("created_at")).replace("Z","+00:00"))
            require(t.tzinfo is not None and t.astimezone(MSK).date().isoformat()==day,"POSTING_DAY_MISMATCH")
            posting=str(a.get("posting_number") or "").strip(); order=str(a.get("order_id") or "").strip()
            require(posting and order,"POSTING_ID_MISSING")
            products=a.get("products"); require(isinstance(products,list) and products,"PRODUCTS_MISSING")
            items=[]
            for x in products:
                offer=str(x.get("offer_id") or "").strip(); sku=str(x.get("sku") or "").strip()
                q=x.get("quantity")
                require(offer and sku and isinstance(q,int) and not isinstance(q,bool) and q>0,"PRODUCT_BAD")
                items.append((sku,offer,q))
            sig=(t.isoformat(),order,tuple(sorted(items)))
            if posting in seen:
                require(seen[posting]==sig,"POSTING_DRIFT")
                continue
            seen[posting]=sig
            for sku,offer,q in items:
                k=(cabinet,day,flow,posting,order,sku,offer)
                rows[k]=rows.get(k,0)+q
        if not hasnext: return rows
        require(pp,"EMPTY_PAGE_WITH_NEXT")
        nextcursor=str(p.get("cursor") or p.get("next_cursor") or result.get("cursor") or result.get("next_cursor") or "")
        require(nextcursor and nextcursor!=cursor and nextcursor not in seen_pages,"POSTING_CURSOR_LOOP")
        seen_pages.add(nextcursor); cursor=nextcursor
    raise Gate("POSTING_PAGE_LIMIT")
def accrual(call,day):
    cur=""; seen=set(); categories={k:Decimal(0) for k in ("ITEM","POSTING","NON_ITEM","OTHER")}; n=0
    identifiers=set()
    for _ in range(50):
        p=page_obj(call("/v1/finance/accrual/by-day",{"last_id":cur,"date":day}))
        rr=p.get("accruals"); require(isinstance(rr,list),"ACCRUALS_MISSING")
        for r in rr:
            require(isinstance(r,dict),"ACCRUAL_BAD")
            # An operation ID, if present, must not repeat; otherwise not assume non-unique posting.
            ident=r.get("id") or r.get("operation_id") or r.get("accrual_id")
            if ident is not None:
                require(str(ident) not in identifiers,"ACCRUAL_DUPLICATE_ID"); identifiers.add(str(ident))
            c=str(r.get("accrued_category") or "").upper()
            categories[c if c in categories else "OTHER"]+=money(r.get("total_amount")); n+=1
        nc=str(p.get("last_id") or "")
        if not nc:return {"operations":n,"categories":{k:str(v) for k,v in categories.items()},"total":str(sum(categories.values())),"metric":"SELLER_API_ACCRUAL_NOT_PROFIT"}
        require(rr and nc!=cur and nc not in seen,"ACCRUAL_CURSOR_LOOP")
        seen.add(nc);cur=nc
    raise Gate("ACCRUAL_PAGE_LIMIT")
def collect(call, cabinet, actual, expected_hash, day, now):
    target_guard(cabinet,actual,expected_hash)
    window,closed=closed_window(day,now)
    rows={}
    for route in sorted(ROUTES-{"/v1/finance/accrual/by-day"}):
        if route.endswith("/by-day"):continue
        rows.update(posting_rows(call,route,day,window,cabinet))
    # Never double-count same posting/SKU if appears in both flows.
    merged={}
    for k,q in sorted(rows.items()):
        c,d,f,p,o,s,offer=k
        ident=(c,d,p,o,s,offer)
        require(ident not in merged,"DUPLICATE_CROSS_FLOW")
        merged[ident]=q
    a=accrual(call,day)
    payload={"schema":"OZON_COMPACT_SOURCE_V1","cabinet":cabinet,"source":"OZON_SELLER_API","day":day,"closed":closed,"postings":[{"posting":k[2],"order":k[3],"sku":k[4],"offer":k[5],"qty":v} for k,v in sorted(merged.items())],"accrual":a,"finance_profit":None,"order_amount":None}
    raw=json.dumps(payload,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()
    return payload,hashlib.sha256(raw).hexdigest()
def authorized_call(client,key):
    require(bool(client and key),"AUTH_MISSING")
    def call(route,body):
        require(route in ROUTES,"ENDPOINT_SCOPE")
        req=Request(HOST+route,json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"})
        for attempt in range(4):
            try:
                with urlopen(req,timeout=30) as f:return json.loads(f.read())
            except HTTPError as e:
                if e.code not in (429,500,502,503,504) or attempt==3: raise Gate("API_HTTP_"+str(e.code)) from None
            except (URLError,TimeoutError):
                if attempt==3: raise Gate("API_NETWORK") from None
            time.sleep(2**attempt)
        raise Gate("API_RETRY_LIMIT")
    return call
def main():
    # Deliberately only dry-run. No raw payload/digest/business totals emitted.
    require(os.getenv("OZON_MODE")=="DRY_RUN","ONLY_DRY_SUPPORTED")
    c=os.environ["TARGET_CABINET"]; day=os.environ["TARGET_DAY"]
    # Workflow supplies exactly one selected account's secrets.
    client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    target_guard(c,client,os.getenv("EXPECTED_CLIENT_SHA256"))
    collect(authorized_call(client,key),c,client,os.getenv("EXPECTED_CLIENT_SHA256"),day,dt.datetime.now(UTC))
    print("OZON_DRY_PASS: target identity, pages, date, accrual shape; no write")
if __name__=="__main__":
    try: main()
    except Exception as e:
        print("OZON_DRY_BLOCKED="+(str(e) if isinstance(e,Gate) else type(e).__name__))
        raise SystemExit(1)
