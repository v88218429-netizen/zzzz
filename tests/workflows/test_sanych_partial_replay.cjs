// Safe offline integration test for the actual Apps Script function. No network or Sheets writes.
'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const src = process.env.SM_WORKER_PORTION || fs.readFileSync(path.join(__dirname,'..','..','sellmonitor_github_worker','SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const start=src.indexOf('function sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc) {');
const end=src.indexOf('\nfunction sellmonitorGithubWriteWbTrafficPartitions_(',start);
assert(start>=0 && end>start);
const portion=src.slice(start,end);
const base=Date.parse('2026-02-16T12:15:00Z');
const days=['2026-02-09','2026-02-10','2026-02-11'];
const H=3600000;
function fixture(shop, history, corrupt=false) {
  let now=base;
  const calls=[],writes=[];
  const mem=new Map(Object.entries({
    SM_INNER_MCP_CLIENT_ID:'fixture',
    SMC_INNER_FINANCE_NEXT_DATE:'2026-02-16',
    SMC_INNER_FINANCE_PARTIAL_DATES:JSON.stringify(days),
    SMC_INNER_FINANCE_PARTIAL_REPLAY_AT_MS:String(base-H),
    SMC_INNER_FINANCE_LAST_SUCCESS_AT:new Date(base-H).toISOString(),
    ...(history==='uncertain'?{SMC_INNER_FINANCE_LAST_DEFERRED_AT:new Date(base-H).toISOString()}:{}),
    ...(corrupt?{SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1:'bad-json'}:{})
  }));
  const props={getProperty:k=>mem.get(k)||null,setProperty:(k,v)=>mem.set(k,v),deleteProperty:k=>mem.delete(k)};
  const answers={};
  class Clock extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} }
  const ctx={
    Date:Clock,
    Utilities:{formatDate(d){return d.toISOString().slice(0,10)}},
    SMC_INNER_FINANCE:{retryIntervalMs:60000},
    sellmonitorClientProperties_:()=>props,
    sellmonitorGithubEnsureClientAuth_:()=>({ok:true,refresh_token:'fixture'}),
    sellmonitorGithubInnerWeeklyReportDueAtMs_:()=>base-2*H,
    sellmonitorGithubInnerFinanceCoverageGaps_:()=>[],
    sellmonitorGithubNextDate_:d=>new Date(Date.parse(d)+86400000).toISOString().slice(0,10),
    sellmonitorGithubInnerMcpCall_:(_,__,req)=>{calls.push(req.from);return {partial:answers[req.from]==='partial'};},
    sellmonitorGithubInnerFreshness_:data=>({products:1,orders:data.partial?0:1}),
    sellmonitorGithubInnerCategoryFresh_:(f,k)=>!!f[k],
    sellmonitorGithubInnerProducts_:()=>Array.from({length:60},(_,i)=>({id:i})),
    sellmonitorGithubInnerFinanceRows_:(_,d,__,products)=>products,
    sellmonitorGithubWriteInnerFinancePart_:(_,rows,d)=>{writes.push(d);return {count:rows.length};}
  };
  vm.runInNewContext(portion,ctx);
  return {run:()=>ctx.sellmonitorGithubMaybeSyncInnerFinance_({storeId:shop,spreadsheetId:'fixture',accountId:1},null),advance:n=>now+=n,calls,writes,props,answers};
}
let f=fixture('sanych_wb','exact');
assert.equal(f.run().date,days[0]);
assert.equal(f.run().reason,'retry_cooldown');
f.advance(61000);assert.equal(f.run().date,days[1]);
assert.deepEqual(f.writes,days.slice(0,2));
f=fixture('sanych_wb','exact');f.answers[days[0]]='partial';
assert.equal(f.run().deferred,true);f.advance(61000);
assert.equal(f.run().date,days[1]);f.advance(61000);assert.equal(f.run().date,days[2]);
f.advance(61000);assert.equal(f.run().reason,'partial_replay_cooldown');
assert.deepEqual(f.calls,days);assert.deepEqual(f.writes,days.slice(1));
f.advance(30*60000-3*61000-1);assert.equal(f.run().reason,'partial_replay_cooldown');assert.equal(f.calls.length,3);
f.advance(1);assert.equal(f.run().date,days[0]);assert.equal(f.calls.length,4);
for(const shop of ['air_wb','hozyayushka_wb']){
  f=fixture(shop,'exact');assert.equal(f.run().reason,'partial_replay_cooldown');assert.deepEqual(f.calls,[]);
  f.advance(6*H);assert.equal(f.run().date,days[0]);f.advance(61000);
  assert.equal(f.run().reason,'partial_replay_cooldown');assert.equal(f.props.getProperty('SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1'),null);
}
for (const [history,corrupt] of [['uncertain',false],['exact',true]]){
  f=fixture('sanych_wb',history,corrupt);assert.equal(f.run().reason,'partial_replay_cooldown');assert.deepEqual(f.calls,[]);
}
f=fixture('sanych_wb','exact');
f.props.setProperty('SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1',JSON.stringify({[days[0]]:base-H,[days[1]]:base-2*H}));
assert.equal(f.run().date,days[2]);  // First try for another date before repeatedly replaying known gaps.
f.advance(61000);assert.equal(f.run().date,days[1]); // Oldest attempted date next.
console.log('PASS: independent Sanych replay; store rate limit; exact completion; 30-minute Sanych retry with the 6-hour migration fence; conservative migration; corrupted state; both other stores unchanged.');