"""One own Ozon Performance search-phrase report; read-only, no native writes."""
import datetime as dt, hashlib, json, os, re, sys, time, uuid
from urllib.parse import urlparse
import requests

BASE="https://api-performance.ozon.ru"
STORES={"DOM","HOZYAIKA"}
STATES={"NOT_STARTED","IN_PROGRESS","OK","ERROR","TIMEOUT","CANCEL"}
PENDING={"NOT_STARTED","IN_PROGRESS"}
def need(ok,code):
    if not ok: raise ValueError(code)
def own_scope(env,now=None):
    need(env.get("GITHUB_EVENT_NAME")=="workflow_dispatch" and env.get("GITHUB_REF")=="refs/heads/mainggg" and env.get("GITHUB_RUN_ATTEMPT")=="1" and env.get("OZON_PHRASE_PROBE")=="yes","SCOPE")
    store=env.get("OZON_STORE");day=env.get("OZON_PHRASE_DAY")
    today=(now or dt.datetime.now(dt.timezone.utc)).astimezone(dt.timezone(dt.timedelta(hours=3))).date()
    need(store in STORES and day==(today-dt.timedelta(days=1)).isoformat() and day=="2026-12-29","DATE_STORE")
    return store,day
def cid(value):
    v=str(value or "")
    need(bool(re.fullmatch(r"[1-9][0-9]{0,19}",v)),"CAMPAIGN_ID")
    return v
def uid(value):
    need(isinstance(value,str),"UUID")
    try: parsed=str(uuid.UUID(value))
    except (ValueError,TypeError): raise ValueError("UUID")
    need(parsed==value.lower(),"UUID")
    return parsed
def pick_campaign(rows):
    seen=set();eligible=[]
    for row in rows:
        need(isinstance(row,dict),"CAMPAIGN_SCHEMA")
        i=cid(row.get("id"));need(i not in seen,"CAMPAIGN_DUP");seen.add(i)
        if row.get("paymentType")=="CPC" and row.get("placement")=="PLACEMENT_TOP_PROMOTION" and row.get("state")=="CAMPAIGN_STATE_RUNNING" and row.get("advObjectType")=="SKU": eligible.append(i)
    return (min(eligible,key=int) if eligible else None),len(eligible)
def request_body(campaign,day):
    return {"campaigns":[cid(campaign)],"dateFrom":day,"dateTo":day,"groupBy":"DATE"}
def same_request(req,body):
    return isinstance(req,dict) and req.get("campaigns")==body["campaigns"] and req.get("dateFrom")==body["dateFrom"] and req.get("dateTo")==body["dateTo"] and req.get("groupBy")=="DATE"
def check_existing(rows,body):
    seen=set();matches=[]
    for row in rows:
        need(isinstance(row,dict),"REPORT_SCHEMA")
        state=row.get("state");kind=row.get("kind")
        need(state in STATES and isinstance(kind,str),"REPORT_SCHEMA")
        i=uid(row.get("UUID"));need(i not in seen,"REPORT_DUP");seen.add(i)
        if state in PENDING: raise ValueError("REPORT_PENDING_NO_NEW")
        if kind=="SEARCH_PHRASES":
            req=row.get("request");need(isinstance(req,dict) and isinstance(req.get("campaigns"),list) and isinstance(req.get("dateFrom"),str) and isinstance(req.get("dateTo"),str),"PHRASE_EXISTING_SCOPE_UNKNOWN")
            ids=[cid(v) for v in req["campaigns"]]
            if body["campaigns"][0] in ids and req["dateFrom"]<=body["dateFrom"]<=req["dateTo"]:
                need(req.get("groupBy")=="DATE" and req["dateFrom"]==body["dateFrom"] and req["dateTo"]==body["dateTo"] and ids==body["campaigns"],"PHRASE_OVERLAP_NO_NEW")
                matches.append((i,state))
    need(len(matches)<=1,"PHRASE_EXISTING_DUP")
    if matches: need(matches[0][1]=="OK","PHRASE_EXISTING_FAILED_NO_RETRY");return matches[0][0]
    return None
def api_json(session,method,path,**kwargs):
    need(path.startswith("/api/client/") and "://" not in path,"PATH")
    try: r=session.request(method,BASE+path,timeout=40,allow_redirects=False,**kwargs)
    except requests.RequestException: raise ValueError("TRANSPORT_UNKNOWN_NO_RETRY")
    need(r.status_code==200,"HTTP_"+str(r.status_code))
    try: data=r.json()
    except Exception: raise ValueError("JSON_SCHEMA")
    need(isinstance(data,dict),"JSON_SCHEMA")
    return data
