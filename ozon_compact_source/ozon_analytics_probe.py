"""Read-only public-safe Ozon Seller Analytics capability probe.
Never logs credentials, identifiers, metric values, errors containing payloads,
or response bodies. No persistence or data publication.
"""
import datetime as dt, json, os, re, time, urllib.error, urllib.request, math
from ozon_compact_guard import target_guard

DAY_FROM="2026-12-22"
DAY_TO="2026-12-23"
DAYS={DAY_FROM,DAY_TO}
HOST="https://api-seller.ozon.ru"
ROUTE="/v1/analytics/data"
METRICS_VISITS=["hits_view","hits_view_search","hits_view_pdp","hits_tocart","hits_tocart_search","hits_tocart_pdp"]
METRICS_UNIQUE=["session_view","session_view_search","session_view_pdp"]
ALL=METRICS_VISITS+METRICS_UNIQUE+["ordered_units"]
def req(client,key,path,body):
    assert path in (ROUTE,"/v1/roles")
    r=urllib.request.Request(HOST+path,json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(r,timeout=35) as f:
            status=f.status
            try:return status,json.loads(f.read())
            except Exception:return status,None
    except urllib.error.HTTPError as e:return e.code,None
    except (urllib.error.URLError,TimeoutError):return "NETWORK",None
def check(client,key,metrics,dim):
    status,j=req(client,key,ROUTE,{"date_from":DAY_FROM,"date_to":DAY_TO,"metrics":metrics,"dimension":dim,"filters":[],"sort":[],"limit":1000,"offset":0})
    safe={"request":"analytics","http":status,"date_from":DAY_FROM,"date_to":DAY_TO,"dimensions":dim,"metrics":metrics}
    if status==200 and isinstance(j,dict):
        p=j.get("result")
        if isinstance(p,dict) and isinstance(p.get("data"),list):
            rows=p["data"]
            numeric=[0]*len(metrics);nonnull=[0]*len(metrics); nonzero=[0]*len(metrics)
            day_counts={day:0 for day in sorted(DAYS)};invalid=0;seen=set()
            for row in rows:
                if not isinstance(row,dict):invalid+=1;continue
                ds,ms=row.get("dimensions"),row.get("metrics")
                if not isinstance(ds,list) or len(ds)!=len(dim) or not isinstance(ms,list) or len(ms)!=len(metrics):invalid+=1;continue
                if any(not isinstance(d,dict) or not str(d.get("id","")) for d in ds):invalid+=1;continue
                d=tuple(str(x.get("id")) for x in ds)
                if d in seen:invalid+=1;continue
                seen.add(d)
                day=d[dim.index("day")][:10]
                if day not in DAYS:invalid+=1;continue
                day_counts[day]+=1
                for i,x in enumerate(ms):
                    if x is not None:nonnull[i]+=1
                    if type(x) in (int,float) and math.isfinite(x):
                        numeric[i]+=1;nonzero[i]+=int(x!=0)
            safe.update({"row_count":len(rows),"valid_unique_sku_day_rows":len(seen),"invalid_or_duplicate_rows":invalid,"day_rows":day_counts,"possibly_truncated":len(rows)>=1000,
                         "non_null_rows":dict(zip(metrics,nonnull)),"numeric_rows":dict(zip(metrics,numeric)),"nonzero_rows":dict(zip(metrics,nonzero))})
        else:safe["shape"]="unexpected"
    print(json.dumps(safe,sort_keys=True),flush=True)
    return status
def main():
    c=os.environ["TARGET_CABINET"]; client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    target_guard(c,client,os.environ.get("EXPECTED_CLIENT_SHA256"))
    assert key and c in ("1","2")
    print("OZON_TARGET_IDENTITY_MATCH",flush=True)
    status,roles=req(client,key,"/v1/roles",{})
    print(json.dumps({"request":"roles","http":status,"analytics_mentioned":ROUTE in json.dumps(roles) if roles is not None else None}),flush=True)
    status=check(client,key,ALL,["sku","day"])
    # Ozon Seller Analytics may enforce a one-minute rate limit.
    time.sleep(65)
    if status!=200:
        check(client,key,["ordered_units"],["sku","day"])
        time.sleep(65)
        check(client,key,METRICS_VISITS,["sku","day"])
        time.sleep(65)
        check(client,key,METRICS_UNIQUE,["sku","day"])
        time.sleep(65)
    check(client,key,["hits_view_pdp","ordered_units"],["sku","day","traffic_source"])
    time.sleep(65)
    check(client,key,["hits_view_pdp","ordered_units"],["sku","day","source"])
    print("PROBE_FINISHED_READ_ONLY",flush=True)
if __name__=="__main__":
    try: main()
    except Exception as e:
        print("PROBE_BLOCKED="+type(e).__name__,flush=True)
        raise SystemExit(1)
