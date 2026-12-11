var WB_PENALTY_TG_CFG = {
  SPREADSHEET_ID: '1Hj6jxJGN1cnJQbcsov0P2kbysNkO_EbERRgNMcajd74',
  SOURCE_SHEET: '_FF_14д',
  LEDGER_SHEET: '_TG_штрафы_отправлено',
  SHOPS: ['Саныч', 'AIR', 'Хозяюшка'],
  TIMEZONE: 'Europe/Moscow',
  CHECK_EVERY_MINUTES: 5,
  LATE_HANDOVER_MIN_AMOUNT: 50
};

/**
 * Однократно создаёт журнал, отмечает уже существующие штрафы без рассылки
 * и устанавливает периодический триггер. Повторный запуск безопасен.
 */
function wbPenaltyTelegramSetup() {
  if (typeof sendTelegramMessage_ !== 'function') {
    throw new Error('В проекте недоступна существующая функция отправки Telegram.');
  }

  var book = SpreadsheetApp.openById(WB_PENALTY_TG_CFG.SPREADSHEET_ID);
  var source = book.getSheetByName(WB_PENALTY_TG_CFG.SOURCE_SHEET);
  if (!source) throw new Error('Не найден лист ' + WB_PENALTY_TG_CFG.SOURCE_SHEET);

  var ledger = wbPenaltyTelegramGetLedger_(book);
  var seeded = 0;
  if (ledger.getLastRow() === 1) {
    var rows = wbPenaltyTelegramReadEligible_(source);
    var now = new Date();
    var baseline = rows.map(function(item) {
      seeded++;
      return [
        item.key, item.dateText, item.shop, item.amount, item.reason,
        item.rrdId, item.orderId, item.reportId, 'baseline', now
      ];
    });
    if (baseline.length) {
      ledger.getRange(2, 1, baseline.length, baseline[0].length).setValues(baseline);
    }
  }

  var triggers = ScriptApp.getProjectTriggers();
  var exists = triggers.some(function(trigger) {
    return trigger.getHandlerFunction() === 'wbPenaltyTelegramCheckNew_';
  });
  if (!exists) {
    ScriptApp.newTrigger('wbPenaltyTelegramCheckNew_')
      .timeBased()
      .everyMinutes(WB_PENALTY_TG_CFG.CHECK_EVERY_MINUTES)
      .create();
  }

  return {
    ok: true,
    trigger: exists ? 'already_installed' : 'installed',
    intervalMinutes: WB_PENALTY_TG_CFG.CHECK_EVERY_MINUTES,
    historicalRowsSeededWithoutSending: seeded,
    sourceRows: source.getLastRow() - 1
  };
}

