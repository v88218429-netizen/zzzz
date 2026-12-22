"""Publish a separately versioned narrow alias on the existing owner-authorized project."""
import hashlib
import json
import os
from pathlib import Path
import re
import time
import urllib.error
from datetime import datetime, date
from zoneinfo import ZoneInfo
from deploy_sanych_rnp_bridge import oauth, call

ROOT=Path("sellmonitor_github_worker")


def contents(payload):
    files=payload["files"]
    result={f["name"]:{"name":f["name"],"type":f["type"],"source":f["source"]} for f in files}
    if len(result)!=len(files) or "appsscript" not in result:
        raise RuntimeError("HEAD_SOURCE_SCHEMA")
    return result


def prepared(before,key):
    out={n:dict(f) for n,f in before.items()}
    counters={"doPost":0,"doGet":0}
    regular=re.compile(r"(?m)^(\s*function\s+)(doPost|doGet)(?=\s*\()")
    for f in out.values():
        if f["type"]!="SERVER_JS": continue
        def name(m):
            counters[m[2]]+=1
            return m[1]+"sanychTransientUnused_"+m[2]+str(counters[m[2]])
        f["source"]=regular.sub(name,f["source"])
    if counters["doPost"]!=1:
        raise RuntimeError("OWNER_WEB_DISPATCH_NOT_UNIQUE")
    for name in ("RNP_BRIDGE","SANYCH_RNP_TRAFFIC","SANYCH_RNP_FINANCE"):
        if name in out:
            raise RuntimeError("OWNER_PROJECT_FILE_COLLISION")
        script=(ROOT/(name+".gs")).read_text(encoding="utf-8")
        if name=="RNP_BRIDGE":
            script=script.replace("__SANYCH_RNP_HASH__",hashlib.sha256(key.encode()).hexdigest())
            script,n=re.subn(r"(?m)^const SMC_WB_INNER_SUMMARY_V1[^\n]*\n","",script)
            if n!=1:
                raise RuntimeError("READ_ONLY_BRIDGE_INVALID")
        out[name]={"name":name,"type":"SERVER_JS","source":script}
    return out


def verify(web,key):
    result=call(web,"POST",payload={"token":"unprivileged-probe-not-a-token","action":"sanych_rnp_health_v1"})
    if result.get("ok") is not False or result.get("error")!="UNAUTHORIZED":
        raise RuntimeError("AUTH_GUARD")
    result=call(web,"POST",payload={"token":key,"action":"invalid_scope_test"})
    if result.get("ok") is not False or result.get("error")!="ACTION_NOT_ALLOWED":
        raise RuntimeError("ACTION_SCOPE_GUARD")
    day=datetime.now(ZoneInfo("Europe/Moscow"))
    serial=(day.date()-date(1899,12,30)).days-1
    for action, args in [
        ("sanych_rnp_health_v1",{}),
        ("sanych_rnp_traffic_v1",{"probe":True,"observedAt":day.isoformat(),
                                "rows":[[f"{serial}|1",serial,1,*[None]*11,"FUNNEL_SKU_MISSING","UNKNOWN"]]}),
        ("sanych_rnp_finance_v1",{"probe":True,"date":serial,"rows":[[0,*[None]*12]]}),
    ]:
        answer=call(web,"POST",payload={"token":key,"action":action,**args})
        if answer.get("ok") is not True or answer.get("action")!=action or (args and (answer.get("probe") is not True or answer.get("verified")!=1)):
            reason=str(answer.get("error","AUTHENTICATED_READ_ONLY_PROBE_FAILED"))
            if not re.fullmatch(r"[A-Z_]{1,90}",reason): reason="UNKNOWN"
            raise RuntimeError(action+":"+reason)


