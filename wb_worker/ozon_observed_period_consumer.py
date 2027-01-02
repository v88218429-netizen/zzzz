"""Read-only reference W/M consumer for exact Ozon native D and SKU-day sources.
It produces expected values for native formula parity; never writes a workbook.
"""
from datetime import date, datetime, timedelta
from decimal import Decimal
from collections import defaultdict

STORE_HEADER=("Период","Начало","Конец","Наблюдаемых дней","Всего дней","Кампаний-дней","Показы","Клики","Расход ₽","Рекламные заказы","Рекламные заказы ₽","Корзины","CTR доля","CPC ₽","ДРР доля","Статус","Источник","Срез UTC")
SKU_HEADER=("Дата","Кампания","SKU","Название кампании","Показы","Клики","Расход ₽","Рекламные заказы","Рекламные заказы ₽","Корзины","CTR доля","CPC ₽","ДРР доля","Статус","Источник","Срез UTC")
STORE_STATUSES={"COMPLETE","OBSERVED_PARTIAL","CURRENT_OBSERVED_PARTIAL"}
SKU_STATUSES={"OBSERVED_CPC","OBSERVED_CPC_PARTIAL","OBSERVED_CPC_CURRENT","OBSERVED_CPC_CURRENT_PARTIAL"}
def day(x):
    if not isinstance(x,str) or len(x)!=10:raise ValueError("date type")
    d=date.fromisoformat(x)
    if d.isoformat()!=x:raise ValueError("date key")
    return d
def measure(x):
    if x is None or x=="":return None
    if isinstance(x,bool):raise ValueError("boolean metric")
    v=Decimal(str(x))
    if not v.is_finite():raise ValueError("invalid metric")
    return v
def ratio(n,d):
    return n/d if n is not None and d is not None and d>0 else None
def sums(rows):
    return [sum((r[i] for r in rows),Decimal(0)) if rows and all(r[i] is not None for r in rows) else None for i in range(6)]
def bounds(start,end):
    a,b=day(start),day(end)
    if b<a or (b-a).days>31:raise ValueError("period")
    return a,b,{(a+timedelta(days=i)).isoformat() for i in range((b-a).days+1)}
def metrics(values):
    v,c,s,orders,amount,carts=values
    return {"views":v,"clicks":c,"spend":s,"ad_orders":orders,"ad_order_rub":amount,"carts":carts,
            "ctr":ratio(c,v),"cpc":ratio(s,c),"acos":ratio(s,amount)}
def observed_store(header, rows, start,end, as_of):
    if tuple(header)!=STORE_HEADER:raise ValueError("store schema")
    a,b,wanted=bounds(start,end);now=day(as_of);seen=set();data=[];states={}
    for r in rows:
        if len(r)!=len(STORE_HEADER):raise ValueError("row width")
        if r[0]!="D":continue
        d=day(r[1])
        if r[1] not in wanted:continue
        if d>now or day(r[2])!=d or r[3]!=1 or r[4]!=1:raise ValueError("D date/scope")
        if r[1] in seen:raise ValueError("duplicate D key")
        seen.add(r[1])
        if r[15] not in STORE_STATUSES:raise ValueError("unknown D status")
        stamp=datetime.fromisoformat(r[17].replace("Z","+00:00"))
        if stamp.tzinfo is None:raise ValueError("missing timestamp")
        cells=[measure(x) for x in r[6:12]]
        for i in (0,1,3,5):
            if cells[i] is not None and (cells[i]<0 or cells[i]!=cells[i].to_integral_value()):raise ValueError("invalid count")
        data.append(cells);states[r[1]]=r[15]
    full=seen==wanted and all(x=="COMPLETE" for x in states.values()) and all(x is not None for x in sums(data)) and b<now
    return {**metrics(sums(data)),"observed_days":sorted(seen),"expected_days":len(wanted),
            "coverage":"SOURCE_COMPLETE_CLOSED_NOT_CAMPAIGN_ROSTER" if full else "OBSERVED_PARTIAL",
            "source":"API_Реклама_магазин:D","states":states}
