"""One own-account WB seven-day original-order-date history schema sample.
No paid CSV generation, native writes, volume/rate logs or rate retries.
"""
from __future__ import annotations
import asyncio,json,os,sys
from datetime import date,timedelta
import httpx
import campaign_v3_probe as probe
ALIASES=("aa","yv")
START="2026-12-17";END="2026-12-23"
URL="https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products/history"
def need(ok,code):probe.need(ok,code)
def sample(catalog,n=20):
    ids=sorted(catalog)
    need(bool(ids),"DAY_EMPTY_CATALOG")
    if len(ids)<=n:return ids
    return [ids[i*(len(ids)-1)//(n-1)] for i in range(n)]
def parse(obj,requested,start=START,end=END):
    need(isinstance(obj,list),"DAY_SCHEMA")
    a,b=date.fromisoformat(start),date.fromisoformat(end)
    days={(a+timedelta(days=i)).isoformat() for i in range((b-a).days+1)}
    seen_skus=set();rows={};cancel_present=0;cancel_missing=0;bad_fields=0;resolved_rows=0
    for item in obj:
        need(isinstance(item,dict) and isinstance(item.get("product"),dict) and isinstance(item.get("history"),list) and item.get("currency")=="RUB","DAY_SHAPE")
        nm=probe.ident(item["product"].get("nmId"))
        need(nm in requested and nm not in seen_skus,"DAY_SCOPE");seen_skus.add(nm)
        for h in item["history"]:
            need(isinstance(h,dict) and h.get("date") in days,"DAY_DATE")
            key=(nm,h["date"]);need(key not in rows,"DAY_DUP");rows[key]=True
            o=h.get("orderCount");v=h.get("buyoutCount")
            if not (type(o) is int and o>=0 and type(v) is int and 0<=v<=o):
                bad_fields+=1;continue
            if type(h.get("cancelCount")) is int and h["cancelCount"]>=0:
                need(v+h["cancelCount"]<=o,"DAY_BALANCE")
                cancel_present+=1
                if o>0 and v+h["cancelCount"]==o:resolved_rows+=1
            else:cancel_missing+=1
    return {"requested_skus":len(requested),"returned_skus":len(seen_skus),"expected_sku_days":len(requested)*len(days),
       "returned_sku_days":len(rows),"valid_order_buyout_rows":len(rows)-bad_fields,
       "cancel_count_present_rows":cancel_present,"cancel_count_missing_rows":cancel_missing,
       "invalid_order_buyout_rows":bad_fields,"fully_resolved_rows_with_cancel":resolved_rows,
       "daily_cancel_coverage_complete":cancel_present==len(requested)*len(days),"sample_only":True,"native_write":False}
async def one(client,alias,token):
    catalog=await probe.catalog(client,token);chosen=sample(catalog)
    response=await client.post(URL,headers={"Authorization":token,"Accept":"application/json"},
      json={"selectedPeriod":{"start":START,"end":END},"nmIds":chosen,"skipDeletedNm":False,"aggregationLevel":"day"})
    need(response.status_code==200,"DAY_HTTP_"+str(response.status_code) if response.status_code in (400,401,402,403,429,500,502,503,504) else "DAY_HTTP_OTHER")
    stats=parse(response.json(),set(chosen));need(stats["valid_order_buyout_rows"]>0,"DAY_EMPTY");
    return stats,catalog
def safe_error(e):
    allowed={"DAY_"+s for s in ("EMPTY_CATALOG SCHEMA SHAPE SCOPE DATE DUP BALANCE HTTP_400 HTTP_401 HTTP_402 HTTP_403 HTTP_429 HTTP_500 HTTP_502 HTTP_503 HTTP_504 HTTP_OTHER EMPTY").split()}
    return str(e) if isinstance(e,ValueError) and str(e) in allowed else probe.safe_error(e)
async def main():
    results={};failed=False
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias in ALIASES:
            try:
                token=os.environ.get(probe.SHOPS[alias],"").strip();need(bool(token),"TOKEN_MISSING")
                results[alias]=await one(client,alias,token)
            except Exception as e:
                print("WB_DAY_COHORT_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    for alias,(stats,catalog) in results.items():
        stats["own_scope_verified"]=len(results)==2 and not any(catalog&other[1] for k,other in results.items() if k!=alias)
        print("WB_DAY_COHORT_"+alias.upper()+"_PROBE="+json.dumps(stats,sort_keys=True,separators=(",",":")),flush=True)
        failed|=not stats["own_scope_verified"]
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_DAY_COHORT_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
