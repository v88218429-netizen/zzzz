const test=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const root=path.join(__dirname,"..",".github","workflows"),marker="[fbs-capacity-guard-only]",repo="v88218429-netizen/zzzz";
function lines(name){return fs.readFileSync(path.join(root,name),"utf8").split("\n");}
function strip(s){s=s.trim().replace(/^if:\s*/,"").replace(/\s+#.*$/,"");if(s.startsWith("${{"))s=s.slice(3,-2).trim();return s;}
function job(name,j){const a=lines(name),start=a.indexOf("  "+j+":");assert.ok(start>=0,name+" "+j);for(let i=start+1;i<a.length&&!/^  [a-zA-Z0-9_-]+:\s*$/.test(a[i]);i++)if(/^    if:/.test(a[i])){if(a[i].includes(">-")){let b=[];for(let n=i+1;n<a.length&&/^      \S/.test(a[n]);n++)b.push(a[n].trim());return b.join(" ");}return strip(a[i]);}throw Error("Missing job condition "+name+" "+j);}
function step(name,n){let a=lines(name),i=a.findIndex(x=>x.trim()==="- name: "+n);assert.ok(i>=0);assert.match(a[i+1],/^        if:/);return strip(a[i+1]);}
function evaluate(expr,event,msg="",opt={}){
 const run={event:"push",conclusion:opt.conclusion||"success",head_branch:opt.head_branch||"mainggg",head_repository:{full_name:opt.head_repo||repo},repository:{full_name:opt.source_repo||repo},head_commit:{message:msg}};
 const github={repository:opt.repo||repo,ref:opt.ref||"refs/heads/mainggg",event_name:event,event:{head_commit:{message:msg},workflow_run:run,pull_request:{number:1}}};
 const inputs={resume_attempt:"0",resume_store:"all",resume_phase:"source",mode:"probe",...(opt.inputs||{})};
 const needs={publish:{result:opt.result||"failure"},eligible:{outputs:{run:"true"}}};
 const contains=(a,b)=>Array.isArray(a)?a.includes(b):String(a??"").includes(b);
 return Boolean(new Function("github","inputs","needs","contains","fromJSON","always","return ("+expr+");")(github,inputs,needs,contains,JSON.parse,()=>true));
}
function yes(e,event,msg,opt){assert.equal(evaluate(e,event,msg,opt),true);}
function no(e,event,msg,opt){assert.equal(evaluate(e,event,msg,opt),false);}
function gate(e,normal={}){no(e,"push",marker+(normal.push||""),normal.opt);no(e,"workflow_run",marker+(normal.run||""),normal.opt);}
test("Ozon normal source and bounded recovery skip only dedicated event marker",()=>{
 let p=job("ozon-summary-orders-sync.yml","publish"),r=job("ozon-summary-orders-sync.yml","recover");
 gate(p);gate(r);yes(p,"push","normal");no(p,"push","[skip-ozon-summary]");yes(p,"workflow_run","normal");no(p,"workflow_run","normal",{conclusion:"failure"});
 yes(p,"schedule",marker);yes(p,"workflow_dispatch",marker);
 yes(r,"schedule","normal",{result:"failure"});no(r,"schedule","normal",{result:"success"});
 no(r,"workflow_dispatch","normal",{inputs:{resume_attempt:"5"}});no(r,"workflow_dispatch","normal",{inputs:{resume_store:"ДОМ",resume_phase:"source",resume_attempt:"3"}});
 yes(r,"workflow_dispatch","normal",{inputs:{resume_store:"ДОМ",resume_phase:"source",resume_attempt:"2"}});
});
test("Ozon Performance and WB content existing schedule/manual behavior remains",()=>{
 let o=job("ozon-performance-probe.yml","eligible"),w=job("wb-content-manager-sync.yml","sync");
 no(o,"workflow_run",marker);yes(o,"workflow_run","normal");no(o,"workflow_run","normal",{conclusion:"failure"});yes(o,"schedule",marker);yes(o,"workflow_dispatch",marker);
 gate(w);yes(w,"workflow_run","normal");no(w,"workflow_run","normal",{conclusion:"failure"});yes(w,"push","normal");no(w,"push","[sanych-catalog-schedule-only]");yes(w,"schedule",marker);yes(w,"workflow_dispatch",marker);
});
test("WB current source, finance source and recovery preserve previous opt-ins and skip dedicated marker",()=>{
 let c=job("wb-current-funnel-light.yml","probe"),f=job("wb-sellmonitor-finance-publish.yml","publish"),r=job("wb-sellmonitor-finance-publish.yml","recover");
 gate(c,{push:"[wb-current-first-apply]",run:"[wb-current-retry-ap]"});yes(c,"workflow_run","normal");no(c,"workflow_run","normal",{conclusion:"failure"});yes(c,"schedule",marker);yes(c,"workflow_dispatch",marker);
 no(c,"push","normal");yes(c,"push","[wb-current-first-apply]");yes(c,"push","normal",{ref:"refs/heads/wb-current-funnel-light-safe"});
 gate(f,{run:"[publish-sellmonitor]"});gate(r);yes(f,"push","normal");no(f,"push","[skip-finance-publish]");yes(f,"workflow_run","[publish-sellmonitor]");no(f,"workflow_run","normal");yes(f,"schedule",marker);yes(f,"workflow_dispatch",marker);
 no(f,"workflow_dispatch","normal",{inputs:{resume_attempt:"2"}});no(f,"workflow_dispatch","normal",{inputs:{resume_attempt:"3"}});
 yes(r,"schedule","normal",{result:"failure"});yes(r,"schedule","normal",{result:"cancelled"});no(r,"schedule","normal",{result:"success"});
});
test("WB runtime and downstream read bridges skip dedicated cascade only",()=>{
 let w=job("wb-github-runtime.yml","run");no(w,"push",marker);yes(w,"push","normal");no(w,"push","[skip-wb-runtime]");yes(w,"schedule",marker);yes(w,"workflow_dispatch",marker);
 for(let n of ["wb-ai-manager-production-smoke.yml","wb-sheets-bridge-smoke.yml"]){let s=job(n,"smoke");no(s,"workflow_run",marker);yes(s,"workflow_run","normal");yes(s,"workflow_dispatch",marker);}
});
test("deploy remains eligible but optional token and actual worker ticks cannot run on dedicated marker",()=>{
 const file="sellmonitor-github-deploy.yml",seed=step(file,"Seed client WB tokens from GitHub Secrets"),t=step(file,"Verify finance tick for each WB store"),w=step(file,"Run one authenticated worker tick"),deploy=step(file,"Push and redeploy stable adapter");
 no(seed,"push",marker+"[seed-tokens]");yes(seed,"push","[seed-tokens]");no(seed,"push","normal");
 for(let e of [t,w]){no(e,"push",marker+"[inner-finance-tick]");yes(e,"push","[inner-finance-tick]");no(e,"push","normal");yes(e,"workflow_dispatch",marker);}
 yes(deploy,"push",marker);
});
test("existing discrete read-only/other source proof selectors remain distinct",()=>{
 for(let [n,j,old] of [
 ["integrated-private-probes.yml","probe","[integrated-private-probes-readonly]"],
 ["integrated-native-readonly-probes.yml","probe","[integrated-native-readonly-probes]"],
 ["ozon-sku-accrual-private-probe.yml","probe","[ozon-sku-accrual-private-probe-readonly]"],
 ["ozon-native-freshness-exact-proof.yml","proof","[ozon-native-freshness-probe]"],
 ["ozon-receipt-cohort-aggregate-probe.yml","probe","[ozon-receipt-cohort-aggregate-probe]"],
 ["wb-content-roster-private-light.yml","capture","[wb-content-roster-capture]"],
 ["wb-current-watchdog-admin.yml","admin","[wb-current-fast-plan-probe]"],
 ["wb-campaign-v3-private-probe.yml","probe","[wb-campaign-v3-private-candidate-probe]"],
 ["wb-mature-cohort-private-probe.yml","probe","[wb-mature-cohort-private-probe]"],
 ["wb-fbs-archive-read-only-probe.yml","inspect","[fbs-archive-read-only-probe]"],
 ["wb-fbs-status-only-pilot.yml","poll","[fbs-hz-status-pilot]"],
 ["wb-fbs-native-watchdog-proof.yml","probe","[fbs-status-native-watchdog-probe]"]
 ]){let e=job(n,j);no(e,"workflow_run",marker);yes(e,"workflow_run",old);}
 no(job("sellmonitor-sanych-precise-release.yml","release"),"push",marker);
});


test("capacity guard only trusted deploy orchestrator, zero source or unrelated native probe",()=>{
 let e=job("wb-fbs-capacity-guard-proof.yml","verify");
 yes(e,"workflow_run",marker);no(e,"workflow_run","normal");no(e,"push",marker);no(e,"workflow_dispatch",marker);no(e,"schedule",marker);
 no(e,"workflow_run",marker,{conclusion:"failure"});no(e,"workflow_run",marker,{head_branch:"other"});no(e,"workflow_run",marker,{head_repo:"outside/other"});
 for(const old of ["[integrated-native-readonly-probes]","[ozon-sku-accrual-private-probe-readonly]","[ozon-atomic-plan-only]","[wb-current-roster-read-probe]","[integrated-private-probes-readonly]","[ozon-native-freshness-probe]","[publish-sellmonitor]","[seed-tokens]","[inner-finance-tick]","[fbs-status-native-watchdog-probe]"])
   no(e,"workflow_run",marker+old);
 for(let [n,j,old] of [["integrated-private-probes.yml","probe","[integrated-private-probes-readonly]"],["integrated-native-readonly-probes.yml","probe","[integrated-native-readonly-probes]"],["ozon-sku-accrual-private-probe.yml","probe","[ozon-sku-accrual-private-probe-readonly]"],["wb-current-roster-read-probe.yml","probe","[wb-current-roster-read-probe]"],["wb-current-watchdog-admin.yml","admin","[wb-current-fast-plan-probe]"]]){
   no(job(n,j),"workflow_run",marker);no(job(n,j),"workflow_run",marker+old);
 }
});
