"""Dormant pure Ozon SKU accrual aggregation. No network, secrets, or publishing.
Input from authenticated /v1/finance/accrual/by-day for one exact cabinet/day.
All source money remains signed RUB. Posting top_amount is authoritative and
components are diagnostics only: never add them a second time.
"""
from collections import defaultdict, Counter
from decimal import Decimal, InvalidOperation
import datetime as dt
import re
MONEY=Decimal("0.01")
SKU=re.compile(r"^[1-9][0-9]{0,19}$")
POST=re.compile(r"^[A-Za-z0-9-]{1,100}$")
ID=re.compile(r"^[A-Za-z0-9_-]{1,128}$")
TYPE=re.compile(r"^[1-9][0-9]{0,19}$")
def require(ok,code):
    if not ok: raise ValueError("OZON_SKU_ACCRUAL_"+code)
def obj(x):return x if isinstance(x,dict) else {}
def arr(x):return x if isinstance(x,list) else []
def idstr(x,pattern):
    s=str(x or "")
    return s if pattern.fullmatch(s) else ""
def money(raw):
    if isinstance(raw,dict):
        cur=str(raw.get("currency") or raw.get("currency_code") or raw.get("currencyCode") or "").upper()
        require(cur in {"RUB","RUR","643"},"CURRENCY")
        v=raw.get("amount")
        if v is None or v=="":v=raw.get("value")
        if v is None and "units" in raw and "nanos" in raw:
            try:v=Decimal(str(raw["units"]))+Decimal(str(raw["nanos"]))/Decimal(1000000000)
            except InvalidOperation: raise ValueError("OZON_SKU_ACCRUAL_MONEY") from None
        raw=v
    require(raw is not None and type(raw) is not bool,"MONEY_MISSING")
    try:v=Decimal(str(raw))
    except InvalidOperation:raise ValueError("OZON_SKU_ACCRUAL_MONEY") from None
    require(v.is_finite(),"MONEY_NONFINITE")
    q=v.quantize(MONEY)
    require(v==q,"MONEY_PRECISION")
    return q
def maybe_money(x):
    try:return money(x)
    except ValueError:return None
def quantity(x):
    if type(x) is int and x>0:return x
    if isinstance(x,str) and x.isdigit() and int(x)>0:return int(x)
    if isinstance(x,Decimal) and x>0 and x==x.to_integral_value():return int(x)
    return None
def bucket():
    return {"posting_rows":0,"item_groups":0,"item_leaves":0,"posting_top":Decimal(0),"item_top":Decimal(0),"sale_amount":Decimal(0),"commission":Decimal(0),"delivery":Decimal(0),"posting_residual":Decimal(0),"sale_amount_rows":0,"commission_rows":0,"delivery_rows":0,"positive_sale_qty":0,"positive_sale_qty_missing":0,"negative_sale_qty":0,"negative_sale_qty_missing":0,"partial_component_rows":0,"delivery_only_rows":0,"commission_only_rows":0,"residual_rows":0,"fee_by_type":defaultdict(Decimal)}
