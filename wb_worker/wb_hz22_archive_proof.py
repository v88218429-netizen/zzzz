"""One-off read-only proof of own yv/2026-12-22 in existing encrypted WB archive.
No WB calls; no publication/append; no raw identifiers, money, rows or error bodies printed.
The historical sender's yesterday-only behavior remains untouched. Optional probe
is explicitly read-only and the existing receiver must accept its historical scope.
"""
from __future__ import annotations
import argparse, datetime as dt, json, os, pathlib, sys, tarfile, time
from decimal import Decimal
from wb_daily_private_sender import MOS, need, integer, ident, metric, text, stamp, digest, transmit

DAY = "2026-12-22"
ALIAS = "yv"
EXPECTED_PROBE_SNAPSHOT = "5c78952d142b0390562b1960e0ac805b31b7739597d983d020a69b586aec1882"

def read_archive(path):
    with tarfile.open(path, "r:gz") as archive:
        members = {}
        for member in archive.getmembers():
            p = pathlib.PurePosixPath(member.name)
            need(not p.is_absolute() and ".." not in p.parts)
            if not member.isfile() or "traffic" not in p.parts:
                continue
            key = "/".join(p.parts[p.parts.index("traffic")+1:])
            need(key not in members)
            members[key] = member
        def read(key):
            # Only own target scope and shared collector status are opened.
            need(key == "status.json" or key.startswith(ALIAS + "/"))
            m = members[key]
            need(m.size <= 90_000_000)
            with archive.extractfile(m) as f:
                return json.loads(f.read().decode("utf-8-sig"))
        return prepare(read)

