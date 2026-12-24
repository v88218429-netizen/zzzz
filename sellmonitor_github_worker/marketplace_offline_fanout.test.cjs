const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const root=path.join(__dirname,"..",".github","workflows"),repo="v88218429-netizen/zzzz";
const pairs=[["wb-current-funnel-light.yml","probe"],["wb-current-watchdog-admin.yml","admin"],["wb-campaign-v3-private-probe.yml","probe"],["wb-mature-cohort-private-probe.yml","probe"],["integrated-private-probes.yml","probe"],["wb-current-roster-read-probe.yml","probe"],["integrated-native-readonly-probes.yml","probe"],["ozon-sku-accrual-private-probe.yml","probe"]],markers=["[integrated-private-probes-readonly]","[integrated-native-readonly-probes]","[ozon-sku-accrual-private-probe-readonly]","[ozon-native-freshness-probe]","[wb-current-fast-plan-probe]","[wb-campaign-v3-private-candidate-probe]","[wb-mature-cohort-private-probe]","[wb-current-roster-read-probe]","[ozon-atomic-plan-only]","[ozon-receipt-cohort-aggregate-probe]","[fbs-capacity-guard-only]"];
function expr(file,j){let a=fs.readFileSync(path.join(root,file),"utf8").split("\n"),start=a.indexOf("  "+j+":");assert.ok(start>=0);
 for(let i=start+1;i<a.length&&!/^  [a-zA-Z0-9_-]+:\s*$/.test(a[i]);i++)if(/^    if:/.test(a[i])){
   if(a[i].includes(">-")){let b=[];for(let n=i+1;n<a.length&&/^      \S/.test(a[n]);n++)b.push(a[n].trim());return b.join(" ");}
   return a[i].trim().replace(/^if:\s*/,"").replace(/^\$\{\{\s*|\s*\}\}$/g,"");
 }throw Error("missing "+file+" "+j);
}
function evalGate(s,event,msg="",opt={}){
 const run={event:opt.runEvent||"push",conclusion:opt.conclusion||"success",head_branch:opt.branch||"mainggg",head_repository:{full_name:opt.headRepo||repo},repository:{full_name:opt.sourceRepo||repo},head_commit:{message:msg}};
 const github={repository:opt.repo||repo,ref:opt.ref||"refs/heads/mainggg",event_name:event,event:{head_commit:{message:msg},workflow_run:run,pull_request:{number:1}}};
 const inputs={mode:"probe",scope:"all",...(opt.inputs||{})};
 const contains=(a,b)=>Array.isArray(a)?a.includes(b):String(a??"").includes(b);
 return Boolean(new Function("github","inputs","contains","return ("+s+");")(github,inputs,contains));
}
test("every measured offline job keeps PR/ordinary CI, manual and schedule behavior",()=>{
 for(const [file,j] of pairs){const o=expr(file,"offline");
   for(const event of ["pull_request","workflow_dispatch","schedule"])assert.equal(evalGate(o,event,markers[1]),true,file+" "+event);
   assert.equal(evalGate(o,"push","normal"),true,file+" ordinary push");
   for(const marker of markers)assert.equal(evalGate(o,"pull_request",marker),true,file+" PR marker");
 }
});
test("on workflow_run offline eligibility exactly equals actual source/admin eligibility",()=>{
 const msgs=["normal",...markers,"[wb-current-watchdog-probe]","[wb-current-retry-ap]","[publish-sellmonitor]","[wb-current-first-apply]",markers[1]+"[wb-current-retry-ap]",markers[2]+markers[0],"[fbs-capacity-guard-only]"+markers[0],"[fbs-capacity-guard-only]"+markers[1]];
 for(const [file,j] of pairs){let o=expr(file,"offline"),p=expr(file,j);
   for(const msg of msgs)for(const opt of [{},{conclusion:"failure"},{branch:"other"},{headRepo:"outside/other"},{sourceRepo:"outside/other"},{runEvent:"workflow_dispatch"}])
     assert.equal(evalGate(o,"workflow_run",msg,opt),evalGate(p,"workflow_run",msg,opt),file+" "+msg+" "+JSON.stringify(opt));
 }
});
test("dedicated source-only push runs offline only if its actual job is eligible; live markers unchanged",()=>{
 for(const [file,j] of pairs){const o=expr(file,"offline"),p=expr(file,j);
   for(const m of markers)assert.equal(evalGate(o,"push",m),evalGate(p,"push",m),file+" "+m);
   for(const m of ["[wb-current-watchdog-install]","[wb-current-refresh-all]","[wb-current-first-apply]"])assert.equal(evalGate(o,"push",m),true,file+" ordinary live CI");
 }
});
test("new integrated deploy only runs its own offline proof; normal deploy keeps existing current probe",()=>{
 const selected=m=>pairs.filter(([f])=>evalGate(expr(f,"offline"),"workflow_run",m)).map(([f])=>f);
 assert.deepEqual(selected("[integrated-native-readonly-probes]"),["integrated-native-readonly-probes.yml"]);
 assert.deepEqual(selected("[ozon-sku-accrual-private-probe-readonly]"),["ozon-sku-accrual-private-probe.yml"]);
 assert.deepEqual(selected("normal"),["wb-current-funnel-light.yml"]);
 assert.deepEqual(selected("[fbs-capacity-guard-only]"),[]);
});

test("runtime downstream smoke only uses successful trusted default runtime; manual unchanged",()=>{
 for(const file of ["wb-ai-manager-production-smoke.yml","wb-sheets-bridge-smoke.yml"]){const gate=expr(file,"smoke");
   assert.equal(evalGate(gate,"workflow_dispatch","normal"),true,file+" manual");
   for(const event of ["push","schedule","workflow_dispatch"])assert.equal(evalGate(gate,"workflow_run","normal",{runEvent:event}),true,file+" trusted "+event);
   for(const conclusion of ["failure","cancelled","skipped","neutral","timed_out","action_required","stale"])assert.equal(evalGate(gate,"workflow_run","normal",{conclusion}),false,file+" "+conclusion);
   for(const opt of [{branch:"other"},{headRepo:"outside/other"},{sourceRepo:"outside/other"}])assert.equal(evalGate(gate,"workflow_run","normal",opt),false,file+" "+JSON.stringify(opt));
   for(const marker of ["[skip-wb-runtime]","[ozon-sku-accrual-private-probe-readonly]","[integrated-native-readonly-probes]","[fbs-capacity-guard-only]"])assert.equal(evalGate(gate,"workflow_run",marker),false,file+" "+marker);
 }
});
