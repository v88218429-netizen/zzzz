"""Exact own Ozon listing-stock scope probe; no raw values, SKU, or native writes."""
import os, json, datetime as dt
from collections import Counter
import ozon_sku_accrual_source as proof
from ozon_sku_accrual_catalog import own_roster

def count_value(x):
    return type(x) is int and 0 <= x <= 1000000000

def stock_observe(payload, rows, diag, seen):
    result=proof.obj(payload); result=proof.obj(result.get("result",result))
    items=result.get("items")
    proof.require(isinstance(items,list),"STOCK_INFO_SHAPE")
    for item in items:
        item=proof.obj(item);pid=proof.idval(item.get("id") or item.get("product_id"))
        proof.require(pid and pid not in seen,"STOCK_PRODUCT_ID");seen.add(pid)
        own={proof.idval(item.get("sku"))}
        own.update(proof.idval(proof.obj(s).get("sku")) for s in proof.arr(item.get("sources")))
        own.discard("")
        stock=item.get("stocks")
        stock=stock.get("stocks") if isinstance(stock,dict) else stock
        if not isinstance(stock,list):
            diag["product_stock_field_missing"]+=1;continue
        diag["product_stock_field_present"]+=1
        if not stock:diag["product_stock_empty_array"]+=1
        for line in stock:
            if not isinstance(line,dict):
                diag["invalid_stock_row"]+=1;continue
            sku=proof.idval(line.get("sku"))
            source=str(line.get("source") or line.get("type") or "").upper()
            if source not in {"FBO","FBS"}:
                diag["unknown_source_row"]+=1;continue
            if not sku or sku not in own:
                diag["stock_sku_identity_unconfirmed"]+=1;continue
            fields={k:line[k] for k in ("present","reserved","available") if count_value(line.get(k))}
            if not fields:diag["stock_row_no_confirmed_values"]+=1;continue
            key=(pid,sku,source)
            if key in rows:
                rows[key]=None;diag["stock_row_duplicate_identity"]+=1;continue
            rows[key]=fields

def summary(rows,diag,roster):
    fields=Counter(); skus={"FBO":set(),"FBS":set()}
    for (pid,sku,src),values in rows.items():
        if values is None:continue
        proof.require(sku in roster,"STOCK_NOT_OWN_ROSTER")
        skus[src].add(sku); fields[src+"_rows"]+=1
        for k,v in values.items():
            fields[src+"_"+k+"_rows"]+=1
            if v==0:fields[src+"_"+k+"_zero_rows"]+=1
    return dict(diag)|dict(fields)|{"fbo_distinct_own_skus":len(skus["FBO"]),"fbs_distinct_own_skus":len(skus["FBS"]),"native_writes":0,"physical_ff_claimed":False,"historical_snapshot_claimed":False,"movement_claimed":False,"raw_values_printed":False}

def main():
    proof.require(os.environ.get("OZON_CURRENT_STOCK_READONLY")=="yes","STOCK_NOT_ARMED")
    store=os.environ.get("OZON_STORE","")
    proof.require(store in proof.STORES,"STOCK_STORE")
    k="OZON_DOM_" if store=="DOM" else "OZON_HOZYAYUSHKA_"
    other="OZON_HOZYAYUSHKA_" if store=="DOM" else "OZON_DOM_"
    client=os.environ.get(k+"CLIENT_ID","");key=os.environ.get(k+"API_KEY","")
    proof.require(bool(proof.IDENT.fullmatch(client)) and bool(key) and not os.environ.get(other+"CLIENT_ID") and not os.environ.get(other+"API_KEY"),"STOCK_IDENTITY")
    rows={};diag=Counter();seen=set()
    def fetch(path,body):
        response=proof.safe_post(client,key,path,body)
        if path=="/v3/product/info/list":stock_observe(response,rows,diag,seen)
        return response
    started=dt.datetime.now(dt.timezone.utc)
    roster,catalog,*_=own_roster(fetch,include_archived=True)
    finished=dt.datetime.now(dt.timezone.utc)
    local=dt.timezone(dt.timedelta(hours=3))
    proof.require(started.astimezone(local).date()==finished.astimezone(local).date(),"STOCK_MIDNIGHT_RESTART")
    report=summary(rows,diag,roster)|{"store":store,"date_msk":finished.astimezone(local).date().isoformat(),"observed_at":finished.isoformat(),"own_catalog_skus":len(roster),"own_catalog_products":catalog["catalog_products"],"own_identity_verified":True}
    print("OZON_CURRENT_LISTING_STOCK_READONLY="+json.dumps(report,sort_keys=True),flush=True)
    return 0 if report.get("FBO_rows",0)+report.get("FBS_rows",0)>0 else 4

if __name__=="__main__": raise SystemExit(main())
