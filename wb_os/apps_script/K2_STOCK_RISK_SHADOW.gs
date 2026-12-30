/**
 * K2 physical-stock risk rules, shadow only.
 * Pure functions: no Telegram, no writes, no APIs, no timers.
 *
 * The caller must pass one trusted snapshot of the physical K2 stock.
 * Stock is the physical count; reserved is the K2 reserve. Never sum
 * duplicated product cards or subtract reserve from already available units.
 */
function k2RiskNumber_(value) {
  if (typeof value !== 'number' || !isFinite(value) || value < 0) return null;
  return value;
}
function k2RiskText_(value) { return String(value == null ? '' : value).trim(); }
function k2RiskFresh_(nowMs, observedMs, maxAgeMs) {
  return typeof nowMs === 'number' && isFinite(nowMs) &&
    typeof observedMs === 'number' && isFinite(observedMs) &&
    observedMs <= nowMs && nowMs - observedMs <= maxAgeMs;
}
/**
 * Each demand record is already aggregated by physical pool, not card.
 * Duplicate/conflicting demand records are quarantined. No guessing a SKU
 * from the display name. 'trusted' means coverage of WB and Ozon independently
 * checked for this physical pool and the same period.
 *
 * If demand is unavailable, an observed shortage or configured threshold
 * still alerts, but a demand-based risk is not declared recovered.
 */
function k2RiskEvaluate_(stocks, demand, opts) {
  opts = opts || {};
  var minCount = opts.minimumStockCount || 1;
  var maxAge = opts.maxStockAgeMs || 45 * 60 * 1000;
  var dayLimit = opts.dayLimit || 3;
  var result = { ok: false, state: 'UNAVAILABLE', risks: [], bySku: {}, unknownDemand: [] };
  if (!k2RiskFresh_(opts.nowMs, opts.stockObservedMs, maxAge)) {
    result.state = 'STALE';
    return result;
  }
  if (!Array.isArray(stocks) || stocks.length < minCount) return result;
  var stockBySku = Object.create(null);
  for (var i = 0; i < stocks.length; i++) {
    var row = stocks[i] || {};
    var sku = k2RiskText_(row.sku);
    var stock = k2RiskNumber_(row.stock);
    var reserve = k2RiskNumber_(row.reserved);
    var minimum = k2RiskNumber_(row.minStock);
    if (!sku || stock === null || reserve === null || minimum === null || stockBySku[sku]) {
      result.state = 'INVALID_STOCK';
      return result;
    }
    stockBySku[sku] = { sku: sku, name: k2RiskText_(row.name), stock: stock, reserved: reserve, minStock: minimum };
  }
  var demandBySku = Object.create(null);
  var invalidDemand = Object.create(null);
  var maxDemandAge = opts.maxDemandAgeMs || 3 * 60 * 60 * 1000;
  (Array.isArray(demand) ? demand : []).forEach(function(row) {
    var sku = k2RiskText_(row && row.sku);
    if (!sku || !stockBySku[sku]) return;
    if (Object.prototype.hasOwnProperty.call(demandBySku, sku)) {
      invalidDemand[sku] = true;
      return;
    }
    var rate = k2RiskNumber_(row.unitsPerDay);
    var pack = k2RiskNumber_(row.maxActivePack);
    demandBySku[sku] = row.trusted === true &&
      k2RiskFresh_(opts.nowMs, row.observedMs, maxDemandAge) &&
      rate !== null && (pack === null || Number.isInteger(pack) && pack > 0) &&
      { rate: rate, pack: pack, source: k2RiskText_(row.source) };
  });
  result.bySku = Object.create(null);
  var keys = Object.keys(stockBySku).sort();
  for (var j = 0; j < keys.length; j++) {
    var key = keys[j], item = stockBySku[key], info = demandBySku[key];
    var trusted = Boolean(info && !invalidDemand[key]);
    var available = Math.max(0, item.stock - item.reserved);
    var deficit = Math.max(0, item.reserved - item.stock);
    var rate = trusted ? info.rate : null;
    var pack = trusted ? info.pack : null;
    var days = rate > 0 ? available / rate : null;
    var threshold = Math.max(item.minStock || 0, rate > 0 ? rate * dayLimit : 0, pack || 0);
    var type = 'CLEAR';
    if (deficit > 0) type = 'SHORTAGE';
    else if (available === 0 && ((trusted && (rate > 0 || pack > 0)) || item.reserved > 0)) type = 'STOCKOUT';
    else if (
      (item.minStock > 0 && available <= item.minStock) ||
      (days !== null && days <= dayLimit) ||
      (pack !== null && available < pack)
    ) type = 'EARLY';
    if (!trusted) result.unknownDemand.push(key);
    var state = {
      sku: key, name: item.name, type: type, stock: item.stock, reserved: item.reserved,
      available: available, deficit: deficit, demandTrusted: trusted,
      unitsPerDay: rate, days: days, maxActivePack: pack, threshold: threshold
    };
    result.bySku[key] = state;
    if (type !== 'CLEAR') result.risks.push(state);
  }
  result.ok = true;
  result.state = 'FRESH';
  return result;
}
/**
 * Compare against the last acknowledged alert state, not the last scan.
 * Unknown/partial snapshots do not clear alerts. Do not write nextAck until
 * the caller receives a verified delivery receipt; a thrown/unknown send
 * must not advance any fingerprint or last-delivery timestamp.
 */
