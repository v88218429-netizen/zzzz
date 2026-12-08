#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');

const ctx = vm.createContext({
  console,
  Logger: { log: () => {} },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    Charset: { UTF_8: 'UTF_8' },
    computeDigest: (_algorithm, value) => {
      return Array.from(
        crypto.createHash('sha256').update(String(value), 'utf8').digest()
      );
    },
    base64EncodeWebSafe: (bytes) => {
      return Buffer.from(bytes).toString('base64url');
    }
  }
});

function load(rel) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  vm.runInContext(code, ctx, { filename: rel });
}

load('apps_script/WB_SELLER_PRICE_SAFE.gs');
load('apps_script/WB_PUBLIC_PRICE_V4.gs');
load('apps_script/K2_EVOLUTION_ENGINE.gs');

// Seller-price source snapshot/validation must fail closed on stale or
// suspiciously incomplete refreshes.
{
  const parsed = ctx.wbSellerPriceToMillis_(
    '2026-09-22 12:00:00'
  );
  assert.ok(Number.isFinite(parsed));
  assert.ok(parsed > 0);

  assert.doesNotThrow(() => {
    ctx.wbSellerPriceValidateRefresh_(
      {
        dataRows: 284,
        cabinetCount: 3
      },
      {
        ok: true,
        reason: '',
        dataRows: 280,
        cabinetCount: 3,
        ageMinutes: 2
      }
    );
  });

  assert.throws(
    () => ctx.wbSellerPriceValidateRefresh_(
      {
        dataRows: 284,
        cabinetCount: 3
      },
      {
        ok: true,
        reason: '',
        dataRows: 120,
        cabinetCount: 3,
        ageMinutes: 2
      }
    ),
    /WB_SELLER_PRICE_SUSPICIOUS_DROP/
  );

  assert.throws(
    () => ctx.wbSellerPriceValidateRefresh_(
      {
        dataRows: 284,
        cabinetCount: 3
      },
      {
        ok: true,
        reason: '',
        dataRows: 280,
        cabinetCount: 2,
        ageMinutes: 2
      }
    ),
    /WB_SELLER_PRICE_CABINET_DROP/
  );
}

// WB price: choose the cheapest AVAILABLE size, not simply sizes[0].
{
  const p = ctx.wbPriceV4ExtractPrice_({
    totalQuantity: 5,
    sizes: [
      {
        price: { product: 9000, basic: 12000, logistics: 300 },
        stocks: [{ qty: 0 }]
      },
      {
        price: { product: 11000, basic: 14000, logistics: 400 },
        stocks: [{ qty: 2 }]
      },
      {
        price: { product: 12500, basic: 15000, logistics: 500 },
        stocks: [{ qty: 3 }]
      }
    ]
  });

  assert.strictEqual(p.product, 110);
  assert.strictEqual(p.productPlusLogistics, 114);
}

// Each calibration mode must get its own minimum across available sizes.
// The size with the cheapest product is not always the cheapest
// product+logistics size.
{
  const p = ctx.wbPriceV4ExtractPrice_({
    totalQuantity: 4,
    sizes: [
      {
        price: { product: 9000, logistics: 3000, total: 12000 },
        stocks: [{ qty: 2 }]
      },
      {
        price: { product: 10000, logistics: 100, total: 10100 },
        stocks: [{ qty: 2 }]
      }
    ]
  });

  assert.strictEqual(p.product, 90);
  assert.strictEqual(p.productPlusLogistics, 101);
  assert.strictEqual(p.totalField, 101);
}

// If nothing is in stock, preserve the old parser behavior: cheapest size.
{
  const p = ctx.wbPriceV4ExtractPrice_({
    totalQuantity: 0,
    sizes: [
      { price: { product: 13000 }, stocks: [] },
      { price: { product: 10500 }, stocks: [] }
    ]
  });
  assert.strictEqual(p.product, 105);
}

