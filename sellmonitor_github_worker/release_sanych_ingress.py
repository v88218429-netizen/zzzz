"""Surgical release for the Sanych Sellmonitor ingestion fix; no sheet writes."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.request

WORKER = "sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs"
OLD_COMMIT = "3c6445c28fa146e17329bc262c573e10605b8d4c"
FUNCTION = re.compile(rb"(?m)^function sellmonitorGithubMaybeSyncInnerFinance_\([\s\S]*?(?=^function )")
ROOT = Path.cwd()

def invoke(args, cwd=ROOT, timeout=130):
    result = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        # Never print raw output from an authenticated Apps Script client.
        raise RuntimeError(f"{args[0]} {args[1]} exited {result.returncode}")
    return result.stdout

def source_function(blob):
    matches = FUNCTION.findall(blob)
    if len(matches) != 1:
        raise ValueError("unexpected number of target functions")
    return matches[0]

def snapshot(root):
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file() and not p.name.startswith(".")}

def worker_path(root):
    candidates = [p for p in root.rglob("SELLMONITOR_GITHUB_WORKER.*") if p.suffix in {".gs", ".js"}]
    if len(candidates) != 1:
        raise RuntimeError("live worker file is missing or ambiguous")
    return candidates[0]

def get_version(deployment, cwd):
    lines = invoke(["clasp", "list-deployments"], cwd).decode().splitlines()
    matches = [m for l in lines if (m := re.search(re.escape(deployment) + r"\s*@\s*(\d+)", l))]
    if len(matches) != 1:
        raise RuntimeError("stable version is not uniquely identified")
    return int(matches[0].group(1))

def check_bridge(deployment, secret):
    url = f"https://script.google.com/macros/s/{deployment}/exec"
    body = json.dumps({"token": secret, "action": "bridge_ping"}).encode()
    for attempt in range(6):
        try:
            request = urllib.request.Request(url, body, {"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(request, timeout=15) as result:
                data = json.loads(result.read())
            if data.get("ok") is True and data.get("action") == "bridge_ping":
                return
        except (OSError, ValueError):
            pass
        if attempt < 5:
            time.sleep(8)
    raise RuntimeError("existing authenticated bridge failed health check")

def run():
    old = source_function(invoke(["git", "show", f"{OLD_COMMIT}:{WORKER}"]))
    new = source_function((ROOT / WORKER).read_bytes())
    if old == new or b"cfg.storeId === 'sanych_wb'" not in new:
        raise RuntimeError("scoped source patch is missing")
    # Use the same approved deployment identifiers as the existing worker job.
    config = (ROOT / ".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script = re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$', config).group(1)
    deployment = re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)", config).group(1)
    secret = os.environ["WEBHOOK_SECRET"]
    if not secret:
        raise RuntimeError("bridge credential is missing")

    with tempfile.TemporaryDirectory(prefix="sanych-release-") as temp:
        temp = Path(temp)
        def new_pull(name, version=None):
            path = temp / name
            path.mkdir()
            (path / ".clasp.json").write_text(json.dumps({"scriptId": script, "rootDir": "."}))
            invoke(["clasp", "pull"] + ([] if version is None else ["--versionNumber", str(version)]), path)
            if not (path / "appsscript.json").is_file():
                raise RuntimeError("live manifest missing")
            return path

        live = new_pull("head")
        prior_version = get_version(deployment, live)
        pinned = new_pull("prior_version", prior_version)
        before = snapshot(live)
        stable_content = snapshot(pinned)
        diverged = before != stable_content
        print(f"SANYCH_INGRESS_STABLE_UNCHANGED={prior_version};head_has_other_changes:{str(diverged).lower()}", flush=True)
        backup = temp / "backup"
        shutil.copytree(live, backup)
        worker = worker_path(live)
        current = worker.read_bytes()
        if source_function(current) == new:
            check_bridge(deployment, secret)
            print(f"SANYCH_INGRESS_ALREADY_LIVE={prior_version}")
            return
        if source_function(current) != old:
            raise RuntimeError("live target function differs from its reviewed baseline")
        updated = FUNCTION.sub(lambda _: new, current, count=1)
        if FUNCTION.sub(b"[target]", current) != FUNCTION.sub(b"[target]", updated):
            raise RuntimeError("unrelated worker bytes changed")
        worker.write_bytes(updated)
        after = snapshot(live)
        expected = str(worker.relative_to(live))
        if {p for p in before.keys() | after.keys() if before.get(p) != after.get(p)} != {expected}:
            raise RuntimeError("release changes more than the worker file")
        syntax = temp / "worker.js"
        syntax.write_bytes(updated)
        invoke(["node", "--check", str(syntax)])
        check_bridge(deployment, secret)
        versions = invoke(["clasp", "list-versions"], live).decode()
        version_count = len(re.findall(r"(?m)^\s*\d+\s+-", versions))
        if not version_count or version_count >= 199:
            raise RuntimeError("cannot prove spare Apps Script version capacity")
        print(f"SANYCH_INGRESS_PRECHECK=ok;stable_version:{prior_version};versions:{version_count};changed_files:1;changed_functions:1", flush=True)
        if os.environ.get("ROLLOUT") != "true":
            return

        # Time-driven triggers use HEAD. Keep the stable web deployment at its
        # exact old version, including any divergence from this trigger source.
        if snapshot(new_pull("before_push")) != before or get_version(deployment, live) != prior_version:
            raise RuntimeError("live state changed while preparing the patch")
        if diverged:
            description = "Sanych trigger pre-release rollback"
            created = invoke(["clasp", "create-version", description], backup).decode()
            numbers = re.findall(r"(?im)(?:created\s+version|version)\s+([0-9]+)", created)
            if not numbers:
                # Match title against version listing without relying on stdout localization.
                raw = invoke(["clasp", "list-versions"], backup).decode()
                numbers = re.findall(r"(?m)^\s*(\d+)\s+-\s+" + re.escape(description) + r"\s*$", raw)
            if not numbers:
                raise RuntimeError("created HEAD backup version could not be identified")
            rollback_version = max(map(int, numbers))
            if snapshot(new_pull("head_backup_version", rollback_version)) != before:
                raise RuntimeError("immutable HEAD backup differs from live source")
        else:
            rollback_version = prior_version
        print(f"SANYCH_INGRESS_HEAD_BACKUP={rollback_version}", flush=True)
        if snapshot(new_pull("after_backup")) != before or get_version(deployment, live) != prior_version:
            raise RuntimeError("live state changed after the verified snapshot")
        try:
            invoke(["clasp", "push", "-f"], live)
            if snapshot(new_pull("after_push")) != after:
                raise RuntimeError("uploaded HEAD differs from the checked patch")
            current_version = get_version(deployment, live)
            if current_version != prior_version or snapshot(new_pull("stable_after_push", current_version)) != stable_content:
                raise RuntimeError("stable web deployment changed")
            check_bridge(deployment, secret)
        except Exception:
            rollback_ok = True
            try:
                invoke(["clasp", "push", "-f"], backup)
                if snapshot(new_pull("after_rollback")) != before or get_version(deployment, backup) != prior_version:
                    rollback_ok = False
                check_bridge(deployment, secret)
            except Exception:
                rollback_ok = False
            print(f"SANYCH_INGRESS_ROLLBACK={'verified' if rollback_ok else 'requires_operator'}", flush=True)
            raise
        print(f"SANYCH_INGRESS_HEAD_ACTIVE=yes;rollback:{rollback_version};stable:{prior_version};scope:sanych_wb")

def probe_process_scope():
    from urllib.error import HTTPError
    from urllib.parse import urlencode
    import datetime
    config = (ROOT / ".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script = re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$', config).group(1)
    credentials = json.loads((Path.home()/".clasprc.json").read_text())
    def find(obj, names):
        if isinstance(obj, dict):
            for k, v in obj.items():
                kn = k.lower().replace("_", "")
                if kn in names and isinstance(v, str) and v:
                    return v
                z = find(v,names)
                if z:
                    return z
        elif isinstance(obj, list):
            for v in obj:
                z = find(v,names)
                if z:
                    return z
        return ""
    def fetch(token):
        if not token:
            return None
        now = datetime.datetime.now(datetime.timezone.utc)
        params = dict(scriptId=script, pageSize=20)
        params["scriptProcessFilter.functionName"] = "sellmonitorGithubInnerFinanceTickSanych"
        params["scriptProcessFilter.startTime"] = (now-datetime.timedelta(minutes=35)).isoformat().replace("+00:00","Z")
        request = urllib.request.Request("https://script.googleapis.com/v1/processes:listScriptProcesses?"+urlencode(params),
                                         headers={"Authorization":"Bearer "+token})
        try:
            with urllib.request.urlopen(request,timeout=15) as response:
                return json.loads(response.read())
        except HTTPError as e:
            return e.code
    found = False
    tokens = credentials.get("tokens") or {}
    profiles = list(tokens.values()) if isinstance(tokens,dict) and tokens else [credentials]
    for cred in profiles:
        if not isinstance(cred,dict):
            continue
        token = find(cred,{"accesstoken"})
        result = fetch(token)
        if result is None or result==401:
            refresh = find(cred,{"refreshtoken"})
            client_id = find(cred,{"clientid"}) or find(credentials,{"clientid"})
            client_secret = find(cred,{"clientsecret"}) or find(credentials,{"clientsecret"})
            if refresh and client_id and client_secret:
                form = urlencode(dict(client_id=client_id, client_secret=client_secret,refresh_token=refresh,grant_type="refresh_token")).encode()
                try:
                    with urllib.request.urlopen("https://oauth2.googleapis.com/token",form,timeout=20) as response:
                        result = fetch(json.loads(response.read())["access_token"])
                except HTTPError as e:
                    result = e.code
        if isinstance(result,dict):
            answer = [{k: p.get(k) for k in ("processType","processStatus","startTime","duration")} for p in (result.get("processes") or [])]
            print("SANYCH_TRIGGER_PROCESSES="+json.dumps(answer),flush=True)
            found=True
            break
        if isinstance(result,int):
            print("SANYCH_TRIGGER_PROCESS_STATUS="+str(result),flush=True)
    if not found:
        print("SANYCH_TRIGGER_PROCESS_READ_NOT_AUTHORIZED",flush=True)

def manual_tick_after_writer_fence():
    """Request exactly one new Sanych ingestion tick; never read this as cron proof."""
    from urllib.parse import urlencode
    host = os.environ.get("GITHUB_REPOSITORY")
    auth = os.environ["GITHUB_ACTIONS_READ_TOKEN"]
    if not host or not auth:
        raise RuntimeError("publisher writer fence credentials unavailable")
    url = f"https://api.github.com/repos/{host}/actions/workflows/wb-sellmonitor-finance-publish.yml/runs"
    active = {"queued", "in_progress", "pending", "requested", "waiting"}
    statuses = ("in_progress", "queued", "waiting", "pending", "requested")
    since = time.monotonic()
    def writer_fence():
        for state in statuses:
            endpoint = url + "?" + urlencode(dict(status=state, per_page=20))
            request = urllib.request.Request(endpoint,headers={
                "Authorization": "Bearer " + auth,
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            })
            with urllib.request.urlopen(request,timeout=18) as response:
                payload=json.loads(response.read())
            if not isinstance(payload.get("workflow_runs"),list):
                raise RuntimeError("publisher writer state is unavailable")
            if any(w.get("status") in active for w in payload["workflow_runs"]):
                return False
        return True
    while not writer_fence():
        if time.monotonic()-since>1500:
            raise RuntimeError("publisher remains active; manual ingestion was not invoked")
        print("SANYCH_MANUAL_INGRESS_WAITING_FOR_PUBLISHER=yes",flush=True)
        time.sleep(45)
    config = (ROOT / ".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script = re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$', config).group(1)
    with tempfile.TemporaryDirectory(prefix="sanych-manual-tick-") as temp:
        tmp=Path(temp)
        (tmp/".clasp.json").write_text(json.dumps({"scriptId":script,"rootDir":"."}))
        # Fence immediately before the single idempotent invocation.
        # The worker keeps the same cabinet-specific lease as the installed cron.
        if not writer_fence():
            raise RuntimeError("publisher restarted; manual ingestion was not invoked")
        deployment = re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)", config).group(1)
        secret = os.environ.get("WEBHOOK_SECRET", "")
        mode = "stable_authenticated_bridge"  # DEV credential scope was verified insufficient
        def stable_tick():
            if not secret:
                raise RuntimeError("authorized scoped fallback credential unavailable")
            url = f"https://script.google.com/macros/s/{deployment}/exec"
            body = json.dumps({"token":secret,"action":"inner_finance_tick","store_id":"sanych_wb"}).encode()
            request=urllib.request.Request(url,body,{"Content-Type":"application/json"},method="POST")
            with urllib.request.urlopen(request,timeout=360) as response:
                payload=json.loads(response.read())
            if payload.get("action")!="inner_finance_tick":
                raise RuntimeError("fallback response did not identify expected action")
            return payload.get("tick") or {}
        def dev_tick():
            result=subprocess.run(["clasp","--json","run-function","sellmonitorGithubInnerFinanceTick",
                "--params",'["sanych_wb"]'],cwd=tmp,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=360)
            try:
                doc=json.loads(result.stdout)
            except (ValueError,TypeError):
                combined=(result.stdout+result.stderr).decode(errors="replace").lower()
                allowed_refusals={
                    "permission_denied": ["permission_denied","permission denied","permission to call","insufficient authentication scopes","http 403"],
                    "execution_api_not_available": ["requested entity was not found","api executable","http 404"],
                    "oauth_not_available": ["invalid_grant","invalid grant","unauthorized","http 401"],
                }
                known=next((k for k, patterns in allowed_refusals.items() if any(p in combined for p in patterns)),"")
                if known:
                    return None,known
                raise RuntimeError("DEV tick outcome unknown; do not invoke a fallback")
            if isinstance(doc.get("error"),dict):
                status=doc["error"].get("code")
                if status in (5,7,16,401,403,404):
                    return None,"api_rejected_"+str(status)
                raise RuntimeError("DEV tick returned an operational error; no duplicate")
            if result.returncode or not isinstance(doc.get("response"),dict):
                raise RuntimeError("DEV result not proven; no duplicate")
            return doc["response"],None
        used_dates=set()
        for attempt in range(6):
            if attempt:
                time.sleep(65)
            if not writer_fence():
                raise RuntimeError("publisher restarted; remaining ingestion not invoked")
            if mode=="dev_head":
                record,denial=dev_tick()
                if denial:
                    print("SANYCH_DEV_SOURCE_AUTH="+denial,flush=True)
                    if used_dates or not writer_fence():
                        return
                    mode="stable_authenticated_bridge"
                    record=stable_tick()
            else:
                record=stable_tick()
            if isinstance(record,dict) and record.get("skipped") is True and record.get("reason")=="shared_gateway_lock_busy":
                print("SANYCH_SOURCE_BACKFILL_SKIPPED=shared_gateway_lock_busy",flush=True)
                return
            if not isinstance(record,dict) or record.get("store_id")!="sanych_wb":
                raise RuntimeError("manual result did not prove the Sanych cabinet")
            out = {k: record.get(k) for k in ("ok","attempted","deferred","skipped","partial","source_rows","finance_rows")}
            for name in ("date","next_date","latest_complete_date","coverage_window_start","coverage_window_end"):
                value=record.get(name)
                out[name] = value if isinstance(value,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}",value) else None
            value=record.get("next_retry_at")
            out["next_retry_at"]=value if isinstance(value,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T[0-9:.]+Z",value) else None
            value=record.get("reason")
            out["reason"]=value if isinstance(value,str) and re.fullmatch(r"[a-z_]{0,80}",value) else None
            out["lane"]=mode
            print("SANYCH_SOURCE_BACKFILL_RESULT="+json.dumps(out,sort_keys=True),flush=True)
            if record.get("ok") is not True:
                raise RuntimeError("Sanych tick returned an operational error")
            if (record.get("attempted") is not True or record.get("partial") is True
                or record.get("deferred") is True or not out["date"] or out["date"] in used_dates
                or type(record.get("finance_rows")) is not int or record["finance_rows"]<50):
                return
            used_dates.add(out["date"])
            if out["date"]=="2026-12-20":
                return

if __name__ == "__main__":
    try:
        if os.environ.get("MANUAL_TICK") == "true":
            if os.environ.get("ROLLOUT") == "true":
                raise RuntimeError("manual tick only allowed from the isolated runner branch")
            run()
            manual_tick_after_writer_fence()
        else:
            if os.environ.get("ROLLOUT") != "true":
                probe_process_scope()
            run()
    except Exception as error:
        print(f"SANYCH_INGRESS_RELEASE_FAILED={error}" if isinstance(error, (RuntimeError, ValueError)) else f"SANYCH_INGRESS_RELEASE_FAILED={type(error).__name__}")
        raise SystemExit(1) from None
