"""Dormant private collector; no dispatch, publication, or raw output.
The runner must supply an already authorized private sink. Do not write plaintext
to a public Actions artifact/log. Exact identity hash is checked independently.
"""
import json,os,time,urllib.request,urllib.error,decimal,datetime as dt
from ozon_compact_guard import target_guard
HOST="https://api-seller.ozon.ru"
ROUTE_SEED="/v1/analytics/data"
ROUTE_QUERY="/v1/analytics/product-queries"
DATE_FROM=dt.date(2026,12,1)
DATE_TO=dt.date(2026,12,23)
FIELDS=("unique_search_users","unique_view_users","position","view_conversion","gmv")
class Gate(RuntimeError):pass
def require(cond,code):
    if not cond: raise Gate(code)
def valid_metric(v):
    if v is None or v=="":return None
    require(type(v) in (str,int,float),"METRIC_TYPE")
    try:
        n=decimal.Decimal(str(v))
        require(n.is_finite() and n>=0,"METRIC_NONFINITE")
    except decimal.InvalidOperation:raise Gate("METRIC_INVALID") from None
    return str(n)
def authorized_request(client,key,path,body):
    require(path in {ROUTE_SEED,ROUTE_QUERY},"SCOPE")
    for attempt in range(3):
        q=urllib.request.Request(HOST+path,json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(q,timeout=45) as f:
                require(f.status==200,"HTTP_"+str(f.status))
                return json.loads(f.read())
        except urllib.error.HTTPError as e:
            if e.code not in (429,500,502,503,504) or attempt==2:
                raise Gate("HTTP_"+str(e.code)) from None
            try: delay=int(e.headers.get("Retry-After","0"))
            except Exception:delay=0
            time.sleep(max(65 if e.code==429 else 2**attempt,min(delay,300)))
        except (urllib.error.URLError,TimeoutError):
            if attempt==2:raise Gate("NETWORK") from None
            time.sleep(2**attempt)
    raise Gate("RETRY_EXHAUSTED")
def own_seed(call,date_from,date_to):
    skus=set();offset=0
    while True:
        response=call(ROUTE_SEED,{"date_from":date_from,"date_to":date_to,"metrics":["ordered_units"],"dimension":["sku"],"filters":[],"sort":[],"limit":1000,"offset":offset})
        rows=response.get("result",{}).get("data")
        require(isinstance(rows,list),"SEED_SHAPE")
        for r in rows:
            require(isinstance(r,dict) and len(r.get("dimensions",[]))==1 and len(r.get("metrics",[]))==1,"SEED_ROW_SHAPE")
            sku=str(r["dimensions"][0].get("id",""))
            require(sku.isdigit() and int(sku)>0 and sku not in skus,"SEED_DUP_OR_ID")
            skus.add(sku)
        if len(rows)<1000:break
        offset+=len(rows)
        require(offset<20000,"SEED_LIMIT")
        time.sleep(65)
    require(skus,"SEED_EMPTY")
    return sorted(skus)
def day_read(call,skus,day):
    out={}
    for i in range(0,len(skus),1000):
        chunk=skus[i:i+1000]; own=set(chunk); page=0
        while True:
            result=call(ROUTE_QUERY,{"date_from":day+"T00:00:00Z","date_to":day+"T23:59:59Z","page":page,"page_size":1000,"skus":chunk,"sort_by":"BY_SEARCHES","sort_dir":"DESCENDING"})
            period=result.get("analytics_period",{})
            require(str(period.get("date_from",""))[:10]==day and str(period.get("date_to",""))[:10]==day,"PERIOD_MISMATCH")
            items=result.get("items")
            require(isinstance(items,list),"QUERY_SHAPE")
            for item in items:
                require(isinstance(item,dict),"QUERY_ROW_SHAPE")
                sku=str(item.get("sku",""))
                require(sku in own and sku not in out,"FOREIGN_OR_DUPLICATE_SKU")
                out[sku]={"sku":sku,"offer_id":str(item.get("offer_id") or ""),"status":"OBSERVED_QUERY_ROW",**{f:valid_metric(item.get(f)) for f in FIELDS}}
            page_count=result.get("page_count")
            require(type(page_count) is int and 0<=page_count<=100,"QUERY_PAGE_COUNT")
            if page+1>=page_count:break
            page+=1;time.sleep(2)
        time.sleep(2)
    return out
def collect(cabinet,client,key,expected_hash,call=None,now=None):
    target_guard(cabinet,client,expected_hash)
    require(key,"AUTH_MISSING")
    if call is None:call=lambda path,body:authorized_request(client,key,path,body)
    now=now or dt.datetime.now(dt.timezone.utc)
    require(now.tzinfo is not None,"TIMESTAMP")
    skus=own_seed(call,DATE_FROM.isoformat(),DATE_TO.isoformat())
    rows=[];coverage=[]
    day=DATE_FROM
    while day<=DATE_TO:
        text=day.isoformat()
        observed=day_read(call,skus,text)
        coverage.append({"day":text,"seed_sku_count":len(skus),"observed_query_skus":len(observed),"absent_skus":len(skus)-len(observed),
                         "metric_nonnull_counts":{f:sum(v[f] is not None for v in observed.values()) for f in FIELDS}})
        for sku in skus:
            row=observed.get(sku) or {"sku":sku,"offer_id":"","status":"NO_QUERY_ROW",**{f:None for f in FIELDS}}
            rows.append({"cabinet":cabinet,"day":text,**row})
        day+=dt.timedelta(days=1)
    require(len(rows)==len(skus)*((DATE_TO-DATE_FROM).days+1),"COVERAGE_COUNTS")
    require(len({(r["day"],r["sku"]) for r in rows})==len(rows),"DUP_DAY_SKU")
    return {"schema":"OZON_QUERY_SEARCH_SLICE_V1","source_method":ROUTE_QUERY,"cabinet":cabinet,"period_from":DATE_FROM.isoformat(),"period_to":DATE_TO.isoformat(),"as_of_utc":now.isoformat(),
            "scope":"SEARCH_QUERY_ANALYTICS_ONLY_NOT_TOTAL_FUNNEL_OR_ORGANIC","rows":rows,"coverage":coverage}
if __name__=="__main__":
    raise SystemExit("DORMANT_NO_AUTHORIZED_PRIVATE_SINK")
