"""Read-only proof of closed per-store WB traffic in the trusted runner archive."""
import csv,datetime as dt,io,json,os,pathlib,sys,tarfile
from decimal import Decimal
ALIAS={"sanych_wb":"ap","air_wb":"aa","hozyayushka_wb":"yv"}
DAYS={f"2026-12-{i:02}" for i in (19,20,21)}
SCHEMAS={
 "ads":("campaign_sku_day.csv",("shop","date","advert_id","nm_id","views","clicks","atbs","orders","spend_rub","order_sum_rub","source","quality","seller_article")),
 "funnel":("funnel_sku_day.csv",("shop","date","nm_id","vendor_code","open_count","cart_count","order_count","order_sum_rub","source")),
 "organic":("organic_sku_day.csv",("shop","date","nm_id","vendor_code","total_open_count","paid_clicks","organic_clicks","source_total","source_paid","formula","coverage_status","campaigns_checked","campaigns_without_period_statistics","campaigns_with_null_payload")),
}
def extract(read_member, scope):
    if scope not in ALIAS:raise ValueError("unapproved cabinet")
    alias=ALIAS[scope]
    source=json.loads(read_member("status.json"))
    at=source["finishedAt"]
    parsed=dt.datetime.fromisoformat(at)
    if source.get("ok") is not True or parsed.tzinfo is None or parsed.date()<=dt.date(2026,12,21):
        raise ValueError("the archive is not closed for the requested period")
    shops=source["shops"]
    if any((shops.get(a) or {}).get("ok") is not True for a in ALIAS.values()):
        raise ValueError("archive seller scope unverified")
    tables={}; f_opens={}
    for dataset,(name,headers) in SCHEMAS.items():
        inp=csv.DictReader(io.StringIO(read_member(name)))
        if not set(headers)<=set(inp.fieldnames or []):raise ValueError("archive field layout mismatch")
        out=[]; keys=set(); dates=set()
        for row in inp:
            day=row["date"]
            if row["shop"]!=alias or day not in DAYS:continue
            sku=int(row["nm_id"])
            if sku<=0:raise ValueError("invalid SKU")
            key=(day,sku,int(row["advert_id"])) if dataset=="ads" else (day,sku)
            if key in keys:raise ValueError("duplicate exact source key")
            keys.add(key);dates.add(day)
            if dataset=="funnel":
                for m in ("open_count","cart_count","order_count","order_sum_rub"):
                    x=Decimal(row[m])
                    if not x.is_finite() or x<0:raise ValueError("invalid funnel metric")
                f_opens[(day,sku)]=int(row["open_count"])
            if dataset=="organic" and row["coverage_status"]=="DERIVED_COMPLETE":
                if f_opens.get((day,sku))!=int(row["total_open_count"]) or int(row["total_open_count"])-int(row["paid_clicks"])!=int(row["organic_clicks"]):
                    raise ValueError("invalid organic dependency")
            out.append([row[k] for k in headers])
        if dates!=DAYS or len(out)<30:raise ValueError("incomplete exact source window")
        tables[dataset]=out
    # Return values only to the same trusted process; never to stdout or artifacts.
    return {"sync_status":{"ok":True,"finishedAt":at,"shops":{a:{"ok":True} for a in ALIAS.values()}},
            "datasets":tables}
def check_archive(archive,scope):
    with tarfile.open(archive,mode="r:gz") as a:
        members={}
        for m in a.getmembers():
            p=pathlib.PurePosixPath(m.name)
            if p.is_absolute() or ".." in p.parts:raise ValueError("unsafe archive envelope")
            if m.isfile() and len(p.parts)>=2 and p.parts[-2]=="traffic":
                if p.name in members:raise ValueError("duplicate archive member")
                members[p.name]=m
        def read(name):
            m=members[name]
            if m.size>90_000_000:raise ValueError("oversized traffic member")
            with a.extractfile(m) as f:return f.read().decode("utf-8-sig")
        return extract(read,scope)
def main():
    if len(sys.argv)!=3 or sys.argv[2] not in ALIAS:raise ValueError("invalid probe invocation")
    check_archive(sys.argv[1],sys.argv[2])
    print("WB_CLOSED_TRAFFIC_AUTHORIZED_READ_PROOF_OK")
if __name__=="__main__":
    try:main()
    except Exception as e:
        print(f"WB_CLOSED_TRAFFIC_PROOF_FAILED class={type(e).__name__}");sys.exit(1)
