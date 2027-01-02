"""Read-only Apps Script owner preflight. No deployment or worker tick."""
import hashlib
import json
import os
import re
import subprocess
import shutil
import tempfile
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
    assert parse_version(" - synthetic @695 - example", "synthetic")==695
    assert parse_version(" - another @695", "synthetic") is None
    assert parse_version("synthetic @695\nsynthetic @696", "synthetic") is None
    assert classify_clasp_failure("Request failed with status code 404")=="NOT_FOUND"
    assert classify_clasp_failure("Error 403: permission denied")=="PERMISSION"
    assert classify_clasp_failure("access token expired")=="AUTH"
    assert parse_version("xsynth @695", "synth") is None
    assert immutable_diff({"X":"a","Y":"b"},{"X":"c","Y":"b"})==[("X","a","c")]
    try:
        immutable_diff({"X":"a"},{"Y":"a"})
    except ValueError as e:
        assert str(e)=="PROJECT_FILE_SET_CHANGED"
    else: raise AssertionError("HEAD file-set guard failed")
    synthetic_old=OLD_ANCHOR+b"\nold\n"
    synthetic_new=NEW_ANCHOR+b"\nnew\n"
    synthetic_live=b"prefix\n"+synthetic_old+END_ANCHOR+b"\nsuffix"
    assert apply_reviewed_segment(synthetic_live,synthetic_old,synthetic_new)==b"prefix\n"+synthetic_new+END_ANCHOR+b"\nsuffix"
    try:
        apply_reviewed_segment(synthetic_live,synthetic_old+b"changed",synthetic_new)
    except StageFailure as e:
        assert str(e)=="PRIVATE_HEAD_ANCHOR;REVIEW_BASE_NOT_BYTE_IDENTICAL"
    else:raise AssertionError("anchor mismatch did not fail closed")
    print("OWNER_PREFLIGHT_SYNTHETIC=21_PASS")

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


def parse_version(text, deployment):
    versions = []
    for line in text.splitlines():
        matched = re.search(r"(?<![A-Za-z0-9_-])" + re.escape(deployment) + r"\s*@\s*(\d+)\b", line)
        if matched: versions.append(int(matched.group(1)))
    return versions[0] if len(versions)==1 else None

def classify_clasp_failure(text):
    text=text.lower()
    if re.search(r"\b404\b|not found",text): return "NOT_FOUND"
    if re.search(r"\b403\b|permission denied|forbidden|insufficient permission",text): return "PERMISSION"
    if re.search(r"\b401\b|unauthorized|invalid_grant|not logged in|token expired|authentication",text): return "AUTH"
    return "COMMAND_FAILED"

class StageFailure(Exception):
    pass

def invoke_clasp(stage,args,cwd):
    try:
        proc=subprocess.run(["clasp",*args],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=75)
    except subprocess.TimeoutExpired:
        raise StageFailure(stage+";TIMEOUT") from None
    except OSError:
        raise StageFailure(stage+";COMMAND_UNAVAILABLE") from None
    if proc.returncode:
        # Inspect only to classify; never emit authenticated command output.
        detail=(proc.stdout+proc.stderr).decode(errors="replace")
        raise StageFailure(stage+";"+classify_clasp_failure(detail))
    return proc.stdout.decode(errors="replace")

def config_dir(root,name,script_id):
    p=root/name
    p.mkdir(mode=0o700)
    (p/".clasp.json").write_text(json.dumps({"scriptId":script_id,"rootDir":"."}))
    return p

def snapshot(root):
    if not (root/"appsscript.json").is_file():
        raise StageFailure("IMMUTABLE_PULL;MANIFEST_MISSING")
    result={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file() and not p.name.startswith(".")}
    if not result:
        raise StageFailure("IMMUTABLE_PULL;CONTENT_MISSING")
    return result

