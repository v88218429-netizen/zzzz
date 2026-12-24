const fs = require('node:fs');
const path = require('node:path');
const whole = fs.readFileSync(path.join(__dirname,'../sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const SOURCE = whole.split('// BEGIN OZON_LIGHT_PERFORMANCE_V1')[1].split('// END OZON_LIGHT_PERFORMANCE_V1')[0];

const assert=(x,msg)=>{if(!x)throw Error(msg)};
let cfg={'1':{id:'TEST_DOM'},'2':{id:'TEST_HZ'}};
let all={},writes=[];
class Sh {
 constructor(name){this.name=name;this.rows=[];this.maxR=100;this.maxC=40;}
 getLastRow(){return this.rows.length} getMaxRows(){return this.maxR} getMaxColumns(){return this.maxC}
 insertRowsAfter(_,n){this.maxR+=n}insertColumnsAfter(_,n){this.maxC+=n}
 getRange(r,c,n,m){return {getValues:()=>Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>this.rows[r+i-1]?.[c+j-1]??'')),getFormulas:()=>Array.from({length:n},()=>Array(m).fill('')),setNumberFormat(){return this},setValues:vs=>{vs.forEach((v,i)=>{this.rows[r+i-1]??=[];v.forEach((x,j)=>this.rows[r+i-1][c+j-1]=x)});}}}
}
let env={Utilities:{formatDate:()=> '2026-12-24'},SpreadsheetApp:{openById:id=>{assert(Object.values(cfg).some(x=>x.id===id),'wrong target');let sheets=all[id]??={};return {getId:()=>id,getSheetByName:n=>sheets[n],insertSheet:n=>sheets[n]=new Sh(n)}},flush(){}},SMC_OZON_LIGHT_V1:cfg,sellmonitorGithubWithOzonSummaryLock_:(_,a,f)=>f(),sellmonitorGithubOzonPerfNumber_:(x,l,neg)=>x==null||x===''?'':Number(x),sellmonitorGithubOzonPerfDigest_:()=> 'synthetic'};
let api=Function(...Object.keys(env),SOURCE+';return {plan:ozPerfLightPlan_,publish:ozPerfLightPublish_}')(...Object.values(env));
let d={store:'DOM',source:'ozon_performance_api',complete:true,exported_at:'2026-12-24T05:00:00Z',coverage_from:'2026-12-22',coverage_to:'2026-12-23',daily_rows:[{date:'2026-12-22',id:'1',views:100,clicks:10,moneySpent:25,orders:2,ordersMoney:200},{date:'2026-12-23',id:'1',views:200,clicks:20,moneySpent:50,orders:3,ordersMoney:300,toCart:5}],period_rows:[{from:'2026-12-22',to:'2026-12-23',id:'1',moneySpent:75}]};
let a=api.publish(d,false,'publish_ozon_performance_daily');assert(a.daily_readback&&a.store_readback&&a.period_readback,'readback');assert(a.chart_ranges_readback===null,'fake charts');
let rows=all.TEST_DOM['API_Реклама_магазин'].rows;let week=rows.find(x=>x[0]==='W');assert(week[8]===75&&week[11]===''&&week[15]==='OBSERVED_PARTIAL','aggregate/gaps');
let repeat=api.publish(d,false,'publish_ozon_performance_daily');assert(repeat.daily_added===0&&repeat.daily_changed===0,'idempotence');
let h=api.publish({...d,store:'HOZYAIKA'},false,'publish_ozon_performance_daily');assert(h.ok&&all.TEST_HZ['API_Реклама_магазин'].rows.length===rows.length,'shop scope');
let reject=(fn)=>{try{fn();}catch(e){return true;}return false};
assert(reject(()=>api.plan({...d,store:'bad'},false)),'reject wrong store');
assert(reject(()=>api.plan({...d,daily_rows:[...d.daily_rows,d.daily_rows[0]]},false)),'reject duplicate');
assert(reject(()=>api.plan({...d,daily_rows:[d.daily_rows[0]]},false)),'reject gap');
assert(reject(()=>api.publish({...d,exported_at:'2026-12-24T04:00:00Z'},false,'publish_ozon_performance_daily')),'stale');
let sku={store:'DOM',source:'ozon_performance_api',complete:true,exported_at:d.exported_at,date:'2026-12-23',source_status:'COMPLETE',requested_campaign_ids:['1'],confirmed_campaign_ids:['1'],campaign_names:{'1':'test'},sku_errors:[],sku_rows:[{date:'2026-12-23',campaignId:'1',sku:'99',views:10,clicks:2,expense:6,sales:20,orders:1,modelOrders:8,modelSales:999,unknownMetric:123}]};
let sr=api.publish(sku,true,'publish_ozon_performance_sku_daily');assert(sr.sku_readback&&sr.coverage_readback&&sr.weekly_rows===1&&sr.monthly_rows===1,'sku projections');
assert(all.TEST_DOM['API_Реклама_SKU_сырье'].rows[1][3].includes('unknownMetric'),'raw private preservation');
let actualSku=all.TEST_DOM['API_Реклама_SKU_дни'].rows[1];assert(actualSku[6]===6&&actualSku[7]===1&&actualSku[8]===20&&actualSku[11]===3,'documented expense/sales; model metrics never added');
assert(reject(()=>api.plan({...sku,confirmed_campaign_ids:['2']},true)),'reject SKU scope');
let partial=api.publish({...sku,complete:false,source_status:'PARTIAL_RETRY_REQUIRED',confirmed_campaign_ids:[],sku_rows:[],sku_errors:[{code:'test'}],exported_at:'2026-12-24T06:00:00Z'},true,'publish_ozon_performance_sku_daily');assert(partial.sku_readback&&all.TEST_DOM['API_Реклама_SKU_дни'].rows[1][13]!=='NOT_RETURNED_IN_LATEST_EXPORT'&&all.TEST_DOM['API_Реклама_SKU_дни'].rows[1][6]===6,'partial retained prior confirmed observation');
assert(all.TEST_DOM['API_Реклама_SKU_периоды'].rows.find(r=>r[0]==='W')[9]===6,'partial preserves period spend');
assert(all.TEST_DOM['API_Реклама_SKU_охват'].rows[1][1]==='PARTIAL_RETRY_REQUIRED','partial coverage status explicit');
let partialConfirmed=api.publish({...sku,complete:false,source_status:'PARTIAL_RETRY_REQUIRED',requested_campaign_ids:['1','2'],confirmed_campaign_ids:['1'],sku_rows:[],sku_errors:[{code:'test'}],exported_at:'2026-12-24T07:00:00Z'},true,'publish_ozon_performance_sku_daily');
assert(partialConfirmed.sku_readback&&all.TEST_DOM['API_Реклама_SKU_дни'].rows[1][13]==='NOT_RETURNED_IN_LATEST_EXPORT'&&all.TEST_DOM['API_Реклама_SKU_дни'].rows[1][6]===6,'confirmed missing marked without destroying values');
let independent=api.plan({...d,period_rows:[{...d.period_rows[0],from:'2026-12-20'}]},false);
assert(independent.tables[1].rows[0][0]==='2026-12-20','independent valid period start');
console.log('PASS 17 assertions');
