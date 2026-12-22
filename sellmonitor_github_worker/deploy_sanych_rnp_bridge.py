"""One dedicated Apps Script deployment. No Sheets writes are made by this release."""
import hashlib
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, date
from zoneinfo import ZoneInfo

ROOT = Path("sellmonitor_github_worker")


def call(url, method="GET", token=None, payload=None, form=None):
    data = None
    headers = {"Accept":"application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(request, timeout=30) as resp:
        return json.load(resp)


def oauth(config):
    def pick(value, *names):
        if isinstance(value, dict):
            for name in names:
                if isinstance(value.get(name), str) and value[name]:
                    return value[name]
        return ""
    tokens = config.get("tokens") or {}
    pool = list(tokens.values()) if isinstance(tokens, dict) else list(tokens)
    settings = list((config.get("oauthClients") or {}).values()) if isinstance(config.get("oauthClients"),dict) else []
    default_oauth = config.get("oauthClientSettings") or config.get("oauth2ClientSettings") or {}
    installed_oauth = ((config.get("credentials") or {}).get("installed") or {})
    for item in pool:
        refresh = pick(item,"refresh_token","refreshToken")
        source = [item, item.get("oauthClientSettings") or {}, default_oauth, installed_oauth, config, *settings]
        ids = [(pick(x,"client_id","clientId"),pick(x,"client_secret","clientSecret")) for x in source]
        for client, secret in dict.fromkeys(ids):
            if refresh and client and secret:
                try:
                    result = call("https://oauth2.googleapis.com/token", "POST", form={
                        "grant_type":"refresh_token","client_id":client,"client_secret":secret,"refresh_token":refresh,
                    })
                    if result.get("access_token"):
                        return result["access_token"]
                except (OSError, ValueError):
                    pass
        access = pick(item,"access_token","accessToken")
        if access:
            return access
    raise RuntimeError("CLASPRC_ACCESS_TOKEN_UNAVAILABLE")


def run():
    config=json.loads(os.environ["CLASPRC_JSON"])
    credential=oauth(config)
    secret=os.environ["WEBHOOK_SECRET"]
    if len(secret)<24:
        raise RuntimeError("WEBHOOK_SECRET_TOO_SHORT")
    worker=(ROOT/"SELLMONITOR_GITHUB_WORKER.gs").read_text(encoding="utf-8")
    book_matches=set(re.findall(r"sanych_wb:\{name:'Саныч',id:'([A-Za-z0-9_-]+)'\}",worker))
    if len(book_matches)!=1:
        raise RuntimeError("SANYCH_WORKBOOK_SCOPE_NOT_UNIQUE")
    book=book_matches.pop()
    compiled=(ROOT/"RNP_BRIDGE.gs").read_text(encoding="utf-8").replace(
        "__SANYCH_RNP_BOOK__",book).replace("__SANYCH_RNP_HASH__",hashlib.sha256(secret.encode()).hexdigest())
    files=[{"name":"RNP_BRIDGE","type":"SERVER_JS","source":compiled}]
    for name in ("SANYCH_RNP_TRAFFIC","SANYCH_RNP_FINANCE"):
        files.append({"name":name,"type":"SERVER_JS","source":(ROOT/(name+".gs")).read_text(encoding="utf-8")})
    manifest=json.loads((ROOT/"rnp_appsscript.json").read_text(encoding="utf-8"))
    files.append({"name":"appsscript","type":"JSON","source":json.dumps(manifest)})
    base="https://script.googleapis.com/v1/projects"
    phase="create_scoped_project"
    try:
        # Only an explicitly marked deployment run can create a dedicated project.
        if os.environ.get("ROLLOUT")!="1":
            raise RuntimeError("SANYCH_RNP_ROLLOUT_NOT_AUTHORIZED")
        project=call(base,"POST",credential,{"title":"Dot Sanych RNP Helpers v1"})
        sid=project["scriptId"]
        path=base+"/"+sid
        phase="upload_scoped_project"
        call(path+"/content","PUT",credential,{"files":files})
        phase="create_version"
        version=call(path+"/versions","POST",credential,{"description":"Reviewed scoped helper bridge"})["versionNumber"]
        phase="create_deployment"
        deploy=call(path+"/deployments","POST",credential,{"versionNumber":version,"manifestFileName":"appsscript","description":"Sanych scoped helpers v1"})
        did=deploy["deploymentId"]
        web="https://script.google.com/macros/s/"+did+"/exec"
        print(f"SANYCH_RNP_RELEASE_CREATED=app_version:{version}",flush=True)
        for action,args in [
            ("sanych_rnp_health_v1",{}),
            ("invalid_scope_test",{}),
            ("sanych_rnp_traffic_v1", {"observedAt":datetime.now(ZoneInfo("Europe/Moscow")).isoformat(),
             "probe":True, "rows":[]}),
            ("sanych_rnp_finance_v1", {"probe":True,"rows":[]}),
        ]:
            if action=="sanych_rnp_traffic_v1":
                day=datetime.now(ZoneInfo("Europe/Moscow")).date()
                serial=(day-date(1899,12,30)).days-1
                args["rows"]=[[f"{serial}|1",serial,1,*[None]*11,"FUNNEL_SKU_MISSING","UNKNOWN"]]
            if action=="sanych_rnp_finance_v1":
                args["date"]=serial
                args["rows"]=[[0,*[None]*12]]
            phase="read_only_"+action
            last="INVALID_OR_UNAVAILABLE"
            for attempt in range(5):
                try:
                    result=call(web,"POST",payload={"token":secret,"action":action,**args})
                    ok=(result.get("ok") is False and result.get("error")=="ACTION_NOT_ALLOWED") if action=="invalid_scope_test" else (result.get("ok") is True and result.get("action")==action and (not args or result.get("probe") is True and result.get("verified")==1))
                    if ok:
                        break
                    err=str(result.get("error",""))
                    if re.fullmatch(r"[A-Z_]{1,90}",err):
                        last=err
                except (OSError,ValueError):
                    pass
                if attempt<4:
                    time.sleep(8)
            else:
                print(f"SANYCH_RNP_RELEASE_BLOCK={phase}:{last}",flush=True)
                raise RuntimeError("NATIVE_READ_ONLY_CONTRACT_UNVERIFIED")
        phase="negative_auth_check"
        denied=call(web,"POST",payload={"token":"unprivileged-probe-not-a-token","action":"sanych_rnp_health_v1"})
        if denied.get("ok") is not False or denied.get("error")!="UNAUTHORIZED":
            raise RuntimeError("SANYCH_RNP_AUTH_GUARD_FAILED")
        # A Google deployment ID is a route identifier, not the read/write credential.
        print("SANYCH_RNP_AUTH_AND_READONLY=PASS",flush=True)
        print("SANYCH_RNP_RELEASE_IDENTIFIER="+did,flush=True)
    except urllib.error.HTTPError as error:
        print(f"SANYCH_RNP_DEPLOY_HTTP_ERROR={phase}:{error.code}",flush=True)
        raise SystemExit(1) from None
    except (OSError, KeyError, ValueError) as error:
        print(f"SANYCH_RNP_DEPLOY_ERROR={phase}:{type(error).__name__}",flush=True)
        raise SystemExit(1) from None

if __name__=="__main__":
    try:
        run()
    except RuntimeError as err:
        print(str(err),flush=True)
        raise SystemExit(1) from None
