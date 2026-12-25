"""Offline synthetic coverage of source-only WB receiver eligibility."""
import copy
from datetime import datetime, timezone
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "wb_worker"))
from wb_daily_private_trigger import (
    ARCHIVE, COLLECT, PUBLISH, WORKFLOW, Denied, approved_window, verify_status,
)

REPO = "owner/repo"
NOW = datetime(2026, 12, 25, 9, 0, tzinfo=timezone.utc)


def step(name, conclusion, start, end):
    return {"name": name, "status": "completed", "conclusion": conclusion,
            "started_at": start, "completed_at": end}


def sample(conclusion="success"):
    repo = {"full_name": REPO}
    event = {"action": "completed", "repository": repo, "workflow_run": {
        "name": "WB traffic GitHub sync", "path": WORKFLOW, "event": "schedule",
        "head_branch": "mainggg", "status": "completed", "conclusion": conclusion,
        "head_repository": repo, "repository": repo, "id": 123, "run_attempt": 2,
    }}
    jobs = {"total_count": 1, "jobs": [{"name": "sync", "status": "completed",
        "run_id": 123, "run_attempt": 2, "conclusion": conclusion, "steps": [
            step(COLLECT, "success", "2026-12-25T07:00:00Z", "2026-12-25T07:15:00Z"),
            step(ARCHIVE, "success", "2026-12-25T07:15:01Z", "2026-12-25T07:15:07Z"),
            step(PUBLISH, conclusion, "2026-12-25T07:15:08Z", "2026-12-25T07:26:00Z"),
        ]}]}
    status = {"ok": True, "startedAt": "2026-12-25T10:00:01.100+03:00",
              "finishedAt": "2026-12-25T10:14:59.999+03:00",
              "shops": {a: {"ok": True, "errors": []} for a in ("ap", "aa", "yv")},
              "period": ["2026-12-23", "2026-12-25"],
              "funnel_period": ["2026-12-23", "2026-12-25"]}
    return event, jobs, status


class ProducerGuardTest(unittest.TestCase):
    def assert_denied(self, mutate):
        e, j, s = sample("failure")
        mutate(e, j, s)
        with self.assertRaises(Denied):
            a, b = approved_window(e, j, REPO)
            verify_status(s, a, b, now=NOW)

    def test_existing_success_still_allowed(self):
        e, j, s = sample()
        a, b = approved_window(e, j, REPO)
        verify_status(s, a, b, now=NOW)

    def test_unrelated_summary_publish_failure_allowed(self):
        e, j, s = sample("failure")
        a, b = approved_window(e, j, REPO)
        verify_status(s, a, b, now=NOW)

    def test_collect_failure_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0]["steps"][0].update(conclusion="failure"))

    def test_archive_failure_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0]["steps"][1].update(conclusion="failure"))

    def test_skipped_archive_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0]["steps"][1].update(conclusion="skipped"))

    def test_other_job_failure_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0]["steps"][2].update(conclusion="success"))

    def test_wrong_attempt_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0].update(run_attempt=1))

    def test_wrong_base_branch_denied(self):
        self.assert_denied(lambda e, j, s: e["workflow_run"].update(head_branch="feature"))

    def test_wrong_origin_denied(self):
        self.assert_denied(lambda e, j, s: e["workflow_run"].update(head_repository={"full_name": "other/repo"}))

    def test_wrong_workflow_denied(self):
        self.assert_denied(lambda e, j, s: e["workflow_run"].update(path=".github/workflows/other.yml"))

    def test_manual_producer_event_denied(self):
        self.assert_denied(lambda e, j, s: e["workflow_run"].update(event="workflow_dispatch"))

    def test_duplicate_jobs_denied(self):
        def mutate(e, j, s):
            j["jobs"].append(copy.deepcopy(j["jobs"][0]))
            j["total_count"] = 2
        self.assert_denied(mutate)

    def test_missing_step_denied(self):
        self.assert_denied(lambda e, j, s: j["jobs"][0]["steps"].pop(1))

    def test_later_archive_denied(self):
        self.assert_denied(lambda e, j, s: s.update(
            startedAt="2026-12-25T11:00:01+03:00", finishedAt="2026-12-25T11:14:59+03:00"))

    def test_missing_store_denied(self):
        self.assert_denied(lambda e, j, s: s["shops"].pop("aa"))

    def test_source_has_errors_denied(self):
        self.assert_denied(lambda e, j, s: s["shops"]["aa"].update(errors=["synthetic"]))

    def test_wrong_closed_day_denied(self):
        self.assert_denied(lambda e, j, s: s.update(period=["2026-12-25", "2026-12-25"]))

    def test_stale_archive_denied(self):
        e, j, s = sample("failure")
        a, b = approved_window(e, j, REPO)
        with self.assertRaises(Denied):
            verify_status(s, a, b, now=datetime(2026, 12, 25, 11, 0, tzinfo=timezone.utc))


if __name__ == "__main__":
    unittest.main()
