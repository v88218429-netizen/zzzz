"""Synthetic-only tests for the Sanych weekly/monthly store-aggregate input patch."""
import importlib.util
import subprocess
from pathlib import Path
import unittest

PATCH = Path(__file__).resolve().parents[2] / "sellmonitor_github_worker" / "patch_sanych_visual_rnp.py"
SPEC = importlib.util.spec_from_file_location("visual_patch", PATCH)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

FIXTURE = '''function visual(ss,built,onlyGrain,storeId,key){
  var out=[];
  var storeTrustIx_=10+built.metricHeaders.length;
  built.day.forEach(function(r){
    out.push(r);
  });
  return out;
}'''

SCOPED_JAVASCRIPT = '''
const SMC_WB_INNER_SUMMARY_V1={stores:{sanych_wb:{id:"authorized_sheet_fixture"}}};
const key=x=>typeof x==="string"&&x.length===10?x:"";
const heads=["Период","Начало","Конец","Дней с данными","Ожидаемо дней","Магазин ID","nmId","Артикул продавца","Группа","Подгруппа","orders_qty","profit_rub","Статус источника","Источник","Загружено","Ключ"];
const rows=[
  ["ДЕНЬ","2026-01-05","2026-01-05",1,1,"sanych_wb","fixture-a","x","","",2,3,"FACTUAL_INNER_ANALYTICS","fixture","stamp","key-one"],
  ["ДЕНЬ","2026-01-06","2026-01-06",1,1,"sanych_wb","fixture-a","x","","",5,11,"FACTUAL_INNER_ANALYTICS","fixture","stamp","key-two"],
];
const built={metricHeaders:heads.slice(10,12),day:[],sourceRows:rows.length,min:"2026-01-05",max:"2026-01-06"};
function workbook(records, id="authorized_sheet_fixture", columns=heads){
  return {getId(){return id;},getSheetByName(name){if(name!=="90_SM_Факт_Дни")throw Error("wrong tab");
    return {getLastRow(){return records.length+1},getRange(row,col,len,width){
      if(col!==1||width!==heads.length)throw Error("wrong range");
      return {getValues(){return [columns,...records].slice(row-1,row-1+len)}};
    }};
  }};
}
function fails(expected,call){
  try{call();}catch(e){if(e.message.includes(expected))return;throw e;}throw Error("expected error: "+expected);
}
const dummy={getId(){throw Error("other paths must not read the canonical workbook");}};
for(const grain of ["week","month"]){
  const got=visual(workbook(rows),built,grain,"sanych_wb",key);
  if(got.length!==2||got.reduce((a,r)=>a+r[10],0)!==7||got.reduce((a,r)=>a+r[11],0)!==14)throw Error("daily store totals absent");
}
for(const [grain,store] of [["day","sanych_wb"],["week","air_wb"],["month","hozyayushka_wb"]]){
  if(visual(dummy,built,grain,store,key).length!==0)throw Error("changed out-of-scope flow");
}
fails("WRONG_TARGET",()=>visual(workbook(rows,"wrong fixture"),built,"week","sanych_wb",key));
fails("DAILY_SCHEMA",()=>visual(workbook(rows,undefined,heads.map((h,i)=>i===8?"wrong":h)),built,"week","sanych_wb",key));
fails("DUPLICATE",()=>visual(workbook([...rows,rows[0]]),built,"week","sanych_wb",key));
fails("DAILY_COVERAGE",()=>visual(workbook(rows.slice(0,1)),built,"month","sanych_wb",key));
fails("DAILY_IDENTITY",()=>visual(workbook([rows[0],rows[1].map((x,i)=>i===5?"air_wb":x)]),built,"month","sanych_wb",key));
fails("DAILY_TRUST",()=>visual(workbook([rows[0],rows[1].map((x,i)=>i===12?"UNKNOWN":x)]),built,"week","sanych_wb",key));
fails("WINDOW_UNVERIFIED",()=>visual(workbook(rows),{...built,min:""},"month","sanych_wb",key));
'''


