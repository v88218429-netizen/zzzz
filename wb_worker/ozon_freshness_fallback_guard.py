"""Ozon current native freshness recovery gate. No business-value logging.
Only the exact authenticated Light timestamp response can authorize dispatch.
Unknown route, schema, native state, API pagination or active scope: fail closed.
"""
from __future__ import annotations
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo
from urllib.parse import urlencode

STORES={"1":"ДОМ","2":"Хозяюшка"}
TRUSTED={"364329494","402532076"} # Ozon Performance and WB FBS supply schedules
WORKFLOW="ozon-summary-orders-sync.yml"
ACTIVE={"in_progress","queued","pending","waiting","requested"}
AGE=dt.timedelta(minutes=45)
ACTION="ozon_light_orders_freshness_probe"
MSK=ZoneInfo("Europe/Moscow")

def stop(code): raise RuntimeError(code)
def utc(v):
    if not isinstance(v,str) or not re.search(r"(Z|[+-]\d\d:\d\d)$",v): stop("OZF_TIMESTAMP")
    try: q=dt.datetime.fromisoformat(v.replace("Z","+00:00"))
    except ValueError: stop("OZF_TIMESTAMP")
    if q.tzinfo is None: stop("OZF_TIMESTAMP")
    return q.astimezone(dt.timezone.utc)

def now_utc(): return dt.datetime.now(dt.timezone.utc)
def today(now): return now.astimezone(MSK).date().isoformat()
def label(store,witness): return f"Ozon freshness source {store} #{witness}"

def native_stamp(proof,cabinet,now):
    if cabinet not in STORES or not isinstance(proof,dict) or proof.get("ok") is not True or proof.get("action")!=ACTION or proof.get("target")!="LIGHT" or proof.get("cabinet")!=cabinet or proof.get("today")!=today(now) or proof.get("native_readback") is not True:
        stop("OZF_NATIVE_SCOPE")
    checked=utc(proof.get("checked_at"))
    if checked<now-dt.timedelta(minutes=5) or checked>now+dt.timedelta(minutes=1):stop("OZF_NATIVE_PROOF_AGE")
    value=proof.get("observed_at")
    if proof.get("row_found") is False:
        if proof.get("state")!="TODAY_ROW_MISSING" or value is not None or proof.get("price_state") is not None or proof.get("price_observed_at") is not None:stop("OZF_NATIVE_MISSING_STATE")
        return "MISSING",True
    if proof.get("row_found") is not True or proof.get("state") not in {"CURRENT","ABSENT_IN_COMPLETE_EXPORT"}:stop("OZF_NATIVE_ROW_STATE")
    observed=utc(value)
    if today(observed)!=today(now) or observed>now+dt.timedelta(minutes=1):stop("OZF_NATIVE_STAMP_SCOPE")
    price_state=proof.get("price_state")
    if price_state not in {"COMPLETE_RUB","PARTIAL_RUB","LEGACY_V2","ABSENT_PRICE"}:stop("OZF_PRICE_STATE")
    if price_state=="LEGACY_V2":
        if proof.get("price_observed_at") is not None:stop("OZF_PRICE_STAMP")
    elif utc(proof.get("price_observed_at"))>observed+dt.timedelta(minutes=1):stop("OZF_PRICE_STAMP")
    return observed.isoformat().replace("+00:00","Z"),now-observed>AGE

def native_decision(first,second,cabinet,now):
    before,stale=native_stamp(first,cabinet,now)
    after,still_stale=native_stamp(second,cabinet,now)
    if before!=after:return False,"NATIVE_CHANGED",after
    if not stale or not still_stale:return False,"NATIVE_FRESH",after
    return True,"NATIVE_STALE",after