// Calibration must pick a mode that actually passes the quality gates.
{
  const rows = [];
  const fetched = {};

  for (let i = 0; i < 12; i++) {
    const id = String(100000 + i);
    const row = Array(11).fill('');
    row[2] = id;
    row[10] = 105;
    rows.push(row);

    fetched[id] = {
      product: 100,
      productPlusLogistics: 105,
      logistics: 5,
      totalField: 125
    };
  }

  const result = ctx.wbPriceV4Calibrate_(rows, fetched);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.mode, 'product_plus_logistics');
  assert.strictEqual(result.rows, 12);

  assert.strictEqual(
    ctx.wbPriceV4Candidate_(
      { product: 100.6 },
      'product'
    ),
    101
  );
}

// Duplicate nmIDs must count only once in calibration, and conflicting known
// K values for one nmID must fail closed.
{
  const fetched = {};
  const rows = [];

  for (let i = 0; i < 10; i++) {
    const id = String(200000 + i);
    fetched[id] = {
      product: 100,
      productPlusLogistics: 105,
      totalField: 125
    };

    const row = Array(11).fill('');
    row[2] = id;
    row[10] = 105;
    rows.push(row);
  }

  rows.push([...rows[0]]);
  rows.push([...rows[1]]);

  let result = ctx.wbPriceV4Calibrate_(rows, fetched);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.rows, 10);

  const conflicting = rows.map(x => [...x]);
  conflicting[10][10] = 106;
  result = ctx.wbPriceV4Calibrate_(conflicting, fetched);
  assert.strictEqual(result.ok, false);
  assert.ok(result.conflictNmIds.includes('200000'));
}

// If the multi-nm batch response is incomplete, v4 must fall back to the
// proven one-nm request shape used by the legacy SPP monitor.
{
  let calls = 0;

  function response(code, payload) {
    return {
      getResponseCode: () => code,
      getContentText: () => JSON.stringify(payload)
    };
  }

  ctx.UrlFetchApp = {
    fetchAll: (requests) => {
      calls++;

      if (calls === 1) {
        assert.strictEqual(requests.length, 1);
        assert.ok(requests[0].url.includes('1%3B2'));

        return [
          response(200, {
            products: [{
              id: 1,
              name: 'one',
              totalQuantity: 1,
              sizes: [{
                price: { product: 10000 },
                stocks: [{ qty: 1 }]
              }]
            }]
          })
        ];
      }

      assert.strictEqual(requests.length, 1);
      assert.ok(requests[0].url.includes('&nm=2'));

      return [
        response(200, {
          products: [{
            id: 2,
            name: 'two',
            totalQuantity: 1,
            sizes: [{
              price: { product: 20000 },
              stocks: [{ qty: 1 }]
            }]
          }]
        })
      ];
    }
  };

  const fetched = ctx.wbPriceV4FetchAll_(['1', '2']);
  assert.strictEqual(calls, 2);
  assert.strictEqual(fetched['1'].product, 100);
  assert.strictEqual(fetched['2'].product, 200);
}

// V4 must mirror the known-working legacy endpoint rather than forcing an
// arbitrary spp query parameter that could change buyer-price semantics.
{
  const priceSource = fs.readFileSync(
    path.join(root, 'apps_script/WB_PUBLIC_PRICE_V4.gs'),
    'utf8'
  );
  assert.ok(!priceSource.includes("'&spp=30'"));
}

// Missing/malformed K2 stock data must fail closed instead of silently
// becoming zero stock.
{
  assert.throws(
    () => ctx.k2EvolutionNormalizeItems_([
      { sku: 'A', name: 'one', reserved: 0, minStock: 0 }
    ]),
    /K2_EV_SCHEMA/
  );

  assert.throws(
    () => ctx.k2EvolutionNormalizeItems_([
      { sku: 'A', name: 'one', stock: 'not-a-number', reserved: 0, minStock: 0 }
    ]),
    /K2_EV_BAD_NUMBER/
  );
}

