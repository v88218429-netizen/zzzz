'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/SELLMONITOR_GITHUB_WORKER.gs','utf8');
const section=source.split('// BEGIN OZON_LIGHT_ORDERS_FRESHNESS_PROBE_V1')[1].split('// END OZON_LIGHT_ORDERS_FRESHNESS_PROBE_V1')[0];
const head=['Дата','Заказы','Отправления','Штук','SKU','Строки','Статус','Срез UTC','Сумма заказов, ₽ (полное покрытие)','Единиц с подтверждённой ценой','Строк с полной ценой','Покрытие суммы','Срез цены UTC'];
const now='2026-01-02T10:00:00Z',today='2026-01-02';
function row(date=today,stamp='2026-01-02T09:00:00Z',state='CURRENT',price='COMPLETE_RUB',priceStamp=stamp){return [date,99,999,9999,777,333,state,stamp,123.45,99,99,price,priceStamp];}
function setup(rows=[row()],options={}){
 const reads=[],opens=[];
 class FixedDate extends Date {constructor(...a){super(...(a.length?a:[now]));}}
 const sh={
  getMaxColumns:()=>13,getLastRow:()=>rows.length+1,
  getRange(r,c,n,w){reads.push([r,c,n,w]);
   if(r!==1 && !([1,7,12].includes(c)))throw Error('READ_PRIVATE_VALUE');
   if(r===1&&c===1)return {getValues:()=>[options.header||head]};
   if(c===7&&options.move&&reads.filter(x=>x[1]===7).length>1)return{getValues:()=>[['CURRENT','2026-01-02T09:01:00Z']]};
   return {getValues:()=>rows.slice(r-2,r-2+n).map(x=>x.slice(c-1,c-1+w))};
  }
 };
 const context=vm.createContext({Date:FixedDate,Utilities:{formatDate(d){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}},
 SpreadsheetApp:{openById(id){opens.push(id);if(options.fail)throw Error('secret-sensitive-locator');return{getId:()=>options.wrongId?'wrong':id,getSheetByName:n=>n==='API_Заказы_магазин'?sh:null};}},
 SMC_OZON_LIGHT_V1:{'1':{id:'synthetic-dom'},'2':{id:'synthetic-hz'}}});
 vm.runInContext(section,context);
 const call=(cabinet='1',extra={})=>context.ozLightOrdersFreshnessProbe_({token:'synthetic',action:'ozon_light_orders_freshness_probe',target_cabinet:cabinet,...extra});
 return{call,reads,opens};
}
test('exact private native evidence for own cabinet; no values or raw IDs in response',()=>{
 for(const c of ['1','2']){const x=setup([row('2026-01-01','2026-01-01T09:00:00Z','CLOSED'),row()]);const y=x.call(c);
 assert.equal(y.ok,true);assert.equal(y.native_readback,true);assert.equal(y.row_found,true);assert.equal(y.today,today);assert.equal(y.cabinet,c);assert.equal(y.observed_at,'2026-01-02T09:00:00.000Z');assert.deepEqual(x.opens,[c==='1'?'synthetic-dom':'synthetic-hz']);assert(!JSON.stringify(y).includes('123.45'));assert(!JSON.stringify(y).includes('synthetic-dom'));assert(x.reads.every(x=>x[0]===1||[1,7,12].includes(x[1]))); }
});
test('scope fails before opening another sheet or using caller date/locator',()=>{
 const x=setup();for(const args of [['9',{}],['1',{spreadsheet_id:'other'}],['1',{date:'2026-01-01'}],['1',{action:'other'}]])assert.equal(x.call(...args).error,'OZON_FRESHNESS_SCOPE');assert.equal(x.opens.length,0);
});
test('missing today is verified absence, not zero orders or guessed stamp',()=>{
 const x=setup([row('2026-01-01','2026-01-01T09:00:00Z','CLOSED')]),y=x.call();assert.equal(y.ok,true);assert.equal(y.row_found,false);assert.equal(y.state,'TODAY_ROW_MISSING');assert.equal(y.observed_at,null);
});
test('duplicates, bad/empty keys and future dates reject',()=>{
 for(const rows of [[row(),row()],[row('bad')],[row('')],[row('2026-01-03')]])assert.equal(setup(rows).call().error,'OZON_FRESHNESS_BAD_AXIS');
});
test('unknown, missing, wrong-day or future stamp rejects current row',()=>{
 for(const v of ['bad','','2026-01-01T10:00:00Z','2026-01-02T10:02:00Z'])assert.equal(setup([row(today,v)]).call().error,'OZON_FRESHNESS_CURRENT_ROW');
});
test('partial price and absent source state remain explicitly labeled',()=>{
 let y=setup([row(today,'2026-01-02T09:00:00Z','CURRENT','PARTIAL_RUB')]).call();assert.equal(y.price_state,'PARTIAL_RUB');
 y=setup([row(today,'2026-01-02T09:00:00Z','ABSENT_IN_COMPLETE_EXPORT','ABSENT_PRICE')]).call();assert.equal(y.state,'ABSENT_IN_COMPLETE_EXPORT');
});
test('changed native state and bad headers/target fail closed',()=>{
 assert.equal(setup([row()],{move:true}).call().error,'OZON_FRESHNESS_CHANGED_DURING_READ');
 assert.equal(setup([row()],{header:['no']}).call().error,'OZON_FRESHNESS_HEADER');
 assert.equal(setup([row()],{wrongId:true}).call().error,'OZON_FRESHNESS_TARGET');
 assert.equal(setup([row()],{fail:true}).call().error,'OZON_FRESHNESS_NATIVE_READ_FAILED');
});
test('auth fence precedes new action, no health/trigger mutation in section',()=>{
 const auth=source.indexOf('sellmonitorGithubWebAuth_(body.token || body.key, action)');
 const route=source.indexOf("if (action === 'ozon_light_orders_freshness_probe')");
 assert(auth>=0&&route>auth);
 assert(!/\.(setValues|setValue|insertSheet|deleteSheet|clearContent|setProperty|newTrigger)\(/.test(section));
});

test('live proof is one-time read-only deploy marker, never a publisher or recurring event',()=>{
 const y=fs.readFileSync(__dirname+'/../.github/workflows/ozon-native-freshness-exact-proof.yml','utf8');
 assert(y.includes('Sellmonitor GitHub worker deploy'));
 assert(y.includes("github.event.workflow_run.conclusion == 'success'"));
 assert(y.includes("[ozon-native-freshness-probe]"));
 assert(y.includes("github.event.workflow_run.event == 'push'"));
 assert(!/\n  (schedule|push|workflow_dispatch):/.test(y));
 assert(!/publish_ozon|actions\/workflows\/.*dispatches|Sheets\.Spreadsheets/.test(y));
 assert(y.includes("cabinet: ['1','2']"));
});