/** Проверяет снимок штрафов трёх магазинов и отправляет только новые записи. */
function wbPenaltyTelegramCheckNew_() {
  var scriptProps = PropertiesService.getScriptProperties();
  var token = scriptProps.getProperty('TELEGRAM_BOT_TOKEN');
  if (!token) {
    console.log('Telegram штрафы: ожидаю свойство TELEGRAM_BOT_TOKEN.');
    return { ok: true, waitingFor: 'TELEGRAM_BOT_TOKEN' };
  }

  var chatId = scriptProps.getProperty('TELEGRAM_CHAT_ID');
  if (!chatId) {
    chatId = wbPenaltyTelegramDiscoverChatId_(token);
    if (!chatId) {
      console.log('Telegram штрафы: напишите боту /start; chat ID будет определён автоматически.');
      return { ok: true, waitingFor: 'private_start_message' };
    }

    scriptProps.setProperty('TELEGRAM_CHAT_ID', chatId);
    try {
      sendTelegramMessage_('✅ Telegram для уведомлений о штрафах подключён. Проверка новых штрафов запускается автоматически.');
    } catch (error) {
      scriptProps.deleteProperty('TELEGRAM_CHAT_ID');
      throw error;
    }
    return { ok: true, chatIdDiscovered: true, firstPenaltyCheck: 'next_trigger_run' };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { skipped: true, reason: 'lock_busy' };

  try {
    var book = SpreadsheetApp.openById(WB_PENALTY_TG_CFG.SPREADSHEET_ID);
    var source = book.getSheetByName(WB_PENALTY_TG_CFG.SOURCE_SHEET);
    if (!source) throw new Error('Не найден лист ' + WB_PENALTY_TG_CFG.SOURCE_SHEET);
    var ledger = wbPenaltyTelegramGetLedger_(book);

    if (ledger.getLastRow() === 1) {
      return wbPenaltyTelegramSetup();
    }

    var seen = {};
    if (ledger.getLastRow() > 1) {
      ledger.getRange(2, 1, ledger.getLastRow() - 1, 1).getDisplayValues()
        .forEach(function(row) { if (row[0]) seen[String(row[0])] = true; });
    }

    var fresh = wbPenaltyTelegramReadEligible_(source).filter(function(item) {
      if (seen[item.key]) return false;
      seen[item.key] = true;
      return true;
    });
    if (!fresh.length) return { ok: true, newPenalties: 0 };

    var batches = wbPenaltyTelegramBatches_(fresh);
    var sent = 0;
    batches.forEach(function(batch) {
      sendTelegramMessage_(wbPenaltyTelegramMessage_(batch));
      var sentAt = new Date();
      var logRows = batch.map(function(item) {
        return [
          item.key, item.dateText, item.shop, item.amount, item.reason,
          item.rrdId, item.orderId, item.reportId, 'sent', sentAt
        ];
      });
      ledger.getRange(ledger.getLastRow() + 1, 1, logRows.length, logRows[0].length)
        .setValues(logRows);
      sent += batch.length;
    });

    return { ok: true, newPenalties: fresh.length, sent: sent };
  } finally {
    lock.releaseLock();
  }
}

function wbPenaltyTelegramGetLedger_(book) {
  var sheet = book.getSheetByName(WB_PENALTY_TG_CFG.LEDGER_SHEET);
  if (!sheet) sheet = book.insertSheet(WB_PENALTY_TG_CFG.LEDGER_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 10).setValues([[
      'Ключ', 'Дата штрафа', 'Магазин', 'Сумма, ₽', 'Причина',
      'RRD ID', 'Order ID', 'Report ID', 'Статус', 'Зафиксировано'
    ]]);
    sheet.setFrozenRows(1);
    sheet.hideSheet();
  }
  return sheet;
}

function wbPenaltyTelegramReadEligible_(source) {
  var lastRow = source.getLastRow();
  if (lastRow < 2) return [];
  var rows = source.getRange(2, 1, lastRow - 1, 17).getValues();
  var output = [];

  rows.forEach(function(row) {
    var shop = String(row[0] || '').trim();
    var reason = String(row[2] || '').trim();
    var amount = wbPenaltyTelegramNumber_(row[5]);
    if (WB_PENALTY_TG_CFG.SHOPS.indexOf(shop) === -1 ||
        amount <= 0 ||
        !wbPenaltyTelegramIsPenalty_(reason)) return;
    if (wbPenaltyTelegramIsLateHandover_(reason) &&
        amount <= WB_PENALTY_TG_CFG.LATE_HANDOVER_MIN_AMOUNT) return;

    var date = row[1] instanceof Date ? row[1] : new Date(row[1]);
    var dateText = isNaN(date.getTime())
      ? String(row[1] || '')
      : Utilities.formatDate(date, WB_PENALTY_TG_CFG.TIMEZONE, 'dd.MM.yyyy HH:mm');
    var rrdId = String(row[16] || '').trim();
    var orderId = String(row[14] || '').trim();
    var reportId = String(row[15] || '').trim();
    var sellerSku = String(row[3] || '').trim();
    var nmId = String(row[4] || '').trim();
    var key = rrdId
      ? shop + '|RRD|' + rrdId
      : [shop, dateText, reason, sellerSku, nmId, amount.toFixed(2), orderId, reportId].join('|');

    output.push({
      key: key,
      dateText: dateText,
      shop: shop,
      amount: amount,
      reason: reason,
      sellerSku: sellerSku,
      nmId: nmId,
      item: String(row[7] || '').trim(),
      rrdId: rrdId,
      orderId: orderId,
      reportId: reportId
    });
  });
  return output;
}

