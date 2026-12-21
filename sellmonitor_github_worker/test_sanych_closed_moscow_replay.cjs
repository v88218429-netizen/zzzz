const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/SELLMONITOR_GITHUB_WORKER.gs','utf8');
const slice=(a,b)=>{const lo=src.indexOf('function '+a+'('),hi=src.indexOf('function '+b+'(',lo+1);
 if(lo<0||hi<0)throw Error('missing worker blocks');return src.slice(lo,hi);};
const worker=slice('sellmonitorGithubMaybeSyncInnerFinance_','sellmonitorGithubWriteWbTrafficPartitions_');
const due=slice('sellmonitorGithubInnerWeeklyReportDueAtMs_','sellmonitorGithubInnerFinanceCoverageGaps_');
const weekly=new Function(due+';return sellmonitorGithubInnerWeeklyReportDueAtMs_;')();
const min=60000, stamp=Date.parse('2026-12-21T21:05:00Z');
const qkey='SMC_INNER_FINANCE_PARTIAL_DATES', bkey='SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1';
function setup({store='sanych_wb',cursor='2026-12-22',q=[],stamps={},time=stamp,source='products',storeAttempt=0}={}){
 let now=time, response=source, records=[],writes=[];
 const state=new Map([['SMC_INNER_FINANCE_NEXT_DATE',cursor],[qkey,JSON.stringify(q)],[bkey,JSON.stringify(stamps)],['SM_INNER_MCP_CLIENT_ID','fixture']]);
 if(storeAttempt)state.set('SMC_INNER_FINANCE_LAST_ATTEMPT_MS_'+store,String(storeAttempt));
 class TestDate extends Date {constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}
 const props={getProperty:k=>state.get(k)??null,setProperty:(k,v)=>state.set(k,v),deleteProperty:k=>state.delete(k)};
 const format=(d,tz)=>new Date(+d+(tz==='Europe/Moscow'?10800000:0)).toISOString().slice(0,10);
 const names=['Date','Utilities','SMC_INNER_FINANCE','sellmonitorClientProperties_','sellmonitorGithubEnsureClientAuth_','sellmonitorGithubInnerFinanceCoverageGaps_',
 'sellmonitorGithubInnerWeeklyReportDueAtMs_','sellmonitorGithubNextDate_','sellmonitorGithubInnerMcpCall_','sellmonitorGithubInnerFreshness_','sellmonitorGithubInnerProducts_',
 'sellmonitorGithubInnerCategoryFresh_','sellmonitorGithubInnerFinanceRows_','sellmonitorGithubWriteInnerFinancePart_'];
 const mocks=[TestDate,{formatDate:format},{retryIntervalMs:min,initialDate:'2026-01-01',historicalStartDate:'2026-01-01',historicalEndDateExclusive:'2026-01-01'},
 ()=>props,()=>({ok:true,refresh_token:true}),()=>[],weekly,k=>new Date(Date.parse(k+'T00:00:00Z')+86400000).toISOString().slice(0,10),
 (_,tool,window)=>{records.push(window.from);return {partial:response!=='full',fresh:response==='products'?{products:true}:{products:true,orders:true}};},
 d=>d.fresh,()=>[1,2],(f,k)=>f[k]===true,(_,f,to,items,at,sourceState)=>[{date:f,finance:sourceState.partial?'':123}],
 (_,rows)=>{writes.push(...rows);return {ok:true};}];
 const f=new Function(...names,worker+';return sellmonitorGithubMaybeSyncInnerFinance_;')(...mocks);
 return {run:()=>f({storeId:store,spreadsheetId:'fixture',accountId:7,minProductCount:2},null),state,records,writes,
   time:t=>{now=t;},source:s=>{response=s;}};
}
test('Monday closes in Moscow at Tue 00:00, even while next Monday report is not due',()=>{
 const x=setup({q:['2026-12-21'],time:Date.parse('2026-12-21T20:59:59Z')});
 assert.equal(x.run().reason,'awaiting_closed_moscow_day');assert.equal(x.records.length,0);
 x.time(Date.parse('2026-12-21T21:00:00Z'));assert.equal(x.run().date,'2026-12-21');
});
test('Sunday retries from Mon 00:00; Monday noon advisory remains separate',()=>{
 const x=setup({cursor:'2026-12-21',q:['2026-12-20'],time:Date.parse('2026-12-20T21:01:00Z')});
 const r=x.run();assert.equal(r.date,'2026-12-20');assert.equal(r.source_report_due_at,'2026-12-21T09:00:00.000Z');
 assert.equal(r.replay_eligible_at,'2026-12-20T21:00:00.000Z');
});
test('products-only never writes and repeats at exactly +30, not +29; success removes date',()=>{
 const x=setup({cursor:'2026-12-21'}),r=x.run();
 assert.equal(r.finance_rows,0);assert.equal(x.writes.length,0);assert.equal(r.next_retry_at,new Date(stamp+30*min).toISOString());
 assert.equal(JSON.parse(x.state.get(bkey))['2026-12-21'],stamp);
 x.time(stamp+29*min);assert.equal(x.run().attempted,false);assert.equal(x.records.length,1);
 x.time(stamp+30*min);x.source('full');assert.equal(x.run().partial,false);assert.equal(x.writes[0].finance,123);
 assert.equal(JSON.parse(x.state.get(bkey))['2026-12-21'],undefined);assert.equal(x.state.has(qkey),false);
});
test('partial with fresh orders stores operational row only and stamps 30m',()=>{
 const x=setup({q:['2026-12-21'],source:'orders'}),r=x.run();
 assert.equal(r.partial,true);assert.equal(x.writes[0].finance,'');assert.equal(r.next_retry_at,new Date(stamp+30*min).toISOString());
});
test('least recently attempted eligible day wins; producer lease and limit not touched',()=>{
 const x=setup({q:['2026-12-19','2026-12-21'],stamps:{'2026-12-19':stamp-35*min,'2026-12-21':stamp-45*min}});
 assert.equal(x.run().date,'2026-12-21');
 const fenced=setup({q:['2026-12-21'],storeAttempt:stamp-2000});assert.equal(fenced.run().reason,'retry_cooldown');
 assert.equal(fenced.records.length,0);
});
test('neighboring stores retain next Monday gate and six hours',()=>{
 const x=setup({store:'air_wb',q:['2026-12-21']});assert.equal(x.run().reason,'awaiting_monday_report');
 assert.equal(x.records.length,0);
 x.time(Date.parse('2026-12-28T09:00:00Z'));const r=x.run();assert.equal(r.next_retry_at,'2026-12-28T15:00:00.000Z');
});
test('invalid queue date does not reach network',()=>{
 const x=setup({q:['2026-11-31']});x.run();assert.deepEqual(x.records,[]);
});