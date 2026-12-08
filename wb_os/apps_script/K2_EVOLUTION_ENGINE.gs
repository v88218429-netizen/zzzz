/**
 * WB OS / K2 Evolution Engine v0.1.19
 *
 * Integrated mode: NO separate time trigger.
 * The existing finalAutomationTick master remains the only clock.
 *
 * Contract:
 *   master -> k2EvolutionFetchAndApply_()
 *          -> refreshAutomationStatusSheet_()
 *          -> k2EvolutionWatchdogNotify_()
 *
 * Heavy Google Sheet writes happen only when the K2 business-state snapshot
 * actually changes. Every successful API fetch still refreshes K2_LAST_SUCCESS_AT.
 */

var K2_EV = {
  VERSION: '0.1.19',
  AUTOMATION_SHEET: 'Автоматизация',
  LAST_HASH_KEY: 'K2_EV_LAST_SNAPSHOT_HASH',
  LAST_COUNT_KEY: 'K2_EV_LAST_COUNT',
  LAST_WATCHDOG_FP_KEY: 'K2_EV_LAST_WATCHDOG_FP',
  LAST_WATCHDOG_STATUS_KEY: 'K2_EV_LAST_WATCHDOG_STATUS',
  LAST_RUN_AT_KEY: 'K2_EV_LAST_RUN_AT',
  LAST_CHANGED_AT_KEY: 'K2_EV_LAST_CHANGED_AT',
  CUTOVER_DONE_KEY: 'K2_EV_CUTOVER_DONE',
  MAX_DROP_RATIO: 0.20,
  MIN_DROP_ABS: 5,
  WATCHDOG_MESSAGE_LIMIT: 3600
};


/**
 * Integrated K2 fetch/apply step for the existing master cycle.
 *
 * Returns:
 *   { itemCount, changed, hash, runtimeMs }
 *
 * Throws on empty/duplicate/suspiciously truncated snapshots.
 * On those failures the trusted live stock sheet is NOT overwritten.
 */
function k2EvolutionFetchAndApply_() {
  var lock = LockService.getDocumentLock();

  if (!lock) {
    throw new Error(
      'K2_EV_LOCK_UNAVAILABLE: синхронизация требует запуска из таблицы. ' +
      'Доверенный лист не изменён.'
    );
  }

  if (!lock.tryLock(30000)) {
    throw new Error(
      'K2_EV_LOCK_BUSY: другой запуск K2 для этой таблицы уже выполняется. ' +
      'Доверенный лист не изменён.'
    );
  }

  try {
    return k2EvolutionFetchAndApplyUnlocked_();
  } finally {
    lock.releaseLock();
  }
}


function k2EvolutionFetchAndApplyUnlocked_() {
  var startedMs = Date.now();
  var props = PropertiesService.getScriptProperties();

  var items = getK2WarehouseItems_();

  if (!items || !items.length) {
    throw new Error(
      'K2_EV_EMPTY: К2 вернул пустой список. ' +
      'Доверенные остатки оставлены без изменений.'
    );
  }

  var normalized = k2EvolutionNormalizeItems_(items);
  var validation = k2EvolutionValidateSnapshot_(normalized, props);

  if (!validation.ok) {
    throw new Error(validation.message);
  }

  var itemCount = normalized.length;
  var snapshotHash = k2EvolutionSnapshotHash_(normalized);
  var previousHash = props.getProperty(K2_EV.LAST_HASH_KEY) || '';
  var sheetHash = k2EvolutionCurrentSheetHash_();

  var sourceChanged = snapshotHash !== previousHash;
  var sheetDrift = sheetHash !== snapshotHash;
  var changed = sourceChanged || sheetDrift;

  if (changed) {
    writeK2StocksToSheet_(items);
    SpreadsheetApp.flush();

    props.setProperty(K2_EV.LAST_HASH_KEY, snapshotHash);

    if (sourceChanged) {
      props.setProperty(
        K2_EV.LAST_CHANGED_AT_KEY,
        new Date().toISOString()
      );
    }
  }

  // A successful source read is a successful sync even when business state
  // did not change. This is what keeps freshness/watchdog semantics correct.
  saveK2SyncSuccess_(itemCount);

  props.setProperty(K2_EV.LAST_COUNT_KEY, String(itemCount));
  props.setProperty(K2_EV.LAST_RUN_AT_KEY, new Date().toISOString());

  var catalogResult = null;
  try {
    catalogResult = k2EvolutionReconcileCatalog_(normalized);
  } catch (catalogError) {
    catalogResult = {
      ok: false,
      stockOk: false,
      apiOk: false,
      status: '❌ Сверка каталога: ' +
        String(catalogError && catalogError.message ? catalogError.message : catalogError).slice(0, 220)
    };
    k2EvolutionWriteCatalogDiagnostics_(catalogResult);
    Logger.log(catalogResult.status);
  }

  var runtimeMs = Math.max(0, Date.now() - startedMs);

  k2EvolutionDiagnostics_({
    ok: true,
    changed: changed,
    itemCount: itemCount,
    snapshotHash: snapshotHash,
    runtimeMs: runtimeMs,
    message: (sourceChanged
      ? 'OK · snapshot changed · sheet updated'
      : (
          sheetDrift
            ? 'OK · trusted sheet drift repaired'
            : 'OK · no business-state change · heavy write skipped'
        )) + (catalogResult && catalogResult.status ? ' · ' + catalogResult.status : '')
  });

  /*
   * Cut over from legacy K2 clocks only AFTER this engine has completed one
   * successful live sync. If the new engine fails, the old K2 clock remains
   * available as a fallback instead of being deleted pre-emptively.
   */
  try {
    k2EvolutionCleanupLegacyTriggers_();
  } catch (cleanupError) {
    Logger.log(
      'K2 Evolution trigger cleanup skipped: ' +
      String(
        cleanupError && cleanupError.message
          ? cleanupError.message
          : cleanupError
      )
    );
  }


  return {
    itemCount: itemCount,
    changed: changed,
    sourceChanged: sourceChanged,
    sheetDrift: sheetDrift,
    hash: snapshotHash,
    runtimeMs: runtimeMs,
    catalog: catalogResult
  };
}


/**
 * Fail-closed diagnostics for a caught K2 error.
 * Call from the master catch before/alongside notifyK2ApiError_().
 */
function k2EvolutionRecordFailure_(error) {
  k2EvolutionDiagnostics_({
    ok: false,
    changed: false,
    itemCount: 0,
    snapshotHash: '',
    runtimeMs: 0,
    message: String(
      error && error.message ? error.message : error || 'ERROR'
    ).substring(0, 500)
  });
}


/**
 * Normalize business state only.
 * updatedAt is intentionally excluded from the hash: a timestamp-only touch
 * must not force a full sheet rewrite.
 */
function k2EvolutionNormalizeItems_(items) {
  var out = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i] || {};

    var sku = String(
      item.sku === null || item.sku === undefined ? '' : item.sku
    ).trim();

    var name = String(item.name || '').trim();

    if (!sku && !name) {
      continue;
    }

    if (
      !Object.prototype.hasOwnProperty.call(item, 'stock')
    ) {
      throw new Error(
        'K2_EV_SCHEMA: у позиции «' +
        (sku || name || ('#' + i)) +
        '» отсутствует поле stock. ' +
        'Запись в доверенный лист запрещена.'
      );
    }

    out.push({
      sku: sku,
      name: name,
      stock: k2EvolutionStrictNumber_(
        item.stock,
        'stock',
        sku || name || ('#' + i)
      ),
      reserved: k2EvolutionStrictNumber_(
        item.reserved,
        'reserved',
        sku || name || ('#' + i)
      ),
      minStock: k2EvolutionStrictNumber_(
        item.minStock,
        'minStock',
        sku || name || ('#' + i)
      )
    });
  }

  out.sort(function(a, b) {
    var ak = a.sku
      ? ('SKU:' + a.sku)
      : ('NAME:' + a.name);

    var bk = b.sku
      ? ('SKU:' + b.sku)
      : ('NAME:' + b.name);

    if (ak < bk) return -1;
    if (ak > bk) return 1;
    return 0;
  });

  return out;
}


function k2EvolutionValidateSnapshot_(normalized, props) {
  if (!normalized.length) {
    return {
      ok: false,
      message:
        'K2_EV_EMPTY_NORMALIZED: после нормализации нет строк.'
    };
  }

  var seen = Object.create(null);
  var duplicateKeys = [];

  for (var i = 0; i < normalized.length; i++) {
    var row = normalized[i];
    var key = row.sku
      ? ('SKU:' + row.sku)
      : ('NAME:' + row.name);

    if (seen[key]) {
      duplicateKeys.push(key);
    }

    seen[key] = true;
  }

  if (duplicateKeys.length) {
    return {
      ok: false,
      message:
        'K2_EV_DUPLICATES: обнаружены дубли: ' +
        duplicateKeys.slice(0, 20).join(', ')
    };
  }

  var previousCount = Number(
    props.getProperty(K2_EV.LAST_COUNT_KEY) || 0
  );

  if (previousCount > 0 && normalized.length < previousCount) {
    var lost = previousCount - normalized.length;
    var dropRatio = lost / previousCount;

    if (
      lost >= K2_EV.MIN_DROP_ABS &&
      dropRatio >= K2_EV.MAX_DROP_RATIO
    ) {
      return {
        ok: false,
        message:
          'K2_EV_QUARANTINE: число SKU резко упало с ' +
          previousCount + ' до ' + normalized.length +
          ' (-' + Math.round(dropRatio * 100) + '%). ' +
          'Живой лист не перезаписан.'
      };
    }
  }

  return { ok: true };
}


function k2EvolutionSnapshotHash_(normalized) {
  var compact = [];

  for (var i = 0; i < normalized.length; i++) {
    var x = normalized[i];

    compact.push([
      x.sku,
      x.name,
      x.stock,
      x.reserved,
      x.minStock
    ]);
  }

  /*
   * JSON encoding avoids delimiter collisions when a SKU/name itself contains
   * "|" or a newline. Only business-state fields participate in the hash.
   */
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(compact),
    Utilities.Charset.UTF_8
  );

  return Utilities
    .base64EncodeWebSafe(digest)
    .replace(/=+$/, '');
}


function k2EvolutionCurrentSheetHash_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetName =
      typeof K2_CFG !== 'undefined' &&
      K2_CFG &&
      K2_CFG.STOCK_SHEET
        ? K2_CFG.STOCK_SHEET
        : 'Остатки к2';

    var sheet = ss.getSheetByName(sheetName);

    if (!sheet || sheet.getLastRow() < 2) {
      return '';
    }

    var rowCount = sheet.getLastRow() - 1;
    var values = sheet
      .getRange(2, 1, rowCount, 5)
      .getValues();

    var normalized = [];

    for (var i = 0; i < values.length; i++) {
      var row = values[i];

      var sku = String(
        row[0] === null || row[0] === undefined
          ? ''
          : row[0]
      ).trim();

      var name = String(row[1] || '').trim();

      if (!sku && !name) {
        continue;
      }

      normalized.push({
        sku: sku,
        name: name,
        stock: k2EvolutionStrictNumber_(
          row[2],
          'sheet.stock',
          sku || name || ('row:' + (i + 2))
        ),
        reserved: k2EvolutionStrictNumber_(
          row[3],
          'sheet.reserved',
          sku || name || ('row:' + (i + 2))
        ),
        minStock: k2EvolutionStrictNumber_(
          row[4],
          'sheet.minStock',
          sku || name || ('row:' + (i + 2))
        )
      });
    }

    normalized.sort(function(a, b) {
      var ak = a.sku
        ? ('SKU:' + a.sku)
        : ('NAME:' + a.name);

      var bk = b.sku
        ? ('SKU:' + b.sku)
        : ('NAME:' + b.name);

      if (ak < bk) return -1;
      if (ak > bk) return 1;
      return 0;
    });

    return k2EvolutionSnapshotHash_(normalized);
  } catch (error) {
    Logger.log(
      'K2 Evolution sheet-hash check failed: ' +
      String(
        error && error.message
          ? error.message
          : error
      )
    );

    /*
     * Unknown sheet state must not be treated as trusted. Returning an empty
     * hash makes the next successful K2 fetch rewrite/self-heal the sheet.
     */
    return '';
  }
}


/**
 * One compact diagnostics write per actual K2 API fetch.
 */
function k2EvolutionDiagnostics_(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(K2_EV.AUTOMATION_SHEET);

  if (!sheet) {
    return;
  }

  sheet.getRange('F20:F25').setValues([
    ['K2 engine · runtime ms'],
    ['K2 engine · snapshot changed'],
    ['K2 engine · fetched SKU'],
    ['K2 engine · hash'],
    ['K2 engine · version'],
    ['K2 engine · last result']
  ]);

  sheet.getRange('G20:G25').setValues([
    [data.runtimeMs || 0],
    [data.changed ? 'ДА' : 'НЕТ'],
    [data.itemCount || 0],
    [data.snapshotHash
      ? String(data.snapshotHash).substring(0, 16)
      : ''],
    [K2_EV.VERSION + ' · LIVE / MASTER'],
    [data.message || (data.ok ? 'OK' : 'ERROR')]
  ]);

  sheet.getRange('F20:G25').setWrap(true);
}


/**
 * Telegram watchdog state machine.
 *
 * It consumes the visible watchdog block already present in G9:G14.
 * Call AFTER refreshAutomationStatusSheet_(), so B2/G6 freshness is current.
 */
