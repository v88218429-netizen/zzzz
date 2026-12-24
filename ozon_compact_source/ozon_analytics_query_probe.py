"""Probe free product query scope. Only public-safe structural/coverage counts.
Read-only, no persistence, no raw SKU/query or metric values, no private locator.
"""
import json,os,time,urllib.request,urllib.error,decimal
from ozon_analytics_probe import HOST,ROUTE,DAY_FROM,DAY_TO,DAYS,target_guard
from ozon_analytics_single_field_probe import classify
QUERY_ROUTE="/v1/analytics/product-queries"
def request(client,key,path,body):
    assert path in {ROUTE,QUERY_ROUTE}
    r=urllib.request.Request(HOST+path,json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(r,timeout=45) as f:return f.status,json.loads(f.read()),{}
    except urllib.error.HTTPError as e:return e.code,None,classify(e)
    except Exception:return "NETWORK_OR_PARSE",None,{}
def numeric(v):
    if type(v) not in (str,int,float):return False
    try:return decimal.Decimal(str(v)).is_finite()
    except Exception:return False
def main():
    c=os.environ["TARGET_CABINET"];client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    target_guard(c,client,os.environ.get("EXPECTED_CLIENT_SHA256"))
    assert key and c in ("1","2")
    print("OZON_TARGET_IDENTITY_MATCH",flush=True)
    req={"date_from":DAY_FROM,"date_to":DAY_TO,"metrics":["ordered_units"],"dimension":["sku","day"],"filters":[],"sort":[],"limit":1000,"offset":0}
    status,p,reason=request(client,key,ROUTE,req)
    if status==429:
        time.sleep(75)
        status,p,reason=request(client,key,ROUTE,req)
    if status!=200:
        print(json.dumps({"request":"sku_seed","http":status,**reason}),flush=True);return
    rows=p.get("result",{}).get("data",[])
    skus=set()
    for row in rows:
        try:
            d,m=row["dimensions"],row["metrics"]
            assert len(d)==2 and len(m)==1 and str(d[1]["id"])[:10] in DAYS
            sku=str(d[0]["id"])
            assert sku.isdigit() and int(sku)>0
            skus.add(sku)
        except Exception:
            print("SEED_SHAPE_BLOCKED",flush=True);return
    print(json.dumps({"request":"sku_seed","http":200,"sku_count":len(skus),"row_count":len(rows),"possible_truncation":len(rows)>=1000}),flush=True)
    if not skus or len(rows)>=1000 or len(skus)>1000:return
    for day in sorted(DAYS):
        body={"date_from":day+"T00:00:00Z","date_to":day+"T23:59:59Z","page":0,"page_size":1000,"skus":sorted(skus),"sort_by":"BY_SEARCHES","sort_dir":"DESCENDING"}
        status,p,reason=request(client,key,QUERY_ROUTE,body)
        if status==429:
            time.sleep(75);status,p,reason=request(client,key,QUERY_ROUTE,body)
        safe={"request":"product_queries","http":status,"requested_day":day,**reason}
        if status==200 and isinstance(p,dict) and isinstance(p.get("items"),list):
            items=p["items"]; dates=p.get("analytics_period",{})
            f=str(dates.get("date_from",""))[:10];t=str(dates.get("date_to",""))[:10]
            safe["returned_period_exact_day"]=f==t==day
            seen=set();foreign=0;duplicates=0
            fields=["unique_search_users","unique_view_users","gmv","position","view_conversion"]
            n={a:0 for a in fields};nz={a:0 for a in fields};nn={a:0 for a in fields}
            for item in items:
                if not isinstance(item,dict):continue
                sku=str(item.get("sku",""))
                if sku not in skus:foreign+=1;continue
                if sku in seen:duplicates+=1;continue
                seen.add(sku)
                for f in fields:
                    v=item.get(f)
                    if v is not None and v!="":nn[f]+=1
                    if numeric(v):n[f]+=1;nz[f]+=int(decimal.Decimal(str(v))!=0)
            safe.update({"row_count":len(items),"requested_sku_count":len(skus),"returned_own_unique_sku_count":len(seen),"foreign_sku_rows":foreign,"duplicate_rows":duplicates,"page_count":p.get("page_count") if type(p.get("page_count")) is int else None,"non_null_counts":nn,"numeric_counts":n,"nonzero_counts":nz})
        print(json.dumps(safe,sort_keys=True),flush=True)
        time.sleep(65)
    print("PRODUCT_QUERIES_PROOF_FINISHED_READ_ONLY",flush=True)
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("PRODUCT_QUERIES_PROBE_BLOCKED="+type(e).__name__,flush=True)
        raise SystemExit(1)