def inspect_processes(script_id):
    cfg=json.loads(os.environ["CLASPRC_JSON"])
    candidates=list(credential_candidates(cfg))
    if len(candidates)!=1:
        print("OWNER_PROCESS_SNAPSHOT=UNKNOWN_PROFILE;LIVE_LEASE_UNVERIFIED")
        return
    access,refresh,client_id,client_secret=candidates[0]
    params=urllib.parse.urlencode([("scriptId",script_id),("pageSize","50")]+[("scriptProcessFilter.statuses",status) for status in ("RUNNING","PAUSED","DELAYED","UNKNOWN","PROCESS_STATUS_UNSPECIFIED")])
    url=ROOT+"processes:listScriptProcesses?"+params
    try:
        try:
            if not access:
                raise StageFailure("PROCESS_SNAPSHOT;ACCESS_UNAVAILABLE")
            observed=read_json(url,access)
        except urllib.error.HTTPError as e:
            if e.code!=401 or not (refresh and client_id and client_secret):
                raise
            form=urllib.parse.urlencode({"client_id":client_id,"client_secret":client_secret,"refresh_token":refresh,"grant_type":"refresh_token"}).encode()
            access=read_json("https://oauth2.googleapis.com/token",data=form)["access_token"]
            observed=read_json(url,access)
        print("OWNER_PROCESS_SNAPSHOT="+process_status(observed))
    except urllib.error.HTTPError as e:
        print("OWNER_PROCESS_SNAPSHOT=UNKNOWN_HTTP_"+str(e.code))
    except StageFailure:
        print("OWNER_PROCESS_SNAPSHOT=UNKNOWN_ACCESS")
    except Exception:
        print("OWNER_PROCESS_SNAPSHOT=UNKNOWN_RESPONSE")


def immutable_diff(before,after):
    if set(before)!=set(after):
        raise ValueError("PROJECT_FILE_SET_CHANGED")
    return [(k,before[k],after[k]) for k in sorted(before) if before[k]!=after[k]]


REVIEW_BASE="9adce3905d49c7b51fd218b34fd89de1924047f6"
REVIEW_HEAD="45072496c132cd39e60688c57f50017651256f31"
REVIEW_PATH="sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs"
OLD_ANCHOR=b"function sellmonitorGithubWbInnerUpsert_(ss,sh,headers,rows,storeName){"
NEW_ANCHOR=b"/* WB_INNER_SANYCH_DAY_LEGACY_SHADOW_V1"
END_ANCHOR=b"function sellmonitorGithubWbInnerWriteJournal_(ss,cfg,res,built,sourceIds,phase){"
OLD_REVIEWED_DIGEST="fc954ff7d0845d2918ecd13147799ad51fdb18b30adc3acfe6d3bf3f78500367"
NEW_REVIEWED_DIGEST="34966cb773e4099b0f9c1fda7808cdadca6544f8cda6d2c99e5c083abc60ed91"
EXPECTED_HEAD_WORKER="31889cfd2c4258baf3b0b01b171112a794abc430e9c4706514bfdff2400c9081"
EXPECTED_OTHER_FIX="5d0eef1bbda040094a60bf3f70ac2b9039e0633d95bb686fbb79c99fb11bdb81"

def digest(blob): return hashlib.sha256(blob).hexdigest()

def unique_segment(blob, start, end):
    if blob.count(start)!=1 or blob.count(end)!=1:
        raise StageFailure("CANDIDATE_ANCHOR;MISSING_OR_AMBIGUOUS")
    i,j=blob.index(start),blob.index(end)
    if j<=i: raise StageFailure("CANDIDATE_ANCHOR;BAD_ORDER")
    return i,j,blob[i:j]

