"""Read-only Ozon own-cabinet accrual shape/attribution proof; no raw financial or identifiers output."""
import os,json,time,re,datetime as dt
from collections import Counter,defaultdict
from decimal import Decimal,InvalidOperation
import urllib.request,urllib.error
API="https://api-seller.ozon.ru"
ROUTES={"/v1/finance/accrual/by-day","/v2/posting/fbo/get","/v3/posting/fbs/get"}
STORES={"DOM","HOZYAYUSHKA"}
KEY=re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
IDENT=re.compile(r"^[1-9][0-9]{0,19}$")
POST=re.compile(r"^[A-Za-z0-9-]{1,100}$")
def require(ok,code):
    if not ok: raise RuntimeError("OWN_FIN_SHAPE_"+code)
def safe_post(client,key,path,body):
    require(path in ROUTES,"METHOD_SCOPE")
    req=urllib.request.Request(API+path,method="POST",data=json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=60) as res:
            out=json.load(res,parse_float=Decimal)
        time.sleep(0.35)
        return out
    except urllib.error.HTTPError as ex: raise RuntimeError("OWN_FIN_SHAPE_HTTP_"+str(ex.code)) from None
    except Exception: raise RuntimeError("OWN_FIN_SHAPE_NETWORK_JSON") from None
def obj(x):return x if isinstance(x,dict) else {}
def arr(x):return x if isinstance(x,list) else []
def idval(x):
    s=str(x or "")
    return s if IDENT.fullmatch(s) else ""
def money(x):
    if isinstance(x,dict):
        cur=str(x.get("currency") or x.get("currency_code") or x.get("currencyCode") or "")
        if cur and cur!="RUB":return None
        x=x.get("amount") if "amount" in x else x.get("value")
    if x is None or type(x) is bool:return None
    try:
        d=Decimal(str(x))
        return d if d.is_finite() else None
    except (InvalidOperation,ValueError):return None
