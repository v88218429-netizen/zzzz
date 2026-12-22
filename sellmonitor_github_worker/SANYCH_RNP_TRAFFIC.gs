/** Called only after the existing web auth. The request cannot select a workbook, tab, or range. */
function sellmonitorGithubSanychRnpTrafficV1_(body) {
  const action = 'sanych_rnp_traffic_v1';
  const sid = SMC_WB_INNER_SUMMARY_V1.stores.sanych_wb.id;
  const tab = '96_RNP_Агрегаты';
  const sheetId = 1862212026;
  const first = 700, width = 16;
  const rows = body.rows;
  const utc = new Date();
  const day = Utilities.formatDate(utc, 'Europe/Moscow', 'yyyy-MM-dd');
  const current = Math.round((Date.parse(day + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  const observed = new Date(body.observedAt);
  if (!Array.isArray(rows) || !rows.length || rows.length > 150 ||
      typeof body.probe !== 'boolean' || isNaN(observed.getTime()) ||
      Utilities.formatDate(observed, 'Europe/Moscow', 'yyyy-MM-dd') !== day ||
      observed.getTime() > utc.getTime() + 300000) throw Error('SANYCH_RNP_TRAFFIC_BAD_ENVELOPE');
  const keys = new Set(), coverage = /^[A-Z0-9_]{1,60}$/;
  rows.forEach(function(r) {
    if (!Array.isArray(r) || r.length !== width || !Number.isInteger(r[1]) ||
        r[1] > current || r[1] < current - 4 || !Number.isSafeInteger(r[2]) || r[2] <= 0 ||
        r[0] !== r[1] + '|' + r[2] || keys.has(r[0]) || !coverage.test(r[14]) ||
        !coverage.test(r[15])) throw Error('SANYCH_RNP_TRAFFIC_BAD_ROW');
    for (let j = 3; j < 14; j++) {
      let v = r[j];
      if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0))
        throw Error('SANYCH_RNP_TRAFFIC_BAD_NUMBER');
    }
    keys.add(r[0]);
  });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw Error('SANYCH_RNP_TRAFFIC_BUSY');
  try {
    const sheet = SpreadsheetApp.openById(sid).getSheetByName(tab);
    if (!sheet || sheet.getSheetId() !== sheetId || sheet.getMaxRows() < first || sheet.getMaxColumns() < width)
      throw Error('SANYCH_RNP_TRAFFIC_SCHEMA');
    const a1 = "'" + tab + "'!";
    const snapshot = Sheets.Spreadsheets.Values.get(sid, a1 + 'A699:A', {valueRenderOption:'UNFORMATTED_VALUE'}).values || [];
    if (!snapshot[0] || String(snapshot[0][0]).trim().toLowerCase() !== 'date|nmid')
      throw Error('SANYCH_RNP_TRAFFIC_HEADER');
    const idx = new Map();
    snapshot.slice(1).forEach(function(row,i) {
      if (!row.length || row[0] === '') return;
      const key = String(row[0]);
      if (!/^\d{5}\|\d+$/.test(key) || idx.has(key)) throw Error('SANYCH_RNP_TRAFFIC_EXISTING_KEYS');
      idx.set(key, first + i);
    });
    let cursor = first - 1 + snapshot.length - 1;
    const entries = rows.map(function(row) { return {row:idx.get(row[0]) || ++cursor, values:row}; });
    const ranges = entries.map(function(x) { return a1 + 'A'+x.row+':P'+x.row; });
    const maxRow = sheet.getMaxRows();
    const existing = ranges.map((r,i) => [r,i]).filter(x => entries[x[1]].row <= maxRow);
    const old = existing.length ? Sheets.Spreadsheets.Values.batchGet(sid,
      {ranges:existing.map(x=>x[0]), valueRenderOption:'FORMULA'}).valueRanges || [] : [];
    if (old.length !== existing.length) throw Error('SANYCH_RNP_TRAFFIC_PRECHECK');
    old.forEach(function(r,i) {
      const row = (r.values || [])[0] || [];
      if (row.some(v => typeof v === 'string' && v.startsWith('=')))
        throw Error('SANYCH_RNP_TRAFFIC_FORMULA_GUARD');
      const expected = entries[existing[i][1]].values[0];
      if (row.length && String(row[0]) !== expected) throw Error('SANYCH_RNP_TRAFFIC_OCCUPIED');
    });
    if (body.probe) return {ok:true, action:action, probe:true, verified:rows.length};
    const changes = [];
    if (cursor > maxRow) changes.push({appendDimension:{sheetId:sheetId,dimension:'ROWS',length:cursor-maxRow}});
    entries.forEach(function(entry) {
      changes.push({updateCells:{start:{sheetId:sheetId,rowIndex:entry.row-1,columnIndex:0},
        rows:[{values:entry.values.map(function(v) {
          return v === null ? {} : {userEnteredValue:typeof v === 'number' ? {numberValue:v} : {stringValue:v}};
        })}], fields:'userEnteredValue'}});
    });
    Sheets.Spreadsheets.batchUpdate({requests:changes},sid);
    const readback = Sheets.Spreadsheets.Values.batchGet(sid,
      {ranges:ranges, valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges || [];
    if (readback.length !== entries.length) throw Error('SANYCH_RNP_TRAFFIC_READBACK_MISSING');
    readback.forEach(function(value,i) {
      const got = (value.values || [])[0] || [];
      if (!entries[i].values.every((v,j) => v === null ? got[j] == null || got[j] === '' :
        typeof v === 'number' ? typeof got[j] === 'number' && Math.abs(v - got[j]) < 0.00001 : v === got[j]))
        throw Error('SANYCH_RNP_TRAFFIC_READBACK_MISMATCH');
    });
    return {ok:true, action:action, probe:false, verified:rows.length};
  } finally { lock.releaseLock(); }
}
