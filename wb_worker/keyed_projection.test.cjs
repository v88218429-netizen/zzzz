'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('./keyed_projection.cjs');
const { METRICS: M } = lib;
const A={marketplace:'demo',store:'shop-a',level:'store',sku:null};
const B={marketplace:'demo',store:'shop-b',level:'store',sku:null};
const S={...A,level:'sku',sku:'sku-p'};
const T={...A,level:'sku',sku:'sku-q'};
const version=(sequence,source='source-x')=>({
  source,sequence,observedAt:new Date(Date.UTC(2025,0,sequence+1)).toISOString()
});
const fact=(scope,date,metric,value,coverage='complete',seq=1,extra={})=>{
  const unit=metric===M.AD_SPEND?'minor_currency':'count';
  return {...scope,date,metric,unit,currency:unit==='minor_currency'?'USD':null,
    quality:'actual',value,coverage,version:version(seq),...extra};
};
const orders=(scope,date,value,coverage='complete',seq=1,extra={})=>
  fact(scope,date,M.UNIQUE_ORDERS,value,coverage,seq,extra);
const spend=(scope,date,value,coverage='complete',seq=1,extra={})=>
  fact(scope,date,M.AD_SPEND,value,coverage,seq,extra);
const W={start:'2024-12-30',end:'2025-01-01'};
const toy=[
  orders(A,'2024-12-30',5),orders(A,'2024-12-31',10),orders(A,'2025-01-01',0),
  spend(A,'2024-12-30',1000,'partial'),spend(A,'2024-12-31',2000),
  spend(A,'2025-01-01',null,'missing'),
  orders(B,'2024-12-30',99),spend(B,'2024-12-30',9900),
  orders(S,'2024-12-30',4),orders(T,'2024-12-30',4),
  spend(S,'2024-12-30',520,'partial')
];
const orderAgg=(rows,scope=A,w=W)=>lib.aggregate(rows,scope,M.UNIQUE_ORDERS,'count',w,'complete-only');
const adAgg=(rows,scope=A,w=W)=>lib.aggregate(rows,scope,M.AD_SPEND,'minor_currency',w,'observed','USD');
const cell=value=>value===null?{kind:'blank',value:null}:{kind:'number',value};
const plan=(sku='sku-p',store='shop-a',over={})=>({
  marketplace:'demo',store,sku,start:'2024-12-30',days:7,currency:'USD',
  inputs:{arrival:cell(0),ordersPerDay:cell(10),buyout:cell(0.8),priceMinor:cell(50000),
    unitCostMinor:cell(8500),margin:cell(0.2),drr:cell(0.1),...over}
});