function k2RiskDiff_(evaluation, previousAck) {
  previousAck = previousAck || {};
  var nextAck = Object.create(null), events = [];
  var rank = { CLEAR: 0, EARLY: 1, STOCKOUT: 2, SHORTAGE: 3 };
  Object.keys(previousAck).forEach(function(k) { nextAck[k] = previousAck[k]; });
  if (!evaluation || !evaluation.ok) return { events: [], nextAck: nextAck, unavailable: true };
  var now = evaluation.bySku;
  Object.keys(now).forEach(function(k) {
    var cur = now[k], old = previousAck[k];
    if (!old || old.type === 'CLEAR') {
      if (cur.type !== 'CLEAR') {
        events.push({ kind: 'NEW', current: cur });
        nextAck[k] = cur;
      }
      return;
    }
    if (!cur.demandTrusted && cur.type === 'CLEAR' && old.type === 'EARLY') return;
    if (!cur.demandTrusted && cur.type === 'CLEAR' && old.type === 'STOCKOUT' && cur.available === 0) return;
    if (!cur.demandTrusted && cur.type === 'CLEAR' && old.type === 'SHORTAGE' && cur.available === 0) {
      var uncoveredResolved = Object.assign({}, cur, { type: 'STOCKOUT' });
      events.push({ kind: 'SHORTAGE_CLEARED_DEMAND_UNKNOWN', current: uncoveredResolved, previous: old });
      nextAck[k] = uncoveredResolved;
      return;
    }
    if (rank[cur.type] > rank[old.type]) {
      events.push({ kind: 'WORSE', current: cur, previous: old });
      nextAck[k] = cur;
    } else if (rank[cur.type] < rank[old.type]) {
      events.push({ kind: cur.type === 'CLEAR' ? 'RECOVERED' : 'IMPROVED', current: cur, previous: old });
      nextAck[k] = cur;
    } else if (cur.type === 'SHORTAGE' &&
      (cur.deficit - old.deficit >= 3 || (old.deficit > 0 && cur.deficit >= old.deficit * 1.2))) {
      events.push({ kind: 'WORSE', current: cur, previous: old });
      nextAck[k] = cur;
    } else if (cur.type === 'EARLY' && old.days !== null && cur.days !== null &&
      (old.days - cur.days >= 1 || (old.days > 1 && cur.days <= 1))) {
      events.push({ kind: 'WORSE', current: cur, previous: old });
      nextAck[k] = cur;
    }
  });
  return { events: events, nextAck: nextAck, unavailable: false };
}
/**
 * Resolve physical demand in a worksheet without relying on column BZ/CA.
 * The caller reads the stable-key formula column O and row-value matrix once.
 * A physical row is accepted only if its stock equals the source's physical
 * stock and its formula references a same-row cell with the exact SKU.
 * Duplicate physical rows quarantine demand. Do not aggregate child rows.
 *
 * rows uses actual spreadsheet row numbers; keyCells is a sparse map
 * of column label -> displayed cell value (preserves leading-zero SKU).
 */
function k2RiskResolvePhysicalDemand_(stocks, rows, observedMs, trusted) {
  var map = Object.create(null), candidates = Object.create(null), duplicates = Object.create(null), seen = Object.create(null);
  stocks.forEach(function(s) { map[k2RiskText_(s.sku)] = s; });
  rows.forEach(function(row) {
    if (!row || typeof row.stockFormula !== 'string' || row.stockFormula.charAt(0) !== '=') return;
    if (typeof row.rowNumber !== 'number' || !/['"]?Остатки к2['"]?!/i.test(row.stockFormula)) return;
    var pattern = /(?:^|[^A-Z0-9_])\$?([A-Z]{1,3})\$?(\d+)(?!\d)/g;
    var match, found = Object.create(null);
    while ((match = pattern.exec(row.stockFormula)) !== null) {
      if (Number(match[2]) !== row.rowNumber || !row.keyCells) continue;
      var sku = k2RiskText_(row.keyCells[match[1]]);
      if (sku && Object.prototype.hasOwnProperty.call(map, sku) &&
          k2RiskNumber_(map[sku].stock) === k2RiskNumber_(row.stockValue) &&
          k2RiskNumber_(row.stockValue) !== null) found[sku] = true;
    }
    var keys = Object.keys(found);
    if (keys.length !== 1) return;
    var key = keys[0];
    if (Object.prototype.hasOwnProperty.call(seen, key)) {
      duplicates[key] = true;
      return;
    }
    seen[key] = true;
    var rate = k2RiskNumber_(row.unitsPerDay);
    if (rate === null) return;
    candidates[key] = { sku: key, unitsPerDay: rate, maxActivePack: null,
      observedMs: observedMs, trusted: trusted === true, source: 'verified physical summary row' };
  });
  return Object.keys(candidates).filter(function(k) { return !duplicates[k]; })
    .map(function(k) { return candidates[k]; });
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { evaluate: k2RiskEvaluate_, diff: k2RiskDiff_, resolve: k2RiskResolvePhysicalDemand_ };
}
