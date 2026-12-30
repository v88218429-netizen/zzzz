"""Read-only eligibility and exact archive provenance for the WB private receiver.

Never collect marketplace data or write business rows. A failed summary publisher
may not suppress a verified archive, but collect/archive failure must fail closed.
"""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import PurePosixPath
import re
import tarfile
import urllib.request
from zoneinfo import ZoneInfo

WORKFLOW = ".github/workflows/wb-traffic-github-sync.yml"
COLLECT = "Collect advertising and funnel facts from WB"
ARCHIVE = "Validate and save encrypted GitHub traffic history"
PUBLISH = "Publish verified daily traffic to WB summary books"
TERMINAL = "Fail incomplete per-cabinet publication after scoped refresh"
ALIASES = {"aa", "yv", "ap"}
MOS = ZoneInfo("Europe/Moscow")


class Denied(ValueError):
    """Fixed, non-sensitive denial reason."""


def need(condition, reason):
    if not condition:
        raise Denied(reason)


def stamp(value):
    need(isinstance(value, str), "BAD_TIMESTAMP")
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise Denied("BAD_TIMESTAMP") from None
    need(dt.tzinfo is not None, "BAD_TIMESTAMP")
    return dt.astimezone(timezone.utc)


def source_run(event, repository):
    need(event.get("action") == "completed", "NOT_COMPLETED_EVENT")
    w = event.get("workflow_run") or {}
    need(w.get("name") == "WB traffic GitHub sync" and
         w.get("path") in {WORKFLOW, WORKFLOW + "@refs/heads/mainggg"},
         "WRONG_PRODUCER")
    need(w.get("event") == "schedule" and w.get("head_branch") == "mainggg" and
         w.get("status") == "completed" and w.get("conclusion") in {"success", "failure"},
         "WRONG_RUN_KIND")
    need(all((x or {}).get("full_name") == repository for x in
             (event.get("repository"), w.get("head_repository"), w.get("repository"))),
         "WRONG_REPOSITORY")
    need(type(w.get("id")) is int and w["id"] > 0 and
         type(w.get("run_attempt")) is int and w["run_attempt"] > 0,
         "BAD_RUN_ID")
    return w


def approved_window(event, jobs_payload, repository):
    w = source_run(event, repository)
    jobs = jobs_payload.get("jobs") or []
    need(len(jobs) == jobs_payload.get("total_count") == 1, "AMBIGUOUS_PRODUCER_JOB")
    job = jobs[0]
    need(job.get("name") == "sync" and job.get("status") == "completed" and
         job.get("run_id") == w["id"] and job.get("run_attempt") == w["run_attempt"] and
         job.get("conclusion") == w["conclusion"], "WRONG_PRODUCER_JOB")
    steps = job.get("steps") or []
    selected = {}
    for name in (COLLECT, ARCHIVE, PUBLISH):
        matches = [s for s in steps if s.get("name") == name]
        need(len(matches) == 1, "AMBIGUOUS_PRODUCER_STEP")
        selected[name] = matches[0]
    for name in (COLLECT, ARCHIVE):
        s = selected[name]
        need(s.get("status") == "completed" and s.get("conclusion") == "success",
             "COLLECTION_OR_ARCHIVE_NOT_VERIFIED")
    p = selected[PUBLISH]
    need(p.get("status") == "completed", "UNRELATED_PRODUCER_FAILURE")
    need(all(s.get("status") == "completed" and
             s.get("conclusion") in {"success", "skipped", "failure"} for s in steps),
         "UNRELATED_PRODUCER_FAILURE")
    failures = [s for s in steps if s.get("conclusion") == "failure"]
    if w["conclusion"] == "success":
        need(p.get("conclusion") == "success" and not failures,
             "UNRELATED_PRODUCER_FAILURE")
    elif p.get("conclusion") == "failure":
        # Legacy producer: summary publication itself was the only failure.
        need(failures == [p], "UNRELATED_PRODUCER_FAILURE")
    else:
        # The producer now reports incomplete cabinet publication in a separate
        # terminal step. This only permits verification of the private archive;
        # it does not assert that any business-sheet publication succeeded.
        terminal = [s for s in steps if s.get("name") == TERMINAL]
        need(p.get("conclusion") == "success" and len(terminal) == 1 and
             terminal[0].get("status") == "completed" and
             failures == terminal, "UNRELATED_PRODUCER_FAILURE")
        t = terminal[0]
        need(steps.index(p) < steps.index(t) and
             stamp(p.get("completed_at")) <= stamp(t.get("started_at")) <=
             stamp(t.get("completed_at")), "BAD_STEP_WINDOW")
    c, a = selected[COLLECT], selected[ARCHIVE]
    start, finish = stamp(c.get("started_at")), stamp(c.get("completed_at"))
    archive_start, archive_finish = stamp(a.get("started_at")), stamp(a.get("completed_at"))
    need(start <= finish <= archive_start <= archive_finish, "BAD_STEP_WINDOW")
    return start.isoformat(), finish.isoformat()


