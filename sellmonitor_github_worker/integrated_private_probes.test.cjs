const test=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
test("integrated dispatcher explicitly blocks Ozon aggregate live/apply mode",()=>{
 const line=full.split("\n").find(x=>x.includes("if(action==='publish_ozon_receipt_cohort_aggregate')"));
 assert.ok(line);let invoked=0;
 const dispatch=new Function("action","body","sellmonitorGithubWebJson_","ozRcPublish_",line);
 const fake=x=>{invoked++;return x.mode;};
 for(const body of [{},{mode:"COMPACT_LIVE"},{mode:"APPLY"},{mode:"DRY_RUN"}]){
   assert.throws(()=>dispatch("publish_ozon_receipt_cohort_aggregate",body,x=>x,fake),/OZON_RC_PROBE_ONLY_RELEASE/);
 }
 assert.equal(invoked,0);
 assert.equal(dispatch("publish_ozon_receipt_cohort_aggregate",{mode:"PROBE"},x=>x,fake),"PROBE");
 assert.equal(invoked,1);
});
test("read-only probe selectors and no newly activated fast apply",()=>{
 new vm.Script(full);
 for(const name of ["ozon_light_orders_freshness_probe","wb_current_watchdog_batch_plan_probe","wb_campaign_settings_v3_candidate_probe","wb_mature_cohort_private_probe"]){
   assert.ok(full.includes(name));
 }
 assert.doesNotMatch(full,/fastBatch\s*:\s*true/);
 const auth=full.slice(full.indexOf("function doPost"),full.indexOf("function doPost")+450);
 assert.ok(auth.includes("sellmonitorGithubWebAuth_"));
});
