"""Execute exact recovery selection AST from the production YAML against synthetic jobs/logs.
No GitHub credentials, HTTP calls, real data or dispatches."""
import ast
import io
import json
import re
import textwrap
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
import urllib.error

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/wb-sellmonitor-finance-publish.yml"
source = WORKFLOW.read_text(encoding="utf-8")
script = textwrap.dedent(source.rsplit("python - <<'PY'\n", 1)[1].rsplit("\n          PY", 1)[0])
tree = ast.parse(script)
function = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "blocked_legacy_ap_axis")
selection = next(n for n in tree.body if isinstance(n, ast.Try) and isinstance(n.body[0], ast.Assign)
                 and any(isinstance(x, ast.Name) and x.id == "jobs_payload" for x in n.body[0].targets))
executable = compile(ast.Module(body=[function, selection], type_ignores=[]), "<exact-workflow-recovery>", "exec")

def simulate(log_by_store, missing_logs=()):
    tasks = [{"id": i+1, "name": "publish ("+store+")", "conclusion": "failure", "steps": []}
             for i, store in enumerate(log_by_store)]
    lookup = {str(task["id"]): store for task, store in zip(tasks, log_by_store)}
    messages = []
    calls = []
    def fake_get(url):
        calls.append(url)
        if url.endswith("/jobs?per_page=100"):
            return json.dumps({"jobs": tasks}).encode()
        key = re.search(r"/jobs/(\d+)/logs$", url).group(1)
        store = lookup[key]
        if store in missing_logs:
            raise OSError("synthetic unavailable")
        blob = io.BytesIO()
        with zipfile.ZipFile(blob, "w") as archive:
            archive.writestr("step.txt", log_by_store[store])
        return blob.getvalue()
    scope = dict(re=re, json=json, io=io, zipfile=zipfile, urllib=urllib, api_get=fake_get,
                 os=SimpleNamespace(environ={"RECOVERY_RUN_ID": "synthetic"}), repo="synthetic/example",
                 recovery_wait=0, recovery_wait_reason="", last_failure="", recovery_stores=["all"], failed_stores=set(), phase_by_store={}, phase="summary",
                 print=lambda *a, **_: messages.append(" ".join(map(str, a))))
    exited = None
    try:
        exec(executable, scope)
    except SystemExit as exc:
        exited = exc.code
    return exited, scope, messages, calls

def failure(store="sanych_wb", phase="rnp_day_2026_01_01_01", detail="WB_RNP_SANYCH_AXIS_ARCHIVE_MISSING"):
    return f"STORE={store} PHASE={phase} OK=no ERROR={detail}\n"

class Recovery(unittest.TestCase):
    def test_exact_ap_legacy_error_stops_before_dispatch_and_summary_fallback(self):
        stop, ns, msg, calls = simulate({"sanych_wb": failure()})
        self.assertEqual(stop,0)
        self.assertIn("sanych_wb", ns["blocked_stores"])
        self.assertEqual(ns["failed_stores"],set())
        self.assertTrue(any("no immediate replay" in x for x in msg))
        self.assertEqual(len(calls),2)

    def test_exact_ap_plus_hz_keeps_hz_only(self):
        stop, ns, msg, _ = simulate({"sanych_wb": failure(), "hozyayushka_wb": failure("hozyayushka_wb","rnp_week_2026_01_05","TimeoutError")})
        self.assertIsNone(stop)
        self.assertEqual(ns["recovery_stores"],["hozyayushka_wb"])
        self.assertEqual(ns["phase_by_store"]["hozyayushka_wb"],"rnp_week_2026_01_05")
        self.assertNotIn("sanych_wb",ns["phase_by_store"])

    def test_exact_ap_plus_unavailable_hz_log_keeps_hz_fallback_only(self):
        stop, ns, msg, _ = simulate({"sanych_wb": failure(), "hozyayushka_wb": ""},missing_logs=("hozyayushka_wb",))
        self.assertIsNone(stop)
        self.assertEqual(ns["recovery_stores"],["hozyayushka_wb"])
        self.assertEqual(ns["phase_by_store"]["hozyayushka_wb"],"summary")

    def test_other_store_same_text_not_blocked(self):
        stop, ns, _, _ = simulate({"hozyayushka_wb": failure("hozyayushka_wb")})
        self.assertIsNone(stop)
        self.assertEqual(ns["recovery_stores"],["hozyayushka_wb"])

    def test_ap_nonlegacy_or_transient_not_blocked(self):
        for phase, detail in [("rnp_week","WB_RNP_SANYCH_AXIS_ARCHIVE_MISSING"),("rnp_day_2026_01_01_01","TimeoutError"),
                              ("rnp_day_2026_01_01_01","WB_RNP_SANYCH_AXIS_ARCHIVE_MISSING_SUFFIX")]:
            stop, ns, _, _ = simulate({"sanych_wb":failure(phase=phase,detail=detail)})
            self.assertIsNone(stop)
            self.assertEqual(ns["recovery_stores"],["sanych_wb"])
            self.assertEqual(ns["phase_by_store"]["sanych_wb"],phase)

    def test_no_proven_error_retains_existing_recovery(self):
        stop, ns, _, _ = simulate({"sanych_wb":""},missing_logs=("sanych_wb",))
        self.assertIsNone(stop)
        self.assertEqual(ns["recovery_stores"],["sanych_wb"])
        self.assertEqual(ns["phase_by_store"]["sanych_wb"],"summary")

    def test_periodic_main_job_is_not_disabled(self):
        self.assertIn('cron: "17 4 * * *"', source)
        self.assertIn("store: [hozyayushka_wb, sanych_wb]", source)
        self.assertIn('action": "publish_wb_inner_periods"', source)
        self.assertIn('legacy_ap_axis_blocked', source)

if __name__ == "__main__":
    unittest.main()
