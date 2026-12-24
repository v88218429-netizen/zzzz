"""Read-only response shape proof. Output never includes account/SKU/date identifiers
beyond the two requested days, row values, raw body, token, or private locator."""
from ozon_analytics_probe import req,DAY_FROM,DAY_TO,DAYS,ROUTE,ALL,target_guard
import os,json,time,collections,decimal,math,re
SAFE_DIM_KEYS={"id","name","value","type","key"}
SAFE_ROW_KEYS={"dimensions","metrics"}
def hist(xs):
    return dict(collections.Counter(xs))
def day_of(d):
    if not isinstance(d,dict):return None
    for k in ("name","id","value"):
        v=str(d.get(k,""))[:10]
        if v in DAYS:return v
    return None
def sku_of(d):
    if not isinstance(d,dict):return None
    v=str(d.get("id","")).strip()
    if v.isdigit() and int(v)>0:return v
    v=str(d.get("value","")).strip()
    return v if v.isdigit() and int(v)>0 else None
def finite(x):
    if type(x) not in (int,float,str):return None
    try:
        n=decimal.Decimal(str(x))
        return n if n.is_finite() else None
    except Exception:return None
def probe(client,key,dim):
    status,j=req(client,key,ROUTE,{"date_from":DAY_FROM,"date_to":DAY_TO,"metrics":ALL,"dimension":dim,"filters":[],"sort":[],"limit":1000,"offset":0})
    safe={"request":"shape","http":status,"dimensions_requested":dim,"metrics_requested":ALL,"date_from":DAY_FROM,"date_to":DAY_TO}
    if status==200 and isinstance(j,dict):
        p=j.get("result")
        if isinstance(p,dict) and isinstance(p.get("data"),list):
            rows=p["data"];safe["rows"]=len(rows)
            good=[r for r in rows if isinstance(r,dict)]
            safe["row_types"]=hist(type(r).__name__ for r in rows)
            safe["row_keys"]=sorted(set(k for r in good for k in r if k in SAFE_ROW_KEYS))
            ds=[r.get("dimensions") for r in good]; ms=[r.get("metrics") for r in good]
            safe["dimensions_types"]=hist(type(d).__name__ for d in ds)
            safe["dimensions_lengths"]=hist(str(len(d)) for d in ds if isinstance(d,(list,dict)))
            safe["metrics_types"]=hist(type(m).__name__ for m in ms)
            safe["metrics_lengths"]=hist(str(len(m)) for m in ms if isinstance(m,(list,dict)))
            safe["dimension_positions"]=[]
            max_dims=max((len(d) for d in ds if isinstance(d,list)),default=0)
            for i in range(min(max_dims,5)):
                fields=[d[i] for d in ds if isinstance(d,list) and len(d)>i]
                dsafe={"pos":i,"types":hist(type(x).__name__ for x in fields)}
                dsafe["key_counts"]=hist(k for x in fields if isinstance(x,dict) for k in x if k in SAFE_DIM_KEYS)
                dsafe["date_id_matches"]=sum(isinstance(x,dict) and str(x.get("id",""))[:10] in DAYS for x in fields)
                dsafe["date_name_matches"]=sum(isinstance(x,dict) and str(x.get("name",""))[:10] in DAYS for x in fields)
                dsafe["date_value_matches"]=sum(isinstance(x,dict) and str(x.get("value",""))[:10] in DAYS for x in fields)
                dsafe["nonzero_numeric_id_count"]=sum(isinstance(x,dict) and str(x.get("id","")).isdigit() and int(x.get("id"))>0 for x in fields)
                safe["dimension_positions"].append(dsafe)
            counts={d:0 for d in DAYS};seen=set();invalid=0;metric_bad=0
            numeric=[0]*len(ALL);nonzero=[0]*len(ALL);nulls=[0]*len(ALL)
            source_categories=set()
            for r in good:
                dims,values=r.get("dimensions"),r.get("metrics")
                if isinstance(values,list) and len(values)==len(ALL):
                    for i,x in enumerate(values):
                        v=finite(x)
                        if x is None:nulls[i]+=1
                        if v is not None:numeric[i]+=1;nonzero[i]+=int(v!=0)
                else:metric_bad+=1
                if not isinstance(dims,list) or len(dims)<2:invalid+=1;continue
                day=next((v for item in dims if (v:=day_of(item))),None)
                sku=next((v for item in dims if not day_of(item) and (v:=sku_of(item))),None)
                if not day or not sku:invalid+=1;continue
                counts[day]+=1; seen.add((sku,day))
                if len(dims)==3 and isinstance(dims[2],dict):
                    # Only allowlisted source semantics, never actual unrecognised values.
                    for k in ("id","name","value"):
                        v=str(dims[2].get(k,"")).strip().lower()
                        if v in {"organic","paid","advertising","organic_search","search","catalog","recommendations","органика","реклама"}:
                            source_categories.add(v)
            safe["rows_with_exact_sku_and_requested_day"]=sum(counts.values())
            safe["unique_sku_day_count"]=len(seen)
            safe["per_requested_day_row_count"]=counts
            safe["invalid_key_rows"]=invalid
            safe["metric_shape_invalid_rows"]=metric_bad
            safe["metric_numeric_rows"]=dict(zip(ALL,numeric))
            safe["metric_nonzero_rows"]=dict(zip(ALL,nonzero))
            safe["metric_null_rows"]=dict(zip(ALL,nulls))
            safe["source_categories_recognised"]=sorted(source_categories)
        else:safe["shape"]="unexpected"
    print(json.dumps(safe,sort_keys=True),flush=True)
def main():
    c=os.environ["TARGET_CABINET"]; client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    target_guard(c,client,os.environ.get("EXPECTED_CLIENT_SHA256"))
    assert key and c in ("1","2")
    print("OZON_TARGET_IDENTITY_MATCH",flush=True)
    probe(client,key,["sku","day"])
    time.sleep(65)
    probe(client,key,["sku","day","traffic_source"])
    time.sleep(65)
    probe(client,key,["sku","day","source"])
    print("SHAPE_PROOF_FINISHED_READ_ONLY",flush=True)
if __name__=="__main__":
    try: main()
    except Exception as e:
        print("SHAPE_PROBE_BLOCKED="+type(e).__name__,flush=True)
        raise SystemExit(1)