def active_decision(runs,get_jobs,cabinet):
    if cabinet not in STORES or not isinstance(runs,list):stop("OZF_ACTIVE_SCHEMA")
    desired="Publish Ozon "+STORES[cabinet]
    for run in runs:
        if run.get("status") not in ACTIVE:stop("OZF_ACTIVE_RUN_STATUS")
        rid=run.get("id")
        if not isinstance(rid,int) or rid<=0:stop("OZF_ACTIVE_RUN_ID")
        jobs=get_jobs(rid)
        if not isinstance(jobs,list):stop("OZF_ACTIVE_JOB_SCHEMA")
        match=[j for j in jobs if j.get("name")==desired]
        if len(match)!=1:return False,"ACTIVE_SCOPE_UNKNOWN"
        job=match[0]
        if job.get("status") in ACTIVE:return False,"CABINET_ACTIVE"
        if job.get("status")!="completed":stop("OZF_ACTIVE_JOB_STATUS")
        # A failed leg may still have dependent recovery queued/running.
        if job.get("conclusion") not in {"success","skipped"}:return False,"CABINET_RECOVERY_POSSIBLE"
    return True,"NO_ACTIVE_CABINET"

def cooldown(runs,cabinet,now):
    prefix="Ozon freshness source "+STORES[cabinet]+" #"
    for r in runs:
        if r.get("event")=="workflow_dispatch" and str(r.get("display_title","")).startswith(prefix):
            stamp=utc(r.get("created_at"))
            if stamp>now+dt.timedelta(minutes=1):stop("OZF_COOLDOWN_TIME")
            if now-stamp<=AGE:return False
    return True

def read_json(req,timeout=40):
    try:
        with urllib.request.urlopen(req,timeout=timeout) as response: data=json.load(response)
    except urllib.error.HTTPError as ex:stop("OZF_HTTP_"+str(ex.code))
    except (OSError,ValueError,TimeoutError):stop("OZF_NETWORK_OR_JSON")
    if not isinstance(data,dict):stop("OZF_RESPONSE_SCHEMA")
    return data

def native_probe(cabinet):
    secret=os.environ.get("WEBHOOK_SECRET","")
    endpoint=os.environ.get("WEBAPP_DEPLOYMENT_ID","")
    if not secret or not re.fullmatch(r"[A-Za-z0-9_-]{30,200}",endpoint):stop("OZF_AUTH")
    req=urllib.request.Request("https://script.google.com/macros/s/"+endpoint+"/exec",
        data=json.dumps({"token":secret,"action":ACTION,"target_cabinet":cabinet}).encode(),
        headers={"Content-Type":"application/json"},method="POST")
    return read_json(req,60)

def output(run,reason):
    print("OZON_FRESHNESS_GUARD=run:"+("yes" if run else "no")+";reason:"+reason,flush=True)
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="utf-8") as file:file.write("run="+("true" if run else "false")+"\n")

