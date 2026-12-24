'use strict';

/**
 * Isolated deterministic projection primitives. No Sheets, network, clock,
 * credentials, repository configuration or production integration.
 * The adapter must supply normalized business dates and immutable versions.
 */
const { createHash } = require('node:crypto');

const METRIC_UNITS = new Set(['count', 'minor_currency', 'ratio']);
const COVERAGE = new Set(['complete', 'partial', 'missing']);
const METRICS = Object.freeze({ AD_SPEND: 'observed_ad_spend', UNIQUE_ORDERS: 'all_unique_orders' });
const PLAN_FIELDS = Object.freeze([
  'arrival', 'ordersPerDay', 'buyout', 'priceMinor', 'unitCostMinor', 'margin', 'drr'
]);

function fail(code) { const e = new Error(code); e.code = code; throw e; }
function finite(n) { return typeof n === 'number' && Number.isFinite(n); }
function cmp(a,b) { return a < b ? -1 : a > b ? 1 : 0; }
function text(x, code) {
  if (typeof x !== 'string' || x.length === 0 || x.trim() !== x) fail(code);
  return x;
}
function currencyCode(x, unit) {
  if (unit === 'minor_currency') { if (typeof x !== 'string' || !/^[A-Z]{3}$/.test(x)) fail('BAD_CURRENCY'); return x; }
  if (x !== null) fail('NON_CURRENCY_UNIT_MUST_HAVE_NULL_CURRENCY'); return null;
}
function safeInt(n, code) { if (!Number.isSafeInteger(n)) fail(code); return n; }
function plusInt(a, b) { return safeInt(a + b, 'INTEGER_OVERFLOW'); }
function clone(x) { return JSON.parse(JSON.stringify(x)); }
function canonical(x) {
  if (Array.isArray(x)) return x.map(canonical);
  if (x !== null && typeof x === 'object')
    return Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])]));
  return x;
}
function digest(x) {
  return createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
}
function date(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) fail('BAD_BUSINESS_DATE');
  const d = new Date(s + 'T00:00:00.000Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s)
    fail('BAD_BUSINESS_DATE');
  return s;
}
function dayIndex(s) { return Date.parse(date(s) + 'T00:00:00.000Z') / 86400000; }
function addDays(s, n) {
  safeInt(n, 'BAD_DAY_OFFSET');
  const out = new Date((dayIndex(s) + n) * 86400000).toISOString().slice(0, 10);
  return date(out);
}
function weekStart(s) {
  const d = new Date(date(s) + 'T00:00:00.000Z');
  return addDays(s, -((d.getUTCDay() + 6) % 7));
}
function monthStart(s) { return date(date(s).slice(0, 7) + '-01'); }
function monthEnd(s) {
  const d = new Date(monthStart(s) + 'T00:00:00.000Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  return addDays(d.toISOString().slice(0, 10), -1);
}
function periodOf(kind, s) {
  date(s);
  if (kind === 'day') return { kind, start: s, end: s };
  if (kind === 'week') { const start = weekStart(s); return { kind, start, end: addDays(start, 6) }; }
  if (kind === 'month') return { kind, start: monthStart(s), end: monthEnd(s) };
  fail('BAD_PERIOD_KIND');
}
function normalizeWindow(w) {
  const start = date(w.start), end = date(w.end);
  if (start > end) fail('BAD_PERIOD_WINDOW');
  return { start, end, days: dayIndex(end) - dayIndex(start) + 1 };
}
function closedWindow(kind, s, lastClosed) {
  const p = periodOf(kind, s), cut = date(lastClosed);
  if (cut < p.start) return null;
  return normalizeWindow({ start: p.start, end: cut < p.end ? cut : p.end });
}
function normalizeScope(s) {
  const marketplace = text(s.marketplace, 'BAD_MARKETPLACE');
  const store = text(s.store, 'BAD_STORE');
  if (s.level !== 'store' && s.level !== 'sku') fail('BAD_LEVEL');
  if (s.level === 'store' && s.sku !== null) fail('STORE_SKU_MUST_BE_NULL');
  const sku = s.level === 'sku' ? text(s.sku, 'BAD_SKU') : null;
  return { marketplace, store, level: s.level, sku };
}
function normalizeVersion(v) {
  const source = text(v?.source, 'BAD_SOURCE');
  const sequence = safeInt(v?.sequence, 'BAD_SOURCE_SEQUENCE');
  if (sequence < 0) fail('BAD_SOURCE_SEQUENCE');
  const observedAt = text(v?.observedAt, 'BAD_OBSERVED_AT');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(observedAt) ||
      !Number.isFinite(Date.parse(observedAt)) ||
      new Date(observedAt).toISOString() !== observedAt) fail('BAD_OBSERVED_AT');
  return { source, sequence, observedAt };
}
function normalizeObservation(raw) {
  const scope = normalizeScope(raw), day = date(raw.date);
  const metric = text(raw.metric, 'BAD_METRIC');
  if (!METRIC_UNITS.has(raw.unit)) fail('BAD_METRIC_UNIT');
  if (!COVERAGE.has(raw.coverage)) fail('BAD_COVERAGE');
  // Forecasts/estimates must remain separate from actual facts.
  if (raw.quality !== 'actual') fail('NOT_ACTUAL_OBSERVATION');
  const value = raw.value;
  if (raw.coverage === 'missing') { if (value !== null) fail('MISSING_VALUE_MUST_BE_NULL'); }
  else {
    if (!finite(value)) fail('OBSERVED_VALUE_NOT_NUMERIC');
    if (raw.unit !== 'ratio') safeInt(value, 'NON_INTEGER_OBSERVATION');
    if (raw.unit === 'count' && value < 0) fail('NEGATIVE_COUNT');
  }
  return { ...scope, date: day, metric, unit: raw.unit, currency: currencyCode(raw.currency, raw.unit), quality: 'actual',
    coverage: raw.coverage, value, version: normalizeVersion(raw.version) };
}
function observationKey(o) {
  return JSON.stringify([o.marketplace, o.store, o.level, o.sku, o.date, o.metric]);
}
function uniqueIndex(rows, normalizer, keyer) {
  const out = new Map();
  for (const raw of rows) {
    const row = normalizer(raw), key = keyer(row);
    if (out.has(key)) fail('DUPLICATE_KEY');
    out.set(key, row);
  }
  return out;
}
function comparable(o) { return { unit: o.unit, currency: o.currency, coverage: o.coverage, value: o.value, quality: o.quality }; }

