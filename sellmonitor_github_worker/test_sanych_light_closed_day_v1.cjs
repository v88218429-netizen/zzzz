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
assert.equal(p.conflict,1);assert.equal(p.protected,1);assert.equal(p.unknown,2);assert.equal(p.coverage.fin_Profit.planned,2);assert.equal(p.coverage.fin_Profit.protected,1);
const excluded=call([s(1,{stock_qty_snapshot:999,stock_prime_cost_snapshot_rub:123,orders_qty:10,net_sales_qty:2})],[t('1','fin_Profit',3),t('1','stocks_quantity',4),t('1','stock_purch',5),t('1','reductOrdToSale',6)]);assert.equal(excluded.patch.length,1);assert.equal(excluded.unsupported,3);
assert.throws(()=>call([s(1),s(1)],[t('1','fin_Profit',3)]),/SOURCE_KEY/);
assert.throws(()=>call([s(1,{trust_status:'PARTIAL_COVERAGE'})],[t('1','fin_Profit',3)]),/SOURCE_NOT_EXACT/);
assert.throws(()=>call(records,[t('1','fin_Profit',3)]),/UNMAPPED_SOURCE_SKU/);
assert.throws(()=>call([s(1)],[t('1','fin_Profit',3),t('1','fin_Profit',4)]),/TARGET_DUPLICATE_KEY/);
assert.throws(()=>call([s(1,{day:'2026-12-26'})],[t('1','fin_Profit',3)]),/SOURCE_SCOPE/);
p=call([s(1)],[t('1','fin_Profit',3,3),t('SHOP','fin_Profit',4,3)]);
assert.equal(p.patch.length,0);assert.equal(p.unchanged,2);
console.log('SANYCH_LIGHT_FIXTURE_PASS');

(function entrypointFixture(){
  const blankRow=n=>Array(n).fill('');
  let registry=[blankRow(27),blankRow(27)];
  Object.assign(registry[1],{0:'part-synthetic',1:'WB',2:store,3:'inner_finance',4:'inner_daily_rows',5:'2026-12-01',9:'source-book',14:'2026-12-28T00:00:00Z',15:1,16:1,19:'checksum-fixture',20:'OK',21:'PASS'});
  let header=blankRow(46);
  const fields={store_id:0,period_from:3,period_to_exclusive:4,days:5,nmId:6,profit_rub:30,revenue_rub:14,trust_status:38,source:39,record_key:45};
  for(let [k,i] of Object.entries(fields))header[i]=k;
  const fact=blankRow(46);Object.assign(fact,{0:store,3:d,4:'2026-12-26',5:1,6:'1',14:10,30:3,38:'FACTUAL_INNER_ANALYTICS',39:'SELLMONITOR_INNER_MCP',45:store+'|'+d+'|2026-12-26|1'});
  let source=[header,fact],target=Array.from({length:77},()=>blankRow(15)),formulas=Array.from({length:77},()=>blankRow(15));
  Object.assign(target[1],{0:'Уровень',5:'nmId',8:'parameter',12:'Текущий срез',13:d,14:'2026-12-24'});
  Object.assign(target[2],{0:'МАГАЗИН',8:'fin_Profit',12:100,14:99});
  Object.assign(target[3],{0:'SKU',5:1,8:'fin_Profit',12:8,14:88});
  Object.assign(target[4],{0:'SKU',5:1,8:'fin_sales_total_sum',13:999});
  Object.assign(target[5],{0:'SKU',5:1,8:'fin_margin',13:0.1});
  formulas[5][13]='=KEEP()';
  const native=data=>({getLastRow:()=>data.length,getLastColumn:()=>data[0].length,getSheetId:()=>7,getRange:(row,col,n=1,m=1)=>({
    getValues:()=>data.slice(row-1,row-1+n).map(r=>r.slice(col-1,col-1+m)),
    getFormulas:()=>formulas.slice(row-1,row-1+n).map(r=>r.slice(col-1,col-1+m)),
    getValue:()=>data[row-1][col-1]
  })});
  const books={'registry':registry,'source-book':source,'target-book':target};
  let props=new Map(),writes=0;
  Object.assign(ctx,{
    SMC_WB_INNER_SUMMARY_V1:{registryId:'registry',registrySheet:'parts',stores:{sanych_wb:{id:'target-book'}}},
    SpreadsheetApp:{openById:id=>({getSheetByName:()=>native(books[id]),getId:()=>id}),flush(){}},
    Utilities:{formatDate(d,tz,p){return d.toISOString().slice(0,10)},getUuid:()=>'token-fixture'},
    sellmonitorGithubWbInnerDateKey_:v=>String(v||'').slice(0,10),sellmonitorGithubWbInnerAddDays_:()=> '2026-12-26',
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
    LockService:{getUserLock:()=>({tryLock:()=>true,releaseLock(){}})},
    Sheets:{Spreadsheets:{batchUpdate:(p,id)=>{assert.equal(id,'target-book');writes+=p.requests.length;p.requests.forEach(q=>{let a=q.updateCells;assert.equal(a.start.columnIndex,13);target[a.start.rowIndex][a.start.columnIndex]=a.rows[0].values[0].userEnteredValue.numberValue;});}}}
  });
  const a=ctx.sanychLightClosedDayV1_({date:d,store,probe:true});assert.equal(a.status,'PROBE');assert.equal(a.planned,2);assert.equal(writes,0);
  const b=ctx.sanychLightClosedDayV1_({date:d,store,probe:false});assert.equal(b.verified,true);assert.equal(b.written,2);assert.equal(target[2][13],3);assert.equal(target[3][13],3);assert.equal(target[4][13],999);assert.equal(target[5][13],0.1);assert.equal(target[2][12],100);assert.equal(target[2][14],99);assert.equal(props.size,0);
  assert.equal(ctx.sanychLightClosedDayV1_({date:d,store,probe:false}).written,0);assert.equal(writes,2);
  props.set('WB_CURRENT_OPS_LEASE_ap',JSON.stringify({token:'other',expiresAt:Date.now()+60000}));
  assert.throws(()=>ctx.sanychLightClosedDayV1_({date:d,store,probe:false}),/LEASE_BUSY/);assert.equal(writes,2);
  props.clear();fact[38]='PARTIAL_COVERAGE';assert.equal(ctx.sanychLightClosedDayV1_({date:d,store,probe:false}).status,'NO_EXACT_SOURCE');assert.equal(writes,2);
  console.log('SANYCH_LIGHT_NATIVE_ENTRYPOINT_FIXTURE_PASS');
})();