def aggregate(day,rows,own_skus=None):
    """No known-SKU list means source-authorized SKU roster isn't yet validated:
    result is staging only; live writer MUST pass authoritative own roster.
    """
    dt.date.fromisoformat(day)
    own=set(str(s) for s in own_skus) if own_skus is not None else None
    if own is not None: require(all(SKU.fullmatch(s) for s in own),"ROSTER")
    require(isinstance(rows,list),"ROW_LIST")
    bysku=defaultdict(bucket); store=Counter(); amounts=defaultdict(Decimal); seen=set()
    reasons=Counter()
    for r in rows:
        require(isinstance(r,dict),"ROW")
        aid=idstr(r.get("accrual_id"),ID);require(bool(aid) and aid not in seen,"ACCRUAL_ID");seen.add(aid)
        # API day query is the accounting axis; require source date prefix to agree.
        stamp=str(r.get("date") or "");require(stamp[:10]==day,"DATE_MISMATCH")
        total=money(r.get("total_amount"));cat=str(r.get("accrued_category") or "").upper()
        cat=cat if cat in {"POSTING","ITEM","NON_ITEM"} else "OTHER"
        store["source_rows"]+=1;store[cat+"_rows"]+=1;amounts["store_top"]+=total;amounts[cat+"_top"]+=total
        if cat=="POSTING":
            p=obj(r.get("posting"));ps=arr(p.get("products"));flow=str(p.get("delivery_schema") or "").upper();number=idstr(r.get("unit_number"),POST)
            sku=idstr(obj(ps[0]).get("sku"),SKU) if len(ps)==1 else ""
            if not (sku and number and flow in {"FBO","FBS","RFBS"} and (own is None or sku in own)):
                amounts["POSTING_unallocated"]+=total;reasons["posting_identity_or_roster"]+=1;continue
            product=obj(ps[0]);c=obj(product.get("commission"));d=obj(product.get("delivery"));b=bysku[sku]
            b["posting_rows"]+=1;b["posting_top"]+=total
            gross=maybe_money(c.get("sale_amount"));fee=maybe_money(c.get("commission"));delivery=maybe_money(d.get("total_accrued"))
            if c and (gross is None or fee is None) or d and delivery is None:b["partial_component_rows"]+=1
            if gross is not None:
                b["sale_amount"]+=gross;b["sale_amount_rows"]+=1
                qty=quantity(product.get("quantity"))
                if gross>0:
                    if qty is None:b["positive_sale_qty_missing"]+=1
                    else:b["positive_sale_qty"]+=qty
                if gross<0:
                    if qty is None:b["negative_sale_qty_missing"]+=1
                    else:b["negative_sale_qty"]+=qty
            if fee is not None:b["commission"]+=fee;b["commission_rows"]+=1
            if delivery is not None:b["delivery"]+=delivery;b["delivery_rows"]+=1
            if not c and delivery is not None:b["delivery_only_rows"]+=1
            if not d and gross is not None and fee is not None:b["commission_only_rows"]+=1
            residual=total-sum((v for v in (gross,fee,delivery) if v is not None),Decimal(0))
            b["posting_residual"]+=residual;b["residual_rows"]+=bool(residual)
            continue
        if cat=="ITEM":
            groups=arr(obj(r.get("item_fees")).get("fees"));leaves=[];valid=bool(groups)
            for g in groups:
                g=obj(g);sku=idstr(g.get("sku"),SKU);fees=arr(g.get("fees"))
                if not sku or not fees or (own is not None and sku not in own):valid=False;break
                for leaf in fees:
                    leaf=obj(leaf);typ=idstr(leaf.get("type_id"),TYPE);amount=maybe_money(leaf.get("accrued"))
                    if not typ or amount is None:valid=False;break
                    leaves.append((sku,typ,amount))
                if not valid:break
            if not valid or sum((x[2] for x in leaves),Decimal(0))!=total:
                amounts["ITEM_unallocated"]+=total;reasons["item_scope_or_reconcile"]+=1;continue
            for sku,typ,amount in leaves:
                b=bysku[sku];b["item_top"]+=amount;b["item_leaves"]+=1;b["fee_by_type"][typ]+=amount
            for g in groups:bysku[str(g["sku"])]["item_groups"]+=1
            continue
        amounts[cat+"_unallocated"]+=total
    result=[]
    for sku,b in sorted(bysku.items(),key=lambda x:int(x[0])):
        require(b["posting_top"]==b["sale_amount"]+b["commission"]+b["delivery"]+b["posting_residual"],"POSTING_RECONCILE")
        require(b["item_top"]==sum(b["fee_by_type"].values(),Decimal(0)),"ITEM_RECONCILE")
        amounts["POSTING_attributed"]+=b["posting_top"];amounts["ITEM_attributed"]+=b["item_top"]
        out={k:(str(v) if isinstance(v,Decimal) else v) for k,v in b.items() if k!="fee_by_type"}
        for name,counter in [("sale_amount","sale_amount_rows"),("commission","commission_rows"),("delivery","delivery_rows")]:
            if b[counter]==0:out[name]=None
        out.update({"sku":sku,"date":day,"sku_top":str(b["posting_top"]+b["item_top"]),"fee_by_type":[[t,str(v)] for t,v in sorted(b["fee_by_type"].items(),key=lambda x:int(x[0]))]})
        result.append(out)
    for cat in ("POSTING","ITEM"):require(amounts[cat+"_top"]==amounts[cat+"_attributed"]+amounts[cat+"_unallocated"],cat+"_STORE_RECONCILE")
    require(amounts["store_top"]==sum((amounts[c+"_top"] for c in ("POSTING","ITEM","NON_ITEM","OTHER")),Decimal(0)),"STORE_SOURCE_RECONCILE")
    require(amounts["store_top"]==amounts["POSTING_attributed"]+amounts["ITEM_attributed"]+sum((amounts[c+"_unallocated"] for c in ("POSTING","ITEM","NON_ITEM","OTHER")),Decimal(0)),"STORE_FINAL_RECONCILE")
    return {"date":day,"source":"OZON_SELLER_ACCRUAL_BY_DAY","roster_verified":own is not None,"source_rows":dict(store),"unallocated_reasons":dict(reasons),"amounts":{k:str(v) for k,v in sorted(amounts.items())},"sku_rows":result,"profit_claimed":False,"retained_buyout_claimed":False}
