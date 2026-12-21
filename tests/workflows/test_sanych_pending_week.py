"""Offline contract checks. They do not authenticate, write sheets, or count as a production verification."""
import ast
import copy
import hashlib
from datetime import date, timedelta
from pathlib import Path
import re
import textwrap
import unittest

import os
src = os.environ.get("TEST_WORKFLOW_TEXT") or (Path(__file__).resolve().parents[2] / ".github/workflows/wb-sellmonitor-finance-publish.yml").read_text()
scripts = [textwrap.dedent(x) for x in re.findall(r"^          python - <<'PY'\n(.*?)^          PY$",src,re.M|re.S)]
pub = next(x for x in scripts if "def sanych_waiting_week" in x)
rec = next(x for x in scripts if "actionable = " in x)
defs = [x for x in ast.parse(pub).body if isinstance(x, ast.FunctionDef) and x.name in ("sanych_waiting_week", "summary_readback_matches")]
exec(compile(ast.Module(body=defs,type_ignores=[]), "<workflow predicate>", "exec"))
d = date(2026,1,7)
phase = "summary_week_2026_01_05"
empty = hashlib.sha256(b"[]").hexdigest()
raw = dict(store="Саныч",phase=phase,ok=True,source_parts=1,source_ids=["fixture"],source_checks=[dict(part_id="WB-sanych_wb-inner_finance-test",rows=3,distinct=3,checksum="c"*64)],source_rows=0,source_min="",source_max="",factual_days=0,partial_days=0,
           week=dict(sheet="91_SM_Факт_Недели",min="2026-01-05",max="2026-01-11",rows=2,verified=0,new_rows=0,changed_rows=0,archived_rows=0,skipped_incomplete_rows=0,sha256=empty))
def pending(raw, store="sanych_wb", p=phase, day=d):
    return sanych_waiting_week(raw, store, p, day)

