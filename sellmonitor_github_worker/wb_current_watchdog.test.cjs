const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
new vm.Script(full);
const context={
 SMC_INNER_FINANCE_STORES:{
  sanych_wb:{spreadsheetId:"legacy-ap",shopKey:"ap",storeId:"sanych_wb"},
  air_wb:{spreadsheetId:"legacy-aa",shopKey:"aa",storeId:"air_wb"},
  hozyayushka_wb:{spreadsheetId:"legacy-yv",shopKey:"yv",storeId:"hozyayushka_wb"}
 },
 SMC_WB_INNER_SUMMARY_V1:{stores:{sanych_wb:{id:"light-ap"},air_wb:{id:"light-aa"},hozyayushka_wb:{id:"light-yv"}}},
 sellmonitorGithubWbSeedSpecs_:()=>[
  {sheetId:"legacy-ap",key:"TEST_AP_TOKEN"},
  {sheetId:"legacy-aa",key:"TEST_AA_TOKEN"},
  {sheetId:"legacy-yv",key:"TEST_YV_TOKEN"}
 ],
 Utilities:{formatDate(d,tz,fmt){
 const iso=new Date(d.getTime()+3*3600000).toISOString();
 return fmt==="yyyy-MM-dd"?iso.slice(0,10):iso.slice(0,19);
},sleep(){}}};
vm.createContext(context);
for(const [begin,end] of [["// WB_CURRENT_OPS_V1_BEGIN","// WB_CURRENT_OPS_V1_END"],["// WB_CURRENT_WATCHDOG_V1_BEGIN","// WB_CURRENT_WATCHDOG_V1_END"]]){
 const section=full.split(begin)[1].split(end)[0];vm.runInContext(section.slice(section.indexOf("\n")+1),context);
}
const day="2026-12-24",stamp=day+"T14:00:00+03:00",now=Date.parse(stamp)+44*60000;
const rawHeader=["Дата","Кабинет","nmId","Артикул WB","Название WB","Заказы ВБ, шт","Заказы ВБ, ₽","Переходы","Корзины","Последнее наблюдение МСК","Проверка МСК","Каталог цен ожидает SKU","Воронка вернула SKU","Свежие показатели","Есть в РНП","Покрытие","Источник"];
const viewHeader=["Дата","nmId","Артикул","Заказы ВБ, шт","Заказы ВБ, ₽","Переходы в карточку","В корзину","Реклама ВБ, ₽","Рекл. показы","Рекл. клики","CPC, ₽","Заказы SM, шт","Заказы SM, ₽","Продажи SM, шт","Выручка SM, ₽","Прибыль SM, ₽ · предв.","Штраф ВБ, ₽","Хранение ВБ, ₽","Статус / источник"];
function raw(id,alias="aa",at=stamp){return [day,alias,id,"v","title",0,0,0,0,at,at,true,true,true,true,"partial","WB_ANALYTICS_PRODUCTS_PERIOD_V1"];}
function view(at=stamp){let r=Array(19).fill("");r[0]=day;r[2]="Весь магазин";r[18]="SM 13:00 | WB_CUR:"+at+"; WB products API";return [[],[],[],viewHeader,r];}
test("fresh only when raw and visible store share exact current check; strict >45 minute threshold",()=>{
 let rows=[rawHeader,raw(101),raw(102)];
 assert.equal(context.wbCurrentWatchdogFresh_(rows,view(),"aa",day,now),true);
 assert.equal(context.wbCurrentWatchdogFresh_(rows,view(),"aa",day,Date.parse(stamp)+45*60000),true);
 assert.equal(context.wbCurrentWatchdogFresh_(rows,view(),"aa",day,Date.parse(stamp)+45*60000+1),false);
 assert.equal(context.wbCurrentWatchdogFresh_(rows,view(day+"T13:59:00+03:00"),"aa",day,now),false);
 assert.equal(context.wbCurrentWatchdogFresh_([rawHeader,raw(101),raw(102,"aa",day+"T13:59:00+03:00")],view(),"aa",day,now),false);
 assert.equal(context.wbCurrentWatchdogFresh_([rawHeader],view(),"aa",day,now),false);
 assert.throws(()=>context.wbCurrentWatchdogFresh_([rawHeader,raw(101,"ap")],view(),"aa",day,now),/WB_WATCHDOG_RAW_SCOPE/);
 assert.throws(()=>context.wbCurrentWatchdogFresh_([rawHeader,raw(101),raw(101)],view(),"aa",day,now),/WB_WATCHDOG_RAW_DUP/);
 assert.throws(()=>context.wbCurrentWatchdogFresh_(rows,[...view(),view()[4]],"aa",day,now),/WB_WATCHDOG_DUP_STORE/);
});
test("source parser requires currency/date/unique IDs; missing metrics are absent, zero is real",()=>{
 const product=(id,fields={})=>({product:{nmId:id,vendorCode:"07,09,2022",title:"test"},statistic:{selected:{period:{start:day,end:day},orderCount:0,orderSum:0,openCount:0,cartCount:0,...fields}}});
 let seen={},rows=[],metadata=[];
 assert.equal(context.wbCurrentWatchdogExtract_({data:{currency:"RUB",products:[product(101),product(102,{cartCount:null})]}},day,seen,rows,metadata),2);
 assert.deepEqual(JSON.parse(JSON.stringify(rows)),[[101,0,0,0,0]]);
 assert.equal(metadata[0][1],"07,09,2022");
 for(const v of [{data:{currency:"USD",products:[product(103)]}},{data:{currency:"RUB",products:[product(101)]}},{data:{currency:"RUB",products:[product(103,{period:{start:"2026-12-23",end:day}})]}},{data:{currency:"RUB",products:[product(104,{orderCount:-1})]}}])
  assert.throws(()=>context.wbCurrentWatchdogExtract_(v,day,seen,rows,metadata),/WB_WATCHDOG_/);
});
test("token lookup is exact account-specific namespaced existing properties only",()=>{
 let calls=[];context.PropertiesService={getUserProperties:()=>({getProperty:k=>(calls.push(k),null)}),getScriptProperties:()=>({getProperty:k=>(calls.push(k),k.includes("TEST_AA_TOKEN")?"a".repeat(25):null)})};
 assert.equal(context.wbCurrentWatchdogToken_("aa"),"a".repeat(25));assert.equal(calls.length,2);assert.equal(calls[0],calls[1]);assert.ok(calls[0].startsWith("SMC__"));
 assert.throws(()=>context.wbCurrentWatchdogToken_("yv"),/WB_WATCHDOG_TOKEN_MISSING/);
 assert.throws(()=>context.wbCurrentWatchdogToken_("other"),/WB_WATCHDOG_ALIAS/);
});
test("native watchdog proof executes the actual publisher probe path without any lease, property or sheet mutation",()=>{
 const ts=Date.now(),d=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","yyyy-MM-dd"),at=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","ISO")+"+03:00";
 const payload={alias:"aa",source:"WB_ANALYTICS_PRODUCTS_PERIOD_V1",day:d,observed_at:at,probe:true,catalog:[101],observed_catalog:[101],rows:[[101,0,0,0,0]],metadata:[[101,"v","t"]]};
 context.wbCurrentWatchdogCollect_=()=>payload;
 context.PropertiesService={getScriptProperties(){throw Error("unexpected property access")},getUserProperties(){throw Error("unexpected property access")}};
 context.LockService={getUserLock(){throw Error("unexpected lock")}};
 context.wbCurrentOpsClaim_=()=>{throw Error("unexpected claim")};
 let reads=0;
 const readSheet=(name,values,last)=>({getName:()=>name,getLastRow:()=>last,getMaxRows:()=>100,getMaxColumns:()=>19,
   getRange:()=>({getValues:()=>{reads++;return values;},setValues(){throw Error("unexpected write")},setNumberFormat(){throw Error("unexpected format")}}),
   insertRowsAfter(){throw Error("unexpected resize")}});
 context.SpreadsheetApp={openById:id=>({getId:()=>id,getSheetByName:name=>{
   if(name==="01_Дни")return readSheet(name,[[id==="light-aa"?101:id==="light-ap"?201:301,"v","t","pcs_ordersCount"]],3);
   assert.equal(id,"light-aa");
   if(name==="00_Оперативный_срез")return readSheet(name,[[],[],[],viewHeader],4);
   if(name==="119_WB_Текущий_API")return readSheet(name,[rawHeader],1);
   throw Error("unexpected sheet");
 },insertSheet(){throw Error("unexpected new sheet")}})};
 const result=context.wbCurrentWatchdogNativeProbe_("aa");
 assert.equal(result.ok,true);assert.equal(result.probe,true);assert.equal(result.readback,false);assert.equal(result.matched,1);assert.equal(reads,5);
});
test("read-only probe changes neither trigger nor properties; install requires explicit confirmation and native proof, one exact trigger",()=>{
 let props=new Map(),triggers=[],writes=0,probes=0,canPass=true;
 context.PropertiesService={getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>{writes++;props.set(k,v)}})};
 context.wbCurrentWatchdogNativeProbe_=alias=>{probes++;if(!canPass)throw Error("WB_WATCHDOG_HTTP_403");return {ok:true,alias,source_rows:70,requested:104,matched:70,probe:true,readback:false};};
 context.ScriptApp={getProjectTriggers:()=>triggers,newTrigger:name=>({timeBased:()=>({everyMinutes:n=>({create:()=>{assert.equal(n,15);triggers.push({getHandlerFunction:()=>name});}})})})};
 context.LockService={getUserLock:()=>({tryLock:()=>true,releaseLock(){}})};
 const p=context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"PROBE"},"PROBE");
 assert.equal(p.matched,70);assert.equal(writes,0);assert.equal(triggers.length,0);
 assert.throws(()=>context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"INSTALL"},"INSTALL"),/WB_WATCHDOG_INSTALL_CONFIRM/);
 canPass=false;assert.throws(()=>context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"INSTALL",confirm:"WB_CURRENT_WATCHDOG_V1"},"INSTALL"),/WB_WATCHDOG_HTTP_403/);assert.equal(triggers.length,0);
 canPass=true;for(let i=0;i<2;i++)assert.equal(context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"INSTALL",confirm:"WB_CURRENT_WATCHDOG_V1"},"INSTALL").trigger_count,1);
 assert.equal(triggers.length,1);assert.equal(triggers[0].getHandlerFunction(),"wbCurrentWatchdogAa_");assert.equal(probes,4);
 assert.equal(context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"STATUS"},"STATUS").enabled,true);
});
test("publisher performs watchdog second freshness check under real claim before any write",()=>{
 const ts=Date.now(),d=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","yyyy-MM-dd"),at=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","ISO")+"+03:00";
 let claimed=false,released=false,checks=0;
 context.wbCurrentOpsClaim_=alias=>{assert.equal(alias,"aa");claimed=true;return {key:"aa",token:"test"}};
 context.wbCurrentOpsRelease_=()=>{released=true;claimed=false;};
 context.SpreadsheetApp={openById:id=>({getId:()=>id,getSheetByName(){throw Error("unexpected write/read after freshness skip")}})};
 context.wbCurrentWatchdogBookFresh_=()=>{assert.equal(claimed,true);checks++;return true;};
 const payload={alias:"aa",source:"WB_ANALYTICS_PRODUCTS_PERIOD_V1",day:d,observed_at:at,probe:false,catalog:[101],observed_catalog:[101],rows:[[101,0,0,0,0]],metadata:[[101,"v","t"]]};
 const result=context.sellmonitorGithubPublishWbCurrentOps_(payload,{watchdog:true});
 assert.equal(result.skippedFresh,true);assert.equal(result.readback,false);assert.equal(checks,1);assert.equal(released,true);
});