// K2 duplicate snapshots fail closed.
{
  const props = { getProperty: () => '0' };
  const normalized = [
    { sku: 'A', name: 'one', stock: 1, reserved: 0, minStock: 0 },
    { sku: 'A', name: 'two', stock: 2, reserved: 0, minStock: 0 }
  ];
  const result = ctx.k2EvolutionValidateSnapshot_(normalized, props);
  assert.strictEqual(result.ok, false);
  assert.ok(result.message.includes('K2_EV_DUPLICATES'));
}

// K2 large sudden SKU loss is quarantined.
{
  const props = {
    getProperty: (key) => key === ctx.K2_EV.LAST_COUNT_KEY ? '100' : ''
  };
  const normalized = Array.from({ length: 70 }, (_, i) => ({
    sku: String(i),
    name: 'x' + i,
    stock: 1,
    reserved: 0,
    minStock: 0
  }));
  const result = ctx.k2EvolutionValidateSnapshot_(normalized, props);
  assert.strictEqual(result.ok, false);
  assert.ok(result.message.includes('K2_EV_QUARANTINE'));
}

// Hash encoding must not collide merely because a SKU/name contains "|".
{
  const a = [{
    sku: 'A|B',
    name: 'C',
    stock: 1,
    reserved: 2,
    minStock: 3
  }];
  const b = [{
    sku: 'A',
    name: 'B|C',
    stock: 1,
    reserved: 2,
    minStock: 3
  }];

  assert.notStrictEqual(
    ctx.k2EvolutionSnapshotHash_(a),
    ctx.k2EvolutionSnapshotHash_(b)
  );
}

// The current trusted K2 sheet gets its own business-state hash. This allows
// the engine to repair a manually/stale-corrupted sheet even when the source
// snapshot itself did not change.
{
  ctx.SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getSheetByName: () => ({
        getLastRow: () => 2,
        getRange: () => ({
          getValues: () => [['A', 'one', 1, 0, 0]]
        })
      })
    })
  };

  const expected = ctx.k2EvolutionSnapshotHash_([
    { sku: 'A', name: 'one', stock: 1, reserved: 0, minStock: 0 }
  ]);

  assert.strictEqual(ctx.k2EvolutionCurrentSheetHash_(), expected);

  // A non-numeric value in the trusted sheet must NOT hash as zero. Returning
  // an empty hash forces the next successful source fetch to rewrite/self-heal
  // the trusted sheet.
  ctx.SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getSheetByName: () => ({
        getLastRow: () => 2,
        getRange: () => ({
          getValues: () => [['A', 'one', 'BROKEN', 0, 0]]
        })
      })
    })
  };

  assert.strictEqual(
    ctx.k2EvolutionCurrentSheetHash_(),
    ''
  );
}

// Public-price writer must fail closed if the Summary columns moved.
{
  assert.doesNotThrow(() => {
    ctx.wbPriceV4AssertSummaryLayout_({
      getRange: () => ({
        getDisplayValues: () => [[
          'Артикул продавца WB',
          'Предмет WB',
          'Артикул WB',
          'Ссылка WB',
          'Баркод WB',
          'Артикул продавца Ozon',
          'Ozon артикул',
          '',
          'n',
          'Цена',
          'Цена для клиента'
        ]]
      })
    });
  });

  assert.throws(
    () => ctx.wbPriceV4AssertSummaryLayout_({
      getRange: () => ({
        getDisplayValues: () => [[
          'Артикул продавца WB',
          'Предмет WB',
          'WRONG',
          'Ссылка WB',
          'Баркод WB',
          'Артикул продавца Ozon',
          'Ozon артикул',
          '',
          'n',
          'Цена',
          'Цена для клиента'
        ]]
      })
    }),
    /WB_PRICE_V4_LAYOUT_MISMATCH/
  );
}