def collect(fetch,days):
    counts=Counter(); fields=defaultdict(set); skus=set(); samples={}; seen_ids=set()
    def shape(label,x):
        fields[label].update(k for k in obj(x) if KEY.fullmatch(k))
    for day in days:
        cursor=""; seen=set()
        for _ in range(50):
            p=obj(fetch("/v1/finance/accrual/by-day",{"last_id":cursor,"date":day}))
            p=obj(p.get("result",p))
            rows=p.get("accruals");require(isinstance(rows,list),"PAYLOAD")
            counts["pages"]+=1
            for row in rows:
                require(isinstance(row,dict),"ROW")
                ident=idval(row.get("id") or row.get("operation_id") or row.get("accrual_id"))
                if ident:
                    require(ident not in seen_ids,"DUP_ACCRUAL_ID");seen_ids.add(ident)
                counts["rows"]+=1
                cat=str(row.get("accrued_category","")).upper()
                counts["category_"+(cat if cat in {"ITEM","POSTING","NON_ITEM"} else "OTHER")]+=1
                shape("accrual",row)
                total=money(row.get("total_amount"))
                counts["top_amount_present"]+=total is not None
                posting=obj(row.get("posting")); shape("posting",posting)
                prods=arr(posting.get("products")); ps=set()
                for p in prods:
                    p=obj(p);shape("product",p)
                    sku=idval(p.get("sku"))
                    if sku:ps.add(sku);skus.add(sku)
                    commission=obj(p.get("commission")); delivery=obj(p.get("delivery"))
                    shape("commission",commission);shape("delivery",delivery)
                    for service in arr(delivery.get("services")):shape("delivery_service",service)
                    counts["posting_product_rows"]+=1
                    counts["posting_product_sku_present"]+=bool(sku)
                    counts["posting_commission_obj"]+=bool(commission)
                    counts["posting_delivery_obj"]+=bool(delivery)
                    shape("commission_sale_amount_obj",commission.get("sale_amount"))
                    shape("commission_sale_commission_obj",commission.get("sale_commission"))
                    shape("commission_commission_obj",commission.get("commission"))
                    shape("commission_seller_price_obj",commission.get("seller_price"))
                    shape("delivery_total_obj",delivery.get("total_accrued"))
                    for f in ("sale_amount","sale_commission","commission","sale_price","seller_price","bonus","coinvestment"):
                        counts["commission_money_"+f]+=money(commission.get(f)) is not None
                    gross=money(commission.get("sale_amount"));fee=money(commission.get("commission"));delivery_sum=money(delivery.get("total_accrued"))
                    if gross is not None and fee is not None and delivery_sum is not None and total is not None and len(prods)==1:
                        counts["single_posting_reconcile_testable"]+=1
                        counts["single_posting_sale_plus_commission_plus_delivery_matches"]+=abs(gross+fee+delivery_sum-total)<=Decimal("0.01")
                        counts["single_posting_sale_minus_commission_plus_delivery_matches"]+=abs(gross-fee+delivery_sum-total)<=Decimal("0.01")
                        counts["single_posting_sale_plus_commission_minus_delivery_matches"]+=abs(gross+fee-delivery_sum-total)<=Decimal("0.01")
                        counts["single_posting_sale_minus_commission_minus_delivery_matches"]+=abs(gross-fee-delivery_sum-total)<=Decimal("0.01")
                        bonus=money(commission.get("bonus"));co=money(commission.get("coinvestment"))
                        if bonus is not None and co is not None:
                            counts["single_posting_sale_plus_commission_plus_delivery_bonus_co_matches"]+=abs(gross+fee+delivery_sum+bonus+co-total)<=Decimal("0.01")
                        counts["sale_amount_positive"]+=gross>0
                        counts["sale_amount_negative"]+=gross<0
                        counts["commission_negative"]+=fee<0
                        counts["delivery_negative"]+=delivery_sum<0
                    elif not commission and delivery_sum is not None and total is not None and len(prods)==1:
                        counts["delivery_only_testable"]+=1
                        counts["delivery_only_reconciles"]+=abs(delivery_sum-total)<=Decimal("0.01")
                    elif commission and gross is not None and fee is not None and total is not None and len(prods)==1 and not delivery:
                        counts["commission_only_testable"]+=1
                        counts["commission_only_reconciles"]+=abs(gross+fee-total)<=Decimal("0.01")
                if len(ps)==1: counts["posting_explicit_single_sku"]+=1
                if len(ps)>1: counts["posting_multi_sku_excluded"]+=1
                number=str(posting.get("posting_number") or posting.get("number") or (row.get("unit_number") if cat=="POSTING" else "") or "")
                flow=str(posting.get("delivery_schema") or posting.get("delivery_method") or posting.get("schema") or "").upper()
                counts["posting_unit_number_valid"]+=cat=="POSTING" and bool(POST.fullmatch(number))
                counts["posting_schema_known"]+=cat=="POSTING" and flow in {"FBO","FBS","RFBS"}
                if len(ps)==1 and len(prods)==1 and POST.fullmatch(number) and flow in {"FBO","FBS","RFBS"} and number not in samples and len(samples)<0:
                    samples[number]=(flow,next(iter(ps)))
                itemfees=obj(row.get("item_fees"));shape("item_fees",itemfees)
                groups=arr(itemfees.get("fees"))
                grouped_sum=Decimal(0);all_money=True;linked=True;leaf_n=0
                for group in groups:
                    group=obj(group);shape("fee_group",group)
                    sku=idval(group.get("sku"));linked &= bool(sku)
                    if sku:skus.add(sku)
                    counts["item_fee_groups"]+=1
                    counts["item_fee_group_sku_present"]+=bool(sku)
                    for leaf in arr(group.get("fees")):
                        leaf=obj(leaf);shape("fee_leaf",leaf);leaf_n+=1
                        val=money(leaf.get("accrued"))
                        if val is None:all_money=False
                        else:grouped_sum+=val
                counts["item_fee_leaves"]+=leaf_n
                if groups and leaf_n and linked and all_money and total is not None:
                    counts["item_fee_top_amount_testable"]+=1
                    counts["item_fee_top_amount_reconciled"]+=abs(grouped_sum-total)<=Decimal("0.01")
                shape("non_item_fee",row.get("non_item_fee"));shape("container_fees",row.get("container_fees"))
            nxt=str(p.get("last_id") or "")
            if not nxt:break
            require(rows and nxt!=cursor and nxt not in seen,"CURSOR");seen.add(nxt);cursor=nxt
        else:raise RuntimeError("OWN_FIN_SHAPE_PAGE_GUARD")
        counts["days"]+=1
    counts["distinct_explicit_skus"]=len(skus)
    for num,(flow,sku) in samples.items():
        counts["posting_join_attempted"]+=1
        path="/v2/posting/fbo/get" if flow=="FBO" else "/v3/posting/fbs/get"
        try:r=obj(fetch(path,{"posting_number":num,"with":{"analytics_data":False,"financial_data":False}}));r=obj(r.get("result",r))
        except RuntimeError as err:
            counts["posting_join_http_or_schema_error"]+=1;continue
        p=arr(r.get("products"))
        if r.get("posting_number")==num and len(p)==1 and idval(obj(p[0]).get("sku"))==sku:
            counts["posting_join_exact_single_sku"]+=1
        else:counts["posting_join_mismatch"]+=1
    return {"counts":dict(counts),"shape":{k:sorted(v) for k,v in sorted(fields.items())},"published_raw":False,"profit_claimed":False}
def main():
    store=os.environ.get("OZON_STORE","")
    require(store in STORES,"STORE")
    prefix="OZON_DOM_" if store=="DOM" else "OZON_HOZYAYUSHKA_"
    other="OZON_HOZYAYUSHKA_" if store=="DOM" else "OZON_DOM_"
    client=os.environ.get(prefix+"CLIENT_ID","");key=os.environ.get(prefix+"API_KEY","")
    require(bool(IDENT.fullmatch(client)) and bool(key) and not os.environ.get(other+"CLIENT_ID") and not os.environ.get(other+"API_KEY"),"IDENTITY")
    days=[dt.date(2026,12,x).isoformat() for x in range(21,25)]
    result=collect(lambda path,body:safe_post(client,key,path,body),days)
    print("OZON_OWN_FINANCE_SHAPE="+json.dumps(result,sort_keys=True,ensure_ascii=True),flush=True)
if __name__=="__main__":
    try:main()
    except RuntimeError as err:
        code=str(err)
        print(code if re.fullmatch(r"OWN_FIN_SHAPE_[A-Z0-9_]+",code) else "OWN_FIN_SHAPE_FAILURE",flush=True)
        raise SystemExit(1)
    except Exception:
        print("OWN_FIN_SHAPE_FAILURE",flush=True)
        raise SystemExit(1)