FOLLOWUP_JAVASCRIPT = '''
const calls=[], props=new Map(), ready={week:false,month:false};
let moment=1780000000000;
Date.now=()=>moment;
const PropertiesService={getScriptProperties(){return {getProperty(k){return props.get(k);},setProperty(k,v){props.set(k,v)}}}};
const LockService={getUserLock(){return {tryLock(){return true},releaseLock(){}}}};
const SMC_WB_INNER_SUMMARY_V1={stores:{sanych_wb:{id:"authorized_sheet_fixture"}}};
const sellmonitorGithubWbInnerDateKey_=(value)=>String(value??"");
const sellmonitorGithubWbInnerWeekStart_=()=> "2026-01-05";
const sellmonitorGithubInnerFinanceTick=(store)=>{if(store!=="sanych_wb")throw Error("wrong store");return {ok:true};};
const sellmonitorGithubPublishWbInnerPeriods_=(store,phase)=>{
  if(store!=="sanych_wb")throw Error("wrong writer");
  const grain=phase.split("_")[1];
  calls.push(grain);
  ready[grain]=true;
  return {ok:true,stores:[{rnp:{readback:true}}]};
};
const SpreadsheetApp={openById(){
  return {
    getId(){return "authorized_sheet_fixture";},
    getSpreadsheetTimeZone(){return "Europe/Moscow";},
    getSheetByName(name){
      if(name==="01_Дни")return {getRange(a){return {getValue(){return "06.01.2026";}}}};
      const grain=name==="02_Недели"?"week":"month";
      return {getLastColumn(){return 14;},getLastRow(){return 5;},getRange(a,b,c,d){
        if(a==="M1")return {getDisplayValue(){return ready[grain]?"Finance Inner exact periods · daily до 2026-01-06 · fixture":"Нет точного факта";}};
        if(a===2)return {getValues(){return [[grain==="week"?"05.01.2026":"01.01.2026"]]}};
        if(b===1)return {getValues(){return ["fin_Profit","pcs_ordersCount","fin_sales_total_sum"].map(k=>["МАГАЗИН","","","","","","","",k]);}};
        return {getValue(){return ready[grain]?0:"";}};
      }};
    },
  };
}};
if(sellmonitorGithubInnerFinanceTickSanych().ok!==true||calls.join()!=="week")throw Error("expected bounded week-only warm repair");
if(sellmonitorGithubInnerFinanceTickSanych().ok!==true||calls.join()!=="week")throw Error("invalid immediate repeated repair");
moment+=65000;
sellmonitorGithubInnerFinanceTickSanych();
if(calls.join()!=="week,month")throw Error("month repair was not serialized");
moment+=8*60*1000;
sellmonitorGithubInnerFinanceTickSanych();
if(calls.join()!=="week,month")throw Error("verified cells were rewritten");
'''

class SanychVisualRnpTests(unittest.TestCase):
    def test_scoped_javascript_uses_verified_daily_rows_and_fails_closed(self):
        patched = MODULE.patch_worker(FIXTURE)
        result = subprocess.run(["node", "-"], input=patched + SCOPED_JAVASCRIPT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_followup_only_runs_one_serialized_grain_and_stays_idle_when_verified(self):
        fixture=FIXTURE+"\n"+MODULE.TRIGGER_ANCHOR
        rendered=MODULE.patch_trigger_worker(fixture)
        self.assertEqual(MODULE.patch_trigger_worker(rendered),rendered)
        result=subprocess.run(["node","-"],input=rendered+"\n"+FOLLOWUP_JAVASCRIPT,text=True,capture_output=True)
        self.assertEqual(result.returncode,0,result.stderr)

    def test_delta_is_exact_and_idempotent(self):
        patched=MODULE.patch_worker(FIXTURE)
        self.assertEqual(MODULE.patch_worker(patched),patched)
        self.assertEqual(patched.replace(MODULE.REPLACEMENT,MODULE.ANCHOR,1),FIXTURE)

    def test_conflicting_or_missing_anchors_are_not_patched(self):
        for source in ("function changed(){}",FIXTURE+FIXTURE, FIXTURE+MODULE.MARKER):
            with self.subTest(source=source[:24]), self.assertRaises(ValueError):
                MODULE.patch_worker(source)


if __name__=="__main__":
    unittest.main()