def main():
    phase="oauth"
    try:
        token=oauth(json.loads(os.environ["CLASPRC_JSON"]))
        key=os.environ["WEBHOOK_SECRET"]
        if len(key)<24:
            raise RuntimeError("WEBHOOK_NOT_USABLE")
        conf=Path(".github/workflows/sellmonitor-github-deploy.yml").read_text(encoding="utf-8")
        sid=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',conf).group(1)
        stable=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",conf).group(1)
        root="https://script.googleapis.com/v1/projects/"+sid
        def get(suffix=""):
            return call(root+suffix,token=token)
        def put(files):
            call(root+"/content","PUT",token,{"files":list(files.values())})
        phase="read_owner_api"
        baseline=contents(get("/content"))
        stable_cfg=get("/deployments/"+stable)["deploymentConfig"]
        label="Sanych RNP only authenticated cloud publishing"
        match=[d for d in get("/deployments").get("deployments",[]) if d.get("deploymentId")!=stable
               and (d.get("deploymentConfig") or {}).get("description")==label]
        if len(match)!=1:
            raise RuntimeError("VERIFIED_ALIAS_NOT_UNIQUE")
        alias=match[0]["deploymentId"]
        initial_alias=match[0]["deploymentConfig"]
        def repin(ver):
            call(root+"/deployments/"+alias,"PUT",token,{"deploymentConfig":{
                "versionNumber":ver,"manifestFileName":"appsscript","description":label}})
            actual=get("/deployments/"+alias)["deploymentConfig"]
            if actual.get("versionNumber")!=ver or actual.get("description")!=label:
                raise RuntimeError("ALIAS_VERSION_READBACK")

        phase="verify_rollback_fence"
        desired=prepared(baseline,key)
        if contents(get("/content"))!=baseline or get("/deployments/"+stable)["deploymentConfig"]!=stable_cfg:
            raise RuntimeError("LIVE_OWNER_PROJECT_CHANGED")
        installed=False
        try:
            phase="upload_scoped_alias_source"
            installed=True
            put(desired)
            if contents(get("/content"))!=desired:
                raise RuntimeError("SCOPED_SOURCE_READBACK")
            phase="create_scoped_alias_version"
            ver=call(root+"/versions","POST",token,{"description":"Private-data restricted Sanych RNP alias"})["versionNumber"]
            if contents(get("/content?versionNumber="+str(ver)))!=desired:
                raise RuntimeError("IMMUTABLE_ALIAS_READBACK")

        finally:
            if installed:
                prior_phase=phase
                phase="restore_original_head"
                live=contents(get("/content"))
                if live!=baseline:
                    if live!=desired:
                        raise RuntimeError("HEAD_CHANGED_WHILE_PREPARING_ALIAS")
                    put(baseline)
                    if contents(get("/content"))!=baseline:
                        raise RuntimeError("HEAD_RESTORE_MISMATCH")
                if get("/deployments/"+stable)["deploymentConfig"]!=stable_cfg:
                    raise RuntimeError("STABLE_DEPLOYMENT_CHANGED")
                print("::notice title=Scoped alias restore::OWNER_HEAD_AND_EXISTING_DEPLOYMENT_UNCHANGED",flush=True)
                phase=prior_phase
        phase="repin_existing_scoped_alias_only"
        try:
            repin(ver)
        except Exception:
            got=get("/deployments/"+alias)["deploymentConfig"]
            if got!=initial_alias:
                repin(initial_alias["versionNumber"])
            raise
        phase="read_only_native_probes"
        web="https://script.google.com/macros/s/"+alias+"/exec"
        code=""
        for t in range(5):
            try:
                verify(web,key)
                print("::notice title=Scoped Sanych release::SANYCH_RNP_ALIAS_READONLY_PASS",flush=True)
                # Opaque deployment route identifier is not the authorizing secret.
                print("::notice title=Scoped Sanych route::VERSION_"+str(ver),flush=True)
                return
            except urllib.error.HTTPError as error:
                code="HTTP_"+str(error.code)
            except RuntimeError as error:
                code=str(error)
            except (OSError,ValueError):
                code="NO_AUTHENTICATED_JSON"
            if t<4:time.sleep(8)
        phase="restore_previously_verified_alias"
        repin(initial_alias["versionNumber"])
        raise RuntimeError("NATIVE_PROBE_"+code)
    except urllib.error.HTTPError as error:
        print(f"::error title=Scoped Sanych release::{phase}:HTTP_{error.code}",flush=True)
        raise SystemExit(1) from None
    except Exception as error:
        detail=str(error) if isinstance(error,RuntimeError) and re.fullmatch(r"[A-Za-z0-9_:]{1,140}",str(error)) else type(error).__name__
        print(f"::error title=Scoped Sanych release::{phase}:{detail}",flush=True)
        raise SystemExit(1) from None

if __name__=="__main__":
    main()
