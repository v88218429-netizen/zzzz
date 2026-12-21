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
OLD_COMMIT = "3d77995c6431ad9d2305ae85cdbec195aac64126"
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

if __name__ == "__main__":
    try:
        run()
    except Exception as error:
        print(f"SANYCH_INGRESS_RELEASE_FAILED={error}" if isinstance(error, (RuntimeError, ValueError)) else f"SANYCH_INGRESS_RELEASE_FAILED={type(error).__name__}")
        raise SystemExit(1) from None
