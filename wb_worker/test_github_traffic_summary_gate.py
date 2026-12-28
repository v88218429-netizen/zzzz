"""Offline regression for per-cabinet traffic publication and scoped gate."""
import contextlib
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import mock_open, patch

import github_traffic_sync as sync


ALIASES = {"ap": "Саныч", "aa": "AIR", "yv": "Хозяюшка"}
STATUS = {"ok": True, "finishedAt": "2026-12-28T12:00:00Z",
          "shops": {alias: {"ok": True} for alias in ALIASES}}


class Response:
    def __init__(self, value):
        self.body = json.dumps(value).encode()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def read(self):
        return self.body


def success(store):
    return {"ok": True, "partitions": {"daily_view": {
        "ok": True, "max_date": "2026-12-28", "fresh_rows": 1,
        "lite_tables": {"ok": True, "stores": [store]},
    }}}


class SummaryGateTest(unittest.TestCase):
    def publish(self, failed_store=None, malformed=None):
        calls, outcomes = [], []

        def send(request, **_):
            payload = json.loads(request.data)
            store = payload["store_name"]
            calls.append(store)
            self.assertEqual(payload["action"], "publish_wb_traffic")
            # No store's traffic may be sent to a different cabinet.
            self.assertTrue(all(
                row[0] == next(k for k, v in ALIASES.items() if v == store)
                for rows in payload["datasets"].values() for row in rows
            ))
            if store == failed_store:
                return Response(malformed)
            return Response(success(store))

        with patch.object(sync, "_load_status", return_value=STATUS), \
             patch.object(sync, "_read_rows", return_value=[
                 [alias, "2026-12-28"] for alias in ALIASES
             ]), patch.object(sync, "_record_summary_result",
                             side_effect=lambda a, v: outcomes.append((a, v))), \
             patch.dict(os.environ, {"WEBAPP_DEPLOYMENT_ID": "TEST",
                                     "WEBHOOK_SECRET": "offline-test"}), \
             patch("urllib.request.urlopen", side_effect=send), \
             patch("time.sleep"), contextlib.redirect_stdout(io.StringIO()):
            if failed_store is not None:
                with self.assertRaises(RuntimeError):
                    sync._publish_summaries()
            else:
                sync._publish_summaries()
        return calls, outcomes

    def test_air_failure_does_not_suppress_sanych_or_hz_verified_flags(self):
        calls, outcomes = self.publish("AIR", {"ok": False})
        self.assertEqual(calls, ["Саныч", "AIR", "AIR", "AIR", "Хозяюшка"])
        self.assertEqual(outcomes, [("ap", True), ("aa", False), ("yv", True)])

    def test_sanych_failure_keeps_ap_gate_false_but_other_cabinets_continue(self):
        calls, outcomes = self.publish("Саныч", [])
        self.assertEqual(calls, ["Саныч"] * 3 + ["AIR", "Хозяюшка"])
        self.assertEqual(outcomes, [("ap", False), ("aa", True), ("yv", True)])

    def test_all_verified(self):
        calls, outcomes = self.publish()
        self.assertEqual(calls, list(ALIASES.values()))
        self.assertEqual(outcomes, [(alias, True) for alias in ALIASES])

    def test_readback_store_membership_requires_list(self):
        response = success("AIR")
        response["partitions"]["daily_view"]["lite_tables"]["stores"] = "AIR"
        _, outcomes = self.publish("AIR", response)
        self.assertIn(("aa", False), outcomes)

    def test_outputs_are_fixed_non_sensitive_alias_flags(self):
        m = mock_open()
        with patch.dict(os.environ, {"GITHUB_OUTPUT": "test-output"}), patch("builtins.open", m):
            sync._record_summary_result("ap", True)
            sync._record_summary_result("aa", False)
        self.assertEqual([x.args[0] for x in m().write.call_args_list],
                         ["ap_verified=true\n", "aa_verified=false\n"])
        with self.assertRaises(ValueError):
            sync._record_summary_result("unknown", True)

    def test_archive_canary_does_not_run_broad_collection(self):
        workflow = (Path(__file__).resolve().parents[1] /
                    ".github/workflows/wb-traffic-github-sync.yml").read_text()
        marker = "[sanych-rnp-traffic-canary]"
        collect = workflow.split("id: collect", 1)[1].split("env:", 1)[0]
        self.assertIn("!(" , collect)
        self.assertIn(marker, collect)
        archive = workflow.split("id: archive", 1)[1].split("env:", 1)[0]
        self.assertIn("steps.collect.outcome == 'success'", archive)
        publish = workflow.split("id: publish_summaries", 1)[1].split("env:", 1)[0]
        self.assertIn("steps.collect.outcome == 'success'", publish)
        canary = workflow.split("id: sanych_traffic_archive_canary", 1)[1].split(
            "id: sanych_scoped_refresh", 1)[0]
        self.assertIn(marker, canary)
        self.assertIn("steps.restore_history.outcome == 'success'", canary)
        self.assertIn("--latest-only --probe", canary)
        self.assertIn("--latest-only --start-date", canary)
        self.assertIn("vars.SANYCH_RNP_TRAFFIC_REFRESH != '0'", canary)
        self.assertNotIn("--publish-summaries", canary)
        self.assertNotIn("git push", canary)


    def test_workflow_explicit_gate_and_terminal_failure(self):
        workflow = (Path(__file__).resolve().parents[1] /
                    ".github/workflows/wb-traffic-github-sync.yml").read_text()
        self.assertIn("id: publish_summaries\n        continue-on-error: true", workflow)
        refresh = workflow.split("id: sanych_scoped_refresh", 1)[1].split("env:", 1)[0]
        self.assertIn("steps.publish_summaries.outputs.ap_verified == 'true'", refresh)
        self.assertIn("steps.archive.outcome == 'success'", refresh)
        terminal = workflow.split("Fail incomplete per-cabinet publication", 1)[1]
        for alias in ALIASES:
            self.assertIn(f"steps.publish_summaries.outputs.{alias}_verified != 'true'", terminal)
        self.assertIn("exit 1", terminal)


if __name__ == "__main__":
    unittest.main()