function k2EvolutionWatchdogNotify_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(K2_EV.AUTOMATION_SHEET);

  if (!sheet) {
    return;
  }

  var values = sheet.getRange('G9:G14').getDisplayValues();

  var status = String(values[0][0] || '').trim();
  var missingList = String(values[1][0] || '').trim();
  var zeroList = String(values[2][0] || '').trim();
  var oldSourceCount = String(values[3][0] || '').trim();
  var belowMinCount = String(values[4][0] || '').trim();
  var belowMinList = String(values[5][0] || '').trim();
  var catalogStatus = String(sheet.getRange('G40').getDisplayValue() || '').trim();

  var fingerprint = [
    status,
    'MISS=' + missingList,
    'ZERO=' + zeroList,
    'OLD=' + oldSourceCount,
    'MIN=' + belowMinCount + ':' + belowMinList,
    'CATALOG=' + catalogStatus
  ].join('|');

  var props = PropertiesService.getScriptProperties();
  var previous = props.getProperty(K2_EV.LAST_WATCHDOG_FP_KEY) || '';
  var previousStatus =
    props.getProperty(K2_EV.LAST_WATCHDOG_STATUS_KEY) || '';

  if (fingerprint === previous) {
    return;
  }

  var message = '';

  if (
    previousStatus &&
    previousStatus.indexOf('❌') === 0 &&
    status.indexOf('✅') === 0
  ) {
    message += '✅ <b>K2 watchdog восстановлен</b>\n\n';
  } else {
    message += '🚨 <b>K2 watchdog: состояние изменилось</b>\n\n';
  }

  message +=
    'Статус: <b>' +
    k2EvolutionEscapeHtml_(status || '—') +
    '</b>\n';

  if (missingList && missingList !== '—') {
    message +=
      '\n<b>Пропавшие SKU:</b>\n' +
      k2EvolutionEscapeHtml_(
        k2EvolutionTrim_(missingList, 1200)
      ) +
      '\n';
  }

  if (zeroList && zeroList !== '—') {
    message +=
      '\n<b>Нет доступного остатка:</b>\n' +
      k2EvolutionEscapeHtml_(
        k2EvolutionTrim_(zeroList, 1400)
      ) +
      '\n';
  }

  if (
    belowMinCount &&
    belowMinCount !== '0' &&
    belowMinList &&
    belowMinList !== '—'
  ) {
    message +=
      '\n<b>Ниже min (' +
      k2EvolutionEscapeHtml_(belowMinCount) +
      '):</b>\n' +
      k2EvolutionEscapeHtml_(
        k2EvolutionTrim_(belowMinList, 1000)
      ) +
      '\n';
  }

  if (oldSourceCount && oldSourceCount !== '0') {
    message +=
      '\nℹ️ Записей источника без изменения >7 дней: <b>' +
      k2EvolutionEscapeHtml_(oldSourceCount) +
      '</b>';
  }

  if (message.length > K2_EV.WATCHDOG_MESSAGE_LIMIT) {
    message = message.substring(
      0,
      K2_EV.WATCHDOG_MESSAGE_LIMIT
    ) + '\n…';
  }

  sendTelegramMessage_(message);

  props.setProperty(K2_EV.LAST_WATCHDOG_FP_KEY, fingerprint);
  props.setProperty(K2_EV.LAST_WATCHDOG_STATUS_KEY, status);

  var visibleFingerprint = String(
    sheet.getRange('G16').getDisplayValue() || ''
  ).trim();

  sheet.getRange('G17:G18').setValues([
    [visibleFingerprint || fingerprint],
    [new Date()]
  ]);

  sheet.getRange('G18').setNumberFormat(
    'dd.MM.yyyy HH:mm:ss'
  );
}


function testK2EvolutionWatchdogTelegram() {
  PropertiesService
    .getScriptProperties()
    .deleteProperty(K2_EV.LAST_WATCHDOG_FP_KEY);

  k2EvolutionWatchdogNotify_();
}


/**
 * Migration helper. It deliberately creates NO K2 trigger.
 * It removes legacy standalone K2 triggers and preserves the master clock.
 */
function setupK2EvolutionIntegrated() {
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;

  for (var i = 0; i < triggers.length; i++) {
    var fn = triggers[i].getHandlerFunction();

    if (
      fn === 'syncK2StocksAndNotify' ||
      fn === 'syncK2StocksOnly' ||
      fn === 'processK2StockEmails' ||
      fn === 'k2EvolutionTick'
    ) {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }

  if (typeof ensureFinalAutomationTrigger_ === 'function') {
    ensureFinalAutomationTrigger_();
  }

  SpreadsheetApp
    .getActiveSpreadsheet()
    .toast(
      'K2 Evolution ' + K2_EV.VERSION +
      ': standalone K2 triggers=' + removed +
      '; используется master.',
      'WB OS',
      8
    );

  return {
    ok: true,
    version: K2_EV.VERSION,
    removedStandaloneTriggers: removed
  };
}


function k2EvolutionStrictNumber_(value, field, itemKey) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return 0;
  }

  var normalized = String(value)
    .replace(/\u00A0/g, '')
    .replace(/\s/g, '')
    .replace(',', '.');

  var n = Number(normalized);

  if (!isFinite(n)) {
    throw new Error(
      'K2_EV_BAD_NUMBER: поле ' +
      field +
      ' у позиции «' +
      itemKey +
      '» содержит некорректное значение «' +
      String(value).substring(0, 120) +
      '». Доверенный лист не перезаписан.'
    );
  }

  return n;
}


function k2EvolutionNumber_(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return 0;
  }

  var n = Number(
    String(value)
      .replace(/\u00A0/g, '')
      .replace(/\s/g, '')
      .replace(',', '.')
  );

  return isFinite(n) ? n : 0;
}


function k2EvolutionTrim_(value, limit) {
  var text = String(value || '');

  if (text.length <= limit) {
    return text;
  }

  return text.substring(0, limit) + '…';
}


function k2EvolutionEscapeHtml_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}


/**
 * Self-healing source for the daily stock-history heartbeat.
 * Older deployments can have real rows in "История остатков ФФ" but miss
 * FF_STOCK_HISTORY_LAST_AT in Script Properties. In that case we recover
 * the latest K2 snapshot timestamp from the sheet and repair the property.
 */
function k2EvolutionHistoryLastAt_(props) {
  props = props || PropertiesService.getScriptProperties();

  var stored = String(
    props.getProperty('FF_STOCK_HISTORY_LAST_AT') || ''
  ).trim();

  if (stored) {
    var storedDate = new Date(stored);
    if (!isNaN(storedDate.getTime())) {
      return stored;
    }
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('История остатков ФФ');

  if (!sheet || sheet.getLastRow() < 2) {
    return '';
  }

  var lastRow = sheet.getLastRow();
  var scanRows = Math.min(5000, lastRow - 1);
  var startRow = lastRow - scanRows + 1;

  // B = snapshot time, C = fulfilment/source.
  var values = sheet
    .getRange(startRow, 2, scanRows, 2)
    .getValues();

  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][1] || '').trim() !== 'K2') {
      continue;
    }

    var raw = values[i][0];
    var date = raw instanceof Date ? raw : new Date(raw);

    if (!isNaN(date.getTime())) {
      var iso = date.toISOString();
      props.setProperty('FF_STOCK_HISTORY_LAST_AT', iso);
      return iso;
    }
  }

  return '';
}


function k2EvolutionCleanupLegacyTriggers_() {
  if (
    typeof wbOsEnsureFinalAutomationTriggerAtomic_ ===
      'function'
  ) {
    wbOsEnsureFinalAutomationTriggerAtomic_();
  } else if (
    typeof ensureFinalAutomationTrigger_ ===
      'function'
  ) {
    ensureFinalAutomationTrigger_();
  } else {
    Logger.log(
      'K2 Evolution: master trigger helper отсутствует; legacy K2 triggers сохранены.'
    );
    return 0;
  }

  var legacy = {
    processK2StockEmails: true,
    syncK2StocksAndNotify: true,
    syncK2StocksOnly: true,
    k2EvolutionTick: true
  };

  var triggers = ScriptApp.getProjectTriggers();
  var deleted = 0;

  for (var i = 0; i < triggers.length; i++) {
    var handler = triggers[i].getHandlerFunction();

    if (legacy[handler]) {
      ScriptApp.deleteTrigger(triggers[i]);
      deleted++;
    }
  }

  PropertiesService
    .getScriptProperties()
    .setProperty(
      K2_EV.CUTOVER_DONE_KEY,
      new Date().toISOString()
    );

  if (deleted) {
    Logger.log(
      'K2 Evolution: удалено legacy K2-триггеров: ' + deleted
    );
  }

  return deleted;
}



// -----------------------------------------------------------------------------
// K2 / WB catalog auto-linker
// -----------------------------------------------------------------------------

var K2_EV_CATALOG = {
  SUMMARY_SHEET: 'Сводная',
  K2_SHEET: 'Остатки к2',
  WB_SHEET: 'Артикулы',
  AUDIT_SHEET: 'Сверка артикулов',
  FIRST_DATA_ROW: 13,
  K2_SKU_COLUMN: 78,       // BZ, hidden stable K2 key
  WB_CABINET_COLUMN: 79,   // CA, hidden WB cabinet key
  TEMPLATE_ROW: 435,
  SUMMARY_SCAN_MIN_RUN: 40,
  WB_PAGE_LIMIT: 20,
  WB_MAX_PAGES: 200,
  WB_PAGE_PAUSE_MS: 650
};

// Explicit one-to-one links verified from the current card catalog.
var K2_EV_WB_CARD_OVERRIDES = {
  '3|1536283436': 'Таз круглый 90л',
  '3|1909922731': '06337'
};


/**
 * Public one-shot entry point used by the deployment workflow.
 * The master automation calls the same internal function on every K2 cycle.
 */
function k2EvolutionReconcileCatalogNow() {
  return k2EvolutionFetchAndApply_();
}


/**
 * Reconcile K2 and WB against the live Summary without guessing fuzzy matches.
 * Existing K2 formulas are migrated to stable K2 SKU keys. Missing K2 products
 * and WB nmIDs are added to preallocated blank Summary rows.
 */
