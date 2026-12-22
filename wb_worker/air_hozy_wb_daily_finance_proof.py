"""Read-only WB Finance proof for AIR or Hozy, exact 2026-12-19--21.
Private local result only. Never log report IDs, commercial values or SKU data.
"""
import base64
import collections
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request
from decimal import Decimal
HOST="https://finance-api.wildberries.ru/api/finance/v1/sales-reports/"
SCOPES={"air_wb":"WB_API_TOKEN_AA","hozyayushka_wb":"WB_API_TOKEN_YV"}
DAYS={"2026-12-19","2026-12-20","2026-12-21"}
BODY={"dateFrom":"2026-12-19T00:00:00+03:00","dateTo":"2026-12-21T23:59:59+03:00","period":"daily"}
C=Decimal
LIST_MAP={"deliveryServiceSum":"deliveryService","paidStorageSum":"paidStorage","paidAcceptanceSum":"paidAcceptance","penaltySum":"penalty","deductionSum":"deduction","additionalPaymentSum":"additionalPayment","cashbackAmountSum":"cashbackAmount","cashbackDiscountSum":"cashbackDiscount","cashbackCommissionChangeSum":"cashbackCommissionChange"}
PHASE="initial"
LAST=0.0
def amount(r,k):
    v=r.get(k)
    x=C(str(v)) if v not in (None,"") else C(0)
    if not x.is_finite():raise ValueError("invalid money")
    return x
def actual(r):
    sign={"Продажа":1,"Возврат":-1}.get(r.get("docTypeName"),0)
    o={"buyerNet":sign*amount(r,"retailAmount"),"sellerPriceNet":sign*amount(r,"retailPriceWithDisc"),"forPayNet":sign*amount(r,"forPay"),"netUnits":sign*amount(r,"quantity"),
       "saleUnits":amount(r,"quantity") if sign==1 else C(0),"returnUnits":amount(r,"quantity") if sign==-1 else C(0),
       "sellerReturn":amount(r,"retailPriceWithDisc") if sign==-1 else C(0)}
    o.update({v:amount(r,v) for v in LIST_MAP.values()})
    return o
def add(counter,x):
    for k,v in x.items():counter[k]+=v
def consistency(report,d):
    for k,v in LIST_MAP.items():
        if k not in report or abs(d[v]-amount(report,k))>C("0.01"):raise ValueError("WB charges control mismatch")
    for k,v in {"retailAmountSum":"buyerNet","forPaySum":"forPayNet"}.items():
        if k not in report or abs(d[v]-amount(report,k))>C("0.01"):raise ValueError("WB sales control mismatch")
    if "bankPaymentSum" not in report or report["bankPaymentSum"] in (None,""):raise ValueError("missing bank payout")
def combine(reports,rows):
    headers={}
    for x in reports:
        i=str(x["reportId"]);d=x["dateFrom"]
        if i in headers or x["dateTo"]!=d or d not in DAYS or x.get("currency")!="RUB":raise ValueError("report scope mismatch")
        headers[i]=x
    if {r["dateFrom"] for r in headers.values()}!=DAYS:raise ValueError("missing official daily report")
    seen=set(); ctrl=collections.defaultdict(collections.Counter); group=collections.defaultdict(collections.Counter)
    source_ids=collections.defaultdict(set)
    for r in rows:
        i=str(r["reportId"]);rid=r["rrdId"]; d=r["rrDate"][:10]
        if i not in headers or (i,rid) in seen or type(rid) is not int or rid<=0 or headers[i]["dateFrom"]!=d or r.get("dateFrom")!=d or r.get("dateTo")!=d or r.get("currency")!="RUB":
            raise ValueError("detail scope or duplicates")
        seen.add((i,rid));v=actual(r);add(ctrl[i],v)
        nm=r.get("nmId") or -1
        if type(nm) is not int or nm< -1: raise ValueError("invalid sku")
        for key in [(d,0),(d,nm)]:
            add(group[key],v);group[key]["detailRows"]+=1;source_ids[key].add(i)
    for i,x in headers.items():
        if i not in ctrl:raise ValueError("report without details")
        consistency(x,ctrl[i]);group[(x["dateFrom"],0)]["bankPaymentSum"]+=amount(x,"bankPaymentSum")
    return [{"date":d,"nmId":nm,"source":"WB_FINANCE_SALES_REPORTS_DAILY","state":"FACT_WB_DAILY_RECONCILED","reportIds":sorted(source_ids[(d,nm)]),
             "metrics":{k:str(v) for k,v in x.items()}} for (d,nm),x in sorted(group.items())]
