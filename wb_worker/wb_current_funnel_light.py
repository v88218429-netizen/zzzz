"""Current-day WB funnel observations; isolated from every closed-day publisher.
No business figures, credentials, spreadsheet IDs or HTTP bodies in logs.
Manual dry run default: an explicit --apply is required for a native write.
"""
from __future__ import annotations
import argparse, asyncio, json, os, re, sys, urllib.parse, urllib.error, urllib.request, time
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo
import httpx
from traffic_sync import ANALYTICS, PRICES
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"sellmonitor_github_worker"))
from wb_closed_traffic_private_sender import GoogleResponseRedirect

MOS=ZoneInfo("Europe/Moscow")
SHOPS={"ap":("Саныч","WB_API_TOKEN_AP"),"aa":("AIR","WB_API_TOKEN_AA"),"yv":("Хозяюшка","WB_API_TOKEN_YV")}
API="https://sheets.googleapis.com/v4/spreadsheets/"
RNP="01_Дни"
VIEW="00_Оперативный_срез"
HEADER=["Дата","nmId","Артикул","Заказы ВБ, шт","Заказы ВБ, ₽","Переходы в карточку","В корзину","Реклама ВБ, ₽","Рекл. показы","Рекл. клики","CPC, ₽","Заказы SM, шт","Заказы SM, ₽","Продажи SM, шт","Выручка SM, ₽","Прибыль SM, ₽ · предв.","Штраф ВБ, ₽","Хранение ВБ, ₽","Статус / источник"]
MARK=" | WB_CUR:"
FIELDS=("orderCount","orderSum","openCount","cartCount")

def need(condition, reason):
    if not condition: raise ValueError(reason)
def targets():
    # Reuse the already-approved Light mapping without adding native IDs to a new file.
    text=(Path(__file__).resolve().parents[1]/"sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs").read_text()
    segment=text.split("function sellmonitorGithubWriteWbTrafficLiteTables_",1)[1].split("var headers",1)[0]
    found=dict(re.findall(r"'([^']+)':'([A-Za-z0-9_-]+)'",segment))
    need(set(found)=={v[0] for v in SHOPS.values()} and len(set(found.values()))==3,"LIGHT_ROUTE_INVALID")
    return {a:found[v[0]] for a,v in SHOPS.items()}
def sku(value):
    s=re.sub(r"[\s,]","",str(value))
    need(re.fullmatch(r"[1-9][0-9]{0,15}",s) is not None,"BAD_SKU")
    return int(s)
def number(v, count):
    if v is None or v=="": return None
    need(not isinstance(v,bool),"BAD_NUMERIC")
    n=Decimal(str(v))
    need(n.is_finite() and n>=0 and (not count or n==n.to_integral_value()),"BAD_NUMERIC")
    return int(n) if count else float(n)
def extract(raw, asked, today):
    need(isinstance(raw,list),"BAD_FUNNEL")
    rows={}
    seen=set()
    for item in raw:
        prod=item["product"]; nm=sku(prod["nmId"])
        need(nm in asked and nm not in seen,"FOREIGN_OR_DUP_SKU"); seen.add(nm)
        history=item.get("history") or []
        need(isinstance(history,list),"BAD_HISTORY")
        today_rows=[d for d in history if str(d.get("date",""))[:10]==today]
        need(len(today_rows)<=1,"DUP_CURRENT_DATE")
        if not today_rows: continue
        row=today_rows[0]
        vals=[number(row.get(f), i!=1) for i,f in enumerate(FIELDS)]
        # Missing fields are never zeros and must not overwrite previously observed values.
        if all(v is not None for v in vals): rows[nm]=vals
    return rows

def extract_period(raw, today):
    """The unfiltered all-assortment period method is the efficient current-day route."""
    data=raw.get("data") if isinstance(raw,dict) else None
    need(isinstance(data,dict) and data.get("currency")=="RUB","CURRENT_PERIOD_CURRENCY")
    products=data.get("products")
    need(isinstance(products,list),"BAD_PERIOD_PRODUCTS")
    rows={}; seen=set(); names={}
    for item in products:
        nm=sku(item["product"]["nmId"])
        need(nm not in seen,"DUP_PERIOD_SKU"); seen.add(nm)
        product=item["product"]
        def safe_text(value):
            value="" if value is None else value
            need(isinstance(value,str) and len(value)<=500,"BAD_PRODUCT_TEXT")
            return value
        names[nm]=[safe_text(product.get("vendorCode")),safe_text(product.get("title"))]
        stat=item["statistic"]["selected"]
        period=stat.get("period") or {}
        need(period.get("start")==today and period.get("end")==today,"WRONG_PERIOD")
        vals=[number(stat.get(f), i!=1) for i,f in enumerate(FIELDS)]
        if all(v is not None for v in vals): rows[nm]=vals
    return rows,seen,names