function k2EvolutionReconcileCatalog_(normalized) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('K2_EV_CATALOG_NO_SPREADSHEET');

  var summary = ss.getSheetByName(K2_EV_CATALOG.SUMMARY_SHEET);
  var k2Sheet = ss.getSheetByName(K2_EV_CATALOG.K2_SHEET);
  var wbSheet = ss.getSheetByName(K2_EV_CATALOG.WB_SHEET);

  if (!summary || !k2Sheet) {
    throw new Error('K2_EV_CATALOG_REQUIRED_SHEET_MISSING');
  }

  k2EvolutionEnsureLinkColumns_(summary);

  var auditSheet = ss.getSheetByName(K2_EV_CATALOG.AUDIT_SHEET);
  var manualLinks = k2EvolutionReadManualLinks_(auditSheet);
  var wbSnapshot = k2EvolutionFetchWbCatalog_(wbSheet);
  var itemIndex = k2EvolutionIndexK2Items_(normalized);
  var excludedRows = k2EvolutionExcludedSummaryRows_(summary);

  var firstRow = K2_EV_CATALOG.FIRST_DATA_ROW;
  var lastRow = Math.max(firstRow, summary.getLastRow());
  var rowCount = lastRow - firstRow + 1;
  var values = summary.getRange(firstRow, 1, rowCount, 15).getValues();
  var formulas = summary.getRange(firstRow, 13, rowCount, 3).getFormulas();
  var helperValues = summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).getValues();

  var records = [];
  var recordsByRow = Object.create(null);

  for (var i = 0; i < rowCount; i++) {
    var absoluteRow = firstRow + i;
    var record = {
      row: absoluteRow,
      article: k2EvolutionText_(values[i][0]),
      subject: k2EvolutionText_(values[i][1]),
      nmId: k2EvolutionNmId_(values[i][2]),
      barcode: k2EvolutionText_(values[i][4]),
      ozonArticle: k2EvolutionText_(values[i][5]),
      ozonId: k2EvolutionText_(values[i][6]),
      k2Sku: k2EvolutionText_(helperValues[i][0]),
      cabinet: k2EvolutionText_(helperValues[i][1]),
      mFormula: formulas[i][0] || '',
      oFormula: formulas[i][2] || '',
      manualStatus: ''
    };

    records.push(record);
    recordsByRow[absoluteRow] = record;
  }

  // Recover current links from exact formula criteria, including hard-coded
  // SKUs and unique legacy wildcard mappings such as "Бидон 15л*".
  for (var r = 0; r < records.length; r++) {
    var current = records[r];
    var existingSku = itemIndex.bySku[current.k2Sku]
      ? current.k2Sku
      : '';

    if (!existingSku) {
      existingSku =
        k2EvolutionFindSkuFromFormula_(
          current.oFormula,
          current.row,
          current.article,
          itemIndex
        ) ||
        k2EvolutionFindSkuFromFormula_(
          current.mFormula,
          current.row,
          current.article,
          itemIndex
        );
    }

    if (existingSku) current.k2Sku = existingSku;
  }

  var activeRowsBySku = k2EvolutionIndexSummaryLinks_(
    records,
    excludedRows,
    itemIndex
  );
  var newK2Rows = [];

  // Link by exact seller article, exact K2 SKU, or exact K2 name only.
  // Ambiguous products get their own stock row instead of a guessed merge.
  for (var k = 0; k < normalized.length; k++) {
    var item = normalized[k];
    var linkedRows = activeRowsBySku[item.sku] || [];

    if (linkedRows.length) continue;

    var candidates = records.filter(function(candidate) {
      if (excludedRows[candidate.row]) return false;
      if (candidate.k2Sku && candidate.k2Sku !== item.sku) return false;

      var articleKey = k2EvolutionNormalizeMapKey_(candidate.article);
      return (
        articleKey === k2EvolutionNormalizeMapKey_(item.sku) ||
        articleKey === k2EvolutionNormalizeMapKey_(item.name)
      );
    });

    if (candidates.length === 1) {
      candidates[0].k2Sku = item.sku;
      activeRowsBySku[item.sku] = [candidates[0]];
      continue;
    }

    newK2Rows.push(item);
  }

  var freeRows = k2EvolutionFindOpenSummaryRows_(
    summary,
    Math.max(K2_EV_CATALOG.SUMMARY_SCAN_MIN_RUN, newK2Rows.length + 30)
  );
  if (freeRows.length < newK2Rows.length + 1) {
    throw new Error(
      'K2_EV_CATALOG_NO_FREE_SUMMARY_ROWS: требуется ' +
      (newK2Rows.length + 1) + ', найдено ' + freeRows.length
    );
  }

  var addedK2 = 0;
  for (var nk = 0; nk < newK2Rows.length; nk++) {
    var newItem = newK2Rows[nk];
    var stockRow = freeRows.shift();
    var stockRecord = k2EvolutionCreateSummaryRow_(
      summary,
      stockRow,
      newItem.name,
      null,
      newItem.sku
    );

    k2EvolutionReplaceSummaryRecord_(
      records,
      recordsByRow,
      stockRecord
    );
    activeRowsBySku[newItem.sku] = [stockRecord];
    addedK2++;
  }

  var rowByCardKey = Object.create(null);
  var cardsBySummaryRow = Object.create(null);
  var cardsAdded = 0;
  var cardsAttached = 0;
  var cardLinkWarnings = [];

  for (var c = 0; c < wbSnapshot.cards.length; c++) {
    var card = wbSnapshot.cards[c];
    var cardKey = k2EvolutionWbCardKey_(card.cabinet, card.nmId);
    var manualSku = manualLinks[cardKey] || '';
    var overrideSku = K2_EV_WB_CARD_OVERRIDES[cardKey] || '';
    var candidateSku = manualSku || overrideSku ||
      k2EvolutionExactCardK2Sku_(card, itemIndex);

    var currentRecord = k2EvolutionFindSummaryCardRow_(
      records,
      card.cabinet,
      card.nmId
    );

    if (currentRecord) {
      if (!currentRecord.cabinet) currentRecord.cabinet = card.cabinet;
      if (!currentRecord.k2Sku && candidateSku && itemIndex.bySku[candidateSku]) {
        var existingSkuRows = activeRowsBySku[candidateSku] || [];
        if (
          !existingSkuRows.length ||
          existingSkuRows.length === 1 &&
            existingSkuRows[0].row === currentRecord.row
        ) {
          currentRecord.k2Sku = candidateSku;
          activeRowsBySku[candidateSku] = [currentRecord];
        }
      }
      rowByCardKey[cardKey] = currentRecord;
      cardsBySummaryRow[currentRecord.row] = card;
      continue;
    }

    var targetRecord = null;
    var manualConflict = false;

    if (candidateSku && itemIndex.bySku[candidateSku]) {
      var skuRows = activeRowsBySku[candidateSku] || [];
      if (skuRows.length === 1 && !skuRows[0].nmId) {
        targetRecord = skuRows[0];
      } else if (manualSku) {
        manualConflict = true;
      }
    } else if (manualSku) {
      manualConflict = true;
    }

    if (!targetRecord) {
      var exactArticle = k2EvolutionNormalizeMapKey_(card.vendor);
      var articleCandidates = records.filter(function(candidate) {
        return (
          !candidate.nmId &&
          exactArticle &&
          k2EvolutionNormalizeMapKey_(candidate.article) === exactArticle &&
          !excludedRows[candidate.row]
        );
      });

      if (articleCandidates.length === 1) {
        targetRecord = articleCandidates[0];
      }
    }

    if (!targetRecord && candidateSku && itemIndex.bySku[candidateSku]) {
      var nameCandidates = records.filter(function(candidate) {
        return (
          !candidate.nmId &&
          !excludedRows[candidate.row] &&
          !candidate.k2Sku &&
          (
            k2EvolutionNormalizeMapKey_(candidate.article) ===
              k2EvolutionNormalizeMapKey_(itemIndex.bySku[candidateSku].name) ||
            k2EvolutionNormalizeMapKey_(candidate.article) ===
              k2EvolutionNormalizeMapKey_(candidateSku)
          )
        );
      });

      if (nameCandidates.length === 1) {
        targetRecord = nameCandidates[0];
        targetRecord.k2Sku = candidateSku;
        activeRowsBySku[candidateSku] = [targetRecord];
      }
    }

    if (!targetRecord) {
      if (!freeRows.length) {
        throw new Error('K2_EV_CATALOG_NO_FREE_SUMMARY_ROWS_FOR_WB');
      }

      var wbRow = freeRows.shift();
      targetRecord = k2EvolutionCreateSummaryRow_(
        summary,
        wbRow,
        card.vendor || card.title || ('WB ' + card.nmId),
        card,
        ''
      );
      k2EvolutionReplaceSummaryRecord_(
        records,
        recordsByRow,
        targetRecord
      );
      cardsAdded++;
    } else {
      k2EvolutionApplyCardToSummaryRow_(summary, targetRecord, card);
      cardsAttached++;
    }

    if (candidateSku && targetRecord.k2Sku && targetRecord.k2Sku !== candidateSku) {
      manualConflict = !!manualSku;
    } else if (candidateSku && !targetRecord.k2Sku && !manualConflict) {
      var mappedSkuRows = activeRowsBySku[candidateSku] || [];
      if (!mappedSkuRows.length) {
        targetRecord.k2Sku = candidateSku;
        activeRowsBySku[candidateSku] = [targetRecord];
      } else if (
        mappedSkuRows.length === 1 &&
        mappedSkuRows[0].row === targetRecord.row
      ) {
        targetRecord.k2Sku = candidateSku;
      } else {
        manualConflict = !!manualSku;
      }
    }

    if (manualConflict) {
      targetRecord.manualStatus =
        'Ручная связь не применена: SKU уже связан с другой строкой';
      cardLinkWarnings.push(cardKey);
    }

    targetRecord.cabinet = card.cabinet;
    targetRecord.nmId = card.nmId;
    targetRecord.subject = card.subject || targetRecord.subject;
    targetRecord.barcode = card.barcode || targetRecord.barcode;
    rowByCardKey[cardKey] = targetRecord;
    cardsBySummaryRow[targetRecord.row] = card;
  }

  // Store stable K2 SKU and WB cabinet in hidden helper columns BZ:CA.
  var helperMatrix = summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).getValues();

  for (var h = 0; h < records.length; h++) {
    var helperRow = records[h].row - firstRow;
    if (helperRow < 0 || helperRow >= helperMatrix.length) continue;
    helperMatrix[helperRow][0] = records[h].k2Sku || '';
    helperMatrix[helperRow][1] = records[h].cabinet || '';
  }

  summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).setValues(helperMatrix);

  var mappedRows = records.filter(function(record) {
    return record.k2Sku && itemIndex.bySku[record.k2Sku];
  }).sort(function(a, b) {
    return a.row - b.row;
  });

  k2EvolutionWriteStableFormulaRuns_(summary, mappedRows);
  SpreadsheetApp.flush();

  var finalRowsBySku = k2EvolutionIndexSummaryLinks_(
    records,
    excludedRows,
    itemIndex
  );
  var missingSkuCount = 0;
  var duplicateSkuCount = 0;
  var reservedTotalInSummary = 0;

  for (var it = 0; it < normalized.length; it++) {
    var skuRowsFinal = finalRowsBySku[normalized[it].sku] || [];
    if (skuRowsFinal.length === 0) {
      missingSkuCount++;
    } else if (skuRowsFinal.length > 1) {
      duplicateSkuCount++;
    } else {
      reservedTotalInSummary += Number(
        summary.getRange(skuRowsFinal[0].row, 13).getValue() || 0
      );
    }
  }

  var k2StockTotal = normalized.reduce(function(total, item) {
    return total + Number(item.stock || 0);
  }, 0);
  var k2ReservedTotal = normalized.reduce(function(total, item) {
    return total + Number(item.reserved || 0);
  }, 0);
  var summaryStockTotal = Number(summary.getRange('O10').getValue() || 0);
  var stockDelta = summaryStockTotal - k2StockTotal;
  var reservedDelta = reservedTotalInSummary - k2ReservedTotal;

  var stockOk =
    missingSkuCount === 0 &&
    duplicateSkuCount === 0 &&
    Math.abs(stockDelta) < 0.0001 &&
    Math.abs(reservedDelta) < 0.0001;

  var cardsInSummary = 0;
  var cardsWithK2 = 0;
  var auditRows = [];

  for (var ci = 0; ci < normalized.length; ci++) {
    var currentItem = normalized[ci];
    var primaryRows = finalRowsBySku[currentItem.sku] || [];
    var primary = primaryRows.length === 1 ? primaryRows[0] : null;
    var linkedCard = primary ? cardsBySummaryRow[primary.row] : null;
    var k2Status = primary
      ? (linkedCard ? 'Связано K2 + WB' : 'K2 в Сводной, WB карточка не найдена')
      : (primaryRows.length > 1 ? 'Дублируется K2 связь' : 'Нет строки Сводной');

    auditRows.push([
      'K2',
      linkedCard ? linkedCard.cabinet : '',
      currentItem.sku,
      linkedCard ? linkedCard.nmId : '',
      linkedCard ? linkedCard.vendor : '',
      linkedCard ? linkedCard.title : currentItem.name,
      Number(currentItem.stock || 0),
      primary ? primary.row : '',
      k2Status,
      '',
      new Date()
    ]);
  }

  for (var wc = 0; wc < wbSnapshot.cards.length; wc++) {
    var currentCard = wbSnapshot.cards[wc];
    var wbKey = k2EvolutionWbCardKey_(
      currentCard.cabinet,
      currentCard.nmId
    );
    var cardRecord = rowByCardKey[wbKey] ||
      k2EvolutionFindSummaryCardRow_(
        records,
        currentCard.cabinet,
        currentCard.nmId
      );
    var linkedK2 = cardRecord ? cardRecord.k2Sku : '';
    var manualValue = manualLinks[wbKey] || '';
    var cardStatus = cardRecord
      ? (linkedK2 ? 'Связано K2 + WB' : 'WB в Сводной, K2 не связан')
      : 'Нет строки Сводной';

    if (cardRecord) cardsInSummary++;
    if (linkedK2) cardsWithK2++;

    auditRows.push([
      'WB',
      currentCard.cabinet,
      linkedK2,
      currentCard.nmId,
      currentCard.vendor,
      currentCard.title,
      linkedK2 && itemIndex.bySku[linkedK2]
        ? Number(itemIndex.bySku[linkedK2].stock || 0)
        : '',
      cardRecord ? cardRecord.row : '',
      cardRecord && cardRecord.manualStatus
        ? cardRecord.manualStatus
        : cardStatus,
      manualValue,
      new Date()
    ]);
  }

  k2EvolutionWriteCatalogAudit_(ss, auditRows);

  var apiOk = wbSnapshot.apiSuccessCount === wbSnapshot.clientCount;
  var wbStatus = apiOk
    ? (
        'API ' + wbSnapshot.apiSuccessCount + '/' +
        wbSnapshot.clientCount + ' кабинета · cards Δ ' +
        wbSnapshot.apiDeltaCount
      )
    : (
        '⚠️ WB API: ' + wbSnapshot.apiStatus +
        ' · fallback лист «Артикулы»'
      );

  var status = stockOk
    ? (
        apiOk
          ? 'OK: K2 ' + normalized.length + '/' + normalized.length +
            ', сумма ' + k2EvolutionDisplayNumber_(summaryStockTotal) +
            ' шт; WB ' + cardsInSummary + '/' + wbSnapshot.cards.length
          : '⚠️ K2 OK ' + normalized.length + '/' + normalized.length +
            ', WB API недоступен: ' + wbSnapshot.apiStatus
      )
    : (
        '❌ K2 coverage ' + (normalized.length - missingSkuCount) +
        '/' + normalized.length + '; дубли ' + duplicateSkuCount +
        '; сумма Сводная/K2 ' +
        k2EvolutionDisplayNumber_(summaryStockTotal) + '/' +
        k2EvolutionDisplayNumber_(k2StockTotal)
      );

  if (cardLinkWarnings.length && stockOk) {
    status += '; ручные связи конфликтуют: ' + cardLinkWarnings.length;
  }

  var result = {
    ok: stockOk && apiOk && cardsInSummary === wbSnapshot.cards.length,
    stockOk: stockOk,
    apiOk: apiOk,
    k2SkuCount: normalized.length,
    k2MappedCount: normalized.length - missingSkuCount,
    k2MissingCount: missingSkuCount,
    k2DuplicateCount: duplicateSkuCount,
    k2StockTotal: k2StockTotal,
    summaryStockTotal: summaryStockTotal,
    stockDelta: stockDelta,
    k2ReservedTotal: k2ReservedTotal,
    summaryReservedTotal: reservedTotalInSummary,
    reservedDelta: reservedDelta,
    cardsCount: wbSnapshot.cards.length,
    cardsInSummary: cardsInSummary,
    cardsWithK2: cardsWithK2,
    cardsAdded: cardsAdded,
    cardsAttached: cardsAttached,
    addedK2Rows: addedK2,
    apiStatus: wbSnapshot.apiStatus,
    status: status
  };

  k2EvolutionWriteCatalogDiagnostics_(result);
  return result;
}


function k2EvolutionReplaceSummaryRecord_(records, recordsByRow, record) {
  var existing = recordsByRow[record.row];
  if (existing) {
    var index = records.indexOf(existing);
    if (index >= 0) {
      records[index] = record;
    } else {
      records.push(record);
    }
  } else {
    records.push(record);
  }
  recordsByRow[record.row] = record;
}


function k2EvolutionEnsureLinkColumns_(summary) {
  var columns = summary.getMaxColumns();
  if (columns < K2_EV_CATALOG.WB_CABINET_COLUMN) {
    summary.insertColumnsAfter(
      columns,
      K2_EV_CATALOG.WB_CABINET_COLUMN - columns
    );
  }

  summary.getRange(12, K2_EV_CATALOG.K2_SKU_COLUMN).setValue('K2 SKU');
  summary.getRange(12, K2_EV_CATALOG.WB_CABINET_COLUMN).setValue('WB кабинет');
  summary.hideColumns(K2_EV_CATALOG.K2_SKU_COLUMN, 2);
}


function k2EvolutionIndexK2Items_(items) {
  var index = {
    bySku: Object.create(null),
    byName: Object.create(null),
    items: items || []
  };

  for (var i = 0; i < index.items.length; i++) {
    var item = index.items[i];
    var sku = k2EvolutionText_(item.sku);
    var name = k2EvolutionText_(item.name);
    if (sku) index.bySku[sku] = item;

    var key = k2EvolutionNormalizeMapKey_(name);
    if (!key) continue;
    if (!index.byName[key]) index.byName[key] = [];
    index.byName[key].push(item);
  }

  return index;
}


function k2EvolutionFindSkuFromFormula_(formula, row, article, index) {
  var value = String(formula || '');
  if (value.indexOf("'Остатки к2'!") < 0) return '';

  var match = value.match(
    /'Остатки к2'!\$([A-Z]+):\$[A-Z]+\s*;\s*(?:"([^"]+)"|\$A(\d+))/i
  );
  if (!match) return '';

  var lookupColumn = String(match[1] || '').toUpperCase();
  var literal = String(match[2] || '');
  var rowReference = String(match[3] || '');

  if (rowReference) {
    if (Number(rowReference) !== Number(row)) return '';
    var articleMatches =
      index.byName[k2EvolutionNormalizeMapKey_(article)] || [];
    return articleMatches.length === 1
      ? k2EvolutionText_(articleMatches[0].sku)
      : '';
  }

  if (lookupColumn === 'A') {
    return index.bySku[literal] ? literal : '';
  }

  if (lookupColumn !== 'B') return '';

  var exactMatches =
    index.byName[k2EvolutionNormalizeMapKey_(literal)] || [];

  if (exactMatches.length === 1) {
    return k2EvolutionText_(exactMatches[0].sku);
  }

  if (/[*?]/.test(literal)) {
    var regex = k2EvolutionWildcardRegex_(literal);
    var wildcardMatches = index.items.filter(function(item) {
      return regex.test(k2EvolutionText_(item.name));
    });
    if (wildcardMatches.length === 1) {
      return k2EvolutionText_(wildcardMatches[0].sku);
    }
  }

  return '';
}


