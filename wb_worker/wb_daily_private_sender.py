"""Private closed-day snapshot from existing fresh hourly archive. Never call WB."""
import datetime as dt, hashlib, json, os, pathlib, re, sys, tarfile, time
from decimal import Decimal
from zoneinfo import ZoneInfo
from wb_closed_traffic_private_sender import transmit

ALIAS=("aa","yv","ap")
MOS=ZoneInfo("Europe/Moscow")
ID=re.compile(r"[1-9][0-9]{0,15}")
def need(x):
    if not x: raise ValueError("unverified archive")
def integer(x):
    need(type(x) is int and x>=0);return x
def ident(x):
    s=str(x);need(ID.fullmatch(s));return s
def metric(x, count=False):
    if x is None or x=="":return ""
    need(not isinstance(x,bool));n=Decimal(str(x));need(n.is_finite() and n>=0 and (not count or n==n.to_integral_value()))
    return format(n.normalize(),"f")
def text(x):
    need(isinstance(x,str) and len(x)<=500 and not x.lstrip().startswith("="));return x
def stamp(x):
    t=dt.datetime.fromisoformat(x);need(t.tzinfo is not None);return t.astimezone(MOS)
def canonical(x):return json.dumps(x,ensure_ascii=False,separators=(",",":"))
def digest(x):return hashlib.sha256(canonical(x).encode()).hexdigest()
def load_archive(path):
    with tarfile.open(path,"r:gz") as a:
        members={}
        for m in a.getmembers():
            p=pathlib.PurePosixPath(m.name)
            need(not p.is_absolute() and ".." not in p.parts)
            if not m.isfile() or "traffic" not in p.parts:continue
            k="/".join(p.parts[p.parts.index("traffic")+1:])
            need(k not in members);members[k]=m
        def read(k):
            m=members[k];need(m.size<=90000000)
            with a.extractfile(m) as f:return json.loads(f.read().decode("utf-8-sig"))
        return prepare(read)