def campaign_roster(session):
    all_rows=[]
    for page in range(1,21):
        data=api_json(session,"GET","/api/client/campaign",params={"page":page,"pageSize":100,"advObjectType":"SKU","state":"CAMPAIGN_STATE_RUNNING"})
        rows=data.get("list");need(isinstance(rows,list) and len(rows)<=100,"CAMPAIGN_SCHEMA")
        all_rows.extend(rows)
        if len(rows)<100:return all_rows
    raise ValueError("CAMPAIGN_PAGE_CAP")
def report_roster(session):
    all_rows=[];total=None
    for page in range(1,21):
        data=api_json(session,"GET","/api/client/statistics/externallist",params={"page":page,"pageSize":100})
        rows=data.get("items");size=str(data.get("total",""));need(isinstance(rows,list) and len(rows)<=100 and size.isdigit(),"REPORT_LIST_SCHEMA")
        n=int(size);need(n<=2000 and (total is None or total==n),"REPORT_LIST_CHANGED_OR_CAP");total=n
        all_rows.extend(rows);need(len(all_rows)<=total,"REPORT_LIST_SIZE")
        if len(all_rows)==total:return all_rows
        need(len(rows)==100,"REPORT_LIST_INCOMPLETE")
    raise ValueError("REPORT_LIST_CAP")
def sanitize_phrase_rows(obj,body):
    """Only explicit aggregate query fields; no raw response/PII or inferred metric."""
    from decimal import Decimal, InvalidOperation
    campaign=body["campaigns"][0];day=body["dateFrom"]
    if isinstance(obj,dict):
        if isinstance(obj.get("rows"),list): rows=obj["rows"]
        elif isinstance(obj.get(campaign),dict) and isinstance(obj[campaign].get("rows"),list):rows=obj[campaign]["rows"]
        else:return None
    elif isinstance(obj,list):rows=obj
    else:return None
    need(len(rows)<=10000,"PHRASE_ROW_CAP")
    metric_fields={"views":("views","impressions"),"clicks":("clicks",),"expense":("expense","moneySpent"),"orders":("orders",),"sales":("sales","ordersMoney"),"toCart":("toCart",)}
    term_fields=("phrase","searchPhrase","searchQuery","query","keyword")
    out=[];seen=set();redacted=0
    def choose(row,names):
        vals=[row[k] for k in names if k in row and row[k] not in ("",None)]
        if len(vals)>1 and any(str(v)!=str(vals[0]) for v in vals[1:]):raise ValueError("PHRASE_FIELD_CONFLICT")
        return vals[0] if vals else None
    for row in rows:
        need(isinstance(row,dict),"PHRASE_ROW_SCHEMA")
        term=choose(row,term_fields)
        if term is None:return None
        need(isinstance(term,str) and 0<len(term)<=300 and not any(ord(ch)<32 for ch in term),"PHRASE_TERM")
        if "@" in term or "://" in term or re.search(r"(?:\d[\s()+-]*){10,}",term):
            redacted+=1;continue
        row_campaign=choose(row,("campaignId","campaign_id"))
        need(row_campaign is None or cid(row_campaign)==campaign,"PHRASE_CAMPAIGN")
        row_day=choose(row,("date","day"))
        need(row_day is None or row_day==day,"PHRASE_DATE")
        sku=choose(row,("sku","SKU"));sku=cid(sku) if sku is not None else None
        k=(day,campaign,sku,term);need(k not in seen,"PHRASE_DUP");seen.add(k)
        metrics={}
        for name,fields in metric_fields.items():
            value=choose(row,fields)
            if value is None:continue
            need(not isinstance(value,bool),"PHRASE_METRIC")
            try: d=Decimal(str(value).replace(",","."))
            except InvalidOperation: raise ValueError("PHRASE_METRIC")
            need(d.is_finite() and d>=0 and d<Decimal("1e15"),"PHRASE_METRIC")
            if name in {"views","clicks","orders","toCart"}:need(d==d.to_integral_value(),"PHRASE_COUNT")
            metrics[name]=format(d,"f")
        if not metrics:return None
        out.append({"date":day,"campaignId":campaign,"sku":sku,"phrase":term,"metrics":metrics})
    return {"rows":out,"redacted":redacted,"source_rows":len(rows)}

