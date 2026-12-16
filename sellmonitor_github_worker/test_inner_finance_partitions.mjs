import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./SELLMONITOR_GITHUB_WORKER.gs', import.meta.url), 'utf8');
const patcherSource = readFileSync(new URL('./patch_master.py', import.meta.url), 'utf8');
const context = {};
vm.runInNewContext(source + `
  globalThis.__summaryWindow = sellmonitorGithubWbInnerSummaryWindow_;
  globalThis.__innerRows = function(storeId, products, from, to) {
    return sellmonitorGithubInnerFinanceRows_(
      SMC_INNER_FINANCE_STORES[storeId], from, to, products, new Date('2026-10-13T12:00:00Z')
    );
  };
  globalThis.__headers = SMC_INNER_FINANCE_HEADERS;
  globalThis.__checksum = sellmonitorGithubInnerFinanceChecksum_;
  globalThis.__dateChecksums = function(a, b) {
    return [
      sellmonitorGithubInnerFinanceChecksum_([[new Date(a)]]),
      sellmonitorGithubInnerFinanceChecksum_([[new Date(b)]])
    ];
  };
  globalThis.__periodDateChecksums = function() {
    var rowA = Array(46).fill(''), rowB = Array(46).fill('');
    rowA[3] = '2026-10-13'; rowA[4] = '2026-10-14';
    rowB[3] = new Date('2026-10-12T21:00:00Z');
    rowB[4] = new Date('2026-10-13T21:00:00Z');
    return [sellmonitorGithubInnerFinanceChecksum_([rowA]),sellmonitorGithubInnerFinanceChecksum_([rowB])];
  };
  globalThis.__loadedAtChecksums = function(a, b) {
    var rowA = Array(41).fill(''), rowB = Array(41).fill('');
    rowA[40] = a;
    rowB[40] = b;
    return [
      sellmonitorGithubInnerFinanceChecksum_([rowA]),
      sellmonitorGithubInnerFinanceChecksum_([rowB])
    ];
  };
  globalThis.__numberChecksums = function(a, b) {
    return [sellmonitorGithubInnerFinanceChecksum_([[a]]),sellmonitorGithubInnerFinanceChecksum_([[b]])];
  };
  globalThis.__ephemeralChecksums = function(a, b) {
    var rowA = Array(46).fill(''), rowB = Array(46).fill('');
    rowA[6] = rowB[6] = '123456';
    rowA[45] = rowB[45] = 'air_wb|2026-10-07|2026-10-08|123456';
    rowA[40] = a[0]; rowB[40] = b[0];
    rowA[44] = a[1]; rowB[44] = b[1];
    return [sellmonitorGithubInnerFinanceChecksum_([rowA]),sellmonitorGithubInnerFinanceChecksum_([rowB])];
  };
`, context, { timeout: 3000 });

const weekWindow = context.__summaryWindow('summary_week_2026_12_07');
assert.deepEqual(JSON.parse(JSON.stringify(weekWindow)), {grain:'week',start:'2026-12-07',end:'2026-12-13'});
assert.deepEqual(JSON.parse(JSON.stringify(context.__summaryWindow('summary_day_2026_02'))), {grain:'day',prefix:'2026-02',start:'2026-02-01',end:'2026-02-28'});
assert.deepEqual(JSON.parse(JSON.stringify(context.__summaryWindow('summary_month_2024_02'))), {grain:'month',prefix:'2024-02',start:'2024-02-01',end:'2024-02-29'});
assert.throws(() => context.__summaryWindow('summary_week_2026_12_13'), /WB_INNER_SUMMARY_WEEK_START_INVALID/);
assert.throws(() => context.__summaryWindow('summary_month_2026_13'), /WB_INNER_SUMMARY_MONTH_INVALID/);
assert.equal(context.__summaryWindow('not_a_summary_phase'), null);

const stores = ['sanych_wb', 'air_wb', 'hozyayushka_wb'];
for (const storeId of stores) {
  const rows = context.__innerRows(storeId, [{
    id: 123456,
    supplierArticle: 'SKU-1',
    orderedAmount: { count: 0, price: 0 },
    revenueAmount: { price: 12345 }
  }], '2026-10-06', '2026-10-07');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, context.__headers.length);
  assert.equal(rows[0][0], storeId);
  assert.equal(rows[0][3], '2026-10-06');
  assert.equal(rows[0][4], '2026-10-07');
  assert.equal(rows[0][6], '123456');
  assert.equal(rows[0][8], 0, 'real source zero must remain zero');
  assert.equal(rows[0][14], 123.45, 'currency units are normalized from kopecks');
  assert.equal(rows[0][9], 0, 'real source zero amount must remain zero');
  assert.equal(rows[0][10], '', 'missing metric must remain blank, not become zero');
}

assert.throws(() => context.__innerRows('air_wb', [
  { id: 1 }, { id: 1 }
], '2026-10-06', '2026-10-07'), /INNER_FINANCE_DUPLICATE_PRODUCT/);
assert.throws(() => context.__innerRows('air_wb', [
  { id: 1 }
], '2026-10-06', '2026-10-08'), /INNER_FINANCE_DAILY_PERIOD_REQUIRED/);