async def read_json(client,token,method,url,**kwargs):
    # Three bounded attempts including the first; no mutation endpoints.
    for attempt in range(3):
        try:
            response=await client.request(method,url,headers={"Authorization":token},**kwargs)
        except httpx.TransportError:
            if attempt==2: raise
            await asyncio.sleep(4*(attempt+1))
            continue
        if response.status_code in (429,500,502,503,504) and attempt<2:
            try: wait=float(response.headers.get("Retry-After") or response.headers.get("X-Ratelimit-Retry") or 4*(attempt+1))
            except ValueError: wait=4*(attempt+1)
            if wait>30: response.raise_for_status()
            await asyncio.sleep(max(1,wait)); continue
        response.raise_for_status()
        return response.json()
    raise RuntimeError("WB_READ_RETRY_EXHAUSTED")

async def catalog_scope(client,token):
    result=set(); offset=0; limit=1000
    while True:
        raw=await read_json(client,token,"GET",PRICES+"/api/v2/list/goods/filter",params={"limit":limit,"offset":offset})
        data=raw.get("data") if isinstance(raw,dict) else None
        goods=data.get("listGoods") if isinstance(data,dict) else None
        need(isinstance(goods,list),"PRICE_CATALOG_RESPONSE")
        page={sku(v.get("nmID") or v.get("nmId") or v.get("nm")) for v in goods}
        need(len(page)==len(goods) and not result&set(page),"PRICE_CATALOG_DUP")
        result.update(page)
        if len(goods)<limit: break
        offset+=limit
        need(offset<=100000,"PRICE_CATALOG_PAGINATION")
    return result

async def collect(alias, token):
    start=datetime.now(MOS); day=start.date().isoformat()
    need(bool(token),"TOKEN_MISSING")
    async with httpx.AsyncClient(timeout=httpx.Timeout(45,connect=15)) as client:
        catalog=await catalog_scope(client,token); need(bool(catalog),"CATALOG_EMPTY")
        rows={}; seen=set(); names={}; offset=0; limit=1000
        # Official WB /products endpoint with every filter empty returns all seller listings.
        # This is deliberately separate from historical per-day archive and does not ask
        # for a paid CSV export. The exact selected period must be returned per item.
        while True:
            if offset: await asyncio.sleep(20)
            raw=await read_json(client,token,"POST",ANALYTICS+"/api/analytics/v3/sales-funnel/products",json={
                "selectedPeriod":{"start":day,"end":day},
                "nmIds":[],"brandNames":[],"subjectIds":[],"tagIds":[],
                "skipDeletedNm":True,"limit":limit,"offset":offset})
            part,ids,meta=extract_period(raw,day)
            need(not(set(ids)&seen),"DUP_PERIOD_PAGE")
            seen.update(ids); rows.update(part); names.update(meta)
            if len(ids)<limit: break
            offset+=limit
            need(offset<=100000,"PAGINATION_LIMIT")
    finish=datetime.now(MOS)
    need(finish.date()==start.date() and finish-start<timedelta(minutes=15) and bool(rows),"CURRENT_SOURCE_UNVERIFIED")
    full=bool(seen) and seen==set(rows) and catalog<=seen
    return {"day":day,"observed":finish.isoformat(timespec="seconds"),"catalog":catalog,"rows":rows,"full":full,"observed_catalog":seen,"metadata":names}

def normalize_day(v):
    s=str(v or "")
    for fmt in ("%d.%m.%Y","%Y-%m-%d"):
        try: return datetime.strptime(s,fmt).date().isoformat()
        except ValueError: pass
    return ""
def row_get(row,i): return row[i] if i<len(row) else ""
def known_items(rows):
    out={}
    for row in rows:
        # F,G,H,I: identity, vendor, title, parameter
        if row_get(row,3)!="pcs_ordersCount" or not row_get(row,0): continue
        n=sku(row[0]); need(n not in out,"DUP_RNP_SKU")
        out[n]=str(row_get(row,1) or row_get(row,2) or n)
    need(bool(out),"RNP_SCOPE_EMPTY")
    return out
def route_gate(catalog, own, other):
    matched=set(catalog)&set(own)
    need(len(matched)>=0.65*len(own) and len(matched)>=0.65*len(catalog),"SHOP_CATALOG_SCOPE_MISMATCH")
    need(all(len(set(catalog)&set(ids))<0.10*len(catalog) for ids in other),"SHOP_CROSS_SCOPE")
    return matched
