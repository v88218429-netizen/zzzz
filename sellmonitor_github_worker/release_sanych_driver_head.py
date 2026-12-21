"""HEAD-only rollout of the Sanych visual RNP follow-up; stable web is immutable."""
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
from urllib.request import Request, urlopen
from urllib.parse import urlencode

from release_sanych_ingress import invoke, get_version, snapshot, worker_path, source_function, check_bridge
from patch_sanych_driver import patch_driver

ROOT=Path.cwd()
def no_writer():
    repo=os.environ.get("GITHUB_REPOSITORY")
    token=os.environ.get("GITHUB_ACTIONS_READ_TOKEN")
    if repo!="v88218429-netizen/zzzz" or not token:
        raise RuntimeError("GitHub writer fence cannot be verified")
    states={"queued","in_progress","waiting","pending","requested"}
    url=f"https://api.github.com/repos/{repo}/actions/workflows/wb-sellmonitor-finance-publish.yml/runs"
    for query in sorted(states):
        req=Request(url+"?"+urlencode({"status":query,"per_page":20}),headers={
          "Authorization":"Bearer "+token,
          "Accept":"application/vnd.github+json",
          "X-GitHub-Api-Version":"2022-11-28",
        })
        with urlopen(req,timeout=18) as res:
            data=json.loads(res.read())
        runs=data.get("workflow_runs")
        if not isinstance(runs,list):
            raise RuntimeError("publisher run status unavailable")
        if any(run.get("status") in states for run in runs):
            return False
    return True

def wait_for_writer():
    start=time.monotonic()
    while not no_writer():
        if time.monotonic()-start>=1440:
            raise RuntimeError("a publisher remains active; release did not write")
        print("SANYCH_DRIVER_RELEASE_FENCE=waiting_for_publishers",flush=True)
        time.sleep(40)

def make_version(cwd,label):
    raw=invoke(["clasp","create-version",label],cwd).decode()
    nums=re.findall(r"(?im)(?:created\s+version|version)\s+([0-9]+)",raw)
    if not nums:
        raw=invoke(["clasp","list-versions"],cwd).decode()
        nums=re.findall(r"(?m)^\s*(\d+)\s+-\s+"+re.escape(label)+r"\s*$",raw)
    if not nums:
        raise RuntimeError("new immutable version not identified")
    return max(map(int,nums))

def run():
    config=(ROOT/".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    deployment=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",config).group(1)
    secret=os.environ["WEBHOOK_SECRET"]
    if not secret:raise RuntimeError("authorized bridge secret is missing")
    wait_for_writer()
    with tempfile.TemporaryDirectory(prefix="sanych-rnp-trigger-") as temp:
        t=Path(temp)
        def pull(label,v=None):
            p=t/label
            p.mkdir()
            (p/".clasp.json").write_text(json.dumps({"scriptId":script,"rootDir":"."}))
            invoke(["clasp","pull"]+([] if v is None else ["--versionNumber",str(v)]),p)
            if not (p/"appsscript.json").is_file():raise RuntimeError("project manifest missing")
            return p
        live=pull("head_before")
        prior=get_version(deployment,live)
        pinned=pull("stable_before",prior)
        pinned_files=snapshot(pinned)
        before=snapshot(live)
        old=worker_path(live).read_bytes()
        new=patch_driver(old.decode(),script).encode()
        check_bridge(deployment,secret)
        if old==new:
            print(f"SANYCH_DRIVER_HEAD_ALREADY_ACTIVE=yes;stable:{prior}")
            return
        syntax=t/"worker.js"
        syntax.write_bytes(new)
        invoke(["node","--check",str(syntax)])
        staged=t/"head_ready"
        shutil.copytree(live,staged)
        worker_path(staged).write_bytes(new)
        plan=snapshot(staged)
        diff={p for p in set(before)|set(plan) if before.get(p)!=plan.get(p)}
        if diff!={str(worker_path(staged).relative_to(staged))}:
            raise RuntimeError("release changes more than the reviewed worker source")
        if (staged/"appsscript.json").read_bytes()!=(live/"appsscript.json").read_bytes():
            raise RuntimeError("manifest or library would change")
        if source_function(old)!=source_function(new):
            raise RuntimeError("the independently verified Sanych replay function would change")
        count=len(re.findall(r"(?m)^\s*\d+\s+-",invoke(["clasp","list-versions"],live).decode()))
        if not 0<count<199:raise RuntimeError("no spare Apps Script version capacity")
        if not no_writer() or snapshot(pull("head_recheck"))!=before or get_version(deployment,live)!=prior:
            raise RuntimeError("live writer or code changed before backing up")
        backup=make_version(live,"Sanych finance clock self-check pre-release trigger snapshot")
        if snapshot(pull("head_backup_version",backup))!=before:
            raise RuntimeError("trigger HEAD backup could not be verified")
        if not no_writer() or snapshot(pull("head_after_backup"))!=before or get_version(deployment,live)!=prior:
            raise RuntimeError("state changed after backup; patch was not written")
        try:
            invoke(["clasp","push","-f"],staged)
            if snapshot(pull("verified_head"))!=plan:
                raise RuntimeError("live trigger HEAD differs from the checked patch")
            after_version=get_version(deployment,live)
            if after_version!=prior or snapshot(pull("verified_stable",after_version))!=pinned_files:
                raise RuntimeError("the stable web deployment changed independently")
            check_bridge(deployment,secret)
        except Exception:
            verified=False
            try:
                current=snapshot(pull("rollback_fence"))
                if current in (before,plan):
                    if current!=before: invoke(["clasp","push","-f"],live)
                    verified=snapshot(pull("restored_head"))==before and get_version(deployment,live)==prior
                check_bridge(deployment,secret)
            except Exception:
                verified=False
            print("SANYCH_DRIVER_HEAD_ROLLBACK="+("verified" if verified else "requires_operator"),flush=True)
            raise
        print(f"SANYCH_DRIVER_HEAD_ACTIVE=yes;backup:{backup};stable:{prior};scope:sanych_wb;manifest:unchanged")

if __name__=="__main__":
    try:
        run()
    except Exception as e:
        print("SANYCH_DRIVER_RELEASE_FAILED="+(str(e) if isinstance(e,(RuntimeError,ValueError)) else type(e).__name__))
        raise SystemExit(1) from None