/**
 * Never interpret absent rows as deletion. Version-only advancement is kept
 * separately from projection changes. Stale and coverage-regressing observations
 * are retained as rejected records, not applied. Adapter resolves source changes.
 */
function mergeObservations(previous, incoming, priorWatermarks = []) {
  const facts = uniqueIndex(previous, normalizeObservation, observationKey);
  const batch = uniqueIndex(incoming, normalizeObservation, observationKey);
  const watermarks = new Map([...facts].map(([key,o]) => [key, { key, version:o.version, payloadDigest:digest(o) }]));
  const provided = new Set();
  for (const raw of priorWatermarks) {
    const key = text(raw.key,'BAD_WATERMARK_KEY'), old = facts.get(key);
    if (!old || provided.has(key)) fail('BAD_WATERMARK_KEY');
    provided.add(key);
    const version = normalizeVersion(raw.version), payloadDigest = raw.payloadDigest;
    if (typeof payloadDigest !== 'string' || !/^[a-f0-9]{64}$/.test(payloadDigest))
      fail('BAD_WATERMARK_DIGEST');
    if (version.source !== old.version.source || version.sequence < old.version.sequence ||
        version.observedAt < old.version.observedAt ||
        (version.sequence === old.version.sequence &&
          (digest(version) !== digest(old.version) || payloadDigest !== digest(old))))
      fail('WATERMARK_CONFLICT');
    watermarks.set(key,{ key,version,payloadDigest });
  }
  const valueChanged = [], versionOnly = [], rejected = [], unchanged = [];
  for (const [key, next] of batch) {
    const old = facts.get(key), nextDigest = digest(next);
    if (!old) {
      facts.set(key,next); watermarks.set(key,{key,version:next.version,payloadDigest:nextDigest});
      valueChanged.push(key); continue;
    }
    if (old.unit !== next.unit || old.currency !== next.currency) fail('UNIT_CONFLICT');
    if (old.version.source !== next.version.source) fail('SOURCE_CONFLICT');
    const mark = watermarks.get(key);
    if (next.version.sequence < mark.version.sequence) {
      rejected.push({key,reason:'STALE_VERSION',incomingVersion:next.version,retainedVersion:old.version}); continue;
    }
    if (next.version.sequence === mark.version.sequence) {
      if (mark.payloadDigest !== nextDigest || digest(mark.version) !== digest(next.version))
        fail('IMMUTABLE_VERSION_CONFLICT');
      if (digest(old) === nextDigest) unchanged.push(key);
      else rejected.push({key,reason:'PREVIOUSLY_REJECTED_REPLAY',incomingVersion:next.version,retainedVersion:old.version});
      continue;
    }
    if (next.version.observedAt < mark.version.observedAt) fail('VERSION_TIME_REGRESSION');
    // Highest seen immutable version is recorded even if coverage regressed.
    // Persist returned watermarks so a delayed older result cannot sneak in.
    watermarks.set(key,{key,version:next.version,payloadDigest:nextDigest});
    if ((old.coverage !== 'missing' && next.coverage === 'missing') ||
        (old.coverage === 'complete' && next.coverage !== 'complete')) {
      rejected.push({key,reason:'COVERAGE_REGRESSION',incomingVersion:next.version,retainedVersion:old.version});
      continue;
    }
    facts.set(key,next);
    (digest(comparable(old)) === digest(comparable(next)) ? versionOnly : valueChanged).push(key);
  }
  return { observations:[...facts.values()].sort((a,b)=>cmp(observationKey(a),observationKey(b))),
    watermarks:[...watermarks.values()].sort((a,b)=>cmp(a.key,b.key)),
    valueChanged:valueChanged.sort(),versionOnly:versionOnly.sort(),
    unchanged:unchanged.sort(),rejected:rejected.sort((a,b)=>cmp(a.key,b.key)) };
}

