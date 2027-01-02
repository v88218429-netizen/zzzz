"""Read-only Apps Script owner preflight. No deployment or worker tick."""
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = "https://script.googleapis.com/v1/"
KNOWN_TERMINAL = {"COMPLETED", "CANCELED", "FAILED", "TIMED_OUT"}
def contents_map(body):
    files = body.get("files")
    if not isinstance(files, list) or not files:
        raise ValueError("CONTENT_MISSING")
    out = {}
    for f in files:
        name, kind, src = f.get("name"), f.get("type"), f.get("source")
        if not isinstance(name, str) or not name or not isinstance(kind,str) or not isinstance(src,str):
            raise ValueError("FILE_SCHEMA")
        key = (name, kind)
        if key in out:
            raise ValueError("DUPLICATE_FILE")
        out[key] = hashlib.sha256(src.encode()).hexdigest()
    return out

def compare_contents(current, candidate):
    before, after = contents_map(current), contents_map(candidate)
    if set(before) != set(after):
        raise ValueError("PROJECT_FILE_SET_CHANGED")
    return [key for key in before if before[key] != after[key]]

def exact_deployment(body, script_id, deployment_id, expected):
    cfg = body.get("deploymentConfig") or {}
    return body.get("deploymentId") == deployment_id and cfg.get("scriptId") == script_id and cfg.get("versionNumber") == expected

def process_status(body):
    rows = body.get("processes", [])
    if not isinstance(rows, list) or body.get("nextPageToken"):
        return "UNKNOWN"
    statuses = [x.get("processStatus") for x in rows]
    return "OBSERVED_CLEAR" if all(x in KNOWN_TERMINAL for x in statuses) else "BUSY_OR_UNKNOWN"

def self_test():
    a={"files":[{"name":"Synthetic","type":"SERVER_JS","source":"a"}]}
    b={"files":[{"name":"Synthetic","type":"SERVER_JS","source":"b"}]}
    assert compare_contents(a,b)==[("Synthetic","SERVER_JS")]
    assert not compare_contents(a,a)
    try:
        compare_contents(a,{"files":b["files"]+[{"name":"Extra","type":"SERVER_JS","source":"x"}]})
    except ValueError as e:
        assert str(e)=="PROJECT_FILE_SET_CHANGED"
    else:
        raise AssertionError("file-set guard failed")
    assert exact_deployment({"deploymentId":"synthetic","deploymentConfig":{"scriptId":"test","versionNumber":695}},"test","synthetic",695)
    assert not exact_deployment({"deploymentId":"other","deploymentConfig":{"scriptId":"test","versionNumber":695}},"test","synthetic",695)
    assert not exact_deployment({"deploymentId":"synthetic","deploymentConfig":{"scriptId":"test","versionNumber":696}},"test","synthetic",695)
    assert process_status({"processes":[{"processStatus":"RUNNING"}]})=="BUSY_OR_UNKNOWN"
    assert process_status({"processes":[{"processStatus":"UNKNOWN"}]})=="BUSY_OR_UNKNOWN"
    assert process_status({"nextPageToken":"more"})=="UNKNOWN"
    assert process_status({"processes":[{"processStatus":"COMPLETED"}]})=="OBSERVED_CLEAR"
    print("OWNER_PREFLIGHT_SYNTHETIC=10_PASS")

