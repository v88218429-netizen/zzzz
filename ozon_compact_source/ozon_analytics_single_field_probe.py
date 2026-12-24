"""Use single-field requests and classify API errors without logging raw bodies.
No private identifiers, metric values, secrets or URLs are printed."""
import json,os,time,re,urllib.request,urllib.error,decimal
from ozon_analytics_probe import HOST,ROUTE,DAY_FROM,DAY_TO,DAYS,target_guard
def classify(e):
    try:
        j=json.loads(e.read(65536))
        msg=str(j.get("message",""))+" "+str(j.get("details",""))
        msg=msg.casefold()
        patterns={
            "subscription_or_premium":r"premium|subscription|подпис",
            "access_or_permission":r"permission|forbidden|access|доступ|прав[оа]",
            "unknown_or_unsupported":r"unknown|unsupported|not.supported|invalid.enum|неизвест|не.поддерж",
            "invalid_argument":r"invalid|incorrect|неверн|некоррект",
            "empty_or_missing":r"empty|required|missing|not.found|пуст|отсутств",
            "metric_specific":r"metric|метрик",
            "dimension_specific":r"dimension|измерен",
            "limit_or_rate":r"limit|rate|too.many|лимит|частот",
            "unavailable_metric":r"unavailable|not.available|недоступ",
        }
        code=j.get("code")
        return {"error_code_numeric":int(code) if str(code).isdigit() else None,"reason_flags":[k for k,p in patterns.items() if re.search(p,msg)]}
    except Exception:return {"reason_flags":["unclassified"]}
def attempt(client,key,metric):
    q={"date_from":DAY_FROM,"date_to":DAY_TO,"metrics":[metric],"dimension":["sku","day"],"filters":[],"sort":[],"limit":1000,"offset":0}
    r=urllib.request.Request(HOST+ROUTE,json.dumps(q).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(r,timeout=30) as f:
            j=json.loads(f.read())
            data=j.get("result",{}).get("data",[])
            counts={d:0 for d in DAYS};bad=0;numeric=0;seen=set()
            for row in data:
                dims,ms=row.get("dimensions"), row.get("metrics")
                if not isinstance(dims,list) or len(dims)!=2 or not isinstance(ms,list) or len(ms)!=1:bad+=1;continue
                sku=str(dims[0].get("id",""));day=str(dims[1].get("id",""))[:10]
                if not sku.isdigit() or day not in DAYS or (day,sku) in seen:bad+=1;continue
                seen.add((day,sku))
                try:
                    v=decimal.Decimal(str(ms[0]))
                    if not v.is_finite():raise ValueError()
                except Exception:bad+=1;continue
                counts[day]+=1;numeric+=1
            return {"metric":metric,"http":f.status,"shape_ok_rows":numeric,"day_rows":counts,"invalid_rows":bad,"all_rows":len(data),"possibly_truncated":len(data)>=1000}
    except urllib.error.HTTPError as e:return {"metric":metric,"http":e.code,**classify(e)}
    except Exception:return {"metric":metric,"http":"NETWORK_OR_PARSE"}
def main():
    c=os.environ["TARGET_CABINET"]; client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    target_guard(c,client,os.environ.get("EXPECTED_CLIENT_SHA256"))
    assert key and c in ("1","2")
    print("OZON_TARGET_IDENTITY_MATCH",flush=True)
    for i,metric in enumerate(["hits_view_pdp","hits_view_search","hits_tocart","session_view","ordered_units"]):
        if i:time.sleep(75)
        ans=attempt(client,key,metric)
        if ans.get("http")==429:
            time.sleep(75);ans=attempt(client,key,metric)
        print(json.dumps(ans,sort_keys=True),flush=True)
    print("SINGLE_FIELD_PROOF_FINISHED_READ_ONLY",flush=True)
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("SINGLE_FIELD_PROBE_BLOCKED="+type(e).__name__,flush=True)
        raise SystemExit(1)