def verify_status(status, start, finish, now=None):
    """Tie archive to this exact collector step, not just a successful old branch."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    lo, hi = stamp(start), stamp(finish)
    started, finished = stamp(status.get("startedAt")), stamp(status.get("finishedAt"))
    # API step timestamps have second precision; source status has milliseconds.
    slack = timedelta(seconds=2)
    need(lo - slack <= started <= finished <= hi + slack, "ARCHIVE_PRODUCER_MISMATCH")
    need(status.get("ok") is True and set(status.get("shops") or {}) == ALIASES and
         all(s.get("ok") is True and not s.get("errors") for s in status["shops"].values()),
         "ARCHIVE_STORE_SCOPE_NOT_VERIFIED")
    local_today = now.astimezone(MOS).date()
    yesterday = (local_today - timedelta(days=1)).isoformat()
    need(started.astimezone(MOS).date() == finished.astimezone(MOS).date() == local_today and
         timedelta(0) <= now - finished <= timedelta(hours=3),
         "ARCHIVE_NOT_FRESH_TODAY")
    for name in ("period", "funnel_period"):
        period = status.get(name)
        need(isinstance(period, (list, tuple)) and len(period) == 2 and
             all(isinstance(d, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) for d in period) and
             period[0] <= yesterday < period[1] and period[1] == local_today.isoformat(),
             "ARCHIVE_WRONG_CLOSED_DAY")


def verify_archive(path, start, finish):
    with tarfile.open(path, "r:gz") as archive:
        members = []
        for m in archive.getmembers():
            p = PurePosixPath(m.name)
            need(not p.is_absolute() and ".." not in p.parts, "UNSAFE_ARCHIVE")
            if m.isfile() and tuple(p.parts[-2:]) == ("traffic", "status.json"):
                members.append(m)
        need(len(members) == 1 and members[0].size <= 1000000, "ARCHIVE_STATUS_NOT_UNIQUE")
        stream = archive.extractfile(members[0])
        need(stream is not None, "ARCHIVE_STATUS_UNREADABLE")
        status = json.loads(stream.read().decode("utf-8-sig"))
    verify_status(status, start, finish)


def fetch_jobs(event, repository, token):
    w = source_run(event, repository)
    need(bool(token), "NO_ACTIONS_READER")
    # Only the fixed official GitHub API and the exact event run/attempt are read.
    need(bool(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)), "BAD_REPOSITORY")
    endpoint = (f"https://api.github.com/repos/{repository}/actions/runs/"
                f"{w['id']}/attempts/{w['run_attempt']}/jobs?per_page=100")
    req = urllib.request.Request(endpoint, headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    })
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def gate():
    try:
        repository = os.environ["GITHUB_REPOSITORY"]
        with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
            event = json.load(f)
        jobs = fetch_jobs(event, repository, os.environ.get("GITHUB_TOKEN", ""))
        start, finish = approved_window(event, jobs, repository)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            out.write(f"allowed=true\ncollect_started={start}\ncollect_finished={finish}\n")
        print("WB_DAILY_V2_TRIGGER_VERIFIED")
    except Denied as exc:
        print("WB_DAILY_V2_TRIGGER_SKIPPED " + str(exc))
    except Exception:
        # Never log HTTP bodies, tokens, private data, or partial source.
        print("WB_DAILY_V2_TRIGGER_SKIPPED PROVENANCE_READ_FAILED")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive")
    parser.add_argument("--collect-started")
    parser.add_argument("--collect-finished")
    args = parser.parse_args()
    if args.archive is None:
        gate()
        return 0
    try:
        verify_archive(args.archive, args.collect_started, args.collect_finished)
        print("WB_DAILY_V2_ARCHIVE_PROVENANCE_VERIFIED")
        return 0
    except Denied as exc:
        print("WB_DAILY_V2_ARCHIVE_NOT_VERIFIED " + str(exc))
    except Exception:
        print("WB_DAILY_V2_ARCHIVE_NOT_VERIFIED PROVENANCE_READ_FAILED")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
