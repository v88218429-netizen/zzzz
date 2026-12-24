"""One-time shape-safe dry proof of dormant aggregate with current own catalogue roster.
No raw data, identifiers, per-SKU counts, amounts, or writes.
"""
import json,os,datetime as dt
from collections import Counter
import ozon_own_finance_shape_proof as proof
from ozon_sku_accrual_aggregate_PROPOSAL import aggregate
proof.ROUTES.update({"/v3/product/list","/v3/product/info/list"})
def own_roster(fetch):
    cursor="";seen=set();products=[];h=Counter();shape=set();source_shape=set();commission_shape=set()
    for _ in range(10):
        p=proof.obj(fetch("/v3/product/list",{"filter":{"visibility":"ALL"},"last_id":cursor,"limit":1000}));p=proof.obj(p.get("result",p))
        items=p.get("items");proof.require(isinstance(items,list),"CATALOG_PAGE")
        for r in items:
            r=proof.obj(r);pid=proof.idval(r.get("product_id"))
            proof.require(bool(pid) and pid not in products,"CATALOG_PRODUCT_ID");products.append(pid)
        h["catalog_pages"]+=1
        nxt=str(p.get("last_id") or "")
        if not nxt or not items:break
        if nxt==cursor or nxt in seen:raise RuntimeError("OWN_FIN_SHAPE_CATALOG_CURSOR")
        seen.add(nxt);cursor=nxt
        if len(items)<1000:break
    else:raise RuntimeError("OWN_FIN_SHAPE_CATALOG_LIMIT")
    roster=set();verified=set()
    for i in range(0,len(products),100):
        subset=products[i:i+100]
        p=proof.obj(fetch("/v3/product/info/list",{"product_id":subset}));p=proof.obj(p.get("result",p))
        items=p.get("items");proof.require(isinstance(items,list),"CATALOG_INFO")
        for r in items:
            r=proof.obj(r);pid=proof.idval(r.get("id") or r.get("product_id"))
            proof.require(pid in subset and pid not in verified,"CATALOG_INFO_ID");verified.add(pid)
            shape.update(k for k in r if proof.KEY.fullmatch(k))
            commissions=proof.arr(r.get("commissions"))
            if commissions:h["catalog_products_with_commissions"]+=1
            for cm in commissions:
                cm=proof.obj(cm);commission_shape.update(k for k in cm if proof.KEY.fullmatch(k));h["catalog_commission_rows"]+=1
            h["catalog_vat_metadata_present"]+=r.get("vat") is not None
            h["catalog_volume_weight_present"]+=r.get("volume_weight") is not None
            sku=proof.idval(r.get("sku"))
            if sku:roster.add(sku);h["top_sku_present"]+=1
            for src in proof.arr(r.get("sources")):
                src=proof.obj(src);source_shape.update(k for k in src if proof.KEY.fullmatch(k))
                sku=proof.idval(src.get("sku"))
                if sku:roster.add(sku);h["source_sku_present"]+=1
        h["catalog_info_calls"]+=1
    proof.require(len(products)==len(verified)>0 and bool(roster),"CATALOG_COMPLETE")
    h["catalog_products"]=len(products);h["catalog_skus"]=len(roster)
    return roster,h,sorted(shape),sorted(source_shape),sorted(commission_shape)
def accrual_day(fetch,day):
    cur="";seen=set();out=[]
    for _ in range(50):
        p=proof.obj(fetch("/v1/finance/accrual/by-day",{"last_id":cur,"date":day}));p=proof.obj(p.get("result",p))
        rows=p.get("accruals");proof.require(isinstance(rows,list),"ACCRUAL_PAGE")
        out.extend(rows)
        nc=str(p.get("last_id") or "")
        if not nc:return out
        proof.require(rows and nc!=cur and nc not in seen,"ACCRUAL_CURSOR");seen.add(nc);cur=nc
    raise RuntimeError("OWN_FIN_SHAPE_ACCRUAL_CAP")
def main():
    store=os.environ.get("OZON_STORE","")
    proof.require(store in proof.STORES,"STORE")
    k="OZON_DOM_" if store=="DOM" else "OZON_HOZYAYUSHKA_"
    other="OZON_HOZYAYUSHKA_" if store=="DOM" else "OZON_DOM_"
    client=os.environ.get(k+"CLIENT_ID","");key=os.environ.get(k+"API_KEY","")
    proof.require(bool(proof.IDENT.fullmatch(client)) and bool(key) and not os.environ.get(other+"CLIENT_ID") and not os.environ.get(other+"API_KEY"),"IDENTITY")
    def fetch(path,body):return proof.safe_post(client,key,path,body)
    roster,counts,shape,source_shape,commission_shape=own_roster(fetch)
    h=Counter();seen_sku=set();gate=Counter()
    for d in range(1,21):
        day=dt.date(2026,12,d).isoformat();rows=accrual_day(fetch,day)
        try:a=aggregate(day,rows,roster)
        except ValueError as ex:
            code=str(ex);code=code if __import__("re").fullmatch(r"OZON_SKU_ACCRUAL_[A-Z0-9_]+",code) else "UNCLASSIFIED"
            gate[code]+=1;continue
        h["days_native_arithmetic_verified"]+=1
        h["source_rows"]+=len(rows)
        h["aggregate_sku_day_rows"]+=len(a["sku_rows"])
        for sku in a["sku_rows"]:
            seen_sku.add(sku["sku"]);h["attributed_posting_rows"]+=sku["posting_rows"];h["attributed_item_leaves"]+=sku["item_leaves"];h["component_residual_rows"]+=sku["residual_rows"];h["partial_component_rows"]+=sku["partial_component_rows"]
        h.update(a["unallocated_reasons"])
    h["distinct_attributed_skus"]=len(seen_sku)
    print("OZON_SKU_ACCRUAL_DRY="+json.dumps({"catalog":dict(counts),"catalog_fields":shape,"catalog_source_fields":source_shape,"catalog_commission_fields":commission_shape,"aggregate_counts":dict(h),"gate_counts":dict(gate),"writes":0,"profit_claimed":False},sort_keys=True),flush=True)
    proof.require(h["days_native_arithmetic_verified"]==20,"DRY_DAYS")
if __name__=="__main__":
    try:main()
    except Exception as ex:
        code=str(ex)
        print(code if __import__("re").fullmatch(r"OWN_FIN_SHAPE_[A-Z0-9_]+",code) else "OWN_FIN_SHAPE_FAILURE",flush=True)
        raise SystemExit(1)