def run(env=os.environ):
    store,day=own_scope(env);client=env.get("OZON_PERF_CLIENT_ID","");secret=env.get("OZON_PERF_CLIENT_SECRET","")
    need(bool(client and secret),"CREDENTIALS")
    session=requests.Session()
    auth=api_json(session,"POST","/api/client/token",json={"client_id":client,"client_secret":secret,"grant_type":"client_credentials"})
    token=auth.get("access_token");need(isinstance(token,str) and bool(token),"AUTH_SCHEMA");session.headers.update({"Authorization":"Bearer "+token,"Accept":"application/json"})
    roster=campaign_roster(session);campaign,count=pick_campaign(roster)
    if campaign is None:
        print("OZON_PHRASE_READONLY="+json.dumps({"store":store,"date":day,"state":"NO_ELIGIBLE_ACTIVE_CPC_SEARCH","roster_count":len(roster),"eligible_count":0,"new_report_requests":0,"native_writes":0},sort_keys=True),flush=True);return 0
    body=request_body(campaign,day);existing=check_existing(report_roster(session),body)
    if existing is None:
        data=api_json(session,"POST","/api/client/statistics/phrases/json",json=body)
        need(data.get("vendor") in (False,None),"EXTERNAL_TRAFFIC_UNSUPPORTED")
        report_id=uid(data.get("UUID"))
    else:report_id=existing
    receipt={"store":store,"date":day,"campaign_id":campaign,"eligible_count":count,"uuid":report_id,"new_report_requests":int(existing is None),"native_writes":0}
    print("OZON_PHRASE_RECEIPT="+json.dumps(receipt,sort_keys=True),flush=True)
    for attempt in range(3):
        if attempt or existing is None:time.sleep(10)
        state=api_json(session,"GET","/api/client/statistics/"+report_id)
        need(uid(state.get("UUID"))==report_id and state.get("kind")=="SEARCH_PHRASES" and same_request(state.get("request"),body),"STATUS_SCOPE")
        status=state.get("state");need(status in STATES,"STATUS_SCHEMA")
        if status=="OK":
            try:r=session.get(BASE+"/api/client/statistics/report",params={"UUID":report_id},timeout=40,allow_redirects=False,stream=True)
            except requests.RequestException:raise ValueError("REPORT_TRANSPORT_UNKNOWN_NO_RETRY")
            need(r.status_code==200,"REPORT_HTTP_"+str(r.status_code))
            content_type=r.headers.get("Content-Type","").split(";")[0].strip().lower()
            need(content_type in {"application/json","text/csv","application/zip","application/octet-stream"},"REPORT_CONTENT_TYPE")
            payload=bytearray()
            for chunk in r.iter_content(65536):
                payload.extend(chunk);need(len(payload)<=2*1024*1024,"REPORT_SIZE_CAP")
            need(bool(payload),"REPORT_EMPTY_BYTES")
            safe=None;kind="UNPARSED"
            if content_type=="application/json":
                try:obj=json.loads(payload)
                except Exception:raise ValueError("REPORT_JSON_SCHEMA")
                need(isinstance(obj,(list,dict)),"REPORT_JSON_SCHEMA")
                kind=type(obj).__name__
                safe=sanitize_phrase_rows(obj,body)
            out={**receipt,"state":"REPORT_BYTES_VERIFIED","content_type":content_type,"bytes":len(payload),"sha256":hashlib.sha256(payload).hexdigest(),"json_shape":kind,"sanitized_rows":len(safe["rows"]) if safe is not None else None,"redacted_rows":safe["redacted"] if safe is not None else None,"source_rows":safe["source_rows"] if safe is not None else None}
            print("OZON_PHRASE_READONLY="+json.dumps(out,sort_keys=True),flush=True)
            if safe is not None:
                from worker import emit_encrypted
                emit_encrypted({"kind":"OZON_SEARCH_PHRASE_READONLY_V1","receipt":out,"rows":safe["rows"]})
            return 0 if safe is not None else 4
        if status not in PENDING:raise ValueError("REPORT_TERMINAL_"+status+"_NO_RETRY")
    print("OZON_PHRASE_READONLY="+json.dumps({**receipt,"state":"PENDING_SAME_UUID_NO_REPLAY"},sort_keys=True),flush=True)
    return 3
if __name__=="__main__":
    try:sys.exit(run())
    except ValueError as exc:
        msg=str(exc)
        print("OZON_PHRASE_BLOCKED="+(msg if re.fullmatch(r"[A-Z0-9_]{1,100}",msg) else "UNCLASSIFIED")+";no_retry=true",flush=True);sys.exit(1)
