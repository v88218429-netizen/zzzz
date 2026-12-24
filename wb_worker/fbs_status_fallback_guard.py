"""Read-only Actions freshness guard for a fallback FBS job.

A successful native polling step is required; a skipped fallback job does not
refresh the clock. Fail closed on ambiguous API responses. No WB/Sheets data or
tokens are printed. The existing per-store Actions concurrency and GAS lease
remain the race-prevention mechanisms.
"""
from __future__ import annotations
import datetime as dt
import json
import os
import urllib.error
import urllib.request

CLIENTS={"SANYCH","AIR","HOZYAYUSHKA"}
POLL_STEP="Read current statuses and publish independently verified observations"
ACTIVE={"in_progress","queued","pending","waiting","requested"}
AGE=dt.timedelta(minutes=45)
LOOKBACK=dt.timedelta(hours=2)

def utc(value):
    if not isinstance(value,str):
        raise RuntimeError("FBS_GUARD_TIMESTAMP")
    value=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
    if value.tzinfo is None:
        raise RuntimeError("FBS_GUARD_TIMESTAMP")
    return value.astimezone(dt.timezone.utc)

def decision(runs, get_jobs, client, own_id, now):
    if client not in CLIENTS or not isinstance(runs,list):
        raise RuntimeError("FBS_GUARD_SCHEMA")
    recent=[]
    expected="FBS status "+client
    for run in runs:
        rid=int(run["id"])
        if rid==own_id or utc(run["created_at"])<now-LOOKBACK:
            continue
        if run["status"] not in ACTIVE|{"completed"}:
            raise RuntimeError("FBS_GUARD_RUN_STATUS")
        jobs=get_jobs(rid)
        if not isinstance(jobs,list):
            raise RuntimeError("FBS_GUARD_JOB_SCHEMA")
        # A previous queued run may not have exposed its jobs yet.
        if not jobs and run["status"] in ACTIVE and rid<own_id:
            return False,"OLDER_RUN_PENDING_UNSCOPED",None
        for job in jobs:
            if job["name"]!=expected:
                continue
            status=job["status"]
            if status=="in_progress" or (status in ACTIVE and rid<own_id):
                return False,"CLIENT_ALREADY_ACTIVE",None
            if status!="completed" or job.get("conclusion")!="success":
                continue
            steps=job.get("steps")
            if not isinstance(steps,list):
                raise RuntimeError("FBS_GUARD_STEP_SCHEMA")
            poll=[s for s in steps if s.get("name")==POLL_STEP]
            if len(poll)!=1 or poll[0].get("conclusion")!="success":
                continue
            # This exact worker succeeds only after authenticated native readback;
            # it fails on missing source rows or readback errors.
            completed=utc(job["completed_at"])
            if completed>now+dt.timedelta(minutes=1):
                raise RuntimeError("FBS_GUARD_FUTURE_TIMESTAMP")
            recent.append(completed)
    if recent:
        last=max(recent)
        minutes=max(0,int((now-last).total_seconds()//60))
        if now-last<=AGE:
            return False,"CLIENT_RECENT_VERIFIED",minutes
        return True,"CLIENT_STALE_VERIFIED",minutes
    return True,"NO_RECENT_VERIFIED_CLIENT",None

def main():
    client=os.environ["FBS_CLIENT"]
    own_id=int(os.environ["GITHUB_RUN_ID"])
    token=os.environ["GH_TOKEN"]
    repo=os.environ["GITHUB_REPOSITORY"]
    base=os.environ["GITHUB_API_URL"].rstrip("/")+"/repos/"+repo+"/actions"
    def get(path):
        req=urllib.request.Request(base+path,headers={"Authorization":"Bearer "+token,
             "Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"})
        try:
            with urllib.request.urlopen(req,timeout=30) as resp:
                data=json.load(resp)
        except urllib.error.HTTPError as ex:
            raise RuntimeError("FBS_GUARD_HTTP_"+str(ex.code)) from None
        except (urllib.error.URLError,OSError,TimeoutError,ValueError):
            raise RuntimeError("FBS_GUARD_NETWORK_OR_JSON") from None
        if not isinstance(data,dict):
            raise RuntimeError("FBS_GUARD_SCHEMA")
        return data
    now=dt.datetime.now(dt.timezone.utc)
    payload=get("/workflows/wb-fbs-status-only-autonomous.yml/runs?branch=mainggg&per_page=100")
    runs=payload.get("workflow_runs")
    if not isinstance(runs,list) or (int(payload.get("total_count",0))>100 and
            (not runs or min(utc(r["created_at"]) for r in runs)>=now-LOOKBACK)):
        raise RuntimeError("FBS_GUARD_RUN_PAGE_LIMIT")
    def jobs(rid):
        response=get("/runs/"+str(rid)+"/jobs?filter=latest&per_page=100")
        if int(response.get("total_count",0))>100:
            raise RuntimeError("FBS_GUARD_JOB_PAGE_LIMIT")
        return response.get("jobs")
    do_run,reason,minutes=decision(runs,jobs,client,own_id,now)
    print("FBS_FALLBACK_GUARD="+json.dumps({"client":client,"run":do_run,"reason":reason,
                                            "minutes_since_verified":minutes}),flush=True)
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="utf-8") as file:
        file.write("run="+("yes" if do_run else "no")+"\n")

if __name__=="__main__":
    main()