test("native batch-plan probe is exact owner read-only, no native write, trigger or property mutation",()=>{
 const ts=Date.now(),d=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","yyyy-MM-dd"),at=context.Utilities.formatDate(new Date(ts),"Europe/Moscow","ISO")+"+03:00";
 const payload={alias:"aa",source:"WB_ANALYTICS_PRODUCTS_PERIOD_V1",day:d,observed_at:at,probe:true,catalog:[101],observed_catalog:[101],rows:[[101,2,350,10,3]],metadata:[[101,"0021","=literal"]]};
 context.wbCurrentWatchdogCollect_=alias=>{assert.equal(alias,"aa");return payload;};
 context.PropertiesService={getScriptProperties:()=>({getProperty(){return null},setProperty(){throw Error("unexpected property write")}})};
 context.ScriptApp={getProjectTriggers(){throw Error("unexpected trigger access")},newTrigger(){throw Error("unexpected trigger")}};
 context.wbCurrentOpsClaim_=()=>{throw Error("unexpected lease")};context.wbCurrentOpsRelease_=lease=>{assert.equal(lease,null)};
 context.Sheets={Spreadsheets:{batchUpdate(){throw Error("unexpected batch write")},Values:{batchGet(){throw Error("unexpected batch readback")}}}};
 const readSheet=(name,values,last,id)=>({getName:()=>name,getSheetId:()=>id,getLastRow:()=>last,getMaxRows:()=>100,getMaxColumns:()=>19,
   getRange:()=>({getValues:()=>values,setValues(){throw Error("unexpected write")},setNumberFormat(){throw Error("unexpected format")}}),insertRowsAfter(){throw Error("unexpected resize")}});
 context.SpreadsheetApp={openById:id=>({getId:()=>id,getSheetByName:name=>{
   if(name==="01_Дни")return readSheet(name,[[id==="light-aa"?101:id==="light-ap"?201:301,"v","t","pcs_ordersCount"]],3,1);
   assert.equal(id,"light-aa");
   if(name==="00_Оперативный_срез")return readSheet(name,[[],[],[],viewHeader],4,2);
   if(name==="119_WB_Текущий_API")return readSheet(name,[rawHeader],1,3);
   throw Error("unexpected tab");
 },insertSheet(){throw Error("unexpected sheet creation")}})};
 const r=context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"BATCH_PLAN_PROBE"},"BATCH_PLAN_PROBE");
 assert.equal(r.probe,true);assert.equal(r.native_write,false);assert.equal(r.matched,1);assert.equal(r.plan.gridGrowth,false);
 assert.equal(r.plan.valueCells,33);assert.ok(r.plan.requestCount>0);assert.ok(r.plan.readRanges>0);
 assert.throws(()=>context.wbCurrentWatchdogAdmin_({alias:"aa",mode:"BATCH_APPLY"},"BATCH_APPLY"),/WB_WATCHDOG_MODE/);
});
