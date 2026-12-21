"""Synthetic tests for the Sanych clock self-check and private queue signal."""
import importlib.util
import subprocess
from pathlib import Path
import unittest

PATCH=Path(__file__).resolve().parents[2]/"sellmonitor_github_worker"/"patch_sanych_driver.py"
SPEC=importlib.util.spec_from_file_location("driver_patch",PATCH)
MODULE=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

JS=r'''
const gp=new Map(), sp=new Map(), reports=[], types=[];
let now=Date.parse("2026-01-21T09:30:00Z");
Date.now=()=>now;
const counts={create:0, finance:0};
let project="authorized-project-fixture";
function props(m){return {getProperty(key){return m.get(key)||"";},setProperty(key,value){m.set(key,value)},deleteProperty(key){m.delete(key)}}}
const PropertiesService={getScriptProperties(){return props(gp)}};
const SMC_INNER_FINANCE_STORES={sanych_wb:{spreadsheetId:"fixture"}};
const SMC_GH={CONTROL_CENTER_ID:"owner-fixture"};
const SpreadsheetApp={openById(){return {id:"owner-fixture"}}};
const Utilities={formatDate(){return "2026-01-20";}};
function sellmonitorGithubInnerWeeklyReportDueAtMs_(){return 0;}
const LockService={getScriptLock(){return {tryLock(){return true},releaseLock(){}}},getUserLock(){return {tryLock(){return true},releaseLock(){}}}};
const uid={"sellmonitorGithubTick":"master-fixture","sellmonitorGithubInnerFinanceTickSanych":"sanych-clock","sellmonitorGithubInnerFinanceTickAir":"air-clock"};
const ScriptApp={getScriptId(){return project;},getProjectTriggers(){return types.map(n=>({getHandlerFunction(){return n},getEventType(){return "CLOCK"},getUniqueId(){return uid[n]}}))},
  newTrigger(name){if(name!=="sellmonitorGithubInnerFinanceTickSanych")throw Error("other cabinet");
    return {timeBased(){return this},everyMinutes(n){if(n!==1)throw Error("interval");return this},create(){types.push(name);counts.create++;}};
  }};
function sellmonitorClientProperties_(id){if(id!=="fixture")throw Error("foreign store");return props(sp);}
function sellmonitorGithubLog_(cc,id,kind,status,message,info){
   if(cc.id!=="owner-fixture"||id!=="fixture")throw Error("foreign log");
   reports.push([kind,info]);
}
function sellmonitorGithubInnerFinanceTick(store){
   if(store!=="sanych_wb")throw Error("foreign writer");
   counts.finance++;
   return {ok:true,reason:"partial_replay_cooldown",attempted:false,finance_rows:0};
}
function sellmonitorGithubSanychVisualFollowupV1_(){}

types.push("sellmonitorGithubInnerFinanceTickAir","sellmonitorGithubTick");
sellmonitorGithubTick();
if(reports.length||counts.create)throw Error("manual master called the registry");
sellmonitorGithubTick({triggerUid:"wrong-master"});
project="wrong-project";sellmonitorGithubTick({triggerUid:"master-fixture"});project="authorized-project-fixture";
if(reports.length||counts.create)throw Error("unverified clock owner/project was accepted");
sellmonitorGithubTick({triggerUid:"master-fixture"});
if(counts.create||reports[0][0]!=="SANYCH_DRIVER_CHECK_V1")throw Error("first observation must not create");
now+=8*60000;
sellmonitorGithubTick({triggerUid:"master-fixture"});
if(counts.create!==1||types.length!==3)throw Error("only missing Sanych trigger should be created");
now+=8*60000;
sellmonitorGithubTick({triggerUid:"master-fixture"});
if(counts.create!==1||types[0]!=="sellmonitorGithubInnerFinanceTickAir")throw Error("duplicate or unrelated modification");
types.pop();
gp.set("SMC_SANYCH_DRIVER_LAST_CLOCK_MS_V1",String(now));
now+=8*60000;
sellmonitorGithubTick({triggerUid:"master-fixture"});
if(counts.create!==1||gp.has("SMC_SANYCH_DRIVER_MISSING_SINCE_MS_V1"))throw Error("recent foreign owner heartbeat ignored");
sp.set("SMC_INNER_FINANCE_NEXT_DATE","2026-01-21");
sp.set("SMC_INNER_FINANCE_PARTIAL_DATES",'["2026-01-16","bogus","2026-01-20"]');
sp.set("SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1",JSON.stringify({"2026-01-16":now-600000,"other":now}));
const before=reports.length;
sellmonitorGithubInnerFinanceTickSanych();
sellmonitorGithubInnerFinanceTickSanych({triggerUid:"sanych-clock"});
if(reports.length!==before)throw Error("manual or deleted trigger tick was identified as scheduled");
types.push("sellmonitorGithubInnerFinanceTickSanych");
sellmonitorGithubInnerFinanceTickSanych({triggerUid:"sanych-clock"});
const last=reports[reports.length-1];
if(last[0]!=="SANYCH_INGRESS_QUEUE_V1"||last[1].origin!=="time_driven"||last[1].queue_days.length!==2||Object.keys(last[1].per_date_attempt_at).length!==1)throw Error("scheduled cursor evidence was not correctly captured");
const done=reports.length;
sellmonitorGithubInnerFinanceTickSanych({triggerUid:"sanych-clock"});
if(reports.length!==done)throw Error("unchanged diagnostics spam");
types.pop();
momentallyTestFallback();
function momentallyTestFallback(){
  now+=16*60000;
  var before=counts.finance;
  sellmonitorGithubTick({triggerUid:"master-fixture"});
  if(counts.finance!==before)throw Error("first stale dedicated observation should not pulse");
  now+=8*60000;
  sellmonitorGithubTick({triggerUid:"master-fixture"});
  if(counts.finance!==before+1)throw Error("safe owner scheduler did not run Sanych fallback");
  var last=reports[reports.length-1];
  if(last[0]!=="SANYCH_INGRESS_QUEUE_V1"||last[1].origin!=="owner_master_clock_fallback")throw Error("automatic fallback was not marked");
  sellmonitorGithubTick({triggerUid:"master-fixture"});
  if(counts.finance!==before+1)throw Error("duplicate fallback pulse");
}
'''