def prepare(read, now=None):
    now=(now or dt.datetime.now(MOS)).astimezone(MOS); day=(now.date()-dt.timedelta(days=1)).isoformat()
    status=read("status.json");need(status.get("ok") is True);st=stamp(status["startedAt"]);fn=stamp(status["finishedAt"])
    need(st.date()==fn.date()==now.date() and st<=fn<=now and now-fn<=dt.timedelta(hours=3))
    need(set(status["shops"])==set(ALIAS))
    for k in ("period","funnel_period"):
        period=status[k];need(len(period)==2 and period[0]<=day<period[1] and period[1]==now.date().isoformat())
    out={}
    for alias in ALIAS:
        s=status["shops"][alias];need(s.get("ok") is True and not s["errors"])
        p=read(alias+"/latest_poll.json");r=read(alias+"/ad_refresh.json")
        need(p["polledAt"]==status["startedAt"]==r["refreshedAt"] and p["state"]==s and r["period"]==status["period"] and r["quality"]=="LIVE_API")
        campaigns=integer(s["campaigns"]); catalog=integer(s["funnel_nm_ids"])
        no_stats=integer(s["campaigns_without_period_statistics"]);nulls=integer(s["campaigns_with_null_payload"])
        need(catalog>0 and no_stats+nulls<=campaigns)
        ads={};funnel={};seen_campaigns=set();seen_products=set()
        scope=None
        if alias=="aa" and "business_scope_campaigns" in s:
            z=read("air_active_campaign_scope.json");scope=set(map(ident,z["campaign_ids"]))
            need(z["version"]==1 and len(scope)==integer(s["business_scope_campaigns"]))
        for i in range((campaigns+49)//50):
            batch=read(f"{alias}/fullstats_{i}.json");need(isinstance(batch,list))
            for c in batch:
                aid=ident(c["advertId"]);need(aid not in seen_campaigns);seen_campaigns.add(aid)
                if scope is not None and aid not in scope:continue
                for d in c["days"]:
                    date=str(d["date"])[:10];need(status["period"][0]<=date<=status["period"][1])
                    for app in d["apps"]:
                        for item in app["nms"]:
                            nm=ident(item.get("nmId") or item.get("nmID"));k=(date,aid,nm)
                            vals=ads.setdefault(k,[Decimal(0)]*6)
                            for j,field in enumerate(("views","clicks","atbs","orders","sum","sum_price")):
                                v=metric(item.get(field),j<4)
                                vals[j]=(None if v=="" or vals[j] is None else vals[j]+Decimal(v))
        # Fresh response set must agree with collector accounting, not retained CSV.
        need(len(seen_campaigns)+no_stats+nulls<=campaigns and len(ads)==integer(s["ad_rows"])==integer(r["rows_in_refresh"]))
        for i in range((catalog+19)//20):
            batch=read(f"{alias}/funnel_{i}.json");need(isinstance(batch,list))
            for item in batch:
                prod=item["product"];nm=ident(prod["nmId"]);need(nm not in seen_products);seen_products.add(nm)
                for d in item["history"]:
                    date=str(d["date"])[:10];need(status["funnel_period"][0]<=date<=status["funnel_period"][1])
                    k=(date,nm);need(k not in funnel)
                    funnel[k]=[text(prod.get("vendorCode",""))]+[metric(d.get(f),j<3) for j,f in enumerate(("openCount","cartCount","orderCount","orderSum"))]
        need(len(seen_products)<=catalog and len(funnel)==integer(s["funnel_rows"]))
        rows=[];paid={};unknown=False
        for (date,aid,nm),vals in sorted(ads.items()):
            if date!=day:continue
            v=[metric(x,j<4) for j,x in enumerate(vals)]
            unknown|=any(x=="" for x in v)
            if v[1]!="":paid[nm]=paid.get(nm,0)+int(v[1])
            rows.append(["ads",nm,aid,v])
        observed_ads=len(rows)
        ads_complete=(not unknown and ((scope is not None and s.get("business_scope_verified") is True and s["business_scope_missing"]==s["business_scope_unexpected_responses"]==0) or (scope is None and nulls==0 and len(seen_campaigns)+no_stats==campaigns)))
        observed_funnel=0;organic_complete=0;funnel_complete=True
        for (date,nm),v in sorted(funnel.items()):
            if date!=day:continue
            observed_funnel+=1;rows.append(["funnel",nm,"",v]);funnel_complete&=all(x!="" for x in v[1:])
            t=v[1];p=str(paid.get(nm,0)) if ads_complete else ""
            o=str(int(t)-int(p)) if t!="" and p!="" and int(t)>=int(p) else ""
            organic_complete+=bool(o!="")
            rows.append(["organic",nm,"",[t,p,o,"DERIVED_COMPLETE" if o!="" else "UNKNOWN"]])
        need(observed_funnel>0 and observed_funnel<=catalog and len(rows)<=5000)
        rows.sort(key=lambda x:(x[0],x[1],x[2]))
        manifest=[str(campaigns),str(catalog),str(no_stats),str(nulls),str(observed_ads),str(observed_funnel),str(organic_complete),"COMPLETE" if ads_complete and funnel_complete and observed_funnel==catalog and organic_complete==catalog else "PARTIAL"]
        snapshot=digest([alias,day,manifest,rows])
        out[alias]={"alias":alias,"day":day,"operation":"v2-probe","source_started":int(st.timestamp()*1000),"source_finished":int(fn.timestamp()*1000),"manifest":manifest,"rows":rows,"snapshot":snapshot}
    return out
def main():
    need(len(sys.argv)==2)
    result=load_archive(sys.argv[1])
    for alias in ALIAS:
        body=dict(result[alias],sent_at=int(time.time()*1000))
        need(transmit(os.environ["WB_RX_ENDPOINT"],os.environ["WB_RX_SECRET"],body) in ("V2_PROBE_VERIFIED","V2_REPLAY_VERIFIED"))
    print("WB_DAILY_V2_ALL3_DRY_VERIFIED")
if __name__=="__main__":
    try:main()
    except Exception:print("WB_DAILY_V2_DRY_BLOCKED_NO_WRITE");sys.exit(1)
