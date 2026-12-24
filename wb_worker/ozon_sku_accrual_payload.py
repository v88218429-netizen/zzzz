"""Dormant canonical payload for PROBE-only SKU accrual route; no network/write.
Uses aggregate() results proven from one exact own-cabinet roster.
The shared bridge secret stays in runner memory and in HTTPS body only.
"""
import datetime as dt, json, hashlib, hmac
from decimal import Decimal
ACCOUNTS={"DOM":"1","HOZYAYUSHKA":"2"}
SCHEMA="OZON_SKU_ACCRUAL_V1"
MONEY_KEYS=("store_top","POSTING_top","ITEM_top","NON_ITEM_top","OTHER_top","POSTING_attributed","POSTING_unallocated","ITEM_attributed","ITEM_unallocated","NON_ITEM_unallocated","OTHER_unallocated")
SKU_KEYS=("posting_rows","item_groups","item_leaves","posting_top","item_top","sale_amount","commission","delivery","posting_residual","sale_amount_rows","commission_rows","delivery_rows","positive_sale_qty","positive_sale_qty_missing","negative_sale_qty","negative_sale_qty_missing","partial_component_rows","delivery_only_rows","commission_only_rows","residual_rows","sku_top")
def require(ok,code):
    if not ok:raise ValueError("OZON_SKU_PROBE_"+code)
def canonical_json(a):return json.dumps(a,ensure_ascii=False,separators=(",",":"))
def decimal_string(x):
    d=Decimal(str(x)); require(d.is_finite() and d==d.quantize(Decimal("0.01")),"MONEY")
    return format(d.quantize(Decimal("0.01")),"f")
def make_payload(store,roster,daily,secret,observed=None):
    require(store in ACCOUNTS and isinstance(secret,str) and bool(secret),"SCOPE")
    obs=observed or dt.datetime.now(dt.timezone.utc)
    require(obs.tzinfo is not None,"TIMESTAMP")
    today=obs.astimezone(dt.timezone(dt.timedelta(hours=3))).date()
    require(1<=len(daily)<=31,"DATE_RANGE")
    days=[];rows=[];fees=[];roster=sorted(set(str(x) for x in roster),key=int)
    require(bool(roster),"ROSTER")
    first=dt.date.fromisoformat(daily[0]["date"])
    for i,d in enumerate(daily):
        day=(first+dt.timedelta(days=i)).isoformat()
        require(d["date"]==day and dt.date.fromisoformat(day)<=today and d.get("roster_verified") is True,"DATE_ROSTER")
        c=d["source_rows"];am=d["amounts"];reasons=d["unallocated_reasons"]
        state="CURRENT_PARTIAL" if dt.date.fromisoformat(day)==today else "OBSERVED_CLOSED_NOT_FINAL"
        days.append([day,state,*[c.get(k,0) for k in ("source_rows","POSTING_rows","ITEM_rows","NON_ITEM_rows","OTHER_rows")],*[decimal_string(am.get(k,0)) for k in MONEY_KEYS],reasons.get("posting_identity_or_roster",0),reasons.get("item_scope_or_reconcile",0)])
        for s in d["sku_rows"]:
            require(s["sku"] in roster and s["date"]==day,"SKU_SCOPE")
            vals=[]
            for k in SKU_KEYS:
                v=s[k]
                if k in {"posting_top","item_top","sale_amount","commission","delivery","posting_residual","sku_top"}:
                    vals.append(None if v is None else decimal_string(v))
                else:require(type(v) is int and v>=0,"SKU_COUNTER");vals.append(v)
            rows.append([day,s["sku"],*vals])
            for typ,v in s["fee_by_type"]:fees.append([day,s["sku"],typ,decimal_string(v)])
    require(len(rows)<=12000 and len(fees)<=60000,"ROW_BOUND")
    canon=[SCHEMA,ACCOUNTS[store],first.isoformat(),daily[-1]["date"],roster,days,rows,fees]
    digest=hashlib.sha256(canonical_json(canon).encode()).hexdigest()
    stamp=obs.astimezone(dt.timezone.utc).isoformat()
    signature=hmac.new(secret.encode(),(digest+"|"+stamp+"|PROBE").encode(),hashlib.sha256).hexdigest()
    return {"action":"publish_ozon_sku_accrual","mode":"PROBE","token":secret,"source":SCHEMA,"target_cabinet":ACCOUNTS[store],"complete":True,"completed_accounts":[ACCOUNTS[store]],"observed_at":stamp,"source_digest":digest,"signature":signature,"canonical":canon}