class Checks(unittest.TestCase):
    def test_exact_empty_does_not_verify(self):
        self.assertTrue(pending(raw))
        self.assertFalse(summary_readback_matches(raw["week"],"sanych_wb",phase))
    def test_no_other_grains_stores_dates(self):
        for other in ("air_wb","hozyayushka_wb"):
            self.assertFalse(pending(raw,store=other))
        self.assertFalse(pending(raw,p="summary_month_2026_01"))
        self.assertFalse(pending(raw,day=d+timedelta(days=7)))
        self.assertFalse(pending(raw,day=d-timedelta(days=7)))
    def test_unproven_empty_fails_closed(self):
        for k,v in (("source_rows",1),("factual_days",1),("partial_days",1),("source_parts",0),("source_ids",[]),("source_checks",[]),("source_min",None),("ok",False),("store","другой")):
            item=copy.deepcopy(raw);item[k]=v
            self.assertFalse(pending(item),k)
        for k,v in (("min","2026-01-04"),("max","2026-01-10"),("sheet","wrong"),("verified",1),("new_rows",1),("changed_rows",1),("archived_rows",1),("skipped_incomplete_rows",3),("sha256","c"*64),("rows",-1)):
            item=copy.deepcopy(raw);item["week"][k]=v
            self.assertFalse(pending(item),k)
        for k,v in (("part_id","WB-air_wb-inner_finance-test"),("rows",0),("distinct",2),("checksum","wrong")):
            item=copy.deepcopy(raw);item["source_checks"][0][k]=v
            self.assertFalse(pending(item),k)
    def test_normal_legacy_checks_preserved(self):
        w=dict(rows=50,verified=3,sha256="c"*64)
        self.assertTrue(summary_readback_matches(w,"sanych_wb",phase))
        self.assertFalse(summary_readback_matches(w,"air_wb",phase))
        w.update(verified=50)
        self.assertTrue(summary_readback_matches(w,"air_wb",phase))
    def test_recovery_does_not_hide_unrelated_failure(self):
        expr=next(n.value for n in ast.walk(ast.parse(rec)) if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=="actionable")
        filt=lambda jobs: eval(compile(ast.Expression(expr),"<recovery classification>","eval"),dict(publish_jobs=jobs))
        wait=dict(name="publish (sanych_wb)",steps=[dict(name="Current Sanych source is pending (not a verified publication)",conclusion="failure")])
        other=dict(name="publish (air_wb)",steps=[])
        fail=dict(name="publish (sanych_wb)",steps=[dict(name="Publish and verify this WB store in bounded phases",conclusion="failure")])
        self.assertEqual(filt([wait]),[])
        self.assertEqual(filt([other,wait,fail]),[other,fail])
    def test_pending_week_reaches_later_phases_and_stays_unverified(self):
        import contextlib, datetime, io, json
        from unittest.mock import patch
        class FakeDate(date):
            @classmethod
            def today(cls): return cls(2026,12,21)
        today=FakeDate.today(); phase="summary_week_2026_12_21"; calls=[]
        result=copy.deepcopy(raw); result.update(phase=phase)
        result["week"].update(min="2026-12-21",max="2026-12-27")
        def fake_open(req,timeout):
            body=json.loads(req.data); p=body["phase"]; calls.append(p)
            assert body["store"]=="sanych_wb"
            item={"store":"Саныч","phase":p,"ok":True,"source_rows":80,"source_min":"2026-09-01","source_max":"2026-12-14"}
            if p==phase: item=result
            elif p.startswith("summary_"):
                grain=p.split("_")[1]
                item[grain]=dict(rows=100,verified=80,sha256="c"*64)
            elif p.startswith("rnp_"):
                grain=p.split("_")[1]
                if grain=="day":
                    q=p.split("_"); start="-".join(q[2:5]); end="-".join([q[2],q[3],q[5]])
                    f=start<="2026-12-14"
                    matrix=dict(sheet="01_Дни",min=start if f else None,max=min(end,"2026-12-14") if f else None,coverage_verified=True,source_periods=[start] if f else [],readback_periods=[start] if f else [],target_periods=1 if f else 0)
                else:
                    matrix=dict(sheet="02_Недели" if grain=="week" else "03_Месяцы",max="2026-12-14" if grain=="week" else "2026-12-01",coverage_verified=True,source_periods=["fixture"],readback_periods=["fixture"])
                item["rnp"]=dict(ok=True,readback=True,matrices=[matrix])
            elif p=="dashboard": item["dashboard"]=dict(ok=True)
            else: raise AssertionError(p)
            return io.BytesIO(json.dumps(dict(ok=True,stores=[item])).encode())
        class Sink(io.StringIO):
            def close(self): pass
        out,summary,capture=Sink(),Sink(),Sink()
        def dummy_open(name,mode,**kw):
            return out if name=="output" else summary
        for event, resume in (
            ("schedule", phase),
            ("push", "push:[sanych-only] [recent-window] [resume-phase:summary_week_2026_12_14]"),
        ):
            with self.subTest(event=event):
                calls.clear()
                for sink in (out, summary, capture):
                    sink.seek(0)
                    sink.truncate(0)
                env=dict(GITHUB_EVENT_NAME=event,PUBLISH_ONLY_STORE="sanych_wb",RESUME_PHASE=resume,GITHUB_OUTPUT="output",GITHUB_STEP_SUMMARY="summary",WEBHOOK_SECRET="fixture",WEBAPP_DEPLOYMENT_ID="fixture")
                with patch.dict(os.environ,env),patch("datetime.date",FakeDate),patch("urllib.request.urlopen",fake_open),patch("builtins.open",dummy_open),contextlib.redirect_stdout(capture):
                    with self.assertRaises(SystemExit) as exc: exec(compile(pub,"<publisher>","exec"),{})
                self.assertEqual(exc.exception.code,0,capture.getvalue()[-1000:])
                self.assertIn("dashboard",calls);self.assertTrue(any(x.startswith("rnp_day_") for x in calls))
                self.assertIn("sanych_waiting_source=true",out.getvalue())
                self.assertIn("NO_SOURCE_DATA",summary.getvalue())
                self.assertNotIn("WB_FINANCE_PHASED_PUBLICATION_OK",capture.getvalue())
                if event == "push":
                    self.assertEqual(calls[0], "summary_week_2026_12_14")
                    self.assertTrue(all(not re.search(r"2026_(09|10|11)",p) for p in calls), calls)
                    self.assertTrue(all(int(p[16:18]) >= 8 for p in calls if p.startswith("rnp_day_")), calls)
    def test_compatibility_and_workflow_steps(self):
        for script in scripts: compile(script,"<workflow step>","exec")
        self.assertIn("date.fromisoformat(p[len(",pub)
        self.assertNotIn("date.strptime(",pub)
        self.assertIn("if waiting_phases and not errors",pub)
        self.assertIn("and not missing_state",pub)
        self.assertIn("if: steps.publish.outputs.sanych_waiting_source == 'true'",src)

if __name__=="__main__":
    unittest.main()
