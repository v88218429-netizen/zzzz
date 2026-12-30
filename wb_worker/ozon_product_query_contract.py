"""Exact selected Ozon Seller product-query receipt contract; no provider calls.
Search unique users and average position are scope-specific, never total traffic,
CTR, organic attribution or sum of unique users across calendar days.
"""
import datetime as dt, hashlib, json, re
from decimal import Decimal, InvalidOperation
from dataclasses import dataclass
TZ=dt.timezone(dt.timedelta(hours=3))
CAB={"DOM":"1","HOZYAYUSHKA":"2"}
HEX=re.compile(r"^[a-f0-9]{64}$")
def require(ok,code):
    if not ok: raise ValueError(code)
def identity(value):
    text=str(value)
    require(bool(re.fullmatch(r"[1-9][0-9]{0,18}",text)) and int(text)<=9223372036854775807,"SKU_ID")
    return text
def stamp(value):
    require(isinstance(value,str),"STAMP")
    try:
        # Official product-query period samples use both ISO and Go-style UTC.
        text=value.replace(" +0000 UTC","+00:00").replace("Z","+00:00")
        out=dt.datetime.fromisoformat(text)
    except ValueError:raise ValueError("STAMP")
    require(out.tzinfo is not None,"STAMP_TZ")
    return out.astimezone(dt.timezone.utc)
def day(text):
    require(isinstance(text,str) and bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}",text)),"DATE")
    try:return dt.date.fromisoformat(text)
    except ValueError:raise ValueError("DATE")
def utc_bounds(first,last):
    a=dt.datetime.combine(first,dt.time.min,TZ).astimezone(dt.timezone.utc)
    b=dt.datetime.combine(last,dt.time(23,59,59),TZ).astimezone(dt.timezone.utc)
    return a,b
