/* Isolated candidate: plans a narrower Sanych closed-day retry. No I/O.
 * Persist under the current Sanych source lock; merge with existing day queue.
 * A WB daily report is a scheduling hint ONLY, never a Sellmonitor finance input.
 */
function sanychFinanceRetryDecisionV1(x) {
  const M = 60000, DAY = 1440 * M, delays = [30, 60, 120, 240, 360];
  const closed = typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date)
    ? Date.parse(x.date + 'T00:00:00+03:00') : NaN;
  if (x.store !== 'sanych_wb' || typeof x.expectedSanychAccount !== 'string' || !/^\d+$/.test(x.expectedSanychAccount) ||
      String(x.account) !== x.expectedSanychAccount || !Number.isSafeInteger(x.now) ||
      !Number.isSafeInteger(x.defaultRetryAt) || !Number.isSafeInteger(x.mondayDueAt) ||
      !Number.isFinite(closed) || new Date(closed + 3*60*M).toISOString().slice(0,10) !== x.date ||
      x.now < closed + DAY || x.now >= closed + 8*DAY ||
      x.sourceStatus !== 'partial' || x.existingFactual === true) {
    return {action:'keep_existing', canPublishFinance:false};
  }
  const exact = x.wbReport;
  if (!exact || exact.kind !== 'WB_OFFICIAL_DAILY_REALIZATION' ||
      exact.store !== x.store || String(exact.account) !== String(x.account) ||
      exact.from !== x.date || exact.to !== x.date ||
      exact.verified !== true || !Number.isSafeInteger(exact.observedAt) ||
      exact.observedAt < closed + DAY || exact.observedAt > x.now ||
      x.now - exact.observedAt > 24*60*M) {
    return {action:'keep_existing', canPublishFinance:false};
  }
  const prior = x.prior;
  if (prior && (prior.date !== x.date || prior.store !== x.store ||
      !Number.isSafeInteger(prior.partialAttempts) || prior.partialAttempts < 0 ||
      !Number.isSafeInteger(prior.nextAt))) return {action:'keep_existing',canPublishFinance:false};
  if (prior && prior.nextAt > x.now) {
    return {action:'wait_existing',nextAt:prior.nextAt,canPublishFinance:false};
  }
  if (x.writerActive !== false || !Number.isSafeInteger(x.ambiguousUntil) || !Number.isSafeInteger(x.rateLimitedUntil) ||
      x.ambiguousUntil < 0 || x.rateLimitedUntil < 0 || x.ambiguousUntil > x.now || x.rateLimitedUntil > x.now || x.now < x.mondayDueAt) {
    return {action:'keep_existing',canPublishFinance:false};
  }
  const attempts = prior ? prior.partialAttempts : 0;
  if (attempts >= delays.length - 1) return {action:'keep_existing',canPublishFinance:false};
  const delay = delays[attempts] * M;
  const last = x.lastAttemptAt;
  if (!Number.isSafeInteger(last) || last < closed + DAY || last > x.now) {
    return {action:'keep_existing',canPublishFinance:false};
  }
  const nextAt = Math.max(x.now + M,last + delay,x.mondayDueAt);
  if (nextAt >= x.defaultRetryAt) return {action:'keep_existing',canPublishFinance:false};
  return {action:'schedule_earlier',nextAt,canPublishFinance:false,
    queue:{date:x.date,store:x.store,partialAttempts:attempts+1,nextAt}};
}
if (typeof module !== 'undefined') module.exports = {sanychFinanceRetryDecisionV1};