fixture = (MODULE.MAIN_ANCHOR+"\n    var errors=[];\n    return {\n"+MODULE.TAIL_ANCHOR+
            "\n\n/* WB_RNP_VISUAL_FOLLOWUP_V1 (already present in live) */\n"+MODULE.SCOPED_ANCHOR+"\n  return result;\n}\n")

class DriverTests(unittest.TestCase):
    def test_owned_trigger_fenced_and_manual_does_not_count_as_clock(self):
        changed=MODULE.patch_driver(fixture,'authorized-project-fixture')
        r=subprocess.run(["node","-"],input=changed+"\n"+JS,text=True,capture_output=True)
        self.assertEqual(r.returncode,0,r.stderr)

    def test_patch_exact_and_idempotent(self):
        changed=MODULE.patch_driver(fixture,'authorized-project-fixture')
        self.assertEqual(MODULE.patch_driver(changed,'authorized-project-fixture'),changed)
        self.assertEqual(changed.replace(MODULE.MAIN_REPLACEMENT.replace('@EXPECTED_SANYCH_PROJECT_ID@','authorized-project-fixture'),MODULE.MAIN_ANCHOR,1)
                               .replace(MODULE.SCOPED_REPLACEMENT,MODULE.SCOPED_ANCHOR,1)
                               .replace(MODULE.TAIL_REPLACEMENT,MODULE.TAIL_ANCHOR,1), fixture)

    def test_missing_anchors_refused(self):
        for source in ("function changed(){}",fixture+fixture,fixture+MODULE.MARKER):
            with self.assertRaises(ValueError):MODULE.patch_driver(source,'authorized-project-fixture')

if __name__=="__main__":
    unittest.main()
