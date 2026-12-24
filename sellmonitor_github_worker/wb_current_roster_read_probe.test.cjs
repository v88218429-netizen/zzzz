const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");new vm.Script(full);
const context={SMC_WB_INNER_SUMMARY_V1:{stores:{sanych_wb:{id:"ap"},air_wb:{id:"aa"},hozyayushka_wb:{id:"yv"}}}};
vm.createContext(context);
for(const [begin,end] of [["// WB_CURRENT_OPS_V1_BEGIN","// WB_CURRENT_OPS_V1_END"],["// WB_CURRENT_ROSTER_READ_PROBE_V1_BEGIN","// WB_CURRENT_ROSTER_READ_PROBE_V1_END"]]){
 const s=full.split(begin)[1].split(end)[0];vm.runInContext(s.slice(s.indexOf("\n")+1),context);
}
function setup(mismatch=false){
 const wb={ap:[[1,"=literal","A","pcs_ordersCount"],[1,"x","x","profit"]],aa:[[2,"0021","B","pcs_ordersCount"]],yv:[[3,"","C","pcs_ordersCount"]]};
 let calls=[];context.SpreadsheetApp={openById(id){calls.push(["native",id]);return {getSheetByName(name){assert.equal(name,"01_Дни");return {getName:()=>name,getLastRow:()=>wb[id].length+2,getRange:(r,c,n,w)=>{
   assert.deepEqual([r,c,n,w],[3,6,wb[id].length,4]);return {getValues:()=>wb[id],setValues(){throw Error("write forbidden")}};
 }}}}}};
 context.Sheets={Spreadsheets:{Values:{get(id,range,opts){calls.push(["advanced",id]);assert.equal(range,"'01_Дни'!F3:I");assert.equal(opts.valueRenderOption,"UNFORMATTED_VALUE");return {range:"'01_Дни'!F3:I"+(wb[id].length+2),values:mismatch&&id==="aa"?[[2,"other","B","pcs_ordersCount"]]:wb[id]};},update(){throw Error("write forbidden")}}}};
 return calls;
}
test("exact native vs Advanced Values map equality for three own stores, no write/source call",()=>{
 const calls=setup(),r=context.wbCurrentRosterCompare_({token:"synthetic",action:"wb_current_roster_read_probe",mode:"PROBE"});
 assert.equal(r.native_write,false);assert.equal(r.source_api,false);assert.equal(r.results.length,3);
 assert.ok(r.results.every(x=>x.exact&&x.sku_count===1&&x.native_ms>=0&&x.advanced_ms>=0));
 assert.deepEqual(calls,[["native","ap"],["advanced","ap"],["native","aa"],["advanced","aa"],["native","yv"],["advanced","yv"]]);
 assert.ok(!JSON.stringify(r).includes("=literal"));
});
test("mismatch or arbitrary caller book/scope fails; no route activation",()=>{
 setup(true);assert.throws(()=>context.wbCurrentRosterCompare_({action:"wb_current_roster_read_probe",mode:"PROBE"}),/WB_CURRENT_ROSTER_COMPARE_MISMATCH/);
 assert.throws(()=>context.wbCurrentRosterCompare_({action:"wb_current_roster_read_probe",mode:"APPLY"}),/WB_CURRENT_ROSTER_PROBE_MODE/);
 assert.throws(()=>context.wbCurrentRosterCompare_({action:"wb_current_roster_read_probe",mode:"PROBE",book:"other"}),/WB_CURRENT_ROSTER_PROBE_MODE/);
});