function k2EvolutionWildcardRegex_(pattern) {
  var text = String(pattern || '');
  var output = '^';
  var special = '\\^$+?.()|{}[]';

  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (ch === '*') {
      output += '.*';
    } else if (ch === '?') {
      output += '.';
    } else {
      output += special.indexOf(ch) >= 0 ? ('\\' + ch) : ch;
    }
  }

  return new RegExp(output + '$', 'i');
}


function k2EvolutionNormalizeMapKey_(value) {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLocaleLowerCase('ru')
    .replace(/\s+/g, ' ');
}


function k2EvolutionIndexSummaryLinks_(records, excludedRows, itemIndex) {
  var bySku = Object.create(null);

  for (var i = 0; i < records.length; i++) {
    var record = records[i];
    if (!record.k2Sku || !itemIndex.bySku[record.k2Sku]) continue;
    if (excludedRows[record.row]) continue;

    if (!bySku[record.k2Sku]) bySku[record.k2Sku] = [];
    bySku[record.k2Sku].push(record);
  }

  return bySku;
}


function k2EvolutionExcludedSummaryRows_(summary) {
  var formula = String(summary.getRange('O10').getFormula() || '');
  var start = formula.indexOf('-SUM(');
  if (start < 0) return Object.create(null);

  var tail = formula.slice(start + 5);
  var matches = tail.match(/[NOP](\d+)/g) || [];
  var result = Object.create(null);

  for (var i = 0; i < matches.length; i++) {
    var row = Number(matches[i].replace(/^[NOP]/, ''));
    if (row) result[row] = true;
  }

  return result;
}


function k2EvolutionFindOpenSummaryRows_(summary, minimumCount) {
  var first = K2_EV_CATALOG.FIRST_DATA_ROW;
  var last = summary.getMaxRows();
  if (last < first) return [];

  var count = last - first + 1;
  var identityValues = summary.getRange(first, 1, count, 7).getValues();
  var identityFormulas = summary.getRange(first, 1, count, 7).getFormulas();
  var helpers = summary.getRange(
    first,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    count,
    2
  ).getValues();

  var run = [];
  for (var i = 0; i < count; i++) {
    var row = first + i;
    var value = identityValues[i];
    var formulas = identityFormulas[i];
    var occupied = !!(
      value[0] || value[1] || value[2] || value[5] || value[6] ||
      formulas[0] || formulas[1] || formulas[2] ||
      formulas[5] || formulas[6] ||
      helpers[i][0] || helpers[i][1]
    );

    if (occupied) {
      if (run.length >= minimumCount) return run;
      run = [];
    } else {
      run.push(row);
    }
  }

  return run.length >= minimumCount ? run : [];
}


function k2EvolutionCreateSummaryRow_(summary, row, article, card, sku) {
  var width = 76; // A:BX
  var target = summary.getRange(row, 1, 1, width);
  var template = summary.getRange(
    K2_EV_CATALOG.TEMPLATE_ROW,
    1,
    1,
    width
  );

  template.copyTo(
    target,
    SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
    false
  );

  var formulas = template.getFormulasR1C1()[0];
  formulas[12] = sku
    ? k2EvolutionStableK2Formula_('D', row)
    : '=0';
  formulas[14] = sku
    ? k2EvolutionStableK2Formula_('C', row)
    : '=0';

  var genericQ = summary.getRange(14, 17).getFormulaR1C1();
  if (genericQ) formulas[16] = genericQ;
  target.setFormulasR1C1([formulas]);

  var subject = card ? k2EvolutionText_(card.subject) : '';
  var nmId = card ? k2EvolutionNmId_(card.nmId) : '';
  var barcode = card ? k2EvolutionText_(card.barcode) : '';
  var dFormula = nmId
    ? '=IF(C' + row + '="";"";"https://www.wildberries.ru/catalog/"&C' +
      row + '&"/detail.aspx")'
    : '';

  summary.getRange(row, 1, 1, 5).setValues([[
    article || '',
    subject,
    nmId ? Number(nmId) : '',
    dFormula,
    barcode
  ]]);

  var priceFormula =
    '=SUMIFS(\'Цены\'!$H:$H;\'Цены\'!$D:$D;$A' + row + ')';
  summary.getRange(row, 9, 1, 3).setValues([[
    false,
    priceFormula,
    ''
  ]]);

  summary.getRange(row, 27).setValue(
    card ? k2EvolutionPackUnits_(card) : 1
  );
  summary.getRange(row, 42, 1, 2).setValues([[20, 20]]);
  summary.getRange(
    row,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    1,
    2
  ).setValues([[
    sku || '',
    card ? k2EvolutionText_(card.cabinet) : ''
  ]]);

  return {
    row: row,
    article: article || '',
    subject: subject,
    nmId: nmId,
    barcode: barcode,
    ozonArticle: '',
    ozonId: '',
    k2Sku: sku || '',
    cabinet: card ? k2EvolutionText_(card.cabinet) : '',
    mFormula: sku ? k2EvolutionStableK2Formula_('D', row) : '=0',
    oFormula: sku ? k2EvolutionStableK2Formula_('C', row) : '=0',
    manualStatus: ''
  };
}


function k2EvolutionApplyCardToSummaryRow_(summary, record, card) {
  var row = record.row;
  var nmId = k2EvolutionNmId_(card.nmId);

  if (card.subject) summary.getRange(row, 2).setValue(card.subject);
  if (nmId) {
    summary.getRange(row, 3).setValue(Number(nmId));
    summary.getRange(row, 4).setFormula(
      '=IF(C' + row + '="";"";"https://www.wildberries.ru/catalog/"&C' +
      row + '&"/detail.aspx")'
    );
  }
  if (card.barcode) summary.getRange(row, 5).setValue(card.barcode);
  record.nmId = nmId;
  record.subject = card.subject || record.subject;
  record.barcode = card.barcode || record.barcode;
  record.cabinet = k2EvolutionText_(card.cabinet) || record.cabinet;
}


function k2EvolutionStableK2Formula_(column, row) {
  return (
    '=IFERROR(SUMIFS(\'Остатки к2\'!$' + column + ':$' + column +
    ';\'Остатки к2\'!$A:$A;$BZ' + row + ');0)'
  );
}


function k2EvolutionWriteStableFormulaRuns_(summary, mappedRows) {
  var runs = [];
  var current = [];

  for (var i = 0; i < mappedRows.length; i++) {
    var record = mappedRows[i];
    if (!current.length || record.row === current[current.length - 1].row + 1) {
      current.push(record);
    } else {
      runs.push(current);
      current = [record];
    }
  }
  if (current.length) runs.push(current);

  for (var r = 0; r < runs.length; r++) {
    var run = runs[r];
    var mFormulas = [];
    var oFormulas = [];

    for (var j = 0; j < run.length; j++) {
      mFormulas.push([k2EvolutionStableK2Formula_('D', run[j].row)]);
      oFormulas.push([k2EvolutionStableK2Formula_('C', run[j].row)]);
    }

    summary.getRange(run[0].row, 13, run.length, 1).setFormulas(mFormulas);
    summary.getRange(run[0].row, 15, run.length, 1).setFormulas(oFormulas);
  }
}


function k2EvolutionExactCardK2Sku_(card, index) {
  var candidates = [];

  var vendorKey = k2EvolutionNormalizeMapKey_(card.vendor);
  var titleKey = k2EvolutionNormalizeMapKey_(card.title);

  if (index.bySku[k2EvolutionText_(card.vendor)]) {
    candidates.push(index.bySku[k2EvolutionText_(card.vendor)]);
  }
  if (vendorKey && index.byName[vendorKey]) {
    candidates = candidates.concat(index.byName[vendorKey]);
  }
  if (titleKey && index.byName[titleKey]) {
    candidates = candidates.concat(index.byName[titleKey]);
  }

  var unique = Object.create(null);
  for (var i = 0; i < candidates.length; i++) {
    unique[k2EvolutionText_(candidates[i].sku)] = candidates[i];
  }

  var skuList = Object.keys(unique);
  return skuList.length === 1 ? skuList[0] : '';
}


function k2EvolutionFindSummaryCardRow_(records, cabinet, nmId) {
  var id = k2EvolutionNmId_(nmId);
  var cab = k2EvolutionText_(cabinet);
  if (!id) return null;

  var exact = records.filter(function(record) {
    return record.nmId === id && (!record.cabinet || record.cabinet === cab);
  });

  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  var global = records.filter(function(record) {
    return record.nmId === id && !record.cabinet;
  });

  return global.length === 1 ? global[0] : null;
}


function k2EvolutionFetchWbCatalog_(wbSheet) {
  var configs = [
    {
      cabinet: '1',
      client: 'SANYCH',
      propertiesSpreadsheetId: '1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI',
      tokenKey: 'FBS_CLIENT__SANYCH__WB_API_TOKEN'
    },
    {
      cabinet: '2',
      client: 'AIR',
      propertiesSpreadsheetId: '1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
      tokenKey: 'FBS_CLIENT__AIR__WB_API_TOKEN'
    },
    {
      cabinet: '3',
      client: 'HOZYAYUSHKA',
      propertiesSpreadsheetId: '1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64',
      tokenKey: 'FBS_CLIENT__FBS_14I5XGBA9NIG__WB_API_TOKEN'
    }
  ];

  var legacyCards = k2EvolutionReadLegacyWbCards_(wbSheet);
  var cardsByKey = Object.create(null);
  var errors = [];
  var successes = 0;
  var deltaCount = 0;
  var fallbackCabinets = Object.create(null);
  var props = PropertiesService.getScriptProperties();

  for (var c = 0; c < configs.length; c++) {
    var cfg = configs[c];
    var token = k2EvolutionResolveWbToken_(cfg);

    if (!token) {
      errors.push(cfg.cabinet + ':NO_TOKEN');
      fallbackCabinets[cfg.cabinet] = true;
      continue;
    }

    try {
      var result = k2EvolutionFetchWbClientCards_(token, cfg.cabinet);
      successes++;
      deltaCount += result.cards.length;

      if (!result.full) {
        for (var l = 0; l < legacyCards.length; l++) {
          if (legacyCards[l].cabinet === cfg.cabinet) {
            cardsByKey[k2EvolutionWbCardKey_(
              legacyCards[l].cabinet,
              legacyCards[l].nmId
            )] = legacyCards[l];
          }
        }
      }

      for (var a = 0; a < result.cards.length; a++) {
        var apiCard = result.cards[a];
        cardsByKey[k2EvolutionWbCardKey_(
          apiCard.cabinet,
          apiCard.nmId
        )] = apiCard;
      }
    } catch (error) {
      var code = String(
        error && error.message ? error.message : error
      ).replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 48) || 'UNKNOWN';
      errors.push(cfg.cabinet + ':' + code);
      fallbackCabinets[cfg.cabinet] = true;
    }
  }

  for (var f = 0; f < legacyCards.length; f++) {
    var legacy = legacyCards[f];
    if (
      fallbackCabinets[legacy.cabinet] ||
      configs.every(function(cfg) { return cfg.cabinet !== legacy.cabinet; })
    ) {
      cardsByKey[k2EvolutionWbCardKey_(legacy.cabinet, legacy.nmId)] = legacy;
    }
  }

  return {
    cards: Object.keys(cardsByKey).map(function(key) {
      return cardsByKey[key];
    }),
    apiSuccessCount: successes,
    clientCount: configs.length,
    apiDeltaCount: deltaCount,
    apiStatus: errors.length ? errors.join('; ') : 'OK',
    sourceCount: legacyCards.length
  };
}


function k2EvolutionResolveWbToken_(config) {
  var token = '';

  try {
    if (typeof sellmonitorClientProperties_ === 'function') {
      token = String(
        sellmonitorClientProperties_(
          config.propertiesSpreadsheetId
        ).getProperty(config.tokenKey) || ''
      ).trim();
    }
  } catch (ignored) {}

  if (!token) {
    var prefix =
      'SMC__' + config.propertiesSpreadsheetId + '__' + config.tokenKey;
    try {
      token = String(
        PropertiesService.getUserProperties().getProperty(prefix) ||
        PropertiesService.getScriptProperties().getProperty(prefix) ||
        ''
      ).trim();
    } catch (ignored2) {}
  }

  return token.length >= 20 ? token : '';
}