def invoke_private(stage, args, cwd=None, timeout=75):
    # Never release source, credential or interpreter output in public logs.
    try:
        p=subprocess.run(args,cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    except subprocess.TimeoutExpired:
        raise StageFailure(stage+";TIMEOUT") from None
    except OSError:
        raise StageFailure(stage+";COMMAND_UNAVAILABLE") from None
    if p.returncode:
        raise StageFailure(stage+";FAILED")
    return p.stdout

def reviewed_segments():
    # Exact public reviewed commits, not the changing default branch.
    for rev in (REVIEW_BASE,REVIEW_HEAD):
        invoke_private("FETCH_REVIEWED_REF",["git","fetch","--no-tags","--depth=1","origin",rev])
    old_full=invoke_private("READ_REVIEW_BASE",["git","show",REVIEW_BASE+":"+REVIEW_PATH])
    new_full=invoke_private("READ_REVIEW_HEAD",["git","show",REVIEW_HEAD+":"+REVIEW_PATH])
    old=unique_segment(old_full,OLD_ANCHOR,END_ANCHOR)[2]
    new=unique_segment(new_full,NEW_ANCHOR,END_ANCHOR)[2]
    if digest(old)!=OLD_REVIEWED_DIGEST or digest(new)!=NEW_REVIEWED_DIGEST:
        raise StageFailure("REVIEW_SEGMENT;DIGEST_MISMATCH")
    if b".deleteRows(" in new or b"function sellmonitorGithubWbInnerSanychDayUpsertV3_" not in new:
        raise StageFailure("REVIEW_SEGMENT;SCOPE_GUARD")
    return old,new

def apply_reviewed_segment(live,old,new):
    i,j,actual=unique_segment(live,OLD_ANCHOR,END_ANCHOR)
    if actual!=old:
        raise StageFailure("PRIVATE_HEAD_ANCHOR;REVIEW_BASE_NOT_BYTE_IDENTICAL")
    combined=live[:i]+new+live[j:]
    if combined[:i]!=live[:i] or combined[i+len(new):]!=live[j:]:
        raise StageFailure("CANDIDATE_SCOPE;OTHER_WORKER_BYTES_CHANGED")
    return combined

def candidate_logic_test(root,old,new):
    # Synthetic-only fixture: real identity data is neither fetched nor printed.
    # Mock digest is deliberately controlled to exercise positive/negative gate
    # behavior; it does NOT prove the current private manifest matches.
    path=root/"test-reviewed-upsert.cjs"
    path.write_text(NODE_TEST)
    a=root/"public-old-segment.js";b=root/"public-new-segment.js"
    a.write_bytes(old);b.write_bytes(new)
    invoke_private("CANDIDATE_REGRESSION",["node",str(path),str(a),str(b)],root)

def stage_candidate(root,head,before,after):
    # Exact witnesses observed in the prior authorized comparison. If another
    # owner has changed anything, stop instead of overwriting their work.
    if len(before)!=47 or len(after)!=47 or set(before)!=set(after):
        raise StageFailure("CANDIDATE_SCOPE;EXPECTED_47_FILE_SET_MISMATCH")
    changes=immutable_diff(before,after)
    if len(changes)!=2 or set(x[2] for x in changes)!={EXPECTED_HEAD_WORKER,EXPECTED_OTHER_FIX}:
        raise StageFailure("CANDIDATE_SCOPE;HEAD_WITNESS_CHANGED")
    workers=[p for p in head.rglob("SELLMONITOR_GITHUB_WORKER.js") if p.is_file()]
    if len(workers)!=1:
        raise StageFailure("CANDIDATE_SCOPE;WORKER_MISSING_OR_AMBIGUOUS")
    worker=workers[0]; rel=str(worker.relative_to(head))
    live=worker.read_bytes()
    if digest(live)!=EXPECTED_HEAD_WORKER:
        raise StageFailure("CANDIDATE_SCOPE;WORKER_SHA_CHANGED")
    old,new=reviewed_segments()
    # Run regression on the exact reviewed pair even if the live anchor later
    # proves different, so a missing applicability is never mistaken for CI.
    candidate_logic_test(root,old,new)
    print("REVIEWED_AP_SEGMENT_SYNTHETIC=10_PASS;MANIFEST_RUNTIME_UNVERIFIED")
    combined=apply_reviewed_segment(live,old,new)
    copy=root/"candidate-local-only"
    shutil.copytree(head,copy)
    candidate_worker=copy/rel
    candidate_worker.write_bytes(combined)
    invoke_private("PRIVATE_CANDIDATE_NODE_SYNTAX",["node","--check",str(candidate_worker)],copy)
    check=snapshot(copy)
    if set(check)!=set(after) or [k for k in after if check[k]!=after[k]]!=[rel]:
        raise StageFailure("PRIVATE_CANDIDATE_SCOPE;OTHER_FILES_CHANGED")
    if EXPECTED_OTHER_FIX not in check.values():
        raise StageFailure("PRIVATE_CANDIDATE_SCOPE;OTHER_FIX_NOT_PRESERVED")
    print("PRIVATE_CANDIDATE_SCOPE=47_OF_47;CHANGED_WORKER_COUNT=1;OTHER_46_UNCHANGED;OTHER_FIX_PRESERVED;OUTSIDE_AP_SEGMENT_UNCHANGED;NODE_SYNTAX=PASS")
    print("NEW_INDEPENDENT_CANDIDATE_SHA256="+digest(combined)+";NOT_A_PRIOR_APPROVED_VERSION")
    # Candidate is scoped and checked, but remains only in this ephemeral runner.
    # Never create an Apps Script version, push source, or switch the pointer.

NODE_TEST=r'''
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const old=fs.readFileSync(process.argv[2],'utf8'),nw=fs.readFileSync(process.argv[3],'utf8');
const manifest=nw.match(/manifestHash='([0-9a-f]{64})'/)[1];
let digestGood=true;
const mock=()=>({
  sellmonitorGithubWbInnerDateKey_:v=>String(v),
  Utilities:{DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'},computeDigest:()=>Array.from(Buffer.from(digestGood?manifest:'00'.repeat(32),'hex'))},
  SMC_WB_INNER_SUMMARY_V1:{tabs:{day:'90_SM_Факт_Дни',archive:'archive'},chunk:10},
  sellmonitorGithubWbInnerEnsureSheet_:()=>({}),
  SpreadsheetApp:{flush:()=>{}},
});
const ctx=mock();vm.createContext(ctx);vm.runInContext(nw,ctx);
const headers=Array(44).fill('');headers[40]='Статус источника';headers[41]='Источник';headers[42]='Загружено';headers[43]='Ключ';
const rows=[];
for(let i=0;i<618;i++){
  const date='2026-12-'+String(21+Math.floor(i/103));
  const key='D|'+date+'|sanych_wb|'+(i+1);
  const r=Array(44).fill('');
  r[0]='ДЕНЬ';r[1]=date;r[2]=date;r[3]=1;r[4]=1;r[5]='sanych_wb';r[6]=i+1;r[40]='FACTUAL_INNER_ANALYTICS';r[41]='SELLMONITOR_INNER_MCP';r[43]=key;
  rows.push(r);
  const shadow=r.slice();shadow[40]='LEGACY_DUPLICATE_SHADOW';shadow[43]='';rows.push(shadow);
}
const audit=(r=rows,incoming=[])=>ctx.sellmonitorGithubWbInnerSanychShadowAudit_(r,headers,'UTC',incoming);
const clone=r=>r.map(x=>x.slice());
assert.equal(audit().shadowCount,618);
assert.equal(audit().keyed.length,618);
assert.throws(()=>audit(rows.concat([rows[0]])),/CANONICAL_DUPLICATE/);
assert.throws(()=>audit(rows.slice(0,-1)),/MANIFEST_MISMATCH/);
let bad=clone(rows);bad[1][41]='WRONG';assert.throws(()=>audit(bad),/MARKER_INVALID/);
assert.throws(()=>audit(rows,[rows[0],rows[0]]),/INCOMING_INVALID/);
digestGood=false;assert.throws(()=>audit(),/MANIFEST_MISMATCH/);digestGood=true;
assert(!nw.includes('.deleteRows('));
const oldCtx=mock(),newCtx=mock();vm.createContext(oldCtx);vm.createContext(newCtx);vm.runInContext(old,oldCtx);vm.runInContext(nw,newCtx);
const ss={getSpreadsheetTimeZone:()=> 'UTC'},sh={getLastRow:()=>1,getName:()=> 'other'};
assert.deepEqual(JSON.parse(JSON.stringify(oldCtx.sellmonitorGithubWbInnerUpsert_(ss,sh,headers,[],'Other'))),JSON.parse(JSON.stringify(newCtx.sellmonitorGithubWbInnerUpsert_(ss,sh,headers,[],'Other'))));
newCtx.sellmonitorGithubWbInnerSanychDayUpsertV3_=()=> 'AP_ONLY';
assert.equal(newCtx.sellmonitorGithubWbInnerUpsert_(ss,{getName:()=> '90_SM_Факт_Дни'},headers,[],'Саныч'),'AP_ONLY');
'''

def main():
    script_id,deployment_id=read_config()
    # Read established owner deployment, immutable source, and current editable
    # base. No assumption of an immutable candidate version; no mutation.
    with tempfile.TemporaryDirectory(prefix="sanych-owner-preflight-") as tmp:
        root=Path(tmp)
        owner=config_dir(root,"owner",script_id)
        output=invoke_clasp("LIST_DEPLOYMENTS",["list-deployments"],owner)
        version=parse_version(output,deployment_id)
        if version is None:
            raise StageFailure("LIST_DEPLOYMENTS;EXACT_STABLE_POINTER_UNPROVEN")
        print("OWNER_DEPLOYMENT_POINTER_VERSION="+str(version))
        if version!=695:
            raise StageFailure("LIST_DEPLOYMENTS;EXPECTED_695_MISMATCH")
        current=config_dir(root,"current695",script_id)
        head=config_dir(root,"editable-head",script_id)
        invoke_clasp("PULL_V695",["pull","--versionNumber","695"],current)
        print("OWNER_IMMUTABLE_V695=READ")
        invoke_clasp("PULL_HEAD",["pull"],head)
        print("OWNER_EDITABLE_HEAD=READ")
        before,after=snapshot(current),snapshot(head)
        print("OWNER_IMMUTABLE_FILE_COUNT="+str(len(before))+";OWNER_HEAD_FILE_COUNT="+str(len(after)))
        if set(before)!=set(after):
            raise StageFailure("COMPARE_HEAD;FILE_SET_CHANGED")
        changed=immutable_diff(before,after)
        print("OWNER_HEAD_CHANGED_FILE_COUNT="+str(len(changed)))
        # Do not print file paths or contents: equality is reviewed from hashes.
        for key,old,new in changed:
            key_hash=hashlib.sha256(key.encode()).hexdigest()
            print("OWNER_HEAD_DIFF_FILE_KEY_SHA256="+key_hash+";IMMUTABLE_SHA256="+old+";HEAD_SHA256="+new)
        if parse_version(invoke_clasp("RECHECK_DEPLOYMENTS",["list-deployments"],owner),deployment_id)!=version:
            raise StageFailure("RECHECK_DEPLOYMENTS;POINTER_CHANGED")
        print("OWNER_IMMUTABLE_PROJECT_SET=UNCHANGED;STABLE_POINTER=UNCHANGED")
        # Immutable version capacity is just observation, not a request to create.
        try:
            versions=invoke_clasp("LIST_VERSIONS",["list-versions"],owner)
            numbers=[int(x) for x in re.findall(r"(?m)^\s*(\d+)\s+-",versions)]
            if numbers:
                print("OWNER_VERSION_COUNT="+str(len(set(numbers)))+";LATEST_VERSION="+str(max(numbers)))
            else:
                print("OWNER_VERSION_CAPACITY=UNKNOWN")
        except StageFailure:
            print("OWNER_VERSION_CAPACITY=UNKNOWN")
        stage_candidate(root,head,before,after)
    print("OWNER_PREFLIGHT=OPEN;LIVE_LEASE_UNVERIFIED_PRIOR_PROCESS_HTTP403;NO_VERSION_CREATED")

if __name__=="__main__":
    self_test()
    if sys.argv[1:]==["--read-only"]:
        try: main()
        except StageFailure as e:
            # StageFailure strings above are fixed codes, never raw command data.
            print("OWNER_PREFLIGHT=OPEN;"+str(e))
            sys.exit(1)
        except Exception as e:
            print("OWNER_PREFLIGHT=OPEN;"+type(e).__name__)
            sys.exit(1)
    elif sys.argv[1:] != ["--self-test"]:
        sys.exit(2)
