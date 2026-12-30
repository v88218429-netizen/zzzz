"""Selected seller/read-only evidence from existing private traffic archive.
No marketplace call, no publisher, no business row/ID output.
"""
import csv, datetime as dt, io, json, pathlib, sys, tarfile
from decimal import Decimal
from collections import defaultdict

ALIASES = {"air_wb": "aa", "hozyayushka_wb": "yv"}
DAYS = ("2026-12-28", "2026-12-29", "2026-12-30")
MSK = dt.timezone(dt.timedelta(hours=3))
SCHEMAS = {
    "ads": ("campaign_sku_day.csv", ("shop","date","advert_id","nm_id","views","clicks","atbs","orders","spend_rub","order_sum_rub")),
    "funnel": ("funnel_sku_day.csv", ("shop","date","nm_id","open_count","cart_count","order_count","order_sum_rub")),
    "organic": ("organic_sku_day.csv", ("shop","date","nm_id","total_open_count","paid_clicks","organic_clicks","coverage_status")),
}
def number(value, integer=False, optional=False):
    if optional and value in ("", None): return None
    x = Decimal(value)
    if not x.is_finite() or x < 0 or (integer and x != x.to_integral_value()):
        raise ValueError("invalid numeric source")
    return x

def extract(read_member, scope):
    if scope not in ALIASES: raise ValueError("unapproved scope")
    alias = ALIASES[scope]
    source = json.loads(read_member("status.json"))
    at = dt.datetime.fromisoformat(source["finishedAt"].replace("Z","+00:00"))
    if at.tzinfo is None or at.astimezone(MSK).date() < dt.date(2026,12,30):
        raise ValueError("archive stale")
    selected = source.get("shops", {}).get(alias, {})
    if selected.get("ok") is not True: raise ValueError("selected seller not verified")
    counts = {d: {k: {"rows":0,"sku_keys":0} for k in SCHEMAS} for d in DAYS}
    seen = set(); sku = defaultdict(set); opens = {}; organic_complete = defaultdict(int)
    for dataset,(name,headers) in SCHEMAS.items():
        inp = csv.DictReader(io.StringIO(read_member(name)))
        if not set(headers) <= set(inp.fieldnames or []): raise ValueError("schema")
        for r in inp:
            day=r["date"]
            if r["shop"] != alias or day not in DAYS: continue
            nm = int(number(r["nm_id"],True))
            if nm <= 0: raise ValueError("SKU key")
            campaign = int(number(r["advert_id"],True)) if dataset=="ads" else 0
            if dataset=="ads" and campaign<=0: raise ValueError("campaign key")
            k=(dataset,day,nm,campaign)
            if k in seen: raise ValueError("duplicate exact source key")
            seen.add(k); sku[(day,dataset)].add(nm); counts[day][dataset]["rows"]+=1
            if dataset=="ads":
                for m in ("views","clicks","atbs","orders"):number(r[m],True,True)
                for m in ("spend_rub","order_sum_rub"):number(r[m],False,True)
            elif dataset=="funnel":
                for m in ("open_count","cart_count","order_count"):number(r[m],True)
                number(r["order_sum_rub"]); opens[(day,nm)]=number(r["open_count"],True)
            elif r["coverage_status"]=="DERIVED_COMPLETE":
                total=number(r["total_open_count"],True); paid=number(r["paid_clicks"],True)
                organic=number(r["organic_clicks"],True)
                if opens.get((day,nm))!=total or total-paid!=organic:
                    raise ValueError("organic dependency")
                organic_complete[day]+=1
    for d in DAYS:
        for k in SCHEMAS: counts[d][k]["sku_keys"]=len(sku[(d,k)])
        counts[d]["organic"]["derived_complete_rows"]=organic_complete[d]
        counts[d]["observation"]="CURRENT_PARTIAL" if d==DAYS[-1] else "CLOSED_DATE_OBSERVED_NOT_FULL_ROSTER"
        counts[d]["missing_datasets"]=[k for k in SCHEMAS if not counts[d][k]["rows"]]
    return {"scope":scope,"source":"WB_TRAFFIC_ENCRYPTED_STATE","observed_at":at.isoformat(),
            "selected_shop_verified":True,"archive_global_ok":source.get("ok") is True,
            "coverage":counts,"native_writes":0,"marketplace_calls":0,"full_roster_claimed":False}


CLOSED_DAYS = tuple("2026-12-%02d" % d for d in range(23,30))
CLOSED_SCHEMA = "WB_CREATED_GROSS_V1"