def observed_sku(header,rows,start,end,as_of):
    if tuple(header)!=SKU_HEADER:raise ValueError("SKU schema")
    a,b,wanted=bounds(start,end);now=day(as_of);seen=set();data=defaultdict(list);days=defaultdict(set)
    for r in rows:
        if len(r)!=len(SKU_HEADER):raise ValueError("row width")
        d=day(r[0])
        if r[0] not in wanted:continue
        if d>now:raise ValueError("future source")
        campaign,sku=str(r[1]),str(r[2])
        if not campaign.isdecimal() or not sku.isdecimal() or int(campaign)<=0 or int(sku)<=0:raise ValueError("key")
        key=(r[0],campaign,sku)
        if key in seen:raise ValueError("duplicate SKU day campaign")
        seen.add(key)
        if r[13]=="NOT_RETURNED_IN_LATEST_EXPORT":continue
        if r[13] not in SKU_STATUSES:raise ValueError("unknown SKU status")
        stamp=datetime.fromisoformat(r[15].replace("Z","+00:00"))
        if stamp.tzinfo is None:raise ValueError("missing timestamp")
        cells=[measure(x) for x in r[4:10]]
        for i in (0,1,3,5):
            if cells[i] is not None and (cells[i]<0 or cells[i]!=cells[i].to_integral_value()):raise ValueError("invalid count")
        data[sku].append(cells);days[sku].add(r[0])
    return {sku:{**metrics(sums(rows)),"observed_days":sorted(days[sku]),"expected_days":len(wanted),
                 "coverage":"OBSERVED_CPC_ONLY_NOT_FULL_ADS","source":"API_Реклама_SKU_дни"} for sku,rows in data.items()}

def compact_store_four_formula(last_row,start,end,separator=";"):
    """Candidate scalar LET/HSTACK fragment for exact validated native source range.
    Caller must verify native header, RAW date type and formula locale before use.
    Returns spend, clicks, CPC, CTR; not installed or evaluated here.
    """
    bounds(start,end)
    if not isinstance(last_row,int) or isinstance(last_row,bool) or not 2<=last_row<=250000 or separator not in (";",","):
        raise ValueError("range/locale")
    # RAW source date keys are ISO text according to owner source contract.
    # No MAP, no full-column references, no hidden zero substitution.
    j=separator
    parts=[
      "raw_data",f"'API_Реклама_магазин'!A2:R{last_row}",
      "row_kind",f"INDEX(raw_data{j}0{j}1)",
      "date_start",f"INDEX(raw_data{j}0{j}2)",
      "date_end",f"INDEX(raw_data{j}0{j}3)",
      "row_state",f"INDEX(raw_data{j}0{j}16)",
      "row_pick",f"(row_kind=\"D\")*(date_start>=\"{start}\")*(date_start<=\"{end}\")",
      "row_count",f"IFNA(ROWS(FILTER(date_start{j}row_pick)){j}0)",
      "valid_count",f"IFNA(ROWS(FILTER(date_start{j}row_pick*(date_start=date_end)*REGEXMATCH(row_state{j}\"^(COMPLETE|OBSERVED_PARTIAL|CURRENT_OBSERVED_PARTIAL)$\")*(INDEX(raw_data{j}0{j}4)=1)*(INDEX(raw_data{j}0{j}5)=1))){j}0)",
      "spend_values",f"IFNA(FILTER(INDEX(raw_data{j}0{j}9){j}row_pick){j}\"\")",
      "click_values",f"IFNA(FILTER(INDEX(raw_data{j}0{j}8){j}row_pick){j}\"\")",
      "view_values",f"IFNA(FILTER(INDEX(raw_data{j}0{j}7){j}row_pick){j}\"\")",
      "spend_total",f"IF(AND(row_count>0{j}COUNT(spend_values)=row_count){j}SUM(spend_values){j}\"\")",
      "click_total",f"IF(AND(row_count>0{j}COUNT(click_values)=row_count){j}SUM(click_values){j}\"\")",
      "view_total",f"IF(AND(row_count>0{j}COUNT(view_values)=row_count){j}SUM(view_values){j}\"\")",
      f"IF(row_count=0{j}HSTACK(\"\"{j}\"\"{j}\"\"{j}\"\"){j}IF(OR(valid_count<>row_count{j}COUNTUNIQUE(FILTER(date_start{j}row_pick))<>row_count){j}NA(){j}HSTACK(spend_total{j}click_total{j}IF(AND(ISNUMBER(spend_total){j}ISNUMBER(click_total){j}click_total>0){j}spend_total/click_total{j}\"\"){j}IF(AND(ISNUMBER(click_total){j}ISNUMBER(view_total){j}view_total>0){j}click_total/view_total{j}\"\"))))"
    ]
    return "=LET("+j.join(parts)+")"