def prepare(read, now=None):
    now = (now or dt.datetime.now(MOS)).astimezone(MOS)
    need(DAY < now.date().isoformat())
    status = read("status.json")
    need(status.get("ok") is True)
    st, fn = stamp(status["startedAt"]), stamp(status["finishedAt"])
    need(st.date() == fn.date() == now.date() and st <= fn <= now)
    need(now-fn <= dt.timedelta(hours=3))
    need(ALIAS in status["shops"])
    for key in ("period", "funnel_period"):
        period = status[key]
        need(len(period)==2 and period[0] <= DAY < period[1] and period[1]==now.date().isoformat())
    state = status["shops"][ALIAS]
    need(state.get("ok") is True and not state["errors"])
    poll = read(ALIAS+"/latest_poll.json")
    refresh = read(ALIAS+"/ad_refresh.json")
    need(poll["polledAt"] == status["startedAt"] == refresh["refreshedAt"])
    need(poll["state"] == state and refresh["period"] == status["period"] and refresh["quality"] == "LIVE_API")
    campaigns = integer(state["campaigns"])
    catalogue = integer(state["funnel_nm_ids"])
    no_stats = integer(state["campaigns_without_period_statistics"])
    nulls = integer(state["campaigns_with_null_payload"])
    need(catalogue > 0 and no_stats+nulls <= campaigns)
    # Own raw records only; retain completeness validation over source period,
    # then emit solely the exact requested date into the private probe payload.
    ads = {}
    seen_campaigns = set()
    for i in range((campaigns+49)//50):
        batch = read(f"{ALIAS}/fullstats_{i}.json")
        need(isinstance(batch,list))
        for camp in batch:
            aid = ident(camp["advertId"])
            need(aid not in seen_campaigns)
            seen_campaigns.add(aid)
            for day in camp["days"]:
                date = str(day["date"])[:10]
                need(status["period"][0] <= date <= status["period"][1])
                for app in day["apps"]:
                    for item in app["nms"]:
                        nm = ident(item.get("nmId") or item.get("nmID"))
                        k = (date,aid,nm)
                        values = ads.setdefault(k,[Decimal(0)]*6)
                        for j,field in enumerate(("views","clicks","atbs","orders","sum","sum_price")):
                            value = metric(item.get(field), j<4)
                            values[j] = None if value=="" or values[j] is None else values[j]+Decimal(value)
    need(len(seen_campaigns)+no_stats+nulls <= campaigns)
    need(len(ads)==integer(state["ad_rows"])==integer(refresh["rows_in_refresh"]))
    funnel = {}
    seen_products = set()
    for i in range((catalogue+19)//20):
        batch = read(f"{ALIAS}/funnel_{i}.json")
        need(isinstance(batch,list))
        for item in batch:
            product = item["product"]
            nm = ident(product["nmId"])
            need(nm not in seen_products)
            seen_products.add(nm)
            for day in item["history"]:
                date = str(day["date"])[:10]
                need(status["funnel_period"][0] <= date <= status["funnel_period"][1])
                k = date,nm
                need(k not in funnel)
                funnel[k] = [text(product.get("vendorCode",""))] + [
                    metric(day.get(field),j<3) for j,field in enumerate(("openCount","cartCount","orderCount","orderSum"))]
    need(len(seen_products) <= catalogue and len(funnel)==integer(state["funnel_rows"]))
    rows = []
    paid = {}
    unknown = False
    for (date,aid,nm), values in sorted(ads.items()):
        if date != DAY:
            continue
        v = [metric(x,j<4) for j,x in enumerate(values)]
        unknown |= any(x=="" for x in v)
        if v[1] != "":
            paid[nm] = paid.get(nm,0)+int(v[1])
        rows.append(["ads",nm,aid,v])
    observed_ads = len(rows)
    ads_complete = not unknown and nulls==0 and len(seen_campaigns)+no_stats==campaigns
    observed_funnel = organic_complete = orders = 0
    funnel_complete = True
    for (date,nm),v in sorted(funnel.items()):
        if date != DAY:
            continue
        observed_funnel += 1
        rows.append(["funnel",nm,"",v])
        funnel_complete &= all(x!="" for x in v[1:])
        need(v[3] != "")
        orders += int(v[3])
        t = v[1]
        p = str(paid.get(nm,0)) if ads_complete else ""
        o = str(int(t)-int(p)) if t!="" and p!="" and int(t)>=int(p) else ""
        organic_complete += bool(o!="")
        rows.append(["organic",nm,"",[t,p,o,"DERIVED_COMPLETE" if o!="" else "UNKNOWN"]])
    need(0 < observed_funnel <= catalogue and len(rows)<=5000)
    rows.sort(key=lambda x:(x[0],x[1],x[2]))
    complete = ads_complete and funnel_complete and observed_funnel==catalogue and organic_complete==catalogue
    manifest = [str(campaigns),str(catalogue),str(no_stats),str(nulls),str(observed_ads),str(observed_funnel),
                str(organic_complete),"COMPLETE" if complete else "PARTIAL"]
    snapshot = digest([ALIAS,DAY,manifest,rows])
    body={"alias":ALIAS,"day":DAY,"operation":"v2-probe",
          "source_started":int(st.timestamp()*1000),"source_finished":int(fn.timestamp()*1000),
          "manifest":manifest,"rows":rows,"snapshot":snapshot}
    return body, observed_funnel, orders

def run(argv=None):
    parser=argparse.ArgumentParser()
    parser.add_argument("--archive",required=True)
    parser.add_argument("--private-probe",action="store_true")
    args=parser.parse_args(argv)
    body,n,orders=read_archive(args.archive)
    # Only an aggregate count and full-source digest. No amount, nmId, names or rows.
    print("HZ22_ARCHIVE_PROOF funnel_rows="+str(n)+" order_units="+str(orders)+" snapshot="+body["snapshot"])
    if args.private_probe:
        need(body["alias"]==ALIAS and body["day"]==DAY and body["operation"]=="v2-probe")
        need(body["snapshot"] == EXPECTED_PROBE_SNAPSHOT)
        body=dict(body,sent_at=int(time.time()*1000))
        result=transmit(os.environ["WB_RX_ENDPOINT"],os.environ["WB_RX_SECRET"],body)
        if result not in ("V2_PROBE_VERIFIED","V2_REPLAY_VERIFIED"):
            print("HZ22_PRIVATE_HISTORY_PROBE_NOT_VERIFIED_NO_WRITE")
            return 2
        print("HZ22_PRIVATE_HISTORY_PROBE_VERIFIED_NO_WRITE")
    return 0
if __name__=="__main__":
    try:
        sys.exit(run())
    except Exception:
        print("HZ22_ARCHIVE_PROOF_BLOCKED_NO_WRITE")
        sys.exit(1)
