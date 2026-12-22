"""Extract only requested seller/closed days from already-authorized WB traffic data.
Caller provides private roster, trusted snapshot path and protected output. No WB calls.
"""
import collections,csv,datetime as dt,io,json,os,pathlib,sys
from decimal import Decimal
D=Decimal
SCOPES={"air_wb":"aa","hozyayushka_wb":"yv"}
DAYS={dt.date(2026,12,d).isoformat() for d in (19,20,21)}
def money(v):
    x=D(str(v))
    if not x.is_finite() or x<0:raise ValueError("invalid WB measure")
    return x
def count(v):
    x=money(v)
    if x!=x.to_integral_value():raise ValueError("invalid WB count")
    return int(x)
def optional(v,f):
    return None if v in ("",None) else f(v)
def collect(scope,root,roster):
    alias=SCOPES[scope]
    if roster["scope"]!=scope:raise ValueError("catalog seller mismatch")
    known={count(x) for x in roster["nmIds"]}
    if not 30<=len(known)<=600:raise ValueError("unknown roster coverage")
    source_status=json.loads((root/"status.json").read_text())
    stamps=source_status.get("finished_at") or source_status.get("finishedAt")
    if not isinstance(stamps,str) or not stamps:raise ValueError("missing source watermark")
    data=collections.defaultdict(dict)
    seen=set()
    for name in ("funnel_sku_day.csv","campaign_sku_day.csv","organic_sku_day.csv"):
        typ=name.split("_")[0]
        with (root/name).open(encoding="utf-8-sig",newline="") as src:
            for r in csv.DictReader(src):
                if r["shop"]!=alias or r["date"] not in DAYS:continue
                nm=count(r["nm_id"])
                if nm<=0:raise ValueError("unknown SKU key")
                k=(r["date"],nm)
                exact=(typ,*k,r["advert_id"] if typ=="campaign" else "")
                if exact in seen:raise ValueError("duplicate exact source key")
                seen.add(exact)
                if typ=="funnel":
                    data[k][typ]=[optional(r.get(x),count) for x in ("open_count","cart_count","order_count")]+[optional(r.get("order_sum_rub"),money)]
                elif typ=="organic":
                    state=r.get("coverage_status","UNKNOWN")
                    data[k][typ]=[state,optional(r.get("paid_clicks"),count) if state=="DERIVED_COMPLETE" else None,optional(r.get("organic_clicks"),count) if state=="DERIVED_COMPLETE" else None]
                else:
                    data[k].setdefault(typ,[]).append([optional(r.get(x),count) for x in ("views","clicks","atbs","orders")]+[optional(r.get("spend_rub"),money)])
    out=[]; control={}
    actual={x[1] for x in data}
    if not actual or len(actual&known)<20 or len(actual&known)*10<len(actual)*8:raise ValueError("seller cohort doesn't identify expected catalog")
    for d in sorted(DAYS):
        rows=[(k,v) for k,v in sorted(data.items()) if k[0]==d]
        if len(rows)<20 or not any("funnel" in r for _,r in rows):raise ValueError("closed day source missing")
        control[d]={"catalog_rows":sum(nm in known for (_,nm),_ in rows),"out_of_current_roster_rows":sum(nm not in known for (_,nm),_ in rows),"funnel_rows":sum("funnel" in r for _,r in rows),"paid_campaign_rows":sum(len(r.get("campaign",[])) for _,r in rows)}
        for (_,nm),r in rows:
            # Unknown cannot be replaced with a store average or zero. Historic-only SKUs stay quarantined.
            cov="CATALOG_MATCH" if nm in known else "OUTSIDE_CURRENT_ROSTER"
            ads=r.get("campaign",[])
            paid=[sum(x[j] for x in ads) if ads and all(x[j] is not None for x in ads) else None for j in range(5)]
            f=r.get("funnel",[None]*4)
            if "organic" in r and r["organic"][0]=="DERIVED_COMPLETE":
                if f[0] is None or any(x is None for x in r["organic"][1:]) or f[0]-r["organic"][1]!=r["organic"][2]:
                    raise ValueError("derived organic mismatch")
            o=r.get("organic",["UNKNOWN",None,None])
            out.append([scope,d,nm,cov,*f,*paid,*o,len(ads),stamps])
    return {"scope":scope,"source":"WB_TRAFFIC_ENCRYPTED_STATE","observedAt":stamps,"coverage":control,
            "columns":["shop","date","nmId","scope","opens","carts","orders","order_value","paid_views","paid_clicks","paid_carts","paid_orders","paid_spend","organic_coverage","paid_clicks_matched","organic_clicks","ads_campaign_rows","observed_at"],"rows":out}
def selftest():
    corpus={"status.json":'{"finishedAt":"2026-12-22T12:51:00+03:00"}'}
    a=["shop,date,nm_id,open_count,cart_count,order_count,order_sum_rub"]
    b=["shop,date,nm_id,advert_id,views,clicks,atbs,orders,spend_rub"]
    c=["shop,date,nm_id,coverage_status,paid_clicks,organic_clicks"]
    for d in sorted(DAYS):
        for i in range(1,31):a.append(f"aa,{d},{i},3,2,1,100")
        b.extend([f"aa,{d},1,2,3,1,1,1,20",f"aa,{d},1,3,3,1,1,0,10"])
        c.extend([f"aa,{d},1,DERIVED_COMPLETE,2,1",f"aa,{d},2,ADVERTISING_COVERAGE_INCOMPLETE,0,3"])
        a.append(f"yv,{d},999,7,0,0,0")
    for p,r in [("funnel_sku_day.csv",a),("campaign_sku_day.csv",b),("organic_sku_day.csv",c)]:
        corpus[p]="\n".join(r)+"\n"
    class MemFile:
        def __init__(self,n=""):self.n=n
        def __truediv__(self,n):return MemFile(n)
        def read_text(self):return corpus[self.n]
        def open(self,**kwargs):return io.StringIO(corpus[self.n])
    root=MemFile()
    p=collect("air_wb",root,{"scope":"air_wb","nmIds":list(range(1,31))})
    assert len(p["rows"])==90 and p["rows"][0][8:13]==[6,2,2,1,D(30)]
    assert p["rows"][1][8] is None and p["rows"][1][15] is None
    try:collect("hozyayushka_wb",root,{"scope":"air_wb","nmIds":list(range(1,31))})
    except ValueError:pass
    else:raise AssertionError("seller fence")
    print("WB_EXACT_TRAFFIC_SELFTEST_PASS")
def main():
    if len(sys.argv)==2 and sys.argv[1]=="selftest":return selftest()
    if len(sys.argv)!=4 or sys.argv[1] not in SCOPES:raise ValueError("exact seller and private inputs required")
    shop=sys.argv[1]
    result=collect(shop,pathlib.Path(sys.argv[2]),json.loads(pathlib.Path(sys.argv[3]).read_text()))
    dst=pathlib.Path(os.environ["RUNNER_TEMP"])/("wb-traffic-sku-"+shop+".json")
    with os.fdopen(os.open(dst,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"w") as f:json.dump(result,f,ensure_ascii=False,default=str)
    print("WB_EXACT_TRAFFIC_PROOF_OK")
if __name__=="__main__":
    try:main()
    except Exception as e:
        print(f"WB_EXACT_TRAFFIC_FAILED class={type(e).__name__}");sys.exit(1)