function k2EvolutionFetchWbClientCards_(token, cabinet) {
  var props = PropertiesService.getScriptProperties();
  var cursorKey = 'K2_EV_WB_CARDS_CURSOR_' + cabinet;
  var savedCursor = props.getProperty(cursorKey) || '';
  var cursor = { limit: K2_EV_CATALOG.WB_PAGE_LIMIT };
  var hasSavedCursor = false;

  if (savedCursor) {
    try {
      var parsed = JSON.parse(savedCursor);
      if (parsed.updatedAt && parsed.nmID !== undefined) {
        cursor.updatedAt = parsed.updatedAt;
        cursor.nmID = parsed.nmID;
        hasSavedCursor = true;
      }
    } catch (ignored) {}
  }

  var cards = [];
  var latestCursor = null;
  var endpoint =
    'https://content-api.wildberries.ru/content/v2/get/cards/list';

  for (var page = 0; page < K2_EV_CATALOG.WB_MAX_PAGES; page++) {
    var response = null;

    for (var attempt = 0; attempt < 2; attempt++) {
      response = UrlFetchApp.fetch(endpoint, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Authorization: token,
          Accept: 'application/json'
        },
        payload: JSON.stringify({
          settings: {
            cursor: cursor,
            filter: { withPhoto: -1 }
          }
        }),
        muteHttpExceptions: true
      });

      var responseCode = response.getResponseCode();
      if (responseCode !== 429 || attempt === 1) break;
      Utilities.sleep(1200);
    }

    var code = response.getResponseCode();
    if (code < 200 || code >= 300) {
      throw new Error('WB_CARDS_HTTP_' + code);
    }

    var body = {};
    try {
      body = JSON.parse(response.getContentText() || '{}');
    } catch (ignoredJson) {
      throw new Error('WB_CARDS_BAD_JSON');
    }

    var batch = body.cards;
    if (batch === undefined && body.data && typeof body.data === 'object') {
      batch = body.data.cards;
    }
    if (!Array.isArray(batch)) throw new Error('WB_CARDS_NO_ARRAY');

    var next = body.cursor || (body.data && body.data.cursor) || {};
    if (next.updatedAt && next.nmID !== undefined && next.nmID !== null) {
      latestCursor = {
        updatedAt: next.updatedAt,
        nmID: next.nmID
      };
    } else if (batch.length) {
      var last = batch[batch.length - 1];
      var updatedAt = last.updatedAt || last.updated_at || '';
      var nmID = last.nmID || last.nmId || '';
      if (updatedAt && nmID !== '') {
        latestCursor = { updatedAt: updatedAt, nmID: nmID };
      }
    }

    for (var i = 0; i < batch.length; i++) {
      var card = batch[i] || {};
      var nmId = k2EvolutionNmId_(card.nmID || card.nmId);
      if (!nmId) continue;

      cards.push({
        cabinet: cabinet,
        nmId: nmId,
        vendor: k2EvolutionText_(card.vendorCode),
        title: k2EvolutionText_(card.title),
        subject: k2EvolutionText_(
          card.subjectName ||
          card.subject && card.subject.name ||
          card.subject
        ),
        barcode: k2EvolutionCardBarcode_(card),
        source: 'WB API'
      });
    }

    if (batch.length < K2_EV_CATALOG.WB_PAGE_LIMIT) break;

    if (
      !next.updatedAt ||
      next.nmID === undefined ||
      next.nmID === null ||
      String(next.updatedAt) === String(cursor.updatedAt || '') &&
      String(next.nmID) === String(cursor.nmID || '')
    ) {
      throw new Error('WB_CARDS_CURSOR_STALLED');
    }

    cursor = {
      limit: K2_EV_CATALOG.WB_PAGE_LIMIT,
      updatedAt: next.updatedAt,
      nmID: next.nmID
    };
    Utilities.sleep(K2_EV_CATALOG.WB_PAGE_PAUSE_MS);
  }

  if (cards.length >= K2_EV_CATALOG.WB_PAGE_LIMIT * K2_EV_CATALOG.WB_MAX_PAGES) {
    throw new Error('WB_CARDS_PAGE_LIMIT_REACHED');
  }
  if (!hasSavedCursor && !cards.length) {
    throw new Error('WB_CARDS_INITIAL_EMPTY');
  }

  if (latestCursor) {
    props.setProperty(cursorKey, JSON.stringify(latestCursor));
  }

  return {
    cards: cards,
    full: !hasSavedCursor
  };
}


function k2EvolutionReadLegacyWbCards_(wbSheet) {
  if (!wbSheet) return [];

  var lastRow = wbSheet.getLastRow();
  if (lastRow < 2) return [];

  var values = wbSheet.getRange(2, 1, lastRow - 1, 27).getDisplayValues();
  var cards = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var cabinet = k2EvolutionText_(row[0]);
    var nmId = k2EvolutionNmId_(row[1]);
    if (!cabinet || !nmId) continue;

    cards.push({
      cabinet: cabinet,
      nmId: nmId,
      vendor: k2EvolutionText_(row[2]),
      title: k2EvolutionText_(row[3]),
      brand: k2EvolutionText_(row[4]),
      subject: k2EvolutionText_(row[7]),
      barcode: k2EvolutionText_(row[26]),
      source: 'Артикулы'
    });
  }

  return cards;
}


function k2EvolutionReadManualLinks_(auditSheet) {
  var result = Object.create(null);
  if (!auditSheet || auditSheet.getLastRow() < 2) return result;

  var values = auditSheet.getRange(
    2,
    1,
    auditSheet.getLastRow() - 1,
    11
  ).getDisplayValues();

  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '') !== 'WB') continue;
    var cabinet = k2EvolutionText_(values[i][1]);
    var nmId = k2EvolutionNmId_(values[i][3]);
    var sku = k2EvolutionText_(values[i][9]);
    if (cabinet && nmId && sku) {
      result[k2EvolutionWbCardKey_(cabinet, nmId)] = sku;
    }
  }

  return result;
}


function k2EvolutionWriteCatalogAudit_(ss, rows) {
  var sheet = ss.getSheetByName(K2_EV_CATALOG.AUDIT_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(K2_EV_CATALOG.AUDIT_SHEET);
  }

  var headers = [
    'Тип',
    'WB кабинет',
    'K2 SKU',
    'WB nmID',
    'Артикул продавца',
    'Наименование',
    'Остаток K2',
    'Строка Сводной',
    'Состояние связи',
    'Ручной K2 SKU',
    'Проверено'
  ];

  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 10).setNote(
    'Для точной ручной связи укажи здесь SKU из K2. ' +
    'Связь применится на следующем цикле только если этот K2 SKU ' +
    'ещё не связан с другой WB карточкой.'
  );

  if (rows.length) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sheet.getRange(2, 3, rows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 4, rows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 7, rows.length, 1).setNumberFormat('0.##');
    sheet.getRange(2, 10, rows.length, 1).setNumberFormat('@');
  }

  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sheet.setFrozenRows(1);

  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  if (rows.length) {
    sheet.getRange(1, 1, rows.length + 1, headers.length).createFilter();
  }
}


function k2EvolutionWriteCatalogDiagnostics_(result) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss && ss.getSheetByName(K2_EV.AUTOMATION_SHEET);
  if (!sheet) return;

  var k2Coverage = result.k2SkuCount
    ? result.k2MappedCount + '/' + result.k2SkuCount
    : '—';
  var totals =
    k2EvolutionDisplayNumber_(result.k2StockTotal) + ' / ' +
    k2EvolutionDisplayNumber_(result.summaryStockTotal) + ' шт';
  var wbCoverage = result.cardsCount
    ? result.cardsInSummary + '/' + result.cardsCount
    : '—';
  var warning = result.stockOk
    ? (result.apiOk ? 'OK' : '⚠️ ' + (result.apiStatus || 'WB API fallback'))
    : (result.status || '❌ Сверка остатков не пройдена');

  sheet.getRange('F36:G41').setValues([
    ['K2 SKU в Сводной', k2Coverage],
    ['Остаток K2 / Сводная', totals],
    ['WB API и источник', result.apiOk ? result.apiStatus : (result.apiStatus || 'нет Content API доступа')],
    ['Карточки WB в Сводной', wbCoverage],
    ['Ошибки связей', warning],
    ['Последняя сверка', new Date()]
  ]);
  sheet.getRange('F36:G41').setWrap(true);
  sheet.getRange('G41').setNumberFormat('dd.mm.yyyy hh:mm:ss');
}


function k2EvolutionText_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\u00a0/g, ' ')
    .trim();
}


function k2EvolutionNmId_(value) {
  var text = k2EvolutionText_(value);
  if (!text) return '';
  return text.replace(/\.0$/, '');
}


function k2EvolutionWbCardKey_(cabinet, nmId) {
  return k2EvolutionText_(cabinet) + '|' + k2EvolutionNmId_(nmId);
}


function k2EvolutionCardBarcode_(card) {
  var sizes = card && Array.isArray(card.sizes) ? card.sizes : [];
  for (var i = 0; i < sizes.length; i++) {
    var skus = Array.isArray(sizes[i].skus) ? sizes[i].skus : [];
    for (var j = 0; j < skus.length; j++) {
      var barcode = k2EvolutionText_(skus[j]);
      if (barcode) return barcode;
    }
  }
  return '';
}


function k2EvolutionPackUnits_(card) {
  var text = (
    k2EvolutionText_(card && card.vendor) + ' ' +
    k2EvolutionText_(card && card.title)
  ).toLocaleLowerCase('ru');

  var match = text.match(/(?:^|[^\d])(\d{1,2})\s*(?:шт|штук|штуки|pcs)\b/);
  if (!match) return 1;

  var units = Number(match[1]);
  return units > 0 && units <= 100 ? units : 1;
}


function k2EvolutionDisplayNumber_(value) {
  var number = Number(value || 0);
  if (!isFinite(number)) return '—';
  return String(Math.round(number * 100) / 100);
}


// -----------------------------------------------------------------------------
// K2 / WB catalog auto-linker
// -----------------------------------------------------------------------------

var K2_EV_CATALOG = {
  SUMMARY_SHEET: 'Сводная',
  K2_SHEET: 'Остатки к2',
  WB_SHEET: 'Артикулы',
  WB_CACHE_SHEET: 'WB API Каталог',
  AUDIT_SHEET: 'Сверка артикулов',
  FIRST_DATA_ROW: 13,
  K2_SKU_COLUMN: 78,       // BZ, hidden stable K2 key
  WB_CABINET_COLUMN: 79,   // CA, hidden WB cabinet key
  TEMPLATE_ROW: 435,
  SUMMARY_SCAN_MIN_RUN: 40,
  WB_PAGE_LIMIT: 20,
  WB_MAX_PAGES: 200,
  WB_FULL_REFRESH_MS: 7 * 24 * 60 * 60 * 1000,
  WB_PAGE_PAUSE_MS: 650
};

// Explicit one-to-one links verified from the current card catalog.
var K2_EV_WB_CARD_OVERRIDES = {
  '3|1536283436': 'Таз круглый 90л',
  '3|1909922731': '06337'
};


/**
 * Public one-shot entry point used by the deployment workflow.
 * The master automation calls the same internal function on every K2 cycle.
 */
function k2EvolutionReconcileCatalogNow() {
  return k2EvolutionFetchAndApply_();
}


/**
 * Reconcile K2 and WB against the live Summary without guessing fuzzy matches.
 * Existing K2 formulas are migrated to stable K2 SKU keys. Missing K2 products
 * and WB nmIDs are added to preallocated blank Summary rows.
 */