def status_text(old,source,cov):
    old=str(old or "")
    if MARK in old:
        original,previous=old.rsplit(MARK,1)
        previous=previous.split(";",1)[0]
        need(datetime.fromisoformat(previous)<=datetime.fromisoformat(source),"OLDER_WB_OBSERVATION")
        old=original
    return old+MARK+source+"; ВБ funnel API · текущий день; "+cov
def build_plan(view, items, source, now):
    need(len(view)>=4 and view[3]==HEADER,"OPERATIONAL_HEADER_MISMATCH")
    day=source["day"]; stamp=source["observed"]
    need(day==now.date().isoformat() and datetime.fromisoformat(stamp).date().isoformat()==day,
         "SOURCE_DATE_MISMATCH")
    need(timedelta(0)<=now-datetime.fromisoformat(stamp)<=timedelta(minutes=20),"SOURCE_STALE")
    current={}; changes=[]; last=len(view)
    for i,row in enumerate(view[4:],5):
        d=normalize_day(row_get(row,0))
        if not d or d!=day: continue
        n=sku(row_get(row,1)) if row_get(row,1) else 0
        need(n not in current,"DUP_VIEW_KEY")
        current[n]=(i,row)
    observed=source["rows"]; eligible={n:v for n,v in observed.items() if n in items}
    need(bool(eligible),"NO_MATCHED_CURRENT_DATA")
    count=len(observed); requested=len(set(source["catalog"])|set(source.get("observed_catalog",[])))
    coverage=(f"весь ассортимент API, {count} уникальных SKU; наблюдение, не закрытый факт" if source.get("full") else f"сумма наблюдённых SKU, покрытие {count}/{requested}; неполный итог, не закрытый факт")
    def put(area, values): changes.append({"range":"'"+VIEW+"'!"+area,"values":[values]})
    for n,vals in [(0,[sum(v[i] for v in observed.values()) for i in range(4)]),*sorted(eligible.items())]:
        if n in current:
            i,row=current[n]
            old=str(row_get(row,18))
            if MARK not in old and any(row_get(row,k)!="" for k in range(3,7)):
                # Existing nonempty WB snapshot from a foreign writer cannot be displaced
                # unless its known HH:MM MSK observation is not newer.
                m=re.search(r"(?:ВБ API|WB API).*?(\d\d):(\d\d)\s*МСК",old)
                need(bool(m),"UNVERSIONED_EXISTING_WB")
                prior=now.replace(hour=int(m[1]),minute=int(m[2]),second=0,microsecond=0)
                need(prior<=datetime.fromisoformat(stamp),"OLDER_WB_OBSERVATION")
            put(f"D{i}:G{i}",vals)
            put(f"S{i}",[status_text(old,stamp,coverage)])
        else:
            last+=1; need(last<=400,"OPERATIONAL_CAPACITY_EXHAUSTED")
            put(f"A{last}:G{last}",[day, n if n else "",items.get(n,"Весь магазин"),*vals])
            put(f"S{last}",[status_text("",stamp,coverage)])
    return changes,len(eligible),count,requested
def safe_error(exc):
    if isinstance(exc,urllib.error.HTTPError):
        reason=""
        try:
            e=json.loads(exc.read(65536)).get("error") or {}
            known={"ACCESS_TOKEN_SCOPE_INSUFFICIENT","SERVICE_DISABLED","PERMISSION_DENIED","UNAUTHENTICATED","NOT_FOUND","RATE_LIMIT_EXCEEDED"}
            candidates=[e.get("status"),*((x or {}).get("reason") for x in e.get("details",[]) if isinstance(x,dict))]
            reason=next((x for x in candidates if x in known),"")
        except Exception: pass
        return "HTTP_"+str(exc.code)+("_"+reason if reason else "")
    if isinstance(exc,httpx.HTTPStatusError): return "WB_HTTP_"+str(exc.response.status_code)
    if isinstance(exc,ValueError) and re.fullmatch(r"[A-Z_]{1,60}",str(exc)): return str(exc)
    return type(exc).__name__

BRIDGE_CODES={"WB_CURRENT_"+s for s in (
    "SKU CATALOG DUP_CATALOG SCOPE DATE STALE MODE ROWS ROW_WIDTH DUP_OR_FOREIGN NUMERIC "
    "METADATA_SIZE METADATA METADATA_DUP_OR_FOREIGN METADATA_TEXT RNP_TAB DUP_RNP_SKU EMPTY_RNP "
    "ACCOUNT_SCOPE OTHER_ACCOUNT OBSERVED_OUTSIDE_CATALOG NEWER_EXISTS VIEW_HEADER DUP_VIEW STORE_ROW NO_MATCHED "
    "UNVERSIONED_OR_NEWER VIEW_CAPACITY READBACK_WIDTH READBACK_CELL BUSY DESTINATION "
    "VIEW_MISSING RAW_HEADER RAW_SCOPE RAW_DUP RAW_NEWER GRID_INPUT GRID_LIMIT VIEW_CAPACITY_LIMIT").split()}
