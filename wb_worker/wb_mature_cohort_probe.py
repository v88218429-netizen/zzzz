"""Read-only WB original-order-date mature period proof for AIR/HZ.
No reports generated, paid access, files/outputs, native writes or private volumes logged.
Official /api/analytics/v3/sales-funnel/products attributes buyout/cancel/return to order date.
"""
from __future__ import annotations
import asyncio,json,os,sys
import httpx
import campaign_v3_probe as probe

START="2026-11-24"
END="2026-12-11"
ALIASES=("aa","yv")
URL="https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products"
def need(ok,code):probe.need(ok,code)
def parse(obj,catalog,start=START,end=END):
    need(isinstance(obj,dict) and isinstance(obj.get("data"),dict),"COHORT_SCHEMA")
    data=obj["data"];need(data.get("currency")=="RUB" and isinstance(data.get("products"),list),"COHORT_RESPONSE")
    rows={};missing_fields=0
    for item in data["products"]:
        need(isinstance(item,dict) and isinstance(item.get("product"),dict) and isinstance(item.get("statistic"),dict),"COHORT_SHAPE")
        nm=probe.ident(item["product"].get("nmId"))
        need(nm in catalog and nm not in rows,"COHORT_FOREIGN_OR_DUP")
        selected=item["statistic"].get("selected")
        need(isinstance(selected,dict) and selected.get("period")=={"start":start,"end":end},"COHORT_DATE")
        fields=[selected.get(k) for k in ("orderCount","buyoutCount","cancelCount")]
        if not all(type(v) is int and v>=0 for v in fields):
            rows[nm]=None;missing_fields+=1;continue
        order,buy,cancel=fields
        need(buy+cancel<=order,"COHORT_BALANCE")
        rows[nm]=(order,buy,cancel,order-buy-cancel)
    valid={k:v for k,v in rows.items() if v is not None}
    # Exact from original order date; unresolved remains explicit. Zero orders has no rate.
    total=[sum(v[i] for v in valid.values()) for i in range(4)]
    private={"rows":valid,"observed_ids":set(rows),"missing_fields_ids":set(rows)-set(valid),"orders":total[0],"buyouts":total[1],"cancels":total[2],"unresolved":total[3],
             "buyout_rate":total[1]/total[0] if total[0] else None}
    stats={"catalog_count":len(catalog),"returned_skus":len(rows),"valid_skus":len(valid),"missing_skus":len(catalog-set(rows)),
           "missing_fields_skus":missing_fields,"skus_with_orders":sum(v[0]>0 for v in valid.values()),
           "skus_with_unresolved":sum(v[3]>0 for v in valid.values()),"skus_fully_resolved":sum(v[0]>0 and v[3]==0 for v in valid.values()),
           "whole_period_not_daily":True,"current_catalog_only":True,"source_complete":len(valid)==len(catalog),"native_write":False}
    return stats,private
async def one(client,alias,token,return_private=False):
    catalog=await probe.catalog(client,token)
    need(0<len(catalog)<=1000,"COHORT_CATALOG")
    # One bounded request per own account; never retry a payment/permission/rate refusal.
    response=await client.post(URL,headers={"Authorization":token,"Accept":"application/json"},
      json={"selectedPeriod":{"start":START,"end":END},"nmIds":sorted(catalog),"brandNames":[],"subjectIds":[],"tagIds":[],
            "skipDeletedNm":False,"limit":1000,"offset":0})
    need(response.status_code==200,"COHORT_HTTP_"+str(response.status_code) if response.status_code in (400,401,402,403,429,500,502,503,504) else "COHORT_HTTP_OTHER")
    stats,private=parse(response.json(),catalog)
    need(stats["valid_skus"]>0,"COHORT_EMPTY")
    return (stats,catalog,private) if return_private else (stats,catalog)
def safe_error(e):
    allowed={"COHORT_"+s for s in ("SCHEMA RESPONSE SHAPE FOREIGN_OR_DUP DATE BALANCE CATALOG EMPTY HTTP_400 HTTP_401 HTTP_402 HTTP_403 HTTP_429 HTTP_500 HTTP_502 HTTP_503 HTTP_504 HTTP_OTHER CROSS_SCOPE").split()}
    return str(e) if isinstance(e,ValueError) and str(e) in allowed else probe.safe_error(e)
async def main():
    results={};failed=False
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias in ALIASES:
            try:
                token=os.environ.get(probe.SHOPS[alias],"").strip();need(bool(token),"TOKEN_MISSING")
                results[alias]=await one(client,alias,token)
            except Exception as e:
                print("WB_MATURE_COHORT_"+alias.upper()+"_BLOCKED="+safe_error(e),flush=True);failed=True
    for alias,(stats,catalog) in results.items():
        stats["own_scope_verified"]=len(results)==2 and not any(catalog&other[1] for k,other in results.items() if k!=alias)
        # No order counts, percentages, raw SKU IDs, names, monetary values or response bodies in public logs.
        print("WB_MATURE_COHORT_"+alias.upper()+"_PROBE="+json.dumps(stats,sort_keys=True,separators=(",",":")),flush=True)
        failed|=not stats["own_scope_verified"]
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_MATURE_COHORT_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