context.Utilities = {
  DigestAlgorithm: { SHA_256: 'test' },
  Charset: { UTF_8: 'test' },
  formatDate: (date, timezone, pattern) => pattern === 'yyyy-MM-dd' && timezone === 'Europe/Moscow' ? new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10) : pattern === 'yyyy-MM-dd' ? date.toISOString().slice(0, 10) : date.toISOString().slice(0, 19) + 'Z',
  computeDigest: (_algorithm, value) => Array.from(String(value), x => x.charCodeAt(0) & 255)
};
const [olderDateChecksum, roundedDateChecksum] = context.__dateChecksums(
  '2026-10-13T17:18:52.100Z', '2026-10-13T17:18:52.900Z'
);
assert.equal(olderDateChecksum, roundedDateChecksum,
  'Sheets date precision must not make a correct read-back fail');
const [periodTextChecksum, periodDateChecksum] = context.__periodDateChecksums();
assert.equal(periodTextChecksum, periodDateChecksum,
  'ISO period dates and Moscow-local Sheets date cells must hash identically');
const [dateObjectChecksum, dateTextChecksum] = context.__loadedAtChecksums(
  '2026-10-13T17:18:52.100Z', '2026-10-13T17:18:52.900Z'
);
assert.equal(dateObjectChecksum, dateTextChecksum,
  'loaded_at may be read back as a date instead of its original text');
const [sourceWriteChecksum, safeRetryChecksum] = context.__ephemeralChecksums(
  ['2026-10-13T17:18:52.100Z','INNER-air_wb-first-run'],
  [46308.84643517361,'INNER-air_wb-retry']
);
assert.equal(sourceWriteChecksum, safeRetryChecksum,
  'loaded_at and sync_run_id may change after an idempotent retry');
const [precisionA, precisionB] = context.__numberChecksums(1.2345670001, 1.2345670002);
assert.equal(precisionA, precisionB, 'Sheets numeric precision must not make a correct read-back fail');


const catalogFunction = source.slice(
  source.indexOf('function sellmonitorGithubRefreshInnerCatalog_(ss, storeId) {'),
  source.indexOf('\nfunction sellmonitorGithubSyncStocksFromInner_(ss) {')
);
assert.ok(catalogFunction.includes("headers.indexOf('Артикул продавца')"),
  'central archive Russian article header must be accepted');
assert.ok(catalogFunction.includes('sellerIx = 7'),
  'central archive fixed H column must be used if the label is renamed');
assert.ok(catalogFunction.includes('SMC_WB_INNER_SUMMARY_V1.tabs.day'),
  'catalog must include central daily factual SKU IDs');
assert.ok(catalogFunction.includes("'inner_product_list'"),
  'catalog must include SKUs that have no finance rows');
assert.ok(catalogFunction.includes('addSku(nm,r[8])'),
  'product-list data must contribute article metadata and IDs');
assert.ok(catalogFunction.includes('missingMetadataCount'),
  'missing card metadata must be visible without dropping the SKU');
assert.ok(catalogFunction.includes('Inner catalog readback mismatch'),
  'catalog write must be read back and checked');
assert.ok(source.includes("lookback:14}"),
  'D1 recovery must cover 14 days');
assert.ok(source.includes("SKU в каталоге сейчас"),
  'coverage board must compare daily facts with the current article catalog');
assert.ok(source.includes('🟠 ЧАСТИЧНО'),
  'nonzero but incomplete article coverage must not be shown as complete');
assert.ok(patcherSource.includes('INNER_COVERAGE_BOARD_CATALOG_RECONCILIATION=patched'),
  'deploy patcher must copy the corrected live coverage board');
assert.ok(source.includes('DONE_PARTIAL_METADATA'),
  'queue must distinguish SKU-complete rows with incomplete card metadata');


assert.ok(source.includes("var candidateUntilKey='SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_'+candidate;"),
  'finance lease must be scoped to one store');
assert.ok(source.includes('LockService.getUserLock()'),
  'finance selection must not contend with the long global worker script lock');
assert.ok(source.includes('all_inner_finance_store_leases_busy'),
  'finance tick must skip only when every store owns a live lease');

const financeState = new Map([
  ['SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb', String(Date.now()+60000)],
  ['SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_air_wb', String(Date.now()+60000)],
  ['SMC_INNER_FINANCE_STORE_CURSOR', '0']
]);
let financeStore='';
context.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}}),getUserLock:()=>({tryLock:()=>true,releaseLock:()=>{}})};
context.PropertiesService={getScriptProperties:()=>({
  getProperty:key=>financeState.has(key)?financeState.get(key):null,
  setProperties:(values)=>Object.entries(values).forEach(([key,value])=>financeState.set(key,String(value))),
  setProperty:(key,value)=>financeState.set(key,String(value)),
  deleteProperty:key=>financeState.delete(key)
})};
context.SpreadsheetApp={openById:()=>({}),flush:()=>{}};
context.Utilities={getUuid:()=>'finance-test-lease'};
context.sellmonitorGithubMaybeSyncInnerFinance_=(cfg)=>{financeStore=cfg.storeId;return{ok:true,attempted:false};};
context.sellmonitorGithubLog_=()=>{};
const financeTick=context.sellmonitorGithubInnerFinanceTick();
assert.equal(financeTick.store_id,'hozyayushka_wb',
  'a busy store lease must not block a different store finance import');
assert.equal(financeStore,'hozyayushka_wb');
assert.equal(financeState.has('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_hozyayushka_wb'),false,
  'store lease must be released after the request finishes');
assert.equal(financeState.has('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb'),true);

console.log('INNER_FINANCE_PARTITION_FIXTURE_OK', JSON.stringify({stores:stores.length,columns:context.__headers.length}));
