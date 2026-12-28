const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx={};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'SANYCH_LIGHT_CLOSED_DAY_V1.gs'),'utf8'),ctx);
const d='2026-12-25', store='sanych_wb';
function s(nm, extra={}) {return {store_id:store,day:d,nextDay:'2026-12-26',nmId:String(nm),days:1,record_key:store+'|'+d+'|2026-12-26|'+nm,trust_status:'FACTUAL_INNER_ANALYTICS',source:'SELLMONITOR_INNER_MCP',profit_rub:3,revenue_rub:10,returns_revenue_rub:0,...extra};}
function t(nm, metric,row,value='',formula='') {return {level:nm==='SHOP'?'МАГАЗИН':'SKU',nmId:nm,metric,row,value,formula};}
function call(source,targets){return ctx.sanychLightPlanV1_(source,targets,d,store);}
let records=[s(1),s(2,{profit_rub:5,revenue_rub:'',returns_revenue_rub:2})];
let p=call(records,[t('1','fin_Profit',3),t('1','fin_sales_total_sum',4,99),t('1','fin_SPP_Rate',5),t('2','newfin_retail_price_withdisc_return',6),t('2','fin_Profit',7,'','=KEEP()'),t('SHOP','fin_Profit',8),t('SHOP','fin_sales_total_sum',9),t('1','pcs_ordersCount',10),t('1','ctr_ads_unknown',11)]);
assert.deepEqual(JSON.parse(JSON.stringify(p.patch)),[{row:3,value:3},{row:6,value:2},{row:8,value:8}]);
assert.equal(p.conflict,1);assert.equal(p.protected,1);assert.equal(p.unknown,2);
assert.throws(()=>call([s(1),s(1)],[t('1','fin_Profit',3)]),/SOURCE_KEY/);
assert.throws(()=>call([s(1,{trust_status:'PARTIAL_COVERAGE'})],[t('1','fin_Profit',3)]),/SOURCE_NOT_EXACT/);
assert.throws(()=>call(records,[t('1','fin_Profit',3)]),/UNMAPPED_SOURCE_SKU/);
assert.throws(()=>call([s(1)],[t('1','fin_Profit',3),t('1','fin_Profit',4)]),/TARGET_DUPLICATE_KEY/);
assert.throws(()=>call([s(1,{day:'2026-12-26'})],[t('1','fin_Profit',3)]),/SOURCE_SCOPE/);
p=call([s(1)],[t('1','fin_Profit',3,3),t('SHOP','fin_Profit',4,3)]);
assert.equal(p.patch.length,0);assert.equal(p.unchanged,2);
console.log('SANYCH_LIGHT_FIXTURE_PASS');
