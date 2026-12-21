const test=require('node:test');
const assert=require('node:assert/strict');
const {sanychFinanceRetryDecisionV1:f}=require('./sanych_closed_day_freshness_policy.js');
const now=Date.parse('2028-04-04T15:00:00Z'),date='2028-04-01',M=60000,store='sanych_wb';
const x={now,date,store,account:'42',expectedSanychAccount:'42',defaultRetryAt:now+360*M,
  mondayDueAt:now-24*60*M,lastAttemptAt:now,sourceStatus:'partial',writerActive:false,
  ambiguousUntil:0,rateLimitedUntil:0,wbReport:{kind:'WB_OFFICIAL_DAILY_REALIZATION',store,account:'42',
  from:date,to:date,verified:true,observedAt:now}};
const prior=n=>({date,store,partialAttempts:n,nextAt:now});
const cases=[
  ['30 min',{},'schedule_earlier',30],['60 min',{prior:prior(1)},'schedule_earlier',60],
  ['120 min',{prior:prior(2)},'schedule_earlier',120],['240 min',{prior:prior(3)},'schedule_earlier',240],
  ['falls back to existing six hours',{prior:prior(4)},'keep_existing'],
  ['does not duplicate pending retry',{prior:{...prior(1),nextAt:now+M}},'wait_existing'],
  ['other store',{store:'other_wb'},'keep_existing'],
  ['other account',{account:'43'},'keep_existing'],
  ['canonical account must be configured',{expectedSanychAccount:undefined},'keep_existing'],
  ['WB proof required',{wbReport:null},'keep_existing'],
  ['wrong exact date boundaries',{wbReport:{...x.wbReport,to:'2028-04-02'}},'keep_existing'],
  ['unverified report',{wbReport:{...x.wbReport,verified:false}},'keep_existing'],
  ['report stale',{wbReport:{...x.wbReport,observedAt:now-25*60*M}},'keep_existing'],
  ['current day not closed',{date:'2028-04-04'},'keep_existing'],
  ['active writer',{writerActive:true},'keep_existing'],
  ['ambiguous lease active',{ambiguousUntil:now+M},'keep_existing'],
  ['ambiguous lease unknown',{ambiguousUntil:undefined},'keep_existing'],
  ['rate-limit fence',{rateLimitedUntil:now+M},'keep_existing'],
  ['Sellmonitor factual now',{sourceStatus:'factual'},'keep_existing'],
  ['archive factual already',{existingFactual:true},'keep_existing'],
  ['before configured Monday due time',{mondayDueAt:now+M},'keep_existing'],
  ['normal schedule requires earlier action',{defaultRetryAt:now+2*M},'keep_existing'],
  ['unverified latest attempt',{lastAttemptAt:0},'keep_existing'],
  ['prior state scoped to another day',{prior:{...prior(1),date:'2028-04-02'}},'keep_existing'],
  ['invalid calendar date',{date:'2028-02-31'},'keep_existing'],
];
for(const [name,patch,action,mins] of cases) test(name,()=>{
  const result=f({...x,...patch});
  assert.equal(result.action,action);
  assert.equal(result.canPublishFinance,false);
  if(mins!=null) {
    assert.equal(result.nextAt,now+mins*M);
    assert.deepEqual(result.queue,{date,store,partialAttempts:(patch.prior?.partialAttempts??0)+1,nextAt:result.nextAt});
  }
});
