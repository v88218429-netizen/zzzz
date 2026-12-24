const test=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),crypto=require("node:crypto");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
const marker="// BEGIN OZON_SKU_ACCRUAL_PRIVATE_PROBE_V1";
const block=full.slice(full.indexOf(marker),full.indexOf("// END OZON_SKU_ACCRUAL_PRIVATE_PROBE_V1"));
const sha=s=>crypto.createHash("sha256").update(String(s)).digest("hex");
const hmac=(s,k)=>crypto.createHmac("sha256",k).update(s).digest("hex");
const ts=new Date().toISOString(),today=new Date(Date.parse(ts)+3*3600000).toISOString().slice(0,10),d=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
function fixture(){
 const a=["OZON_SKU_ACCRUAL_V1","1",d,d,["11","22"],[[d,"OBSERVED_CLOSED_NOT_FINAL",4,2,1,1,0,"20.00","37.00","-7.00","-10.00","0.00","37.00","0.00","-7.00","0.00","-10.00","0.00",0,0]],[[d,"11",2,1,1,"37.00","-4.00","100.00","-45.00","-20.00","2.00",1,1,2,1,0,0,0,0,1,0,1,"33.00"],[d,"22",0,1,1,"0.00","-3.00",null,null,null,"0.00",0,0,0,0,0,0,0,0,0,0,0,"-3.00"]],[[d,"11","1","-4.00"],[d,"22","2","-3.00"]]];
 const body={action:"publish_ozon_sku_accrual",mode:"PROBE",token:"synthetic-test-secret",source:a[0],target_cabinet:"1",complete:true,completed_accounts:["1"],observed_at:ts,canonical:a};
 return sign(body);
}
function sign(b){b.source_digest=sha(JSON.stringify(b.canonical));b.signature=hmac(b.source_digest+"|"+b.observed_at+"|PROBE",b.token);return b;}
function environment(extra=[],opts={}){
 let reads=0,writes=0,grid=opts.large?{rowCount:20000,columnCount:500}:{rowCount:83,columnCount:44};
 let main={properties:{sheetId:1,title:"01_Дни",gridProperties:grid,hidden:false}};
 let native=Array.from({length:80},()=>[]);
 native[0]=[null,null,null,"fin_Profit"];native[79]=[opts.nativeSku||"11",null,null,opts.badMetric?"wrong":"fin_Profit"];
 let Sheets={Spreadsheets:{
  get:(id,params)=>{reads++;assert.equal(id,"DOM-TEST");return {spreadsheetId:opts.badTarget?"OTHER":id,sheets:[main,...extra.map(x=>({properties:x.properties}))]};},
  Values:{get:(id,r)=>{reads++;assert.equal(id,"DOM-TEST");if(r.startsWith("'01_Дни'!F3:I"))return{values:native};let found=extra.find(x=>r.startsWith("'"+x.properties.title+"'!"));assert.ok(found,r);return {values:found.values||[]};},update:()=>{writes++;throw Error("WRITE");},batchUpdate:()=>{writes++;throw Error("WRITE");}},
  batchUpdate:()=>{writes++;throw Error("WRITE");}
 }};
 let ctx={Sheets,SMC_OZON_LIGHT_V1:{"1":{id:"DOM-TEST"},"2":{id:"HZ-TEST"}},sellmonitorGithubSha256Hex_:sha,Utilities:{computeHmacSha256Signature:(s,k)=>[...Buffer.from(hmac(s,k),"hex")]},Date,Map,Set,JSON,Number,Array,Object,Math,Error,String,isFinite};
 vm.createContext(ctx);vm.runInContext(block,ctx);return{run:b=>ctx.ozSkuAccrualProbe_(b),reads:()=>reads,writes:()=>writes};
}
test("PROBE hard gate, existing dispatcher and whole source syntax",()=>{
 new vm.Script(full);
 const line=full.split("\n").find(x=>x.includes("if(action==='publish_ozon_sku_accrual')"));assert.ok(line);
 let called=0;const dispatch=new Function("action","body","sellmonitorGithubWebJson_","ozSkuAccrualProbe_",line);
 for(const body of [{},{mode:"COMPACT_LIVE"},{mode:"APPLY"},{mode:"LIVE"},{mode:"DRY_RUN"}])assert.throws(()=>dispatch("publish_ozon_sku_accrual",body,x=>x,()=>called++),/OZON_SKU_PROBE_ONLY_RELEASE/);
 assert.equal(called,0);assert.equal(dispatch("publish_ozon_sku_accrual",{mode:"PROBE"},x=>x,()=>++called),1);
 const auth=full.slice(full.indexOf("function doPost"),full.indexOf("function doPost")+1200);
 assert.ok(auth.indexOf("sellmonitorGithubWebAuth_")<auth.indexOf("publish_ozon_sku_accrual"));
 for(const name of ["publish_ozon_receipt_cohort_aggregate","ozon_light_orders_freshness_probe","wb_current_watchdog_batch_plan_probe","wb_campaign_settings_v3_candidate_probe","wb_mature_cohort_private_probe"])assert.ok(full.includes(name));
 assert.doesNotMatch(block,/\b(?:batchUpdate|appendRow|insertSheet|setValue|setValues|setProperty|deleteSheet)\s*\(/);
});
test("exact own source roster and cent reconciliation only plans hidden native rows",()=>{
 const e=environment();const r=e.run(fixture());assert.equal(r.ok,true);assert.equal(r.probe,true);assert.equal(r.native_writes,0);assert.equal(r.source_rows,4);assert.equal(r.new_rows,5);assert.equal(r.new_tabs,3);assert.equal(r.source_only_sku_day_rows,1);assert.equal(r.profit_claimed,false);assert.equal(e.writes(),0);assert.equal(e.reads(),2);
});
test("auth, target, request and freshness rejection before any sheet read",()=>{
 for(const [mut,re] of [[x=>x.mode="LIVE",/REQUEST_SCOPE/],[x=>x.spreadsheet_id="foreign",/REQUEST_SCOPE/],[x=>x.target_cabinet="2",/TARGET_SCOPE/],[x=>{x.canonical[1]="2";sign(x);},/CANONICAL_SCOPE/],[x=>x.signature="0".repeat(64),/AUTH/],[x=>{x.observed_at="2020-01-01T00:00:00Z";sign(x);},/STAMP/]]){let b=fixture(),e=environment();mut(b);assert.throws(()=>e.run(b),re);assert.equal(e.reads(),0);assert.equal(e.writes(),0);}
});
test("signed bad reconciliation, duplicate days/SKUs, and missing coverage rejected",()=>{
 for(const [mut,re] of [[x=>x.canonical[5][0][7]="21.00",/DAY_RECONCILE/],[x=>x.canonical[7][0][3]="-5.00",/FEE_RECONCILE/],[x=>x.canonical[6].push(x.canonical[6][0]),/DUP_SKU_DAY/],[x=>x.canonical[6][0][7]=null,/COMPONENT_COVERAGE/],[x=>x.canonical[5][0][1]="CURRENT_PARTIAL",/DAY_STATE/]]){let b=fixture(),e=environment();mut(b);sign(b);assert.throws(()=>e.run(b),re);assert.equal(e.writes(),0);}
});
test("native roster target and grid gates are read only",()=>{
 for(const [opts,re] of [[{nativeSku:"99"},/NATIVE_ROSTER_MISMATCH/],[{badMetric:true},/NATIVE_ROSTER_ROW/],[{badTarget:true},/TARGET/],[{large:true},/NATIVE_PLAN_LIMIT/]]){let e=environment([],opts);assert.throws(()=>e.run(fixture()),re);assert.equal(e.writes(),0);}
});
test("existing hidden tab must be exact scope and header",()=>{
 const p={sheetId:2,title:"API_Финансы_магазин_v1",hidden:false,gridProperties:{rowCount:10,columnCount:24}};
 let e=environment([{properties:p,values:[["wrong"]]}]);assert.throws(()=>e.run(fixture()),/EXISTING_GRID/);assert.equal(e.writes(),0);
 e=environment([{properties:{...p,hidden:true},values:[["wrong"]]}]);assert.throws(()=>e.run(fixture()),/EXISTING_HEADER/);assert.equal(e.writes(),0);
});