def read_config():
    # Reuse existing owner's deployed project selector; do not duplicate any IDs.
    src=Path(".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script=re.search(r'^\s+SCRIPT_ID:\s*"([A-Za-z0-9_-]+)"\s*$',src,re.M)
    deployment=re.search(r'^\s+WEBAPP_DEPLOYMENT_ID:\s*([A-Za-z0-9_-]+)\s*(?:#.*)?$',src,re.M)
    if not script or not deployment:
        raise ValueError("OWNER_SELECTOR_MISSING")
    return script.group(1),deployment.group(1)

def read_json(url, access=None, data=None):
    headers={"Authorization":"Bearer "+access} if access else {}
    req=urllib.request.Request(url,headers=headers,data=data,method="POST" if data else "GET")
    with urllib.request.urlopen(req,timeout=25) as r:
        return json.loads(r.read())

def credential_candidates(cfg):
    token_map=cfg.get("tokens") or {}
    creds=list(token_map.values()) if isinstance(token_map,dict) else token_map
    if not isinstance(creds,list):
        raise ValueError("AUTH_CONFIG_UNKNOWN")
    def find(obj,names):
        if isinstance(obj,dict):
            for k,v in obj.items():
                if k in names and isinstance(v,str) and v: return v
            for v in obj.values():
                found=find(v,names)
                if found:return found
        if isinstance(obj,list):
            for v in obj:
                found=find(v,names)
                if found:return found
        return ""
    for c in creds:
        if not isinstance(c,dict):continue
        access=find(c,{"access_token","accessToken"})
        refresh=find(c,{"refresh_token","refreshToken"})
        client_id=find(c,{"client_id","clientId"}) or find(cfg,{"client_id","clientId"})
        client_secret=find(c,{"client_secret","clientSecret"}) or find(cfg,{"client_secret","clientSecret"})
        yield access,refresh,client_id,client_secret

def main():
    script_id,deployment_id=read_config()
    s,d=map(lambda x:urllib.parse.quote(x,safe=""),(script_id,deployment_id))
    base=ROOT+"projects/"+s
    cfg=json.loads(os.environ["CLASPRC_JSON"])
    access=None
    response=None
    for token,refresh,client_id,client_secret in credential_candidates(cfg):
        try:
            if token:
                response=read_json(base+"/deployments/"+d,token)
                access=token
                break
        except urllib.error.HTTPError as e:
            if e.code not in (401,403):raise
            if e.code==403:continue
        if refresh and client_id and client_secret:
            form=urllib.parse.urlencode({"client_id":client_id,"client_secret":client_secret,"refresh_token":refresh,"grant_type":"refresh_token"}).encode()
            try:
                token=read_json("https://oauth2.googleapis.com/token",data=form)["access_token"]
                response=read_json(base+"/deployments/"+d,token)
                access=token
                break
            except urllib.error.HTTPError as e:
                if e.code not in (400,401,403):raise
    if not access: raise ValueError("OWNER_ACCESS_UNPROVEN")
    if not exact_deployment(response,script_id,deployment_id,695):
        raise ValueError("EXACT_CURRENT_VERSION_695_UNPROVEN")
    before=read_json(base+"/content?versionNumber=695",access)
    after=read_json(base+"/content?versionNumber=696",access)
    changed=compare_contents(before,after)
    if len(changed)!=2:
        raise ValueError("EXACT_TWO_FILE_DIFF_UNPROVEN")
    print("OWNER_DEPLOYMENT_POINTER=EXPECTED;IMMUTABLE_PROJECT_SET=UNCHANGED;CANDIDATE_CHANGED_FILE_COUNT=2")
    try:
        params=urllib.parse.urlencode([("scriptId",script_id),("pageSize","50")]+[("scriptProcessFilter.statuses",status) for status in ("RUNNING","PAUSED","DELAYED","UNKNOWN","PROCESS_STATUS_UNSPECIFIED")])
        observed=read_json(ROOT+"processes:listScriptProcesses?"+params,access)
        print("OWNER_PROCESS_SNAPSHOT="+process_status(observed))
    except urllib.error.HTTPError as e:
        print("OWNER_PROCESS_SNAPSHOT=UNKNOWN_HTTP_"+str(e.code))
    # An apparently idle process snapshot is not a lock. Never authorize a
    # deployment or canary until exact reviewed digests and a lease guard are
    # independently proven. No write methods or deployment actions here.
    print("OWNER_PREFLIGHT=OPEN;EXACT_REVIEWED_DIGESTS_UNVERIFIED;LIVE_LEASE_UNVERIFIED")

if __name__=="__main__":
    self_test()
    if sys.argv[1:]==["--read-only"]:
        try: main()
        except urllib.error.HTTPError as e:
            print("OWNER_PREFLIGHT=OPEN;HTTP_"+str(e.code))
            sys.exit(1)
        except Exception as e:
            # Never emit exception text, request URLs, owner identity or raw data.
            safe_reasons={"CONTENT_MISSING","FILE_SCHEMA","DUPLICATE_FILE","PROJECT_FILE_SET_CHANGED","OWNER_SELECTOR_MISSING","AUTH_CONFIG_UNKNOWN","OWNER_ACCESS_UNPROVEN","EXACT_CURRENT_VERSION_695_UNPROVEN","EXACT_TWO_FILE_DIFF_UNPROVEN"}
            reason=str(e) if isinstance(e,ValueError) and str(e) in safe_reasons else type(e).__name__
            print("OWNER_PREFLIGHT=OPEN;"+reason)
            sys.exit(1)
    elif sys.argv[1:] != ["--self-test"]:
        sys.exit(2)