function wbPenaltyTelegramIsPenalty_(reason) {
  var text = String(reason || '').toLowerCase();
  if (/хранени|продвижени|подписк|утилизированн/.test(text)) return false;
  return /штраф|неустойк|подмен|расхожд|занижен|утрат|поврежден|порч/.test(text);
}

function wbPenaltyTelegramIsLateHandover_(reason) {
  var text = String(reason || '').toLowerCase().replace(/ё/g, 'е');
  return /нарушени[ея]\s+срок[а-я]*.{0,80}передач[а-я]*.{0,30}товар[а-я]*/.test(text);
}

function wbPenaltyTelegramNumber_(value) {
  if (typeof value === 'number') return isFinite(value) ? value : 0;
  var normalized = String(value || '')
    .replace(/[\s\u00a0]/g, '')
    .replace(',', '.')
    .replace(/[^0-9.\-]/g, '');
  var number = Number(normalized);
  return isFinite(number) ? number : 0;
}

function wbPenaltyTelegramBatches_(items) {
  var batches = [];
  var current = [];
  var length = 0;
  items.forEach(function(item) {
    var estimate = wbPenaltyTelegramLine_(item).length + 2;
    if (current.length && length + estimate > 3000) {
      batches.push(current);
      current = [];
      length = 0;
    }
    current.push(item);
    length += estimate;
  });
  if (current.length) batches.push(current);
  return batches;
}

function wbPenaltyTelegramMessage_(items) {
  var title = '🔴 <b>Новые штрафы WB</b> (' + items.length + ')';
  return title + '\n\n' + items.map(wbPenaltyTelegramLine_).join('\n\n');
}

function wbPenaltyTelegramLine_(item) {
  var money = item.amount.toFixed(2).replace('.', ',');
  return [
    '<b>' + wbPenaltyTelegramEscape_(item.shop) + '</b> · ' +
      wbPenaltyTelegramEscape_(item.dateText) + ' · <b>' + money + ' ₽</b>',
    wbPenaltyTelegramEscape_(item.reason),
    'Артикул: ' + wbPenaltyTelegramEscape_(item.sellerSku || '—') +
      ' · nmID: ' + wbPenaltyTelegramEscape_(item.nmId || '—'),
    item.item ? 'Товар: ' + wbPenaltyTelegramEscape_(item.item) : '',
    'Заказ: ' + wbPenaltyTelegramEscape_(item.orderId || '—') +
      ' · отчёт: ' + wbPenaltyTelegramEscape_(item.reportId || '—'),
    'RRD: ' + wbPenaltyTelegramEscape_(item.rrdId || '—')
  ].filter(Boolean).join('\n');
}

function wbPenaltyTelegramEscape_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Находит последний личный /start, чтобы не требовать ручного поиска chat ID. */
function wbPenaltyTelegramDiscoverChatId_(token) {
  var response = UrlFetchApp.fetch(
    'https://api.telegram.org/bot' + token + '/getUpdates',
    { method: 'get', muteHttpExceptions: true }
  );
  var payload;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (error) {
    console.log('Telegram getUpdates вернул неразбираемый ответ.');
    return '';
  }
  if (!payload || payload.ok !== true || !Array.isArray(payload.result)) {
    console.log('Telegram не вернул updates для определения chat ID.');
    return '';
  }

  for (var i = payload.result.length - 1; i >= 0; i--) {
    var update = payload.result[i] || {};
    var message = update.message || update.edited_message;
    if (!message || !message.chat || message.chat.type !== 'private') continue;
    if (!/^\/start(?:@\w+)?(?:\s|$)/i.test(String(message.text || '').trim())) continue;
    return String(message.chat.id);
  }
  return '';
}


/** Публичный запуск для ручного первичного подключения Telegram. */
function wbPenaltyTelegramRunNow() {
  return wbPenaltyTelegramCheckNew_();
}