function scopeEquals(a,b) { return a.marketplace===b.marketplace && a.store===b.store &&
  a.level===b.level && a.sku===b.sku; }

// Read-only internal index: caller cannot mutate its buckets.
const PROJECTION_INDEX = new WeakMap();
function metricBucketKey(o) {
  return JSON.stringify([o.marketplace,o.store,o.level,o.sku,o.metric]);
}
function buildProjectionIndex(rows) {
  const unique = uniqueIndex(rows,normalizeObservation,observationKey), buckets = new Map();
  for (const o of unique.values()) {
    const k=metricBucketKey(o);
    if (!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push(o);
  }
  for(const bucket of buckets.values()) bucket.sort((a,b)=>cmp(a.date,b.date));
  const result=Object.freeze({size:unique.size,bucketCount:buckets.size});
  PROJECTION_INDEX.set(result,buckets);
  return result;
}
function lowerBoundDate(bucket,start) {
  let lo=0,hi=bucket.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(bucket[mid].date<start)lo=mid+1;else hi=mid;}
  return lo;
}
/**
 * Additive facts only. Never sum ratios or SKU observations into store totals.
 * complete-only is for exact all-order denominators. observed is a deliberately
 * partial sum; status + day counts must accompany its value in any view.
 */
function aggregate(rows, scopeRaw, metric, unit, windowRaw, policy, currency = null) {
  const scope = normalizeScope(scopeRaw), w = normalizeWindow(windowRaw);
  text(metric, 'BAD_METRIC');
  if (unit !== 'count' && unit !== 'minor_currency') fail('NON_ADDITIVE_UNIT');
  if (policy !== 'complete-only' && policy !== 'observed') fail('BAD_AGGREGATION_POLICY');
  currency = currencyCode(currency, unit);
  const idx = Array.isArray(rows)?buildProjectionIndex(rows):rows;
  const buckets=PROJECTION_INDEX.get(idx);
  if(!buckets) fail('BAD_PROJECTION_INDEX');
  const bucket=buckets.get(metricBucketKey({...scope,metric})) || [];
  let sum = 0, observedDays = 0, completeDays = 0;
  for (let i=lowerBoundDate(bucket,w.start);i<bucket.length&&bucket[i].date<=w.end;i++) {
    const o=bucket[i];
    if (o.unit !== unit || o.currency !== currency) fail('UNIT_CONFLICT');
    if (o.coverage !== 'missing') { sum = plusInt(sum, o.value); observedDays++; }
    if (o.coverage === 'complete') completeDays++;
  }
  const status = observedDays === 0 ? 'missing' : completeDays === w.days ? 'complete' : 'partial';
  const value = policy === 'complete-only' ? (status === 'complete' ? sum : null)
    : observedDays ? sum : null;
  return { ...scope, metric, unit, currency, ...w, policy, value, status, observedDays, completeDays };
}
function roundMinor(n) {
  if (!finite(n)) fail('BAD_MINOR_VALUE');
  return safeInt(n < 0 ? -Math.round(-n) : Math.round(n), 'INTEGER_OVERFLOW');
}
function validateAggregateResult(o) {
  const scope=normalizeScope(o), w=normalizeWindow(o);
  if (!scopeEquals(scope,o) || o.days!==w.days || 
      !Number.isSafeInteger(o.observedDays) || !Number.isSafeInteger(o.completeDays) ||
      o.completeDays<0 || o.observedDays<o.completeDays || o.observedDays>w.days)
    fail('BAD_AGGREGATE_COVERAGE');
  const status=o.observedDays===0?'missing':o.completeDays===w.days?'complete':'partial';
  if(o.status!==status || !['observed','complete-only'].includes(o.policy))
    fail('BAD_AGGREGATE_COVERAGE');
  const expectedValue=o.policy==='complete-only'?status==='complete':o.observedDays>0;
  if(expectedValue) {
    safeInt(o.value,'BAD_AGGREGATE_VALUE');
    if(o.unit==='count'&&o.value<0) fail('BAD_AGGREGATE_VALUE');
  } else if(o.value!==null) fail('BAD_AGGREGATE_VALUE');
  currencyCode(o.currency,o.unit);
}
function costPerOrder(ad, orders) {
  if (!scopeEquals(ad, orders) || ad.start !== orders.start || ad.end !== orders.end ||
      ad.days !== orders.days) fail('SCOPE_OR_WINDOW_MISMATCH');
  if (ad.metric !== METRICS.AD_SPEND || orders.metric !== METRICS.UNIQUE_ORDERS ||
      ad.unit !== 'minor_currency' || orders.unit !== 'count' ||
      ad.policy !== 'observed' || orders.policy !== 'complete-only')
    fail('BAD_COST_INPUTS');
  validateAggregateResult(ad); validateAggregateResult(orders);
  const eligible = finite(ad.value) && ad.value >= 0 && finite(orders.value) &&
    orders.value > 0 && orders.status === 'complete';
  const value = eligible ? ad.value / orders.value : null;
  return { currency:ad.currency, valueMinorPerOrder: value, roundedMinor: value === null ? null : roundMinor(value),
    adSpendMinor: ad.value, uniqueOrders: orders.value, adCoverage: ad.status,
    orderCoverage: orders.status, observedAdDays: ad.observedDays,
    completeOrderDays: orders.completeDays, expectedDays: orders.days,
    status: !eligible ? 'missing' : ad.status === 'complete' ? 'complete' : 'observed_partial' };
}
function minorFromDecimal(value) {
  const s = typeof value === 'string' ? value : finite(value) ? String(value) : '';
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(s)) fail('AMBIGUOUS_CURRENCY_PRECISION');
  const neg = s.startsWith('-'), parts = (neg ? s.slice(1) : s).split('.');
  const n = BigInt(parts[0]) * 100n + BigInt((parts[1] || '').padEnd(2, '0') || '0');
  return safeInt(Number(neg ? -n : n), 'INTEGER_OVERFLOW');
}
function affectedPeriods(observations, changedKeys) {
  const idx = uniqueIndex(observations, normalizeObservation, observationKey), out = new Map();
  for (const key of changedKeys) {
    const o = idx.get(key); if (!o) fail('CHANGED_KEY_NOT_FOUND');
    for (const kind of ['day','week','month']) {
      const p = periodOf(kind, o.date), affected = { marketplace:o.marketplace, store:o.store,
        level:o.level, sku:o.sku, metric:o.metric, ...p };
      out.set(JSON.stringify([o.marketplace,o.store,o.level,o.sku,o.metric,kind,p.start]), affected);
    }
  }
  return [...out.values()].sort((a,b) => cmp(digest(a),digest(b)));
}
function typedPlanCell(raw, field) {
  if (!raw || typeof raw !== 'object') fail('BAD_PLAN_CELL');
  let result;
  if (raw.kind === 'blank') { if (raw.value !== null) fail('BLANK_PLAN_MUST_BE_NULL'); result={kind:'blank',value:null}; }
  else if (raw.kind === 'number') {
    if (!finite(raw.value)) fail('BAD_PLAN_NUMBER');
    result={kind:'number',value:raw.value};
  } else if (raw.kind === 'formula') {
    if (typeof raw.formula !== 'string' || !raw.formula.startsWith('=') ||
        !(raw.value === null || finite(raw.value))) fail('BAD_PLAN_FORMULA');
    result={kind:'formula',formula:raw.formula,value:raw.value};
  } else fail('BAD_PLAN_CELL_KIND');
  const v=result.value;
  if (v !== null) {
    if (['priceMinor','unitCostMinor'].includes(field)) safeInt(v, 'NON_INTEGER_PLAN_CURRENCY');
    if (['arrival','ordersPerDay','priceMinor','unitCostMinor','drr'].includes(field) && v<0)
      fail('NEGATIVE_PLAN_INPUT');
    if (field==='buyout' && (v<0 || v>1)) fail('BAD_BUYOUT_RATE');
  }
  return result;
}
function normalizePlan(raw) {
  const marketplace=text(raw.marketplace,'BAD_MARKETPLACE'), store=text(raw.store,'BAD_STORE'),
    sku=text(raw.sku,'BAD_SKU'), start=date(raw.start), days=safeInt(raw.days,'BAD_PLAN_DAYS');
  if (start !== weekStart(start) || days<1 || days>7) fail('BAD_PLAN_PERIOD');
  if (Object.keys(raw.inputs || {}).sort().join('|') !== [...PLAN_FIELDS].sort().join('|'))
    fail('PLAN_FIELDS_MISMATCH');
  return { marketplace,store,sku,start,days,currency:currencyCode(raw.currency,'minor_currency'),
    inputs:Object.fromEntries(PLAN_FIELDS.map(f=>[f,typedPlanCell(raw.inputs[f],f)])) };
}
function planKey(p) { return JSON.stringify([p.marketplace,p.store,p.sku,p.start]); }
function mul(a,b) {
  if (a === null || b === null) return null;
  const n=a*b; if (!finite(n)) fail('PLAN_ARITHMETIC_OVERFLOW'); return n;
}
/** Matches the multiplication-only typed plan contract; actual facts never enter it. */
function projectPlan(raw) {
  const p=normalizePlan(raw), a=Object.fromEntries(PLAN_FIELDS.map(f=>[f,p.inputs[f].value]));
  const orders=mul(a.ordersPerDay,p.days), sales=mul(orders,a.buyout);
  const orderRevenueMinor=mul(orders,a.priceMinor), salesRevenueMinor=mul(sales,a.priceMinor);
  return { key:planKey(p),currency:p.currency,orders,sales,orderRevenueMinor,salesRevenueMinor,
    cogsMinor:mul(sales,a.unitCostMinor),profitMinor:mul(salesRevenueMinor,a.margin),
    arrival:a.arrival,drr:a.drr };
}
/** Absent plan keys are retained, never silently deleted. Formula identity is part of digest. */
function diffPlans(previous,incoming) {
  const old=uniqueIndex(previous,normalizePlan,planKey), next=uniqueIndex(incoming,normalizePlan,planKey);
  const changed=[], unchanged=[], retained=[];
  for(const [k,p] of next) {
    if(old.has(k)&&old.get(k).currency!==p.currency) fail('PLAN_CURRENCY_CONFLICT');
    (old.has(k)&&digest(old.get(k))===digest(p)?unchanged:changed).push(k);
  }
  for(const k of old.keys()) if(!next.has(k)) retained.push(k);
  return {changed:changed.sort(),unchanged:unchanged.sort(),retained:retained.sort()};
}

module.exports = Object.freeze({
  METRICS, PLAN_FIELDS, date, weekStart, monthStart, periodOf, closedWindow, normalizeVersion,
  normalizeObservation, observationKey, mergeObservations, buildProjectionIndex, aggregate, costPerOrder,
  minorFromDecimal, roundMinor, affectedPeriods, normalizePlan, planKey, projectPlan, diffPlans, digest
});
