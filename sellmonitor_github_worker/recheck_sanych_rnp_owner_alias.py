"""Recover a previously staged narrow alias version without editing HEAD or creating a version."""
import os, re, json, time, urllib.error
from pathlib import Path
from deploy_sanych_rnp_bridge import oauth, call
from deploy_sanych_rnp_owner_alias_v2 import verify, contents

def main():
    phase="oauth"
    try:
        token=oauth(json.loads(os.environ["CLASPRC_JSON"])); key=os.environ["WEBHOOK_SECRET"]
        config=Path(".github/workflows/sellmonitor-github-deploy.yml").read_text()
        sid=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
        stable=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",config).group(1)
        root="https://script.googleapis.com/v1/projects/"+sid
        def get(suffix=""):
            return call(root+suffix,token=token)
        phase="read_alias_config"
        label="Sanych RNP only authenticated cloud publishing"
        stable0=get("/deployments/"+stable)["deploymentConfig"]
        matches=[item for item in get("/deployments").get("deployments",[])
                 if item.get("deploymentId")!=stable and item.get("deploymentConfig",{}).get("description")==label]
        if len(matches)!=1:
            raise RuntimeError("SCOPED_ALIAS_MISSING_OR_AMBIGUOUS")
        alias=matches[0]["deploymentId"]
        path="/deployments/"+alias
        alias0=get(path)["deploymentConfig"]
        original=int(alias0["versionNumber"])
        phase="find_existing_staged_version"
        valid=[]
        for item in get("/versions?pageSize=20").get("versions",[]):
            if item.get("description")!="Private-data restricted Sanych RNP alias":
                continue
            v=int(item["versionNumber"])
            snap=contents(get("/content?versionNumber="+str(v)))
            if 'SANYCH_RNP_FINANCE' not in snap or 'RNP_BRIDGE' not in snap:
                continue
            if 'function nativeRead_' in snap['SANYCH_RNP_FINANCE']['source'] and 'let requestGroup=' in snap['SANYCH_RNP_FINANCE']['source']:
                valid.append(v)
        if not valid:
            raise RuntimeError("BOUNDED_ALIAS_VERSION_MISSING")
        target=max(valid)
        def pin(v):
            call(root+path,"PUT",token,{"deploymentConfig":{"scriptId":sid,"versionNumber":v,"manifestFileName":"appsscript","description":label}})
            for t in range(8):
                got=get(path)["deploymentConfig"]
                if int(got.get("versionNumber",0))==v and got.get("description")==label:
                    return
                time.sleep(2+t)
            raise RuntimeError("ALIAS_VERSION_POLL_EXHAUSTED")
        phase="repin_with_propagation"
        try:
            if original!=target: pin(target)
            phase="native_no_write_contract"
            url="https://script.google.com/macros/s/"+alias+"/exec"
            code=""
            for t in range(5):
                try:
                    verify(url,key);break
                except (OSError,ValueError,RuntimeError) as error:
                    code=str(error) if isinstance(error,RuntimeError) else type(error).__name__
                    time.sleep(6+t)
            else:
                raise RuntimeError("NATIVE_PROBE_"+code)
            if get("/deployments/"+stable)["deploymentConfig"]!=stable0:
                raise RuntimeError("EXISTING_STABLE_DEPLOYMENT_CHANGED")
        except Exception:
            if original!=target:
                pin(original)
                print("::notice title=Scoped alias rollback::PREVIOUS_ALIAS_VERIFIED",flush=True)
            raise
        print("::notice title=Sanych RNP::BOUNDED_NATIVE_ALIAS_READONLY_PASS",flush=True)
    except urllib.error.HTTPError as error:
        print(f"::error title=Sanych RNP:: {phase}:HTTP_{error.code}",flush=True)
        raise SystemExit(1) from None
    except Exception as error:
        detail=str(error) if isinstance(error,RuntimeError) and re.fullmatch(r"[A-Za-z0-9_:]{1,140}",str(error)) else type(error).__name__
        print(f"::error title=Sanych RNP:: {phase}:{detail}",flush=True)
        raise SystemExit(1) from None

if __name__=="__main__":
    main()