function k2EvolutionReconcileCatalog_(normalized) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('K2_EV_CATALOG_NO_SPREADSHEET');

  var summary = ss.getSheetByName(K2_EV_CATALOG.SUMMARY_SHEET);
  var k2Sheet = ss.getSheetByName(K2_EV_CATALOG.K2_SHEET);
  var wbSheet = ss.getSheetByName(K2_EV_CATALOG.WB_SHEET);

  if (!summary || !k2Sheet) {
    throw new Error('K2_EV_CATALOG_REQUIRED_SHEET_MISSING');
  }

  k2EvolutionEnsureLinkColumns_(summary);

  var auditSheet = ss.getSheetByName(K2_EV_CATALOG.AUDIT_SHEET);
  var manualLinks = k2EvolutionReadManualLinks_(auditSheet);
  var wbSnapshot = k2EvolutionFetchWbCatalog_(wbSheet);
  var itemIndex = k2EvolutionIndexK2Items_(normalized);
  var excludedRows = k2EvolutionExcludedSummaryRows_(summary);

  var firstRow = K2_EV_CATALOG.FIRST_DATA_ROW;
  var lastRow = Math.max(firstRow, summary.getLastRow());
  var rowCount = lastRow - firstRow + 1;
  var values = summary.getRange(firstRow, 1, rowCount, 15).getValues();
  var formulas = summary.getRange(firstRow, 13, rowCount, 3).getFormulas();
  var helperValues = summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).getValues();

  var records = [];
  var recordsByRow = Object.create(null);

  for (var i = 0; i < rowCount; i++) {
    var absoluteRow = firstRow + i;
    var record = {
      row: absoluteRow,
      article: k2EvolutionText_(values[i][0]),
      subject: k2EvolutionText_(values[i][1]),
      nmId: k2EvolutionNmId_(values[i][2]),
      barcode: k2EvolutionText_(values[i][4]),
      ozonArticle: k2EvolutionText_(values[i][5]),
      ozonId: k2EvolutionText_(values[i][6]),
      k2Sku: k2EvolutionText_(helperValues[i][0]),
      cabinet: k2EvolutionText_(helperValues[i][1]),
      mFormula: formulas[i][0] || '',
      oFormula: formulas[i][2] || '',
      manualStatus: ''
    };

    records.push(record);
    recordsByRow[absoluteRow] = record;
  }

  // Recover current links from exact formula criteria, including hard-coded
  // SKUs and unique legacy wildcard mappings such as "Бидон 15л*".
  for (var r = 0; r < records.length; r++) {
    var current = records[r];
    var existingSku = itemIndex.bySku[current.k2Sku]
      ? current.k2Sku
      : '';

    if (!existingSku) {
      existingSku =
        k2EvolutionFindSkuFromFormula_(
          current.oFormula,
          current.row,
          current.article,
          itemIndex
        ) ||
        k2EvolutionFindSkuFromFormula_(
          current.mFormula,
          current.row,
          current.article,
          itemIndex
        );
    }

    if (existingSku) current.k2Sku = existingSku;
  }

  var activeRowsBySku = k2EvolutionIndexSummaryLinks_(
    records,
    excludedRows,
    itemIndex
  );
  var newK2Rows = [];

  // Link by exact seller article, exact K2 SKU, or exact K2 name only.
  // Ambiguous products get their own stock row instead of a guessed merge.
  for (var k = 0; k < normalized.length; k++) {
    var item = normalized[k];
    var linkedRows = activeRowsBySku[item.sku] || [];

    if (linkedRows.length) continue;

    var candidates = records.filter(function(candidate) {
      if (excludedRows[candidate.row]) return false;
      if (candidate.k2Sku && candidate.k2Sku !== item.sku) return false;

      var articleKey = k2EvolutionNormalizeMapKey_(candidate.article);
      return (
        articleKey === k2EvolutionNormalizeMapKey_(item.sku) ||
        articleKey === k2EvolutionNormalizeMapKey_(item.name)
      );
    });

    if (candidates.length === 1) {
      candidates[0].k2Sku = item.sku;
      activeRowsBySku[item.sku] = [candidates[0]];
      continue;
    }

    newK2Rows.push(item);
  }

  var freeRows = k2EvolutionFindOpenSummaryRows_(
    summary,
    Math.max(K2_EV_CATALOG.SUMMARY_SCAN_MIN_RUN, newK2Rows.length + 30)
  );
  if (freeRows.length < newK2Rows.length + 1) {
    throw new Error(
      'K2_EV_CATALOG_NO_FREE_SUMMARY_ROWS: требуется ' +
      (newK2Rows.length + 1) + ', найдено ' + freeRows.length
    );
  }

  var addedK2 = 0;
  for (var nk = 0; nk < newK2Rows.length; nk++) {
    var newItem = newK2Rows[nk];
    var stockRow = freeRows.shift();
    var stockRecord = k2EvolutionCreateSummaryRow_(
      summary,
      stockRow,
      newItem.name,
      null,
      newItem.sku
    );

    k2EvolutionReplaceSummaryRecord_(
      records,
      recordsByRow,
      stockRecord
    );
    activeRowsBySku[newItem.sku] = [stockRecord];
    addedK2++;
  }

  var rowByCardKey = Object.create(null);
  var cardsBySummaryRow = Object.create(null);
  var cardsAdded = 0;
  var cardsAttached = 0;
  var cardLinkWarnings = [];

  for (var c = 0; c < wbSnapshot.cards.length; c++) {
    var card = wbSnapshot.cards[c];
    var cardKey = k2EvolutionWbCardKey_(card.cabinet, card.nmId);
    var manualSku = manualLinks[cardKey] || '';
    var overrideSku = K2_EV_WB_CARD_OVERRIDES[cardKey] || '';
    var candidateSku = manualSku || overrideSku ||
      k2EvolutionExactCardK2Sku_(card, itemIndex);

    var currentRecord = k2EvolutionFindSummaryCardRow_(
      records,
      card.cabinet,
      card.nmId
    );

    if (currentRecord) {
      if (!currentRecord.cabinet) currentRecord.cabinet = card.cabinet;
      if (!currentRecord.k2Sku && candidateSku && itemIndex.bySku[candidateSku]) {
        var existingSkuRows = activeRowsBySku[candidateSku] || [];
        if (
          !existingSkuRows.length ||
          existingSkuRows.length === 1 &&
            existingSkuRows[0].row === currentRecord.row
        ) {
          currentRecord.k2Sku = candidateSku;
          activeRowsBySku[candidateSku] = [currentRecord];
        }
      }
      rowByCardKey[cardKey] = currentRecord;
      cardsBySummaryRow[currentRecord.row] = card;
      continue;
    }

    var targetRecord = null;
    var manualConflict = false;

    if (candidateSku && itemIndex.bySku[candidateSku]) {
      var skuRows = activeRowsBySku[candidateSku] || [];
      if (skuRows.length === 1 && !skuRows[0].nmId) {
        targetRecord = skuRows[0];
      } else if (manualSku) {
        manualConflict = true;
      }
    } else if (manualSku) {
      manualConflict = true;
    }

    if (!targetRecord) {
      var exactArticle = k2EvolutionNormalizeMapKey_(card.vendor);
      var articleCandidates = records.filter(function(candidate) {
        return (
          !candidate.nmId &&
          exactArticle &&
          k2EvolutionNormalizeMapKey_(candidate.article) === exactArticle &&
          !excludedRows[candidate.row]
        );
      });

      if (articleCandidates.length === 1) {
        var exactArticleRecord = articleCandidates[0];
        if (
          !candidateSku ||
          !exactArticleRecord.k2Sku ||
          exactArticleRecord.k2Sku === candidateSku
        ) {
          targetRecord = exactArticleRecord;
        } else if (manualSku) {
          manualConflict = true;
        }
      }
    }

    if (!targetRecord && candidateSku && itemIndex.bySku[candidateSku]) {
      var nameCandidates = records.filter(function(candidate) {
        return (
          !candidate.nmId &&
          !excludedRows[candidate.row] &&
          !candidate.k2Sku &&
          (
            k2EvolutionNormalizeMapKey_(candidate.article) ===
              k2EvolutionNormalizeMapKey_(itemIndex.bySku[candidateSku].name) ||
            k2EvolutionNormalizeMapKey_(candidate.article) ===
              k2EvolutionNormalizeMapKey_(candidateSku)
          )
        );
      });

      if (nameCandidates.length === 1) {
        targetRecord = nameCandidates[0];
        targetRecord.k2Sku = candidateSku;
        activeRowsBySku[candidateSku] = [targetRecord];
      }
    }

    if (!targetRecord) {
      if (!freeRows.length) {
        throw new Error('K2_EV_CATALOG_NO_FREE_SUMMARY_ROWS_FOR_WB');
      }

      var wbRow = freeRows.shift();
      targetRecord = k2EvolutionCreateSummaryRow_(
        summary,
        wbRow,
        card.vendor || card.title || ('WB ' + card.nmId),
        card,
        ''
      );
      k2EvolutionReplaceSummaryRecord_(
        records,
        recordsByRow,
        targetRecord
      );
      cardsAdded++;
    } else {
      k2EvolutionApplyCardToSummaryRow_(summary, targetRecord, card);
      cardsAttached++;
    }

    if (candidateSku && targetRecord.k2Sku && targetRecord.k2Sku !== candidateSku) {
      manualConflict = !!manualSku;
    } else if (candidateSku && !targetRecord.k2Sku && !manualConflict) {
      var mappedSkuRows = activeRowsBySku[candidateSku] || [];
      if (!mappedSkuRows.length) {
        targetRecord.k2Sku = candidateSku;
        activeRowsBySku[candidateSku] = [targetRecord];
      } else if (
        mappedSkuRows.length === 1 &&
        mappedSkuRows[0].row === targetRecord.row
      ) {
        targetRecord.k2Sku = candidateSku;
      } else {
        manualConflict = !!manualSku;
      }
    }

    if (manualConflict) {
      targetRecord.manualStatus =
        'Ручная связь не применена: SKU уже связан с другой строкой';
      cardLinkWarnings.push(cardKey);
    }

    targetRecord.cabinet = card.cabinet;
    targetRecord.nmId = card.nmId;
    targetRecord.subject = card.subject || targetRecord.subject;
    targetRecord.barcode = card.barcode || targetRecord.barcode;
    rowByCardKey[cardKey] = targetRecord;
    cardsBySummaryRow[targetRecord.row] = card;
  }

  // Store stable K2 SKU and WB cabinet in hidden helper columns BZ:CA.
  var helperMatrix = summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).getValues();

  for (var h = 0; h < records.length; h++) {
    var helperRow = records[h].row - firstRow;
    if (helperRow < 0 || helperRow >= helperMatrix.length) continue;
    helperMatrix[helperRow][0] = records[h].k2Sku || '';
    helperMatrix[helperRow][1] = records[h].cabinet || '';
  }

  summary.getRange(
    firstRow,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    rowCount,
    2
  ).setValues(helperMatrix);

  var mappedRows = records.filter(function(record) {
    return record.k2Sku && itemIndex.bySku[record.k2Sku];
  }).sort(function(a, b) {
    return a.row - b.row;
  });

  k2EvolutionWriteStableFormulaRuns_(summary, mappedRows);
  SpreadsheetApp.flush();

  var finalRowsBySku = k2EvolutionIndexSummaryLinks_(
    records,
    excludedRows,
    itemIndex
  );
  var missingSkuCount = 0;
  var duplicateSkuCount = 0;
  var reservedTotalInSummary = 0;

  for (var it = 0; it < normalized.length; it++) {
    var skuRowsFinal = finalRowsBySku[normalized[it].sku] || [];
    if (skuRowsFinal.length === 0) {
      missingSkuCount++;
    } else if (skuRowsFinal.length > 1) {
      duplicateSkuCount++;
    } else {
      reservedTotalInSummary += Number(
        summary.getRange(skuRowsFinal[0].row, 13).getValue() || 0
      );
    }
  }

  var k2StockTotal = normalized.reduce(function(total, item) {
    return total + Number(item.stock || 0);
  }, 0);
  var k2ReservedTotal = normalized.reduce(function(total, item) {
    return total + Number(item.reserved || 0);
  }, 0);
  var summaryStockTotal = Number(summary.getRange('O10').getValue() || 0);
  var stockDelta = summaryStockTotal - k2StockTotal;
  var reservedDelta = reservedTotalInSummary - k2ReservedTotal;

  var stockOk =
    missingSkuCount === 0 &&
    duplicateSkuCount === 0 &&
    Math.abs(stockDelta) < 0.0001 &&
    Math.abs(reservedDelta) < 0.0001;

  var cardsInSummary = 0;
  var cardsWithK2 = 0;
  var auditRows = [];

  for (var ci = 0; ci < normalized.length; ci++) {
    var currentItem = normalized[ci];
    var primaryRows = finalRowsBySku[currentItem.sku] || [];
    var primary = primaryRows.length === 1 ? primaryRows[0] : null;
    var linkedCard = primary ? cardsBySummaryRow[primary.row] : null;
    var k2Status = primary
      ? (linkedCard ? 'Связано K2 + WB' : 'K2 в Сводной, WB карточка не найдена')
      : (primaryRows.length > 1 ? 'Дублируется K2 связь' : 'Нет строки Сводной');

    auditRows.push([
      'K2',
      linkedCard ? linkedCard.cabinet : '',
      currentItem.sku,
      linkedCard ? linkedCard.nmId : '',
      linkedCard ? linkedCard.vendor : '',
      linkedCard ? linkedCard.title : currentItem.name,
      Number(currentItem.stock || 0),
      primary ? primary.row : '',
      k2Status,
      '',
      new Date()
    ]);
  }

  for (var wc = 0; wc < wbSnapshot.cards.length; wc++) {
    var currentCard = wbSnapshot.cards[wc];
    var wbKey = k2EvolutionWbCardKey_(
      currentCard.cabinet,
      currentCard.nmId
    );
    var cardRecord = rowByCardKey[wbKey] ||
      k2EvolutionFindSummaryCardRow_(
        records,
        currentCard.cabinet,
        currentCard.nmId
      );
    var linkedK2 = cardRecord ? cardRecord.k2Sku : '';
    var manualValue = manualLinks[wbKey] || '';
    var cardStatus = cardRecord
      ? (linkedK2 ? 'Связано K2 + WB' : 'WB в Сводной, K2 не связан')
      : 'Нет строки Сводной';

    if (cardRecord) cardsInSummary++;
    if (linkedK2) cardsWithK2++;

    auditRows.push([
      'WB',
      currentCard.cabinet,
      linkedK2,
      currentCard.nmId,
      currentCard.vendor,
      currentCard.title,
      linkedK2 && itemIndex.bySku[linkedK2]
        ? Number(itemIndex.bySku[linkedK2].stock || 0)
        : '',
      cardRecord ? cardRecord.row : '',
      cardRecord && cardRecord.manualStatus
        ? cardRecord.manualStatus
        : cardStatus,
      manualValue,
      new Date()
    ]);
  }

  k2EvolutionWriteCatalogAudit_(ss, auditRows);

  var apiOk = wbSnapshot.apiSuccessCount === wbSnapshot.clientCount;
  var wbStatus = apiOk
    ? (
        'API ' + wbSnapshot.apiSuccessCount + '/' +
        wbSnapshot.clientCount + ' кабинета · cards Δ ' +
        wbSnapshot.apiDeltaCount
      )
    : (
        '⚠️ WB API: ' + wbSnapshot.apiStatus +
        ' · fallback лист «Артикулы»'
      );

  var status = stockOk
    ? (
        apiOk
          ? 'OK: K2 ' + normalized.length + '/' + normalized.length +
            ', сумма ' + k2EvolutionDisplayNumber_(summaryStockTotal) +
            ' шт; WB ' + cardsInSummary + '/' + wbSnapshot.cards.length
          : '⚠️ K2 OK ' + normalized.length + '/' + normalized.length +
            ', WB API недоступен: ' + wbSnapshot.apiStatus
      )
    : (
        '❌ K2 coverage ' + (normalized.length - missingSkuCount) +
        '/' + normalized.length + '; дубли ' + duplicateSkuCount +
        '; сумма Сводная/K2 ' +
        k2EvolutionDisplayNumber_(summaryStockTotal) + '/' +
        k2EvolutionDisplayNumber_(k2StockTotal)
      );

  if (cardLinkWarnings.length && stockOk) {
    status += '; ручные связи конфликтуют: ' + cardLinkWarnings.length;
  }

  var result = {
    ok: stockOk && apiOk && cardsInSummary === wbSnapshot.cards.length,
    stockOk: stockOk,
    apiOk: apiOk,
    k2SkuCount: normalized.length,
    k2MappedCount: normalized.length - missingSkuCount,
    k2MissingCount: missingSkuCount,
    k2DuplicateCount: duplicateSkuCount,
    k2StockTotal: k2StockTotal,
    summaryStockTotal: summaryStockTotal,
    stockDelta: stockDelta,
    k2ReservedTotal: k2ReservedTotal,
    summaryReservedTotal: reservedTotalInSummary,
    reservedDelta: reservedDelta,
    cardsCount: wbSnapshot.cards.length,
    cardsInSummary: cardsInSummary,
    cardsWithK2: cardsWithK2,
    cardsAdded: cardsAdded,
    cardsAttached: cardsAttached,
    addedK2Rows: addedK2,
    apiStatus: wbSnapshot.apiStatus,
    status: status
  };

  k2EvolutionWriteCatalogDiagnostics_(result);
  return result;
}


function k2EvolutionReplaceSummaryRecord_(records, recordsByRow, record) {
  var existing = recordsByRow[record.row];
  if (existing) {
    var index = records.indexOf(existing);
    if (index >= 0) {
      records[index] = record;
    } else {
      records.push(record);
    }
  } else {
    records.push(record);
  }
  recordsByRow[record.row] = record;
}


function k2EvolutionEnsureLinkColumns_(summary) {
  var columns = summary.getMaxColumns();
  if (columns < K2_EV_CATALOG.WB_CABINET_COLUMN) {
    summary.insertColumnsAfter(
      columns,
      K2_EV_CATALOG.WB_CABINET_COLUMN - columns
    );
  }

  summary.getRange(12, K2_EV_CATALOG.K2_SKU_COLUMN).setValue('K2 SKU');
  summary.getRange(12, K2_EV_CATALOG.WB_CABINET_COLUMN).setValue('WB кабинет');
  summary.hideColumns(K2_EV_CATALOG.K2_SKU_COLUMN, 2);
}


function k2EvolutionIndexK2Items_(items) {
  var index = {
    bySku: Object.create(null),
    byName: Object.create(null),
    items: items || []
  };

  for (var i = 0; i < index.items.length; i++) {
    var item = index.items[i];
    var sku = k2EvolutionText_(item.sku);
    var name = k2EvolutionText_(item.name);
    if (sku) index.bySku[sku] = item;

    var key = k2EvolutionNormalizeMapKey_(name);
    if (!key) continue;
    if (!index.byName[key]) index.byName[key] = [];
    index.byName[key].push(item);
  }

  return index;
}


