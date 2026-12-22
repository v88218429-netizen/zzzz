"""Proposed first-write-only private WBCC traffic partition handoff.
Must be authorized separately after live read-only archive proof and native absence check.
"""
import datetime as dt
import json
import os
import pathlib
import re
import sys
import urllib.request
from wb_closed_traffic_archive_probe import ALIAS,DAYS,check_archive
DEPLOYMENT="AKfycbyU_OXpFYqvBx0KDuGCgEHsnzkts_fnJzVe8DM8crRDD1A_fr5DqOfVfW_PYJriaXU_jw"
EXPECTED={f for f in ("ads","funnel","organic")}
def checked_preflight(scope,at):
    if scope != "air_wb":raise ValueError("unapproved scope")
    t=dt.datetime.fromisoformat(at)
    now=dt.datetime.now(dt.timezone.utc)
    if t.tzinfo is None or not dt.timedelta(0)<=now-t<=dt.timedelta(minutes=12):
        raise ValueError("native absence confirmation stale")
def response_guard(scope,data,r):
    parts=r.get("partitions",{})
    v=parts.get("datasets",{}).get("daily_view",{})
    if r.get("ok") is not True or r.get("action")!="publish_wb_traffic" or v.get("skipped") is not True:
        raise ValueError("remote route was not partition-only")
    batches=parts.get("datasets",{})
    if set(batches)!=EXPECTED | {"ads_poll","funnel_poll","daily_view"} or any(batches[k].get("written")!=0 or batches[k].get("skipped") is not True for k in ("ads_poll","funnel_poll")):raise ValueError("unexpected writer receipt")
    for kind in EXPECTED:
        dst=batches[kind]
        p=dst.get("parts",[])
        count=len(data[kind])
        if len(p)!=1 or dst.get("added")!=count or dst.get("updated")!=0 or dst.get("written")!=count:
            raise ValueError("not first-write-only; do not retry")
        a=p[0]
        if a["part_id"]!=f"WB-{scope}-{kind}-2026-12-v1" or a["shop_id"]!=scope or a["rows"]!=count or a["distinct_keys"]!=count or a["min_date"]!=min(DAYS) or a["max_date"]!=max(DAYS) or a["qc_status"]!="PASS" or not re.fullmatch(r"[a-fA-F0-9]{64}",a.get("checksum","")):
            raise ValueError("exact private native receipt mismatch")
def run(path,scope,verified_empty_at):
    checked_preflight(scope,verified_empty_at)
    body=check_archive(path,scope)
    checked_preflight(scope,verified_empty_at)
    if set(body["datasets"])!=EXPECTED or any(row[0]!=ALIAS[scope] or row[1] not in DAYS for rows in body["datasets"].values() for row in rows):
        raise ValueError("data escaped exact scope")
    for kind,fields in {"ads":(10,11,12),"funnel":(3,8),"organic":(3,7,8,9,10)}.items():
        if any(str(row[i]).lstrip().startswith("=") for row in body["datasets"][kind] for i in fields):
            raise ValueError("formula-like value prohibited")
    body.update(action="publish_wb_traffic",token=os.environ["WEBHOOK_SECRET"],partition_only=True,skip_daily_view=True)
    req=urllib.request.Request("https://script.google.com/macros/s/"+DEPLOYMENT+"/exec",data=json.dumps(body,ensure_ascii=False,separators=(",",":")).encode(), headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=420) as response:
        result=json.loads(response.read(65537))
    if result.get("sync_finished_at")!=body["sync_status"]["finishedAt"]:raise ValueError("stale receipt")
    response_guard(scope,body["datasets"],result)
    print("WB_CLOSED_TRAFFIC_PRIVATE_PARTITIONS_RECEIPT_PASS")
if __name__=="__main__":
    try:
        if len(sys.argv)!=4:raise ValueError("exact explicit invocation required")
        event=json.loads(pathlib.Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        if len(sys.argv)!=4 or os.environ.get("GITHUB_RUN_ATTEMPT")!="1" or os.environ.get("GITHUB_EVENT_NAME")!="push" or event.get("ref")!="refs/heads/mainggg":
            raise ValueError("unapproved event")
        if sys.argv[3]!="--from-approved-merge":raise ValueError("exact approval required")
        message=(event.get("head_commit") or {}).get("message","")
        match=re.findall(r"(?m)^WB-AIR-PRIVATE-ABSENCE: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$",message)
        if len(match)!=1 or "[wb-air-private-partitions-once]" not in message:raise ValueError("approval marker mismatch")
        run(sys.argv[1],sys.argv[2],match[0])
    except Exception as e:
        print(f"WB_CLOSED_TRAFFIC_PRIVATE_PARTITIONS_NOT_VERIFIED class={type(e).__name__}; do not auto retry")
        sys.exit(1)
