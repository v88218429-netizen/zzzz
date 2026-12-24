"""WB private receipt prefix aggregate contract; no runnable production writer.

Event-day receipt counts are complete only on validated prefix days newer
than the excluded boundary. Observed full replay without final echo is
separate non-exact quality. Original-order-date cohort is always incomplete.
"""
from __future__ import annotations
import datetime as dt
import hashlib
import hmac
import json
import wb_receipt_refusal_source as src

SCHEMA="WB_RECEIPT_PREFIX_AGGREGATE_V1"
def canonical_json(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"))
def catalogue_digest(ids):
    normalized=[src.identifier(x,"CATALOG_ID") for x in ids]
    src.need(bool(normalized) and len(normalized)==len(set(normalized)),"CATALOG_DUP_EMPTY")
    return hashlib.sha256(canonical_json(sorted(normalized)).encode()).hexdigest(),len(normalized)
def build_payload(alias,catalog_ids,prefix,observed,start,end,secret,mode="PROBE"):
    src.need(alias in src.ALIASES and mode in {"PROBE","COMPACT_LIVE"} and bool(secret),"PRIVATE_SCOPE")
    digest,count=catalogue_digest(catalog_ids)
    src.need(prefix.get("account")==alias and prefix.get("quality")=="VALIDATED_PREFIX_COMPLETE_EVENT_DAYS"
             and prefix.get("complete_window") is False and prefix.get("original_date_cohort_complete") is False,"PREFIX_CONTRACT")
    src.need(isinstance(prefix.get("snapshot_sha256"),str) and len(prefix["snapshot_sha256"])==64,"PREFIX_DIGEST")
    from_day=start.astimezone(src.MSK).date().isoformat()
    to_day=end.astimezone(src.MSK).date().isoformat()
    def cube_rows(value):
        return sorted([[r["event_date"],r["order_date"],r["nmId"],r["receipt_count"]] for r in value["cube"]])
    def coverage_rows(value):
        return [[r["date"],r["coverage"],r["source_rows"],r["receipt_count"]] for r in value["coverage"]]
    pr,pc=cube_rows(prefix),coverage_rows(prefix)
    src.need(sum(r[3] for r in pr)==prefix["receipt_count"]==sum(r[3] for r in pc),"PREFIX_TOTAL")
    orows=[];ocov=[];obs_source=0;obs_count=0;obs_terminal=0
    if observed is not None:
        src.need(observed.get("account")==alias and observed.get("quality")=="OBSERVED_IDENTICAL_REPLAY_NO_ECHO"
                 and observed.get("complete") is False and observed.get("observed_terminal") is True
                 and observed.get("snapshot_sha256")==prefix["snapshot_sha256"],"OBSERVED_CONTRACT")
        orows,ocov=cube_rows(observed),coverage_rows(observed)
        obs_source=observed["source_rows"];obs_count=observed["receipt_count"];obs_terminal=1
        src.need(sum(r[3] for r in orows)==obs_count==sum(r[3] for r in ocov),"OBSERVED_TOTAL")
    stats=[prefix["first_page_rows"],prefix["receipt_count"],obs_source,obs_count,obs_terminal]
    a=[SCHEMA,alias,from_day,to_day,prefix["snapshot_sha256"],count,digest,prefix["boundary_day_excluded"],
       stats,pr,pc,orows,ocov]
    business_digest=hashlib.sha256(canonical_json(a).encode()).hexdigest()
    stamp=dt.datetime.now(dt.timezone.utc).isoformat()
    signature=hmac.new(secret.encode(),(business_digest+"|"+stamp+"|"+mode).encode(),hashlib.sha256).hexdigest()
    return {"token":secret,"action":"publish_wb_receipt_prefix_aggregate","source":SCHEMA,"alias":alias,"mode":mode,
            "original_date_cohort_complete":False,"observed_at":stamp,"source_digest":business_digest,"signature":signature,"canonical":a}