// Legacy trigger cleanup must happen only after the new engine has succeeded.
{
  const k2Source = fs.readFileSync(
    path.join(root, 'apps_script/K2_EVOLUTION_ENGINE.gs'),
    'utf8'
  );
  const k2FnStart = k2Source.indexOf('function k2EvolutionFetchAndApply_');
  const k2FnEnd = k2Source.indexOf(
    '\nfunction k2EvolutionRecordFailure_',
    k2FnStart
  );
  const k2Fn = k2Source.slice(k2FnStart, k2FnEnd);

  assert.ok(k2Fn.indexOf('saveK2SyncSuccess_') >= 0);
  assert.ok(k2Fn.indexOf('k2EvolutionCleanupLegacyTriggers_') >= 0);
  assert.ok(
    k2Fn.indexOf('k2EvolutionCleanupLegacyTriggers_') >
    k2Fn.indexOf('saveK2SyncSuccess_')
  );

  const priceSource = fs.readFileSync(
    path.join(root, 'apps_script/WB_PUBLIC_PRICE_V4.gs'),
    'utf8'
  );
  const priceFnStart = priceSource.indexOf(
    'function syncWbPublicCustomerPricesV4_'
  );
  const priceFnEnd = priceSource.indexOf(
    '\nfunction forceSyncWbPublicCustomerPricesV4',
    priceFnStart
  );
  const priceFn = priceSource.slice(priceFnStart, priceFnEnd);

  assert.ok(priceFn.indexOf('.setValues(output)') >= 0);
  assert.ok(priceFn.indexOf('wbPriceV4CleanupLegacyTriggers_') >= 0);
  assert.ok(
    priceFn.indexOf('wbPriceV4CleanupLegacyTriggers_') >
    priceFn.indexOf('.setValues(output)')
  );

  assert.ok(k2Source.includes('LockService.getDocumentLock()'));
  assert.ok(k2Source.includes('K2_EV_LOCK_UNAVAILABLE'));
  assert.ok(k2Source.includes("VERSION: '0.1.20'"));
  assert.ok(k2Source.includes('K2_EV_LOCK_BUSY'));
  assert.ok(k2Source.includes('K2_EV_CUTOVER_DONE'));
  assert.ok(k2Source.includes('ensureFinalAutomationTrigger_'));
  assert.ok(k2Source.includes('master trigger helper отсутствует'));
  assert.ok(priceSource.includes('ensureFinalAutomationTrigger_'));
  assert.ok(priceSource.includes('старый SPP trigger сохранён'));
  assert.ok(priceSource.includes('hasLegacyAlertLayer'));
  assert.ok(priceSource.includes('price_lock_busy'));
  assert.ok(priceSource.includes('WB_PRICE_V4_SHADOW_NAME_COLLISION'));
  assert.ok(priceSource.includes('function wbPriceV4RepairMissingSellerPrices_'));
  assert.ok(priceSource.includes('wbSellerPriceIsFreshForRepair_'));
  assert.ok(priceSource.includes("'Цены'!$C:$C"));
  assert.ok(priceSource.includes('currentSeller > 0'));
}

// K2 formulas must recover one exact SKU from direct, row-based, and wildcard
// criteria, while refusing ambiguous wildcard matches.
{
  const items = [
    { sku: '06337', name: 'Бидон 8л', stock: 1, reserved: 0, minStock: 0 },
    { sku: '07015', name: 'Бидон 15л с крышкой', stock: 1, reserved: 0, minStock: 0 },
    { sku: '07016', name: 'Бидон 15л без крышки', stock: 1, reserved: 0, minStock: 0 }
  ];
  const index = ctx.k2EvolutionIndexK2Items_(items);

  assert.strictEqual(
    ctx.k2EvolutionFindSkuFromFormula_(
      '=SUMIFS(\'Остатки к2\'!$C:$C;\'Остатки к2\'!$B:$B;"Бидон 8л")',
      13,
      '',
      index
    ),
    '06337'
  );

  assert.strictEqual(
    ctx.k2EvolutionFindSkuFromFormula_(
      '=SUMIFS(\'Остатки к2\'!$C:$C;\'Остатки к2\'!$A:$A;"06337")',
      13,
      '',
      index
    ),
    '06337'
  );

  assert.strictEqual(
    ctx.k2EvolutionFindSkuFromFormula_(
      '=SUMIFS(\'Остатки к2\'!$C:$C;\'Остатки к2\'!$B:$B;$A13)',
      13,
      'Бидон 8л',
      index
    ),
    '06337'
  );

  assert.strictEqual(
    ctx.k2EvolutionFindSkuFromFormula_(
      '=SUMIFS(\'Остатки к2\'!$C:$C;\'Остатки к2\'!$B:$B;"Бидон 15л*")',
      13,
      '',
      index
    ),
    ''
  );
}

