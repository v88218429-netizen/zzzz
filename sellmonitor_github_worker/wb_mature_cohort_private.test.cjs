const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");new vm.Script(full);
const s=full.split("// WB_MATURE_COHORT_PRIVATE_PROBE_V1_BEGIN")[1].split("// WB_MATURE_COHORT_PRIVATE_PROBE_V1_END")[0];
const context={};vm.createContext(context);vm.runInContext(s.slice(s.indexOf("\n")+1),context);
const now=Date.parse("2026-12-24T13:40:00Z"),stamp="2026-12-24T13:39:00+00:00",source="WB_ANALYTICS_ORDER_DATE_COHORT_PERIOD_V1";
const start="2026-11-24",end="2026-12-11";
function body(){return {alias:"aa",mode:"PROBE",source,start,end,observed_at:stamp,catalog:[1,2,3,4,5],observed_catalog:[1,2,3,5],
 rows:[[1,20,15,5,0],[2,20,10,9,1],[3,0,0,0,0]]};}
const known={"1":true,"2":true,"3":true,"4":true,"5":true};
function go(p=body(),existing=null,others=[{}]){return context.wbMatureCohortPrivatePlan_(p,now,known,others,existing);}
function exact(){return [context.wbMatureCohortPrivateHeaders_(),
 ["aa",start,end,1,20,15,5,0,.75,.75,true,"OBSERVED","PARTIAL:3/5",stamp,source],
 ["aa",start,end,2,20,10,9,1,.5,10/19,false,"OBSERVED","PARTIAL:3/5",stamp,source],
 ["aa",start,end,3,0,0,0,0,"","",false,"OBSERVED","PARTIAL:3/5",stamp,source],
 ["aa",start,end,4,"","","","","","",false,"NO_API_ROW","PARTIAL:3/5",stamp,source],
 ["aa",start,end,5,"","","","","","",false,"MISSING_FIELDS","PARTIAL:3/5",stamp,source]];}
test("true original-order-date mature rate only complete resolved >=20 forecast; unknown rows not zero",()=>{
 const r=go();assert.equal(r.forecast_eligible_skus,1);assert.equal(r.forecast_fallback_skus,4);
 assert.equal(r.source_complete,false);assert.equal(r.planned_rows,5);assert.equal(r.missing_skus,1);assert.equal(r.missing_fields_skus,1);
 assert.equal(r.native_write,false);assert.equal(r.native_readback_complete,false);
 assert.equal(go(body(),exact()).native_readback_complete,true);
 const wrong=exact();wrong[4][4]=0;assert.throws(()=>go(body(),wrong),/NATIVE_SAME_SNAPSHOT_MISMATCH/);
});
test("append-only history key, exact snapshot uniqueness and newer protection",()=>{
 const e=exact();e.push([...e[1]]);assert.throws(()=>go(body(),e),/NATIVE_DUP_SNAPSHOT/);
 const earlier=exact();earlier[1][13]="2026-12-24T13:00:00Z";assert.equal(go(body(),earlier).native_exact_matches,4);
 const newer=exact();newer[1][13]="2026-12-24T13:39:30Z";assert.throws(()=>go(body(),newer),/NATIVE_NEWER/);
});
test("date/window, foreign account, duplicate and balance prevent any plan",()=>{
 const p=body();p.end="2026-12-12";assert.throws(()=>go(p),/SCOPE/);
 const q=body();q.rows.push(q.rows[0]);assert.throws(()=>go(q),/FOREIGN_OR_DUP/);
 const u=body();u.rows[0][4]=1;assert.throws(()=>go(u),/BALANCE/);
 assert.throws(()=>go(body(),null,[{"1":true}]),/FOREIGN_CATALOG/);
 const v=body();v.mode="APPLY";assert.throws(()=>go(v),/SCOPE/);
 assert.doesNotMatch(s,/\.setValues\(|\.insertSheet\(|\.batchUpdate\(|\.deleteRows\(/);
});