function k2EvolutionFindSkuFromFormula_(formula, row, article, index) {
  var value = String(formula || '');
  if (value.indexOf("'Остатки к2'!") < 0) return '';

  var criterionRangeRe =
    /'Остатки к2'!\$([A-Z]+):\$[A-Z]+\s*[;,]\s*(?:"([^"]+)"|\$A(\d+))/gi;
  var match;
  var resolved = '';

  while ((match = criterionRangeRe.exec(value)) !== null) {
    var lookupColumn = String(match[1] || '').toUpperCase();
    var literal = String(match[2] || '');
    var rowReference = String(match[3] || '');
    var candidate = '';

    if (rowReference) {
      if (Number(rowReference) !== Number(row)) continue;
      var articleMatches =
        index.byName[k2EvolutionNormalizeMapKey_(article)] || [];
      if (articleMatches.length === 1) {
        candidate = k2EvolutionText_(articleMatches[0].sku);
      }
    } else if (lookupColumn === 'A') {
      if (index.bySku[literal]) candidate = literal;
    } else if (lookupColumn === 'B') {
      var exactMatches =
        index.byName[k2EvolutionNormalizeMapKey_(literal)] || [];

      if (exactMatches.length === 1) {
        candidate = k2EvolutionText_(exactMatches[0].sku);
      } else if (/[*?]/.test(literal)) {
        var regex = k2EvolutionWildcardRegex_(literal);
        var wildcardMatches = index.items.filter(function(item) {
          return regex.test(k2EvolutionText_(item.name));
        });
        if (wildcardMatches.length === 1) {
          candidate = k2EvolutionText_(wildcardMatches[0].sku);
        }
      }
    }

    if (candidate) {
      if (resolved && resolved !== candidate) return '';
      resolved = candidate;
    }
  }

  return resolved;
}
function k2EvolutionWildcardRegex_(pattern) {
  var text = String(pattern || '');
  var output = '^';
  var special = '\\^$+?.()|{}[]';

  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (ch === '*') {
      output += '.*';
    } else if (ch === '?') {
      output += '.';
    } else {
      output += special.indexOf(ch) >= 0 ? ('\\' + ch) : ch;
    }
  }

  return new RegExp(output + '$', 'i');
}


function k2EvolutionNormalizeMapKey_(value) {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLocaleLowerCase('ru')
    .replace(/\s+/g, ' ');
}


function k2EvolutionIndexSummaryLinks_(records, excludedRows, itemIndex) {
  var bySku = Object.create(null);

  for (var i = 0; i < records.length; i++) {
    var record = records[i];
    if (!record.k2Sku || !itemIndex.bySku[record.k2Sku]) continue;
    if (excludedRows[record.row]) continue;

    if (!bySku[record.k2Sku]) bySku[record.k2Sku] = [];
    bySku[record.k2Sku].push(record);
  }

  return bySku;
}


function k2EvolutionExcludedSummaryRows_(summary) {
  var formula = String(summary.getRange('O10').getFormula() || '');
  var start = formula.indexOf('-SUM(');
  if (start < 0) return Object.create(null);

  var tail = formula.slice(start + 5);
  var matches = tail.match(/[NOP](\d+)/g) || [];
  var result = Object.create(null);

  for (var i = 0; i < matches.length; i++) {
    var row = Number(matches[i].replace(/^[NOP]/, ''));
    if (row) result[row] = true;
  }

  return result;
}


function k2EvolutionFindOpenSummaryRows_(summary, minimumCount) {
  var first = K2_EV_CATALOG.FIRST_DATA_ROW;
  var last = summary.getMaxRows();
  if (last < first) return [];

  var count = last - first + 1;
  var identityValues = summary.getRange(first, 1, count, 7).getValues();
  var identityFormulas = summary.getRange(first, 1, count, 7).getFormulas();
  var helpers = summary.getRange(
    first,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    count,
    2
  ).getValues();

  var run = [];
  for (var i = 0; i < count; i++) {
    var row = first + i;
    var value = identityValues[i];
    var formulas = identityFormulas[i];
    var occupied = !!(
      value[0] || value[1] || value[2] || value[5] || value[6] ||
      formulas[0] || formulas[1] || formulas[2] ||
      formulas[5] || formulas[6] ||
      helpers[i][0] || helpers[i][1]
    );

    if (occupied) {
      if (run.length >= minimumCount) return run;
      run = [];
    } else {
      run.push(row);
    }
  }

  return run.length >= minimumCount ? run : [];
}


function k2EvolutionCreateSummaryRow_(summary, row, article, card, sku) {
  var width = 76; // A:BX
  var target = summary.getRange(row, 1, 1, width);
  var template = summary.getRange(
    K2_EV_CATALOG.TEMPLATE_ROW,
    1,
    1,
    width
  );

  template.copyTo(
    target,
    SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
    false
  );

  var formulas = template.getFormulasR1C1()[0];
  formulas[12] = sku
    ? k2EvolutionStableK2Formula_('D', row)
    : '=0';
  formulas[14] = sku
    ? k2EvolutionStableK2Formula_('C', row)
    : '=0';

  var genericQ = summary.getRange(14, 17).getFormulaR1C1();
  if (genericQ) formulas[16] = genericQ;
  target.setFormulasR1C1([formulas]);

  var subject = card ? k2EvolutionText_(card.subject) : '';
  var nmId = card ? k2EvolutionNmId_(card.nmId) : '';
  var barcode = card ? k2EvolutionText_(card.barcode) : '';
  var dFormula = nmId
    ? '=IF(C' + row + '="";"";"https://www.wildberries.ru/catalog/"&C' +
      row + '&"/detail.aspx")'
    : '';

  summary.getRange(row, 1, 1, 5).setValues([[
    article || '',
    subject,
    nmId ? Number(nmId) : '',
    dFormula,
    barcode
  ]]);

  var priceFormula =
    '=SUMIFS(\'Цены\'!$H:$H;\'Цены\'!$D:$D;$A' + row + ')';
  summary.getRange(row, 9, 1, 3).setValues([[
    false,
    priceFormula,
    ''
  ]]);

  summary.getRange(row, 27).setValue(
    card ? k2EvolutionPackUnits_(card) : 1
  );
  summary.getRange(row, 42, 1, 2).setValues([[20, 20]]);
  summary.getRange(
    row,
    K2_EV_CATALOG.K2_SKU_COLUMN,
    1,
    2
  ).setValues([[
    sku || '',
    card ? k2EvolutionText_(card.cabinet) : ''
  ]]);

  return {
    row: row,
    article: article || '',
    subject: subject,
    nmId: nmId,
    barcode: barcode,
    ozonArticle: '',
    ozonId: '',
    k2Sku: sku || '',
    cabinet: card ? k2EvolutionText_(card.cabinet) : '',
    mFormula: sku ? k2EvolutionStableK2Formula_('D', row) : '=0',
    oFormula: sku ? k2EvolutionStableK2Formula_('C', row) : '=0',
    manualStatus: ''
  };
}


function k2EvolutionApplyCardToSummaryRow_(summary, record, card) {
  var row = record.row;
  var nmId = k2EvolutionNmId_(card.nmId);

  if (card.subject) summary.getRange(row, 2).setValue(card.subject);
  if (nmId) {
    summary.getRange(row, 3).setValue(Number(nmId));
    summary.getRange(row, 4).setFormula(
      '=IF(C' + row + '="";"";"https://www.wildberries.ru/catalog/"&C' +
      row + '&"/detail.aspx")'
    );
  }
  if (card.barcode) summary.getRange(row, 5).setValue(card.barcode);
  record.nmId = nmId;
  record.subject = card.subject || record.subject;
  record.barcode = card.barcode || record.barcode;
  record.cabinet = k2EvolutionText_(card.cabinet) || record.cabinet;
}


function k2EvolutionStableK2Formula_(column, row) {
  return (
    '=IFERROR(SUMIFS(\'Остатки к2\'!$' + column + ':$' + column +
    ';\'Остатки к2\'!$A:$A;$BZ' + row + ');0)'
  );
}


function k2EvolutionWriteStableFormulaRuns_(summary, mappedRows) {
  var runs = [];
  var current = [];

  for (var i = 0; i < mappedRows.length; i++) {
    var record = mappedRows[i];
    if (!current.length || record.row === current[current.length - 1].row + 1) {
      current.push(record);
    } else {
      runs.push(current);
      current = [record];
    }
  }
  if (current.length) runs.push(current);

  for (var r = 0; r < runs.length; r++) {
    var run = runs[r];
    var mFormulas = [];
    var oFormulas = [];

    for (var j = 0; j < run.length; j++) {
      mFormulas.push([k2EvolutionStableK2Formula_('D', run[j].row)]);
      oFormulas.push([k2EvolutionStableK2Formula_('C', run[j].row)]);
    }

    summary.getRange(run[0].row, 13, run.length, 1).setFormulas(mFormulas);
    summary.getRange(run[0].row, 15, run.length, 1).setFormulas(oFormulas);
  }
}


function k2EvolutionExactCardK2Sku_(card, index) {
  var candidates = [];

  var vendorKey = k2EvolutionNormalizeMapKey_(card.vendor);
  var titleKey = k2EvolutionNormalizeMapKey_(card.title);

  if (index.bySku[k2EvolutionText_(card.vendor)]) {
    candidates.push(index.bySku[k2EvolutionText_(card.vendor)]);
  }
  if (vendorKey && index.byName[vendorKey]) {
    candidates = candidates.concat(index.byName[vendorKey]);
  }
  if (titleKey && index.byName[titleKey]) {
    candidates = candidates.concat(index.byName[titleKey]);
  }

  var unique = Object.create(null);
  for (var i = 0; i < candidates.length; i++) {
    unique[k2EvolutionText_(candidates[i].sku)] = candidates[i];
  }

  var skuList = Object.keys(unique);
  return skuList.length === 1 ? skuList[0] : '';
}


function k2EvolutionFindSummaryCardRow_(records, cabinet, nmId) {
  var id = k2EvolutionNmId_(nmId);
  var cab = k2EvolutionText_(cabinet);
  if (!id) return null;

  var exact = records.filter(function(record) {
    return record.nmId === id && (!record.cabinet || record.cabinet === cab);
  });

  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  var global = records.filter(function(record) {
    return record.nmId === id && !record.cabinet;
  });

  return global.length === 1 ? global[0] : null;
}


function k2EvolutionFetchWbCatalog_(wbSheet) {
  var configs = [
    {
      cabinet: '1',
      client: 'SANYCH',
      propertiesSpreadsheetId: '1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI',
      tokenKey: 'FBS_CLIENT__SANYCH__WB_API_TOKEN'
    },
    {
      cabinet: '2',
      client: 'AIR',
      propertiesSpreadsheetId: '1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
      tokenKey: 'FBS_CLIENT__AIR__WB_API_TOKEN'
    },
    {
      cabinet: '3',
      client: 'HOZYAYUSHKA',
      propertiesSpreadsheetId: '1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64',
      tokenKey: 'FBS_CLIENT__FBS_14I5XGBA9NIG__WB_API_TOKEN'
    }
  ];

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var legacyCards = k2EvolutionReadLegacyWbCards_(wbSheet);
  var cacheSheet = ss.getSheetByName(K2_EV_CATALOG.WB_CACHE_SHEET);
  var cachedCards = k2EvolutionReadWbCache_(cacheSheet);
  var cardsByKey = Object.create(null);
  var errors = [];
  var successes = 0;
  var deltaCount = 0;
  var successfulCabinets = Object.create(null);
  var legacyByCabinet = Object.create(null);
  var props = PropertiesService.getScriptProperties();

  for (var lc = 0; lc < legacyCards.length; lc++) {
    var legacy = legacyCards[lc];
    if (!legacyByCabinet[legacy.cabinet]) {
      legacyByCabinet[legacy.cabinet] = [];
    }
    legacyByCabinet[legacy.cabinet].push(legacy);
  }

  for (var cc = 0; cc < cachedCards.length; cc++) {
    var cached = cachedCards[cc];
    cardsByKey[k2EvolutionWbCardKey_(cached.cabinet, cached.nmId)] = cached;
  }

  for (var c = 0; c < configs.length; c++) {
    var cfg = configs[c];
    var token = k2EvolutionResolveWbToken_(cfg);

    if (!token) {
      errors.push(cfg.cabinet + ':NO_TOKEN');
      continue;
    }

    try {
      var result = k2EvolutionFetchWbClientCards_(token, cfg.cabinet);

      if (result.full) {
        Object.keys(cardsByKey).forEach(function(key) {
          if (cardsByKey[key].cabinet === cfg.cabinet) {
            delete cardsByKey[key];
          }
        });
      } else {
        var cabinetHasCache = Object.keys(cardsByKey).some(function(key) {
          return cardsByKey[key].cabinet === cfg.cabinet;
        });

        if (!cabinetHasCache) {
          props.deleteProperty('K2_EV_WB_CARDS_CURSOR_' + cfg.cabinet);
          throw new Error('WB_CARDS_DELTA_WITHOUT_CACHE');
        }
      }

      for (var a = 0; a < result.cards.length; a++) {
        var apiCard = result.cards[a];
        cardsByKey[k2EvolutionWbCardKey_(
          apiCard.cabinet,
          apiCard.nmId
        )] = apiCard;
      }

      successfulCabinets[cfg.cabinet] = true;
      successes++;
      deltaCount += result.cards.length;
    } catch (error) {
      var code = String(
        error && error.message ? error.message : error
      ).replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 48) || 'UNKNOWN';
      errors.push(cfg.cabinet + ':' + code);
    }
  }

  if (successes) {
    k2EvolutionWriteWbCache_(
      ss,
      Object.keys(cardsByKey).map(function(key) {
        return cardsByKey[key];
      })
    );
  }

  var outputByKey = Object.create(null);
  Object.keys(cardsByKey).forEach(function(key) {
    var card = cardsByKey[key];
    if (successfulCabinets[card.cabinet]) {
      outputByKey[key] = card;
    }
  });

  for (var f = 0; f < configs.length; f++) {
    var fallbackCabinet = configs[f].cabinet;
    var hasOutput = Object.keys(outputByKey).some(function(key) {
      return outputByKey[key].cabinet === fallbackCabinet;
    });
    if (hasOutput) continue;

    var hasCache = Object.keys(cardsByKey).some(function(key) {
      return cardsByKey[key].cabinet === fallbackCabinet;
    });
    var fallback = hasCache
      ? Object.keys(cardsByKey).map(function(key) {
          return cardsByKey[key];
        }).filter(function(card) {
          return card.cabinet === fallbackCabinet;
        })
      : (legacyByCabinet[fallbackCabinet] || []);

    for (var fi = 0; fi < fallback.length; fi++) {
      var fallbackCard = fallback[fi];
      outputByKey[k2EvolutionWbCardKey_(
        fallbackCard.cabinet,
        fallbackCard.nmId
      )] = fallbackCard;
    }
  }

  for (var x = 0; x < legacyCards.length; x++) {
    var legacyCard = legacyCards[x];
    if (configs.every(function(cfg) {
      return cfg.cabinet !== legacyCard.cabinet;
    })) {
      outputByKey[k2EvolutionWbCardKey_(
        legacyCard.cabinet,
        legacyCard.nmId
      )] = legacyCard;
    }
  }

  return {
    cards: Object.keys(outputByKey).map(function(key) {
      return outputByKey[key];
    }),
    apiSuccessCount: successes,
    clientCount: configs.length,
    apiDeltaCount: deltaCount,
    apiStatus: errors.length ? errors.join('; ') : 'OK',
    sourceCount: legacyCards.length
  };
}
function k2EvolutionResolveWbToken_(config) {
  var token = '';

  try {
    if (typeof sellmonitorClientProperties_ === 'function') {
      token = String(
        sellmonitorClientProperties_(
          config.propertiesSpreadsheetId
        ).getProperty(config.tokenKey) || ''
      ).trim();
    }
  } catch (ignored) {}

  if (!token) {
    var prefix =
      'SMC__' + config.propertiesSpreadsheetId + '__' + config.tokenKey;
    try {
      token = String(
        PropertiesService.getUserProperties().getProperty(prefix) ||
        PropertiesService.getScriptProperties().getProperty(prefix) ||
        ''
      ).trim();
    } catch (ignored2) {}
  }

  return token.length >= 20 ? token : '';
}