def bridge_code(raw):
    # GAS returns the error stack. Extract only a predefined code; never log raw content.
    for code in re.findall(r"\bWB_CURRENT_[A-Z_]{1,60}\b",str(raw)):
        if code in BRIDGE_CODES: return code
    return "BRIDGE_REJECTED"

def bridge(alias,source,probe):
    deployment=os.environ.get("WEBAPP_DEPLOYMENT_ID","")
    secret=os.environ.get("WEBHOOK_SECRET","")
    need(re.fullmatch(r"[A-Za-z0-9_-]+",deployment) and bool(secret),"BRIDGE_CONFIGURATION")
    payload={"token":secret,"action":"publish_wb_current_ops","alias":alias,
             "source":"WB_ANALYTICS_PRODUCTS_PERIOD_V1","day":source["day"],
             "observed_at":source["observed"],"probe":probe,
             "catalog":sorted(source["catalog"]),"observed_catalog":sorted(source["observed_catalog"]),
             "rows":[[n,*v] for n,v in sorted(source["rows"].items())],
             "metadata":[[n,*v] for n,v in sorted(source["metadata"].items())]}
    request=urllib.request.Request("https://script.google.com/macros/s/"+deployment+"/exec",
        data=json.dumps(payload,separators=(",",":")).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(request,timeout=420) as response:
        raw=response.read(32769); need(len(raw)<=32768,"BRIDGE_RESPONSE_TOO_LARGE")
        result=json.loads(raw)
    if not (result.get("ok") is True and result.get("action")=="publish_wb_current_ops"):
        raise ValueError(bridge_code(result.get("error","BRIDGE_REJECTED")))
    need(result.get("alias")==alias and result.get("day")==source["day"] and
         result.get("observed_at")==source["observed"] and result.get("probe") is probe and
         result.get("source_rows")==len(source["rows"]) and isinstance(result.get("matched"),int) and
         result["matched"]>0 and result.get("readback") is (not probe),"BRIDGE_READBACK_MISMATCH")
    return result

def bridge_retry(alias, source, probe):
    # A busy lease is a proven pre-write rejection. Never retry transport, schema,
    # readback, freshness failures, or any outcome that might have written cells.
    stamp=datetime.fromisoformat(source["observed"])
    for delay in (0,10,20,40,80):
        now=datetime.now(MOS)
        need(source["day"]==now.date().isoformat() and timedelta(0)<=now-stamp<=timedelta(minutes=20)-timedelta(seconds=delay),"SOURCE_STALE")
        if delay: time.sleep(delay)
        try:
            return bridge(alias,source,probe)
        except ValueError as exc:
            if str(exc)!="WB_CURRENT_BUSY" or delay==80: raise
            print(f"WB_CURRENT_{alias.upper()}_LEASE_BUSY_RETRY",flush=True)
    raise ValueError("WB_CURRENT_BUSY")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--source-only", action="store_true")
    parser.add_argument("--stores", nargs="+", choices=list(SHOPS), default=list(SHOPS))
    args=parser.parse_args()
    need(not(args.apply and args.source_only),"CURRENT_MODE_CONFLICT")
    failed=False
    aliases=list(dict.fromkeys(args.stores))
    async def every_source():
        return await asyncio.gather(*(collect(a,os.environ.get(SHOPS[a][1],"")) for a in aliases),return_exceptions=True)
    results=asyncio.run(every_source())
    for alias,source in zip(aliases,results):
        try:
            if isinstance(source,Exception): raise source
            # Read-only source verification never returns or logs business rows.
            print(f"WB_CURRENT_{alias.upper()}_SOURCE_ONLY=PASS coverage={len(source['rows'])}/{len(source['catalog'])}",flush=True)
            if args.source_only: continue
            result=bridge_retry(alias,source,probe=not args.apply)
            print(f"WB_CURRENT_{alias.upper()}_{'READBACK' if args.apply else 'PROBE'}=PASS scope={result['matched']} coverage={result['source_rows']}/{result['requested']}",flush=True)
        except Exception as exc:
            print(f"WB_CURRENT_{alias.upper()}_BLOCKED={safe_error(exc)}",flush=True)
            failed=True
            continue
    return int(failed)
if __name__=="__main__":
    try: sys.exit(main())
    except Exception as exc:
        print("WB_CURRENT_SETUP_BLOCKED="+type(exc).__name__)
        sys.exit(1)