def github():
    token=os.environ.get("GH_TOKEN","");repo=os.environ.get("GITHUB_REPOSITORY","")
    base=os.environ.get("GITHUB_API_URL","").rstrip("/")
    if not token or repo!="v88218429-netizen/zzzz" or base!="https://api.github.com":stop("OZF_GITHUB_SCOPE")
    headers={"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}
    return base+"/repos/"+repo+"/actions",headers

def get_runs(root,headers,**params):
    params.update(branch="mainggg",per_page=100)
    q=read_json(urllib.request.Request(root+"/workflows/"+WORKFLOW+"/runs?"+urlencode(params),headers=headers))
    runs=q.get("workflow_runs")
    if not isinstance(runs,list) or not isinstance(q.get("total_count"),int):stop("OZF_RUNS_SCHEMA")
    if q["total_count"]>100:stop("OZF_RUNS_PAGE_LIMIT")
    return runs

def get_jobs(root,headers,rid):
    q=read_json(urllib.request.Request(root+"/runs/"+str(rid)+"/jobs?filter=latest&per_page=100",headers=headers))
    if not isinstance(q.get("jobs"),list) or not isinstance(q.get("total_count"),int) or q["total_count"]>100:stop("OZF_JOB_PAGE_LIMIT")
    return q["jobs"]

def prepublish(cabinet):
    witness=os.environ.get("FRESHNESS_WITNESS","")
    expected=os.environ.get("FRESHNESS_EXPECTED_OBSERVED_AT","")
    if os.environ.get("FRESHNESS_REQUESTED_STORE")!=STORES[cabinet] or os.environ.get("FRESHNESS_PHASE")!="source" or os.environ.get("FRESHNESS_ATTEMPT")!="0" or os.environ.get("FRESHNESS_SOURCE_KEY","")!="" or not re.fullmatch(r"[1-9]\d{0,19}-"+cabinet,witness):stop("OZF_REPLAY_SCOPE")
    stamp,stale=native_stamp(native_probe(cabinet),cabinet,now_utc())
    if stamp!=expected:output(False,"NATIVE_CHANGED_AFTER_QUEUE");return
    output(stale,"NATIVE_STALE_AFTER_QUEUE" if stale else "NATIVE_FRESH_AFTER_QUEUE")

def fallback(cabinet):
    if os.environ.get("TRIGGER_WORKFLOW_ID") not in TRUSTED or os.environ.get("TRIGGER_EVENT")!="schedule" or os.environ.get("TRIGGER_CONCLUSION")!="success" or os.environ.get("TRIGGER_BRANCH")!="mainggg" or os.environ.get("TRIGGER_REPOSITORY")!="v88218429-netizen/zzzz":stop("OZF_TRIGGER_SCOPE")
    first=native_probe(cabinet);_,stale=native_stamp(first,cabinet,now_utc())
    if not stale:output(False,"NATIVE_FRESH");return
    root,headers=github()
    # Read every active status independently, including old queued runs.
    active=[]
    for status in sorted(ACTIVE):active+=get_runs(root,headers,status=status)
    by_id={x.get("id"):x for x in active}
    permission,reason=active_decision(list(by_id.values()),lambda i:get_jobs(root,headers,i),cabinet)
    if not permission:output(False,reason);return
    now=now_utc();recent=get_runs(root,headers,event="workflow_dispatch",created=">="+(now-AGE-dt.timedelta(minutes=5)).isoformat().replace("+00:00","Z"))
    if not cooldown(recent,cabinet,now):output(False,"RECENT_CABINET_FALLBACK");return
    second=native_probe(cabinet);allowed,reason,stamp=native_decision(first,second,cabinet,now_utc())
    if not allowed:output(False,reason);return
    own=os.environ.get("GITHUB_RUN_ID","")
    if not re.fullmatch(r"[1-9]\d{0,19}",own):stop("OZF_WITNESS")
    witness=own+"-"+cabinet
    before={r["id"] for r in recent}
    payload={"ref":"mainggg","inputs":{"resume_store":STORES[cabinet],"resume_phase":"source","resume_attempt":"0","resume_source_key":"","freshness_recovery":True,"freshness_witness":witness,"freshness_expected_observed_at":stamp}}
    req=urllib.request.Request(root+"/workflows/"+WORKFLOW+"/dispatches",headers={**headers,"Content-Type":"application/json"},data=json.dumps(payload).encode(),method="POST")
    try:
        with urllib.request.urlopen(req,timeout=30) as resp:
            if resp.status!=204:stop("OZF_DISPATCH_STATUS")
    except urllib.error.HTTPError as exc:stop("OZF_DISPATCH_HTTP_"+str(exc.code))
    except (OSError,TimeoutError):stop("OZF_DISPATCH_AMBIGUOUS_NO_RETRY")
    # No second dispatch if response lost or child invisible.
    for _ in range(12):
        child=get_runs(root,headers,event="workflow_dispatch",created=">="+(now-dt.timedelta(minutes=1)).isoformat().replace("+00:00","Z"))
        if any(r.get("id") not in before and r.get("display_title")==label(STORES[cabinet],witness) for r in child):
            output(True,"SCOPED_DISPATCH_CONFIRMED");return
        time.sleep(2)
    stop("OZF_DISPATCH_UNCONFIRMED_NO_RETRY")

def main():
    cabinet=os.environ.get("TARGET_CABINET","")
    if cabinet not in STORES:output(False,"OZF_CABINET");return
    try:
        stage=sys.argv[1]
        if stage=="fallback":fallback(cabinet)
        elif stage=="prepublish":prepublish(cabinet)
        else:stop("OZF_STAGE")
    except RuntimeError as err:
        code=str(err)
        output(False,code if re.fullmatch(r"OZF_[A-Z_0-9]+",code) else "OZF_FAIL_CLOSED")
    except Exception:output(False,"OZF_FAIL_CLOSED")

if __name__=="__main__":main()