def fetch(path,body,token):
    global LAST
    delay=63-(time.monotonic()-LAST)
    if delay>0:time.sleep(delay)
    LAST=time.monotonic()
    q=urllib.request.Request(HOST+path, data=json.dumps(body).encode(),headers={"Authorization":token,"Content-Type":"application/json"})
    with urllib.request.urlopen(q,timeout=45) as r:
        if r.status==204:return None
        return json.load(r)
def run(shop):
    global PHASE
    if shop not in SCOPES:raise ValueError("seller scope not allowed")
    token=os.environ[SCOPES[shop]]
    t=json.loads(base64.urlsafe_b64decode(token.split(".")[1]+"===="))
    if t.get("acc") not in (3,4):raise ValueError("token type not permitted for list+terminal")
    PHASE="official_reports_list"
    h=fetch("list",{**BODY,"limit":1000,"offset":0},token)
    if not isinstance(h,list) or not 1<=len(h)<1000:raise ValueError("invalid daily report list")
    PHASE="official_details_cursor"
    allrows=[];cursor=0
    for _ in range(5):
        d=fetch("detailed",{**BODY,"limit":100000,"rrdId":cursor},token)
        if d is None:break
        if not isinstance(d,list) or not d:raise ValueError("invalid detail page")
        allrows+=d;new=d[-1]["rrdId"]
        if type(new) is not int or new<=cursor:raise ValueError("invalid detail continuation")
        cursor=new
    else:raise ValueError("terminal 204 was not proven")
    PHASE="control_totals_and_identity"
    result=combine(h,allrows)
    # Require the caller-provided private SKU roster from the same exact authorized Google catalog.
    # Do not log either roster or vendor rows, and do not accept a missing identity check.
    roster_path=pathlib.Path(os.environ["WB_DAILY_ROSTER_FILE"])
    roster=json.loads(roster_path.read_text())
    if roster.get("scope")!=shop:raise ValueError("roster seller mismatch")
    roster_nm=set(roster["nmIds"]);received={x["nmId"] for x in result if x["nmId"]>0}
    if not 30<=len(roster_nm)<=600 or len(received & roster_nm)<10 or len(received & roster_nm)*10<len(received)*9:
        raise ValueError("WB seller/catalog provenance mismatch")
    output=pathlib.Path(os.environ["RUNNER_TEMP"])/("wb-daily-proof-"+shop+".json")
    with os.fdopen(os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"w") as f:
        json.dump({"scope":shop,"dates":sorted(DAYS),"terminalHttp":204,"listReconciled":True,"rows":result},f,ensure_ascii=False)
    print("WB_DAILY_FINANCE_PROOF_OK",flush=True)
def selftest():
    headers=[dict(reportId=str(z+1),dateFrom=d,dateTo=d,currency="RUB",retailAmountSum="100",forPaySum="80",bankPaymentSum="79",**{k:"1" if v=="deliveryService" else "0" for k,v in LIST_MAP.items()}) for z,d in enumerate(sorted(DAYS))]
    rows=[dict(reportId=h["reportId"],rrdId=z+1,rrDate=h["dateFrom"],dateFrom=h["dateFrom"],dateTo=h["dateTo"],currency="RUB",nmId=10,docTypeName="Продажа",retailAmount="100",retailPriceWithDisc="120",forPay="80",quantity=1,deliveryService=1) for z,h in enumerate(headers)]
    rows.append(dict(rows[0],rrdId=9,nmId=0,docTypeName="",retailAmount="0",retailPriceWithDisc="0",forPay="0",quantity=0,deliveryService=0))
    p=combine(headers,rows)
    assert len(p)==7 and all("bankPaymentSum" not in r["metrics"] for r in p if r["nmId"]!=0)
    assert all(r["metrics"]["bankPaymentSum"]=="79" for r in p if r["nmId"]==0)
    for bad in (rows[:-2],rows+[rows[0]],[dict(rows[0],retailAmount="99")]+rows[1:]):
        try:combine(headers,bad)
        except ValueError:pass
        else:raise AssertionError("mismatch accepted")
    print("WB_DAILY_FINANCE_PROOF_SELFTEST_PASS")
if __name__=="__main__":
    try:
        if len(sys.argv)!=2:raise ValueError("exact single argument")
        selftest() if sys.argv[1]=="selftest" else run(sys.argv[1])
    except urllib.error.HTTPError as e:
        print(f"WB_DAILY_FINANCE_PROOF_FAILED phase={PHASE} status={e.code}");sys.exit(1)
    except Exception as e:
        print(f"WB_DAILY_FINANCE_PROOF_FAILED phase={PHASE} class={type(e).__name__}");sys.exit(1)