function k2EvolutionFetchWbClientCards_(token, cabinet) {
  var props = PropertiesService.getScriptProperties();
  var cursorKey = 'K2_EV_WB_CARDS_CURSOR_' + cabinet;
  var savedCursor = props.getProperty(cursorKey) || '';
  var lastFullKey = 'K2_EV_WB_CARDS_LAST_FULL_' + cabinet;
  var lastFullAt = Date.parse(props.getProperty(lastFullKey) || '');
  var mustFullRefresh = !lastFullAt ||
    Date.now() - lastFullAt >= K2_EV_CATALOG.WB_FULL_REFRESH_MS;
  var cursor = { limit: K2_EV_CATALOG.WB_PAGE_LIMIT };
  var hasSavedCursor = false;

  if (savedCursor && !mustFullRefresh) {
    try {
      var parsed = JSON.parse(savedCursor);
      if (parsed.updatedAt && parsed.nmID !== undefined) {
        cursor.updatedAt = parsed.updatedAt;
        cursor.nmID = parsed.nmID;
        hasSavedCursor = true;
      }
    } catch (ignored) {}
  }

  var cards = [];
  var latestCursor = null;
  var endpoint =
    'https://content-api.wildberries.ru/content/v2/get/cards/list';

  for (var page = 0; page < K2_EV_CATALOG.WB_MAX_PAGES; page++) {
    var response = null;

    for (var attempt = 0; attempt < 2; attempt++) {
      response = UrlFetchApp.fetch(endpoint, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Authorization: token,
          Accept: 'application/json'
        },
        payload: JSON.stringify({
          settings: {
            cursor: cursor,
            filter: { withPhoto: -1 }
          }
        }),
        muteHttpExceptions: true
      });

      var responseCode = response.getResponseCode();
      if (responseCode !== 429 || attempt === 1) break;
      Utilities.sleep(1200);
    }

    var code = response.getResponseCode();
    if (code < 200 || code >= 300) {
      throw new Error('WB_CARDS_HTTP_' + code);
    }

    var body = {};
    try {
      body = JSON.parse(response.getContentText() || '{}');
    } catch (ignoredJson) {
      throw new Error('WB_CARDS_BAD_JSON');
    }

    var batch = body.cards;
    if (batch === undefined && body.data && typeof body.data === 'object') {
      batch = body.data.cards;
    }
    if (!Array.isArray(batch)) throw new Error('WB_CARDS_NO_ARRAY');

    var next = body.cursor || (body.data && body.data.cursor) || {};
    if (next.updatedAt && next.nmID !== undefined && next.nmID !== null) {
      latestCursor = {
        updatedAt: next.updatedAt,
        nmID: next.nmID
      };
    } else if (batch.length) {
      var last = batch[batch.length - 1];
      var updatedAt = last.updatedAt || last.updated_at || '';
      var nmID = last.nmID || last.nmId || '';
      if (updatedAt && nmID !== '') {
        latestCursor = { updatedAt: updatedAt, nmID: nmID };
      }
    }

    for (var i = 0; i < batch.length; i++) {
      var card = batch[i] || {};
      var nmId = k2EvolutionNmId_(card.nmID || card.nmId);
      if (!nmId) continue;

      cards.push({
        cabinet: cabinet,
        nmId: nmId,
        vendor: k2EvolutionText_(card.vendorCode),
        title: k2EvolutionText_(card.title),
        subject: k2EvolutionText_(
          card.subjectName ||
          card.subject && card.subject.name ||
          card.subject
        ),
        barcode: k2EvolutionCardBarcode_(card),
        updatedAt: k2EvolutionText_(card.updatedAt || card.updated_at),
        source: 'WB API'
      });
    }

    if (batch.length < K2_EV_CATALOG.WB_PAGE_LIMIT) break;

    if (
      !next.updatedAt ||
      next.nmID === undefined ||
      next.nmID === null ||
      String(next.updatedAt) === String(cursor.updatedAt || '') &&
      String(next.nmID) === String(cursor.nmID || '')
    ) {
      throw new Error('WB_CARDS_CURSOR_STALLED');
    }

    cursor = {
      limit: K2_EV_CATALOG.WB_PAGE_LIMIT,
      updatedAt: next.updatedAt,
      nmID: next.nmID
    };
    Utilities.sleep(K2_EV_CATALOG.WB_PAGE_PAUSE_MS);
  }

  if (cards.length >= K2_EV_CATALOG.WB_PAGE_LIMIT * K2_EV_CATALOG.WB_MAX_PAGES) {
    throw new Error('WB_CARDS_PAGE_LIMIT_REACHED');
  }
  if (!hasSavedCursor && !cards.length) {
    throw new Error('WB_CARDS_INITIAL_EMPTY');
  }

  if (latestCursor) {
    props.setProperty(cursorKey, JSON.stringify(latestCursor));
  }
  if (!hasSavedCursor) {
    props.setProperty(lastFullKey, new Date().toISOString());
  }

  return {
    cards: cards,
    full: !hasSavedCursor
  };
}
function k2EvolutionReadLegacyWbCards_(wbSheet) {
  if (!wbSheet) return [];

  var lastRow = wbSheet.getLastRow();
  if (lastRow < 2) return [];

  var values = wbSheet.getRange(2, 1, lastRow - 1, 27).getDisplayValues();
  var cards = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var cabinet = k2EvolutionText_(row[0]);
    var nmId = k2EvolutionNmId_(row[1]);
    if (!cabinet || !nmId) continue;

    cards.push({
      cabinet: cabinet,
      nmId: nmId,
      vendor: k2EvolutionText_(row[2]),
      title: k2EvolutionText_(row[3]),
      brand: k2EvolutionText_(row[4]),
      subject: k2EvolutionText_(row[7]),
      barcode: k2EvolutionText_(row[26]),
      source: 'Артикулы'
    });
  }

  return cards;
}


function k2EvolutionReadManualLinks_(auditSheet) {
  var result = Object.create(null);
  if (!auditSheet || auditSheet.getLastRow() < 2) return result;

  var values = auditSheet.getRange(
    2,
    1,
    auditSheet.getLastRow() - 1,
    11
  ).getDisplayValues();

  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '') !== 'WB') continue;
    var cabinet = k2EvolutionText_(values[i][1]);
    var nmId = k2EvolutionNmId_(values[i][3]);
    var sku = k2EvolutionText_(values[i][9]);
    if (cabinet && nmId && sku) {
      result[k2EvolutionWbCardKey_(cabinet, nmId)] = sku;
    }
  }

  return result;
}


function k2EvolutionWriteCatalogAudit_(ss, rows) {
  var sheet = ss.getSheetByName(K2_EV_CATALOG.AUDIT_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(K2_EV_CATALOG.AUDIT_SHEET);
  }

  var headers = [
    'Тип',
    'WB кабинет',
    'K2 SKU',
    'WB nmID',
    'Артикул продавца',
    'Наименование',
    'Остаток K2',
    'Строка Сводной',
    'Состояние связи',
    'Ручной K2 SKU',
    'Проверено'
  ];

  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 10).setNote(
    'Для точной ручной связи укажи здесь SKU из K2. ' +
    'Связь применится на следующем цикле только если этот K2 SKU ' +
    'ещё не связан с другой WB карточкой.'
  );

  if (rows.length) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sheet.getRange(2, 3, rows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 4, rows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 7, rows.length, 1).setNumberFormat('0.##');
    sheet.getRange(2, 10, rows.length, 1).setNumberFormat('@');
  }

  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sheet.setFrozenRows(1);

  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  if (rows.length) {
    sheet.getRange(1, 1, rows.length + 1, headers.length).createFilter();
  }
}


function k2EvolutionWriteCatalogDiagnostics_(result) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss && ss.getSheetByName(K2_EV.AUTOMATION_SHEET);
  if (!sheet) return;

  var k2Coverage = result.k2SkuCount
    ? result.k2MappedCount + '/' + result.k2SkuCount
    : '—';
  var totals =
    k2EvolutionDisplayNumber_(result.k2StockTotal) + ' / ' +
    k2EvolutionDisplayNumber_(result.summaryStockTotal) + ' шт';
  var wbCoverage = result.cardsCount
    ? result.cardsInSummary + '/' + result.cardsCount
    : '—';
  var warning = result.stockOk
    ? (result.apiOk ? 'OK' : '⚠️ ' + (result.apiStatus || 'WB API fallback'))
    : (result.status || '❌ Сверка остатков не пройдена');

  sheet.getRange('F36:G41').setValues([
    ['K2 SKU в Сводной', k2Coverage],
    ['Остаток K2 / Сводная', totals],
    ['WB API и источник', result.apiOk ? result.apiStatus : (result.apiStatus || 'нет Content API доступа')],
    ['Карточки WB в Сводной', wbCoverage],
    ['Ошибки связей', warning],
    ['Последняя сверка', new Date()]
  ]);
  sheet.getRange('F36:G41').setWrap(true);
  sheet.getRange('G41').setNumberFormat('dd.mm.yyyy hh:mm:ss');
}


function k2EvolutionText_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\u00a0/g, ' ')
    .trim();
}


function k2EvolutionNmId_(value) {
  var text = k2EvolutionText_(value);
  if (!text) return '';
  return text.replace(/\.0$/, '');
}


function k2EvolutionWbCardKey_(cabinet, nmId) {
  return k2EvolutionText_(cabinet) + '|' + k2EvolutionNmId_(nmId);
}


function k2EvolutionCardBarcode_(card) {
  var sizes = card && Array.isArray(card.sizes) ? card.sizes : [];
  for (var i = 0; i < sizes.length; i++) {
    var skus = Array.isArray(sizes[i].skus) ? sizes[i].skus : [];
    for (var j = 0; j < skus.length; j++) {
      var barcode = k2EvolutionText_(skus[j]);
      if (barcode) return barcode;
    }
  }
  return '';
}


function k2EvolutionPackUnits_(card) {
  var text = (
    k2EvolutionText_(card && card.vendor) + ' ' +
    k2EvolutionText_(card && card.title)
  ).toLocaleLowerCase('ru');

  var match = text.match(
    /(?:^|[^\d])(\d{1,2})\s*(?:шт|штук|штуки|pcs)(?=$|[\s.,;:()\-])/i
  );
  if (!match) return 1;

  var units = Number(match[1]);
  return units > 0 && units <= 100 ? units : 1;
}
function k2EvolutionDisplayNumber_(value) {
  var number = Number(value || 0);
  if (!isFinite(number)) return '—';
  return String(Math.round(number * 100) / 100);
}


function k2EvolutionReadWbCache_(cacheSheet) {
  if (!cacheSheet || cacheSheet.getLastRow() < 2) return [];

  var values = cacheSheet.getRange(
    2,
    1,
    cacheSheet.getLastRow() - 1,
    7
  ).getDisplayValues();
  var cards = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var cabinet = k2EvolutionText_(row[0]);
    var nmId = k2EvolutionNmId_(row[1]);
    if (!cabinet || !nmId) continue;

    cards.push({
      cabinet: cabinet,
      nmId: nmId,
      vendor: k2EvolutionText_(row[2]),
      title: k2EvolutionText_(row[3]),
      subject: k2EvolutionText_(row[4]),
      barcode: k2EvolutionText_(row[5]),
      updatedAt: k2EvolutionText_(row[6]),
      source: 'WB API cache'
    });
  }

  return cards;
}


function k2EvolutionWriteWbCache_(ss, cards) {
  var sheet = ss.getSheetByName(K2_EV_CATALOG.WB_CACHE_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(K2_EV_CATALOG.WB_CACHE_SHEET);
  }

  var rows = cards.map(function(card) {
    return [
      k2EvolutionText_(card.cabinet),
      k2EvolutionNmId_(card.nmId),
      k2EvolutionText_(card.vendor),
      k2EvolutionText_(card.title),
      k2EvolutionText_(card.subject),
      k2EvolutionText_(card.barcode),
      k2EvolutionText_(card.updatedAt)
    ];
  });

  rows.sort(function(a, b) {
    return String(a[0]).localeCompare(String(b[0])) ||
      String(a[1]).localeCompare(String(b[1]));
  });

  sheet.clearContents();
  sheet.getRange(1, 1, 1, 7).setValues([[
    'WB кабинет',
    'nmID',
    'Артикул продавца',
    'Наименование',
    'Предмет',
    'Баркод',
    'updatedAt'
  ]]);

  if (rows.length) {
    sheet.getRange(2, 1, rows.length, 7).setValues(rows);
    sheet.getRange(2, 2, rows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 3, rows.length, 1).setNumberFormat('@');
  }

  sheet.setFrozenRows(1);
  sheet.hideSheet();
}