def iso_z(value):return value.isoformat().replace("+00:00","Z")
def frozen_roster(store,items,receipt,now,expected_source_id):
    require(store in CAB and isinstance(receipt,dict) and str(receipt.get("cabinet"))==CAB[store] and receipt.get("native_roster_verified") is True and isinstance(expected_source_id,str) and bool(re.fullmatch(r"[A-Za-z0-9_-]{10,100}",expected_source_id)) and receipt.get("source_id")==expected_source_id and isinstance(receipt.get("roster_count"),int) and receipt.get("roster_count")==len(items) and isinstance(receipt.get("digest"),str) and HEX.fullmatch(receipt["digest"]),"ROSTER_RECEIPT")
    require(isinstance(items,list) and 1<=len(items)<=1000,"ROSTER_SIZE")
    age=(now.astimezone(dt.timezone.utc)-stamp(receipt.get("observed_at"))).total_seconds();require(0<=age<=3*3600,"ROSTER_STALE")
    by={}
    for item in items:
        require(isinstance(item,dict) and str(item.get("cabinet"))==CAB[store],"ROSTER_CABINET")
        sku=identity(item.get("sku"));offer=item.get("offer_id")
        require(sku not in by and isinstance(offer,str) and bool(offer.strip()) and not offer.startswith("="),"ROSTER_KEY")
        by[sku]=offer
    canonical=[[sku,by[sku]] for sku in sorted(by,key=int)]
    digest=hashlib.sha256(json.dumps(canonical,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
    require(digest==receipt["digest"],"ROSTER_DIGEST")
    return canonical
@dataclass(frozen=True)
class Scope:
    store:str
    first:dt.date
    last:dt.date
    roster:tuple
    roster_digest:str
    page_size:int
    @property
    def cabinet(self):return CAB[self.store]
    @property
    def kind(self):return "DAY" if self.first==self.last else "DIRECT_PERIOD"
def selected_scope(store,first,last,items,receipt,now,expected_source_id,page_size=1000):
    a,b=day(first),day(last)
    require(isinstance(now,dt.datetime) and now.tzinfo is not None,"NOW")
    today=now.astimezone(TZ).date()
    # Conservative public-access window and computation lag, no Premium-only period.
    require(a<=b<=today-dt.timedelta(days=2) and a>=today-dt.timedelta(days=30),"CLOSED_FREE_PERIOD")
    require(isinstance(page_size,int) and not isinstance(page_size,bool) and 1<=page_size<=1000,"PAGE_SIZE")
    roster=frozen_roster(store,items,receipt,now,expected_source_id)
    return Scope(store,a,b,tuple(tuple(x) for x in roster),receipt["digest"],page_size)
def request_for(scope,page,rate_receipt,now):
    # Prior actual account-specific rate receipt; never assume a reset or budget.
    require(isinstance(now,dt.datetime) and now.tzinfo is not None and isinstance(rate_receipt,dict) and rate_receipt.get('cabinet')==scope.cabinet and rate_receipt.get('endpoint')=='/v1/analytics/product-queries',"RATE_SCOPE")
    remaining=rate_receipt.get('remaining');age=(now.astimezone(dt.timezone.utc)-stamp(rate_receipt.get('observed_at'))).total_seconds()
    require(isinstance(remaining,int) and not isinstance(remaining,bool) and remaining>=1 and 0<=age<=60,"RATE_UNKNOWN_OR_ZERO")
    require(isinstance(page,int) and not isinstance(page,bool) and 0<=page<1000,"PAGE_INDEX")
    a,b=utc_bounds(scope.first,scope.last)
    return {"skus":[s for s,_ in scope.roster],"date_from":iso_z(a),"date_to":iso_z(b),"page":page,"page_size":scope.page_size,"sort_by":"BY_SEARCHES","sort_dir":"DESCENDING"}
def numeric(value,kind):
    if value is None or value=="":return None
    require(not isinstance(value,bool),"METRIC_BOOL")
    try:x=Decimal(str(value))
    except InvalidOperation:raise ValueError("METRIC_NUMBER")
    require(x.is_finite() and x>=0 and x<Decimal("1e16"),"METRIC_RANGE")
    if kind=="count":
        require(x==x.to_integral_value(),"METRIC_COUNT")
        return int(x)
    return float(x)
def validate_pages(scope,pages,observed_at):
    observed=stamp(observed_at);a,b=utc_bounds(scope.first,scope.last)
    require(observed>=b,"OBSERVATION_BEFORE_PERIOD")
    require(isinstance(pages,list) and bool(pages),"PAGES")
    requested=dict(scope.roster);seen={};expected_pages=None;total=None
    for index,record in enumerate(pages):
        require(isinstance(record,dict) and record.get("http")==200 and record.get("page")==index and record.get("cabinet")==scope.cabinet,"PAGE_SCOPE")
        # No successful continuation without a real previous rate receipt.
        if index:require(isinstance(pages[index-1].get("remaining"),int) and pages[index-1]["remaining"]>=1,"RATE_CONTINUATION")
        result=record.get("body");require(isinstance(result,dict),"RESPONSE")
        pc=result.get("page_count");t=result.get("total")
        require(isinstance(pc,int) and not isinstance(pc,bool) and 0<=pc<=1000 and isinstance(t,int) and not isinstance(t,bool) and t>=0,"PAGINATION")
        if pc==0:require(index==0 and t==0 and result.get('items')==[],"EMPTY_PAGINATION");pc=1
        if expected_pages is None:expected_pages,total=pc,t
        else:require(pc==expected_pages and t==total,"PAGINATION_CHANGED")
        require(index<pc,"EXTRA_PAGE")
        period=result.get("analytics_period");require(isinstance(period,dict) and stamp(period.get("date_from"))==a and stamp(period.get("date_to"))==b,"PERIOD_SCOPE")
        rows=result.get("items");require(isinstance(rows,list) and len(rows)<=scope.page_size,"ITEMS")
        for item in rows:
            require(isinstance(item,dict),"ITEM")
            sku=identity(item.get("sku"));require(sku in requested and sku not in seen,"ITEM_SCOPE_OR_DUP")
            offer=item.get("offer_id");require(offer==requested[sku],"OFFER_MISMATCH")
            metrics={"unique_search_users":numeric(item.get("unique_search_users"),"count"),"unique_view_users":numeric(item.get("unique_view_users"),"count"),"position":numeric(item.get("position"),"decimal"),"view_conversion":numeric(item.get("view_conversion"),"decimal"),"gmv":numeric(item.get("gmv"),"decimal") if item.get("currency")=="RUB" else None}
            seen[sku]=metrics
    require(len(pages)==expected_pages,"INCOMPLETE_PAGES")
    metrics=("unique_search_users","unique_view_users","position","view_conversion","gmv")
    rows=[{"sku":sku,"offer_id":offer,"status":"OBSERVED_SKU_PERIOD" if sku in seen else "NO_QUERY_ROW",**(seen[sku] if sku in seen else {k:None for k in metrics})} for sku,offer in scope.roster]
    receipt={"cabinet":scope.cabinet,"store":scope.store,"kind":scope.kind,"date_from":scope.first.isoformat(),"date_to":scope.last.isoformat(),"observed_at":iso_z(observed),"roster_digest":scope.roster_digest,"requested_skus":len(requested),"returned_skus":len(seen),"missing_skus":len(requested)-len(seen),"pages":len(pages),"api_total_queries":total,"field_coverage":{k:sum(r[k] is not None for r in rows) for k in metrics},"unique_users_non_additive":True,"position_is_average":True,"native_writes":0}
    receipt["source_digest"]=hashlib.sha256(json.dumps([receipt,rows],ensure_ascii=False,separators=(",",":"),sort_keys=True).encode()).hexdigest()
    return receipt,rows
def daily_native_rows(scope,receipt,rows):
    require(scope.kind=="DAY" and receipt.get("kind")=="DAY" and receipt.get("cabinet")==scope.cabinet and receipt.get("roster_digest")==scope.roster_digest and receipt.get("requested_skus")==len(scope.roster) and isinstance(receipt.get("source_digest"),str) and HEX.fullmatch(receipt["source_digest"]),"NATIVE_DAILY_SCOPE")
    require(len(rows)==len(scope.roster) and [(r.get("sku"),r.get("offer_id")) for r in rows]==list(scope.roster),"NATIVE_ROSTER")
    require(all(r.get('status') in {'OBSERVED_SKU_PERIOD','NO_QUERY_ROW'} for r in rows),"NATIVE_STATUS")
    base={k:v for k,v in receipt.items() if k!='source_digest'}
    require(hashlib.sha256(json.dumps([base,rows],ensure_ascii=False,separators=(',',':'),sort_keys=True).encode()).hexdigest()==receipt['source_digest'],"NATIVE_DIGEST")
    return [[scope.first.isoformat(),r["sku"],r["offer_id"],"OBSERVED_SKU_DAY" if r["status"]=="OBSERVED_SKU_PERIOD" else "NO_QUERY_ROW",r["unique_search_users"],r["unique_view_users"],r["position"],r["view_conversion"],r["gmv"],receipt["observed_at"],"Ozon Seller API /v1/analytics/product-queries; signed selected day receipt "+receipt["source_digest"]] for r in rows]
def sum_unique_users_over_days(*_):
    raise ValueError("UNIQUE_USERS_NON_ADDITIVE_DIRECT_PERIOD_REQUIRED")
