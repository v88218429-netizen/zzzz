"""Current own catalog identity and complete accounting-day pagination."""
import json,os,datetime as dt
from collections import Counter
import ozon_sku_accrual_source as proof
def own_roster(fetch,include_archived=False):
    products=[];h=Counter();shape=set();source_shape=set();commission_shape=set()
    # Ozon Seller product-list ALL excludes archived products. For the strict
    # native historical roster, independently verify both own visibility sets.
    for visibility in ("ALL","ARCHIVED") if include_archived else ("ALL",):
        cursor="";seen=set();declared_total=None;scope_count=0
        for _ in range(10):
            p=proof.obj(fetch("/v3/product/list",{"filter":{"visibility":visibility},"last_id":cursor,"limit":1000}));p=proof.obj(p.get("result",p))
            items=p.get("items");proof.require(isinstance(items,list),"CATALOG_PAGE")
            if p.get("total_items") is not None:
                try:t=int(p["total_items"])
                except (TypeError,ValueError):raise RuntimeError("OWN_FIN_SHAPE_CATALOG_TOTAL") from None
                proof.require(t>=0 and (declared_total is None or t==declared_total),"CATALOG_TOTAL_STABLE");declared_total=t
            for r in items:
                r=proof.obj(r);pid=proof.idval(r.get("product_id"))
                proof.require(bool(pid) and pid not in products,"CATALOG_PRODUCT_ID");products.append(pid);scope_count+=1
            h["catalog_pages"]+=1
            nxt=str(p.get("last_id") or "")
            if not nxt or not items:break
            if nxt==cursor or nxt in seen:raise RuntimeError("OWN_FIN_SHAPE_CATALOG_CURSOR")
            seen.add(nxt);cursor=nxt
        else:raise RuntimeError("OWN_FIN_SHAPE_CATALOG_LIMIT")
        proof.require(declared_total is None or declared_total==scope_count,"CATALOG_TOTAL_MATCH")
        h["catalog_"+visibility.lower()+"_products"]=scope_count
    roster=set();verified=set();sku_owner={}
    def add_sku(sku,pid):
        if sku:
            proof.require(sku not in sku_owner or sku_owner[sku]==pid,"CATALOG_SKU_AMBIGUOUS");sku_owner[sku]=pid;roster.add(sku)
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
            if sku:add_sku(sku,pid);h["top_sku_present"]+=1
            for src in proof.arr(r.get("sources")):
                src=proof.obj(src);source_shape.update(k for k in src if proof.KEY.fullmatch(k))
                sku=proof.idval(src.get("sku"))
                if sku:add_sku(sku,pid);h["source_sku_present"]+=1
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