// Numeric helper cells must recover unique leading-zero SKUs, while
// ambiguous numeric collisions stay unlinked. Duplicate links keep the healthy
// stock row or the row with the live marketplace card.
{
  const zeroSkuItems = [
    { sku: '01160', name: 'Доска разделочная', stock: 20, reserved: 0, minStock: 0 }
  ];
  const zeroSkuIndex = ctx.k2EvolutionIndexK2Items_(zeroSkuItems);
  assert.strictEqual(
    ctx.k2EvolutionResolveK2SkuFromHelper_(1160, zeroSkuIndex),
    '01160'
  );

  const ambiguousIndex = ctx.k2EvolutionIndexK2Items_([
    { sku: '1160', name: 'Обычный SKU', stock: 1, reserved: 0, minStock: 0 },
    { sku: '01160', name: 'SKU с нулём', stock: 1, reserved: 0, minStock: 0 }
  ]);
  assert.strictEqual(
    ctx.k2EvolutionResolveK2SkuFromHelper_(1160, ambiguousIndex),
    ''
  );

  const duplicateRecords = [
    {
      row: 436,
      article: 'Доска разделочная',
      k2Sku: '01160',
      currentStock: null,
      nmId: '',
      ozonArticle: '',
      ozonId: ''
    },
    {
      row: 470,
      article: 'Доска разделочная',
      k2Sku: '01160',
      currentStock: 20,
      nmId: '',
      ozonArticle: '',
      ozonId: ''
    }
  ];
  const removed = ctx.k2EvolutionDeduplicateSummaryLinks_(
    duplicateRecords,
    {},
    zeroSkuIndex
  );
  assert.strictEqual(removed.length, 1);
  assert.strictEqual(removed[0].row, 436);
  assert.strictEqual(removed[0].primaryRow, 470);
  assert.strictEqual(duplicateRecords[0].k2Skip, '01160');
  assert.strictEqual(duplicateRecords[1].k2Sku, '01160');

  const marketplaceDuplicates = [
    {
      row: 27,
      article: 'Лоток точное имя',
      k2Sku: '5095ч',
      currentStock: 2348,
      nmId: '',
      ozonArticle: '',
      ozonId: ''
    },
    {
      row: 33,
      article: 'Лоток карточка',
      k2Sku: '5095ч',
      currentStock: 2348,
      nmId: '123456',
      ozonArticle: 'lotok',
      ozonId: '987654'
    }
  ];
  const marketplaceIndex = ctx.k2EvolutionIndexK2Items_([
    { sku: '5095ч', name: 'Лоток точное имя', stock: 2348, reserved: 0, minStock: 0 }
  ]);
  const marketplaceRemoved = ctx.k2EvolutionDeduplicateSummaryLinks_(
    marketplaceDuplicates,
    {},
    marketplaceIndex
  );
  assert.strictEqual(marketplaceRemoved[0].row, 27);
  assert.strictEqual(marketplaceRemoved[0].primaryRow, 33);
}

// WB pack count parser must recognize Cyrillic units without merging packs
// into the single-unit product.
{
  assert.strictEqual(ctx.k2EvolutionPackUnits_({ title: 'Комплект 5 шт.' }), 5);
  assert.strictEqual(ctx.k2EvolutionPackUnits_({ title: 'Набор 3 штуки' }), 3);
  assert.strictEqual(ctx.k2EvolutionPackUnits_({ title: '5шт.' }), 5);
  assert.strictEqual(ctx.k2EvolutionPackUnits_({ title: '5-местный' }), 1);
}

console.log('WB OS Apps Script logic tests: OK');