test('business dates are strict ISO dates, no implicit timezone or invalid days',()=>{
  assert.equal(lib.date('2024-02-29'),'2024-02-29');
  for(const x of ['2025-02-29','2024-02-30','2024-2-1','2024-01-01T22:00:00Z',null])
    assert.throws(()=>lib.date(x),/BAD_BUSINESS_DATE/);
});
test('Monday week and calendar month boundaries cross year and leap day exactly',()=>{
  assert.deepEqual(lib.periodOf('week','2025-01-01'),{kind:'week',start:'2024-12-30',end:'2025-01-05'});
  assert.deepEqual(lib.periodOf('month','2024-02-29'),{kind:'month',start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(lib.closedWindow('week','2025-01-01','2025-01-01'),{start:'2024-12-30',end:'2025-01-01',days:3});
  assert.equal(lib.closedWindow('week','2025-01-06','2025-01-05'),null);
});
test('currency decimal conversion is exact and rejects unspecified rounding',()=>{
  assert.equal(lib.minorFromDecimal('19.99'),1999);
  assert.equal(lib.minorFromDecimal(0),0);
  assert.equal(lib.minorFromDecimal('-0.01'),-1);
  assert.equal(lib.minorFromDecimal('12.3'),1230);
  assert.throws(()=>lib.minorFromDecimal('2.675'),/AMBIGUOUS_CURRENCY_PRECISION/);
  assert.throws(()=>lib.minorFromDecimal('1e6'),/AMBIGUOUS_CURRENCY_PRECISION/);
  assert.throws(()=>lib.minorFromDecimal('900719925474099.19'),/INTEGER_OVERFLOW/);
  assert.equal(lib.roundMinor(-2.5),-3);
});
test('zero, missing, actual/estimate and currency remain distinct',()=>{
  assert.equal(lib.normalizeObservation(orders(A,'2024-12-30',0)).value,0);
  assert.equal(lib.normalizeObservation(orders(A,'2024-12-30',null,'missing')).value,null);
  assert.throws(()=>lib.normalizeObservation(orders(A,'2024-12-30',0,'missing')),/MISSING_VALUE_MUST_BE_NULL/);
  assert.throws(()=>lib.normalizeObservation(orders(A,'2024-12-30','0')),/OBSERVED_VALUE_NOT_NUMERIC/);
  assert.throws(()=>lib.normalizeObservation(orders(A,'2024-12-30',1,'complete',1,{quality:'estimate'})),/NOT_ACTUAL/);
  assert.throws(()=>lib.normalizeObservation(spend(A,'2024-12-30',100,'complete',1,{currency:null})),/BAD_CURRENCY/);
  assert.throws(()=>lib.normalizeObservation(orders(A,'2024-12-30',1,'complete',1,{currency:'USD'})),/NON_CURRENCY/);
});
test('scope keys isolate platform/store/SKU and reject ambiguous SKU identity',()=>{
  assert.notEqual(lib.observationKey(orders(A,'2024-12-30',1)),lib.observationKey(orders(B,'2024-12-30',1)));
  assert.notEqual(lib.observationKey(orders(S,'2024-12-30',1)),lib.observationKey(orders(T,'2024-12-30',1)));
  assert.notEqual(lib.observationKey(orders(A,'2024-12-30',1)),lib.observationKey(orders({...A,marketplace:'other'},'2024-12-30',1)));
  assert.throws(()=>lib.normalizeObservation(orders({...A,sku:'sku-p'},'2024-12-30',1)),/STORE_SKU_MUST_BE_NULL/);
  assert.throws(()=>lib.normalizeObservation(orders({...S,sku:123},'2024-12-30',1)),/BAD_SKU/);
});
test('normalized version is immutable, sequence integer, UTC timestamp exact',()=>{
  assert.deepEqual(lib.normalizeVersion(version(1)),version(1));
  assert.throws(()=>lib.normalizeVersion({...version(1),sequence:1.5}),/BAD_SOURCE_SEQUENCE/);
  assert.throws(()=>lib.normalizeVersion({...version(1),observedAt:'2025-01-01'}),/BAD_OBSERVED_AT/);
  assert.throws(()=>lib.normalizeVersion({...version(1),source:' x'}),/BAD_SOURCE/);
});
test('duplicate input key fails closed rather than double count',()=>{
  const x=orders(A,'2024-12-30',5);
  assert.throws(()=>lib.buildProjectionIndex([x,x]),/DUPLICATE_KEY/);
  assert.throws(()=>lib.mergeObservations([], [x,x]),/DUPLICATE_KEY/);
  assert.throws(()=>lib.diffPlans([], [plan(),plan()]),/DUPLICATE_KEY/);
});
test('exact retry unchanged; same version different payload rejects',()=>{
  const x=orders(A,'2024-12-30',5), first=lib.mergeObservations([], [x]);
  assert.equal(first.valueChanged.length,1);
  const retry=lib.mergeObservations(first.observations,[x],first.watermarks);
  assert.equal(retry.valueChanged.length,0);
  assert.equal(retry.unchanged.length,1);
  assert.equal(lib.digest(first.observations),lib.digest(retry.observations));
  assert.throws(()=>lib.mergeObservations(first.observations,[{...x,value:6}],first.watermarks),/IMMUTABLE_VERSION_CONFLICT/);
});
test('new version with same values advances metadata only',()=>{
  const x=orders(A,'2024-12-30',5);
  const r=lib.mergeObservations([x],[orders(A,'2024-12-30',5,'complete',2)]);
  assert.equal(r.valueChanged.length,0); assert.equal(r.versionOnly.length,1);
  assert.equal(r.observations[0].version.sequence,2);
  assert.deepEqual(lib.affectedPeriods(r.observations,r.valueChanged),[]);
});
test('coverage regression preserves complete actual and highest-seen version',()=>{
  const x=orders(A,'2024-12-30',5,'complete',1);
  const reg=orders(A,'2024-12-30',null,'missing',3);
  const r=lib.mergeObservations([x],[reg]);
  assert.equal(r.observations[0].value,5);
  assert.equal(r.rejected[0].reason,'COVERAGE_REGRESSION');
  assert.equal(r.watermarks[0].version.sequence,3);
  const stale=lib.mergeObservations(r.observations,[orders(A,'2024-12-30',8,'complete',2)],r.watermarks);
  assert.equal(stale.rejected[0].reason,'STALE_VERSION');
  assert.equal(stale.observations[0].value,5);
  const replay=lib.mergeObservations(stale.observations,[reg],stale.watermarks);
  assert.equal(replay.rejected[0].reason,'PREVIOUSLY_REJECTED_REPLAY');
  assert.throws(()=>lib.mergeObservations(r.observations,[orders(A,'2024-12-30',9,'complete',3)],r.watermarks),/IMMUTABLE_VERSION_CONFLICT/);
  const fixed=lib.mergeObservations(r.observations,[orders(A,'2024-12-30',6,'complete',4)],r.watermarks);
  assert.equal(fixed.observations[0].value,6); assert.equal(fixed.valueChanged.length,1);
});
test('partial observations cannot be erased by missing, but later complete can fill them',()=>{
  const p=spend(A,'2024-12-30',420,'partial');
  const r=lib.mergeObservations([p],[spend(A,'2024-12-30',null,'missing',2)]);
  assert.equal(r.observations[0].value,420);
  assert.equal(r.rejected[0].reason,'COVERAGE_REGRESSION');
  const fixed=lib.mergeObservations(r.observations,[spend(A,'2024-12-30',430,'complete',3)],r.watermarks);
  assert.equal(fixed.observations[0].coverage,'complete'); assert.equal(fixed.observations[0].value,430);
});
test('source/unit/version-clock conflicts reject rather than overwrite',()=>{
  const x=spend(A,'2024-12-30',1000);
  assert.throws(()=>lib.mergeObservations([x],[spend(A,'2024-12-30',1000,'complete',2,{version:version(2,'other-source')})]),/SOURCE_CONFLICT/);
  assert.throws(()=>lib.mergeObservations([x],[spend(A,'2024-12-30',1000,'complete',2,{currency:'EUR'})]),/UNIT_CONFLICT/);
  assert.throws(()=>lib.mergeObservations([x],[spend(A,'2024-12-30',1000,'complete',2,{version:{...version(2),observedAt:version(0).observedAt}})]),/VERSION_TIME_REGRESSION/);
});
test('absent observations retained, not deleted or nulled',()=>{
  const r=lib.mergeObservations(toy,[]);
  assert.equal(r.observations.length,toy.length); assert.equal(r.valueChanged.length,0);
});
test('immutable reusable index matches array entry point and isolates caller mutations',()=>{
  const input=JSON.parse(JSON.stringify(toy)), ix=lib.buildProjectionIndex(input);
  assert.equal(ix.size,toy.length); assert.equal(ix.bucketCount,7);
  assert.deepEqual(orderAgg(ix),orderAgg(input));
  assert.deepEqual(adAgg(ix),adAgg(input));
  input[0].value=100000;
  assert.equal(orderAgg(ix).value,15);
  assert.equal(Object.isFrozen(ix),true);
});
test('weekly store unique order denominator cannot be replaced by sum of SKU orders',()=>{
  const ix=lib.buildProjectionIndex(toy);
  const o=orderAgg(ix), a=adAgg(ix), c=lib.costPerOrder(a,o);
  assert.equal(o.value,15); assert.equal(o.completeDays,3);
  assert.equal(a.value,3000); assert.equal(a.observedDays,2); assert.equal(a.status,'partial');
  assert.equal(c.valueMinorPerOrder,200); assert.equal(c.status,'observed_partial');
  assert.equal(orderAgg(ix,S,{start:'2024-12-30',end:'2024-12-30'}).value,4);
  assert.equal(orderAgg(ix,T,{start:'2024-12-30',end:'2024-12-30'}).value,4);
  assert.equal(orderAgg(ix,A,{start:'2024-12-30',end:'2024-12-30'}).value,5);
  assert.equal(orderAgg(ix,B,{start:'2024-12-30',end:'2024-12-30'}).value,99);
});
test('missing day in all-order denominator blocks cost; ads can be partial only explicitly',()=>{
  const ix=lib.buildProjectionIndex(toy), longer={start:'2024-12-30',end:'2025-01-02'};
  const o=orderAgg(ix,A,longer), a=adAgg(ix,A,longer);
  assert.equal(o.value,null); assert.equal(o.completeDays,3); assert.equal(o.days,4);
  assert.equal(a.value,3000); assert.equal(lib.costPerOrder(a,o).valueMinorPerOrder,null);
  const noAds={start:'2025-01-01',end:'2025-01-01'};
  assert.equal(adAgg(ix,A,noAds).value,null);
  assert.equal(orderAgg(ix,A,noAds).value,0);
  assert.equal(lib.costPerOrder(adAgg(ix,A,noAds),orderAgg(ix,A,noAds)).valueMinorPerOrder,null);
});
test('observed zero ad on positive all orders produces zero, not missing',()=>{
  const w={start:'2024-12-30',end:'2024-12-30'}, f=[
    orders(A,w.start,10),spend(A,w.start,0)
  ];
  assert.equal(lib.costPerOrder(adAgg(f,A,w),orderAgg(f,A,w)).valueMinorPerOrder,0);
});
test('expense credit, wrong metric or mismatched scope/window cannot silently become cost',()=>{
  const ix=lib.buildProjectionIndex(toy), ad=adAgg(ix), o=orderAgg(ix);
  assert.throws(()=>lib.costPerOrder(ad,{...o,metric:'ad_attributed_orders'}),/BAD_COST_INPUTS/);
  assert.throws(()=>lib.costPerOrder(ad,{...o,store:'shop-b'}),/SCOPE_OR_WINDOW_MISMATCH/);
  assert.throws(()=>lib.costPerOrder(ad,{...o,end:'2025-01-02'}),/SCOPE_OR_WINDOW_MISMATCH/);
  assert.equal(lib.costPerOrder({...ad,value:-10},o).valueMinorPerOrder,null);
});
test('mixed currency and non-additive ratio are fail-closed',()=>{
  const f=[spend(A,'2024-12-30',1000),spend(A,'2024-12-31',1000,'complete',1,{currency:'EUR'})];
  assert.throws(()=>adAgg(f),/UNIT_CONFLICT/);
  assert.throws(()=>lib.aggregate(toy,A,'rate','ratio',W,'observed'),/NON_ADDITIVE_UNIT/);
});
test('integer overflow in exact additive observations is detected',()=>{
  const f=[orders(A,'2024-12-30',Number.MAX_SAFE_INTEGER),orders(A,'2024-12-31',1)];
  assert.throws(()=>orderAgg(f),/INTEGER_OVERFLOW/);
});
test('late source correction dirties only corresponding entity/day/week/month',()=>{
  const correction=orders(A,'2024-12-31',11,'complete',2);
  const r=lib.mergeObservations(toy,[correction]);
  assert.equal(r.valueChanged.length,1);
  const a=lib.affectedPeriods(r.observations,r.valueChanged).sort((x,y)=>x.kind.localeCompare(y.kind));
  assert.deepEqual(a.map(x=>[x.kind,x.start,x.end,x.store,x.level,x.sku]),[
    ['day','2024-12-31','2024-12-31','shop-a','store',null],
    ['month','2024-12-01','2024-12-31','shop-a','store',null],
    ['week','2024-12-30','2025-01-05','shop-a','store',null]
  ]);
  assert.equal(orderAgg(r.observations).value,16);
  assert.equal(orderAgg(r.observations,B,{start:'2024-12-30',end:'2024-12-30'}).value,99);
});
test('dirty keys deduplicate affected week/month for multiple dates',()=>{
  const r=lib.mergeObservations(toy,[
    orders(A,'2024-12-30',6,'complete',2),orders(A,'2024-12-31',11,'complete',2)
  ]);
  const a=lib.affectedPeriods(r.observations,r.valueChanged);
  assert.equal(a.length,4); // 2 days + same week + same month
});
test('typed plan preserves exact blank, explicit zero and formula source',()=>{
  const p=plan('sku-p','shop-a',{arrival:cell(0),buyout:cell(null),ordersPerDay:{kind:'formula',formula:'=5+5',value:10}});
  const normalized=lib.normalizePlan(p), projected=lib.projectPlan(p);
  assert.equal(normalized.inputs.arrival.kind,'number'); assert.equal(projected.arrival,0);
  assert.equal(normalized.inputs.buyout.kind,'blank'); assert.equal(projected.sales,null);
  assert.equal(normalized.inputs.ordersPerDay.formula,'=5+5'); assert.equal(projected.orders,70);
});
test('manual edit changes derived plan only, exact current multiplication contract',()=>{
  const p=plan(), changed=plan('sku-p','shop-a',{ordersPerDay:cell(12)});
  const a=lib.projectPlan(p), b=lib.projectPlan(changed);
  assert.deepEqual([a.orders,a.sales,a.orderRevenueMinor,a.salesRevenueMinor,a.cogsMinor,a.profitMinor],
    [70,56,3500000,2800000,476000,560000]);
  assert.equal(b.orders,84); assert.ok(Math.abs(b.sales-67.2)<1e-8);
  assert.equal(b.orderRevenueMinor,4200000); assert.ok(Math.abs(b.salesRevenueMinor-3360000)<1e-8);
  assert.ok(Math.abs(b.cogsMinor-571200)<1e-8); assert.ok(Math.abs(b.profitMinor-672000)<1e-8);
  const before=lib.digest(toy), q=plan('sku-q','shop-b');
  const diff=lib.diffPlans([p,q],[changed,q]); assert.deepEqual(diff.changed,[lib.planKey(changed)]);
  assert.equal(diff.unchanged.length,1); assert.equal(lib.digest(toy),before);
  assert.equal(lib.diffPlans([changed,q],[changed,q]).changed.length,0);
});
test('zero-valued plan stays numeric; missing downstream input stays null',()=>{
  const p=plan('sku-p','shop-a',{ordersPerDay:cell(0)});
  assert.equal(lib.projectPlan(p).orders,0); assert.equal(lib.projectPlan(p).sales,0);
  assert.equal(lib.projectPlan(p).profitMinor,0);
  const q=plan('sku-p','shop-a',{ordersPerDay:cell(0),buyout:cell(null)});
  assert.equal(lib.projectPlan(q).orders,0); assert.equal(lib.projectPlan(q).sales,null);
});
test('formula identity is retained even when effective input number is unchanged',()=>{
  const p=plan('sku-p','shop-a',{ordersPerDay:{kind:'formula',formula:'=5+5',value:10}});
  const q=plan('sku-p','shop-a',{ordersPerDay:{kind:'formula',formula:'=2*5',value:10}});
  assert.equal(lib.projectPlan(p).orders,lib.projectPlan(q).orders);
  assert.equal(lib.diffPlans([p],[q]).changed.length,1);
});
test('plan missing row retained; invalid currency/period/rate rejected',()=>{
  const a=plan(), b=plan('sku-q');
  assert.deepEqual(lib.diffPlans([a,b],[a]).retained,[lib.planKey(b)]);
  assert.throws(()=>lib.diffPlans([a],[{...a,currency:'EUR'}]),/PLAN_CURRENCY_CONFLICT/);
  assert.throws(()=>lib.normalizePlan({...a,start:'2024-12-31'}),/BAD_PLAN_PERIOD/);
  assert.throws(()=>lib.normalizePlan(plan('sku-p','shop-a',{buyout:cell(1.1)})),/BAD_BUYOUT_RATE/);
  assert.throws(()=>lib.normalizePlan(plan('sku-p','shop-a',{priceMinor:cell(1.25)})),/NON_INTEGER_PLAN_CURRENCY/);
});
test('canonical fingerprints ignore object key ordering, not values or type',()=>{
  assert.equal(lib.digest({b:2,a:1}),lib.digest({a:1,b:2}));
  assert.notEqual(lib.digest({a:0}),lib.digest({a:null}));
  assert.notEqual(lib.digest({a:0}),lib.digest({a:'0'}));
});

test('cost rejects fabricated or inconsistent coverage rather than promote a partial denominator',()=>{
  const ix=lib.buildProjectionIndex(toy),a=adAgg(ix),o=orderAgg(ix);
  assert.throws(()=>lib.costPerOrder(a,{...o,completeDays:1}),/BAD_AGGREGATE_COVERAGE/);
  assert.throws(()=>lib.costPerOrder({...a,observedDays:0},o),/BAD_AGGREGATE_COVERAGE/);
  const longer={start:'2024-12-30',end:'2025-01-02'},partial=orderAgg(ix,A,longer);
  assert.throws(()=>lib.costPerOrder(adAgg(ix,A,longer),{...partial,value:15}),/BAD_AGGREGATE_VALUE/);
});
test('persisted watermark cannot regress relative to accepted fact or forge its digest',()=>{
  const x=orders(A,'2024-12-30',5,'complete',2);
  const r=lib.mergeObservations([], [x]);
  const stale={...r.watermarks[0],version:version(1)};
  assert.throws(()=>lib.mergeObservations(r.observations,[],[stale]),/WATERMARK_CONFLICT/);
  const forged={...r.watermarks[0],payloadDigest:'0'.repeat(64)};
  assert.throws(()=>lib.mergeObservations(r.observations,[],[forged]),/WATERMARK_CONFLICT/);
});
test('initial missing observation may later be filled with a confirmed numerical zero',()=>{
  const x=orders(A,'2024-12-30',null,'missing',1);
  const r=lib.mergeObservations([x],[orders(A,'2024-12-30',0,'complete',2)]);
  assert.equal(r.observations[0].value,0);
  assert.equal(r.valueChanged.length,1);
});