def closed_digest(alias, day, observations):
    import hashlib
    # Identical local comparison canonical form, decimal integer counts and SKU keys.
    body = {"schema":CLOSED_SCHEMA,"shop":alias,"date":day,
            "rows":[[nm, observations[nm]] for nm in sorted(observations)]}
    return hashlib.sha256(json.dumps(body,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def extract_closed(read_member, scope):
    if scope not in ALIASES: raise ValueError("unapproved scope")
    alias = ALIASES[scope]
    source = json.loads(read_member("status.json"))
    at = dt.datetime.fromisoformat(source["finishedAt"].replace("Z","+00:00"))
    if at.tzinfo is None or at.astimezone(MSK).date() < dt.date(2026,12,30):
        raise ValueError("archive stale")
    selected = source.get("shops",{}).get(alias,{})
    if selected.get("ok") is not True: raise ValueError("selected seller not verified")
    # Completeness requires exact observed zero rows, not implicit zeros for absent keys.
    rows = {day:{} for day in CLOSED_DAYS}
    inp = csv.DictReader(io.StringIO(read_member("funnel_sku_day.csv")))
    if not set(SCHEMAS["funnel"][1]) <= set(inp.fieldnames or []): raise ValueError("schema")
    for r in inp:
        day=r["date"]
        if r["shop"] != alias or day not in rows: continue
        nm=int(number(r["nm_id"],True))
        if nm<=0 or nm in rows[day]: raise ValueError("duplicate or invalid exact SKU date key")
        rows[day][nm]=int(number(r["order_count"],True))
        number(r["open_count"],True);number(r["cart_count"],True);number(r["order_sum_rub"])
    expected = selected.get("funnel_nm_ids")
    missing = selected.get("funnel_missing_closed_day_products")
    roster_health = (type(expected) is int and expected>0 and type(missing) is int and missing==0)
    keysets=[set(rows[day]) for day in CLOSED_DAYS]
    consistent = bool(keysets[0]) and all(keys==keysets[0] for keys in keysets)
    closed_roster_candidate = roster_health and consistent and all(len(keys)==expected for keys in keysets)
    # Archive health can establish expected count, never independently prove identity of full roster.
    scope_receipts = {day:{"sku_keys":len(rows[day]),
                          "gross_sha256":closed_digest(alias,day,rows[day]) if len(rows[day])>=10 else None,
                          "coverage":"CANDIDATE_EXPECTED_COUNT" if closed_roster_candidate else "PARTIAL_OR_UNVERIFIED"}
                      for day in CLOSED_DAYS}
    return {"scope":scope,"source":"WB_TRAFFIC_ENCRYPTED_STATE","observed_at":at.isoformat(),
            "selected_shop_verified":True,"archive_global_ok":source.get("ok") is True,
            "expected_roster_count":expected if type(expected) is int else None,
            "closed_day_missing_health_count":missing if type(missing) is int else None,
            "coverage":scope_receipts,"same_keys_all_days":consistent,
            "candidate_expected_roster_count":closed_roster_candidate,
            "digest_schema":CLOSED_SCHEMA,"native_writes":0,"marketplace_calls":0,
            "full_roster_claimed":False,"created_cohort_complete":False}

def check_archive(archive,scope,mode='recent28_30'):
    with tarfile.open(archive,mode="r:gz") as a:
        members={}
        for m in a.getmembers():
            p=pathlib.PurePosixPath(m.name)
            if p.is_absolute() or ".." in p.parts or not (m.isfile() or m.isdir()):
                raise ValueError("unsafe archive envelope")
            if m.isfile() and len(p.parts)>=2 and p.parts[-2]=="traffic":
                if p.name in members:raise ValueError("duplicate archive member")
                members[p.name]=m
        def read(name):
            m=members[name]
            if m.size>90_000_000:raise ValueError("oversized traffic member")
            with a.extractfile(m) as f:return f.read().decode("utf-8-sig")
        return extract_closed(read,scope) if mode=='closed23_29' else extract(read,scope)

def main():
    if len(sys.argv) not in (3,4) or sys.argv[2] not in ALIASES:raise ValueError("scope")
    mode=sys.argv[3] if len(sys.argv)==4 else "recent28_30"
    if mode not in ("recent28_30","closed23_29"):raise ValueError("mode")
    result=check_archive(sys.argv[1],sys.argv[2],mode)
    print("WB_SELECTED_TRAFFIC_COVERAGE="+json.dumps(result,sort_keys=True))
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("WB_SELECTED_TRAFFIC_FAILED class="+type(e).__name__);sys.exit(1)
