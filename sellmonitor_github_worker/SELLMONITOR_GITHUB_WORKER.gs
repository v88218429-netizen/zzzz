// [inner-finance-tick] invoke one store-scoped archive reconciliation after deployment
/**
 * Sellmonitor GitHub Central Worker v1.3.82
 * FBS live-source inspection requested through GitHub.
 * GitHub is source-of-truth/scheduler. This Apps Script project is only
 * the authorized Google adapter. Make is not part of the execution path.
 */
const SMC_GH = Object.freeze({
  VERSION: 'github-worker-1.3.131',
  CONTROL_CENTER_ID: '1sW51KKwQIvB7GZKyUhukqHXAL_CxJZKL-mjKWGbZLE0',
  CLIENTS_SHEET: 'Clients',
  LOG_SHEET: 'Log',
  MAX_CLIENTS_PER_TICK: 1,
  MAX_COMMANDS_PER_CLIENT: 1,
  MAX_RESULT_CHARS: 45000,
  WEBHOOK_SECRET: '__SELLMONITOR_GITHUB_WEBHOOK_SECRET__',
  WEBHOOK_SECRET_SHA256: '__SELLMONITOR_GITHUB_WEBHOOK_SECRET_SHA256__',
  AI_MANAGER_READONLY_SECRET_SHA256: 'eea9a013e18533a76e7ab673facadc1b40adc9272fd6ac0a58d378116156b336'
});

const SMC_INNER_FINANCE = Object.freeze({
  initialDate: '2026-10-07',
  historicalStartDate: '2026-09-01',
  historicalEndDateExclusive: '2026-10-07',
  retryIntervalMs: 60 * 1000,
  schemaVersion: 'inner-finance-month-v1',
  endpoint: 'https://sellmonitor.com/mcp/inner-analytics'
});

const SMC_INNER_FINANCE_STORES = Object.freeze({
  sanych_wb: {spreadsheetId:'1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI',storeId:'sanych_wb',shopKey:'ap',storeName:'Дом Саныча',accountId:17410},
  air_wb: {spreadsheetId:'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',storeId:'air_wb',shopKey:'aa',storeName:'AIR',accountId:9562},
  hozyayushka_wb: {spreadsheetId:'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64',storeId:'hozyayushka_wb',shopKey:'yv',storeName:'Хозяюшка',accountId:27179}
});

const SMC_INNER_FINANCE_HEADERS = [
  'store_id','account_id','mall','period_from','period_to_exclusive','days','nmId','seller_article',
  'orders_qty','orders_revenue_rub','paid_order_qty','net_sales_qty','returns_qty','returns_revenue_rub',
  'revenue_rub','customer_revenue_rub','marketplace_discount_rub','prime_cost_rub','commission_rub',
  'logistic_rub','delivery_logistic_rub','return_logistic_rub','storage_rub','ad_rub','fines_rub',
  'paid_acceptance_rub','deduction_rub','tax_rub','other_expenses_rub','expenses_total_rub','profit_rub',
  'payout_rub','margin','roi','buyout','avg_profit_per_unit_rub','stock_qty_snapshot',
  'stock_prime_cost_snapshot_rub','trust_status','source','loaded_at','product_group','product_subgroup',
  'store_name'
];


function sellmonitorGithubEnsureTrigger_() {
  var fn = 'sellmonitorGithubTick';
  var desiredVersion = 'worker-1m-v2';
  var props = PropertiesService.getScriptProperties();
  var triggers = ScriptApp.getProjectTriggers();
  var found = null;
  var mustRecreate = props.getProperty('SMC_GH_TRIGGER_VERSION') !== desiredVersion;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() !== fn) continue;
    if (mustRecreate || found) ScriptApp.deleteTrigger(triggers[i]);
    else found = triggers[i];
  }
  var created = false;
  if (mustRecreate || !found) {
    ScriptApp.newTrigger(fn).timeBased().everyMinutes(1).create();
    props.setProperty('SMC_GH_TRIGGER_VERSION', desiredVersion);
    created = true;
  }

  var financeHandlers = [
    'sellmonitorGithubInnerFinanceTickSanych',
    'sellmonitorGithubInnerFinanceTickAir',
    'sellmonitorGithubInnerFinanceTickHozyayushka'
  ];
  var financeVersion = 'inner-finance-per-store-1m-v2';
  var financeTriggers = ScriptApp.getProjectTriggers();
  var financeKeep = Object.create(null), financeMustRecreate = props.getProperty('SMC_INNER_FINANCE_TRIGGER_VERSION') !== financeVersion;
  financeHandlers.forEach(function(handler) { financeKeep[handler] = false; });
  for (var j = 0; j < financeTriggers.length; j++) {
    var handler = String(financeTriggers[j].getHandlerFunction() || '');
    if (handler !== 'sellmonitorGithubInnerFinanceTick' && financeHandlers.indexOf(handler) < 0) continue;
    if (financeMustRecreate || handler === 'sellmonitorGithubInnerFinanceTick' || financeKeep[handler]) {
      ScriptApp.deleteTrigger(financeTriggers[j]);
    } else {
      financeKeep[handler] = true;
    }
  }
  var financeCreated = 0;
  financeHandlers.forEach(function(handler) {
    if (financeMustRecreate || !financeKeep[handler]) {
      ScriptApp.newTrigger(handler).timeBased().everyMinutes(1).create();
      financeCreated++;
    }
  });
  props.setProperty('SMC_INNER_FINANCE_TRIGGER_VERSION', financeVersion);
  return {
    ok:true,created:created,intervalMinutes:1,
    innerFinanceCreated:financeCreated,innerFinanceTriggerCount:financeHandlers.length,innerFinanceIntervalMinutes:1
  };
}

function sellmonitorGithubBootstrap() {
  var trigger = sellmonitorGithubEnsureTrigger_();
  var platform = sellmonitorGithubPlatformReady();
  var tick = sellmonitorGithubTick();
  return {
    ok: Boolean(tick && tick.ok),
    version: SMC_GH.VERSION,
    trigger: trigger,
    platform: platform,
    tick: tick
  };
}

function sellmonitorGithubFbsSupplyStageSnapshot_() {
  var props = PropertiesService.getScriptProperties();
  function parse_(key) {
    try { return JSON.parse(props.getProperty(key) || 'null'); } catch (ignored) { return null; }
  }
  var lease = parse_('WB_FBS_DIRECT_ALL_STORES_LEASE');
  var progress = parse_('WB_FBS_DIRECT_BACKFILL_PROGRESS');
  var stage = parse_('WB_FBS_DIRECT_STAGE');
  var now = Date.now();
  return {
    leaseActive: Boolean(lease && Number(lease.expiresAt) > now),
    leaseRemainingMs: lease && Number(lease.expiresAt) > now ? Number(lease.expiresAt) - now : 0,
    currentClient: String((stage && stage.client) || (progress && progress.client) || ''),
    backfillRowsRemaining: progress && Number(progress.nextEndRow) > 1 ? Number(progress.nextEndRow) - 1 : 0,
    stage: stage ? String(stage.stage || '') : '',
    stageAt: stage ? String(stage.at || '') : '',
    detail: stage ? String(stage.detail || '').slice(0, 240) : ''
  };
}

function sellmonitorGithubHealth() {
  var triggerState = sellmonitorGithubEnsureTrigger_();
  var triggers = ScriptApp.getProjectTriggers();
  var projectTriggerHandlers = triggers.map(function(t) { return String(t.getHandlerFunction() || ''); }).filter(Boolean).sort();
  var triggerCount = triggers.filter(function(t) {
    return t.getHandlerFunction() === 'sellmonitorGithubTick';
  }).length;
  var innerFinanceHandlers = ['sellmonitorGithubInnerFinanceTickSanych','sellmonitorGithubInnerFinanceTickAir','sellmonitorGithubInnerFinanceTickHozyayushka'];
  var innerFinanceTriggerCount = triggers.filter(function(t) {
    return innerFinanceHandlers.indexOf(String(t.getHandlerFunction() || '')) >= 0;
  }).length;
  var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
  var clients = cc.getSheetByName(SMC_GH.CLIENTS_SHEET);
  if (!clients) throw new Error('CONTROL_CENTER Clients sheet missing');

  var summaries = [];
  if (clients.getLastRow() >= 2) {
    var width = Math.max(20, clients.getLastColumn());
    var head = clients.getRange(1, 1, 1, width).getDisplayValues()[0];
    var map = {};
    head.forEach(function(x, i) { if (x) map[String(x).trim()] = i; });
    var vals = clients.getRange(2, 1, clients.getLastRow() - 1, width).getDisplayValues();

    function field_(r, key) {
      return map[key] == null ? '' : String(r[map[key]] || '').trim();
    }

    vals.forEach(function(r) {
      var enabled = field_(r, 'enabled').toUpperCase();
      var spreadsheetId = field_(r, 'spreadsheet_id');
      var storeId = field_(r, 'store_id');
      var name = field_(r, 'client_name');
      var status = field_(r, 'status');
      if (['TRUE','1','ДА'].indexOf(enabled) < 0 || !spreadsheetId) return;
      if (storeId === 'new_store_template' || /MASTER TEMPLATE/i.test(name) || status === 'template_only') return;

      var item = {
        client_name: name,
        store_id: storeId,
        state: field_(r, 'state'),
        status: status,
        qc_status: field_(r, 'qc_status'),
        last_seen: field_(r, 'last_seen'),
        last_sync: field_(r, 'last_sync'),
        worker_version: field_(r, 'worker_version'),
        auth: {inner_access:false, refresh_token:false, legacy_alias:false},
        positions_rows: 0,
        search_rows: 0,
        stocks_rows: 0,
        queue: {PENDING:0, NEW:0, SCHEDULED:0, RUNNING:0, DONE:0, ERROR:0, CANCELLED_STALE_WORKER:0}
      };
      try {
        var cp = sellmonitorClientProperties_(spreadsheetId);
        item.auth = {
          inner_access: Boolean(cp.getProperty('SM_INNER_MCP_ACCESS_TOKEN')),
          refresh_token: Boolean(cp.getProperty('SM_INNER_MCP_REFRESH_TOKEN')),
          legacy_alias: Boolean(cp.getProperty('SM_MCP_ACCESS_TOKEN'))
        };
        var ss = SpreadsheetApp.openById(spreadsheetId);
        var pos = ss.getSheetByName('07_Контроль_позиций');
        var search = ss.getSheetByName('07_Поиск');
        var stocks = ss.getSheetByName('06_Остатки');
        var q = ss.getSheetByName('97_Управление');
        item.positions_rows = pos ? pos.getLastRow() : 0;
        item.search_rows = search ? search.getLastRow() : 0;
        item.stocks_rows = stocks ? stocks.getLastRow() : 0;
        if (q) {
          var to = Math.min(2023, q.getMaxRows());
          if (to >= 1200) {
            q.getRange(1200, 5, to - 1199, 1).getDisplayValues().forEach(function(x) {
              var st = String((x || [])[0] || '').trim();
              if (Object.prototype.hasOwnProperty.call(item.queue, st)) item.queue[st]++;
            });
          }
        }
      } catch (e) {
        item.diagnostic_error = String(e && e.message ? e.message : e).slice(0, 300);
      }
      summaries.push(item);
    });
  }

  return {
    ok: true,
    version: SMC_GH.VERSION,
    controlCenterId: cc.getId(),
    controlCenterName: cc.getName(),
    clientsRows: Math.max(0, clients.getLastRow() - 1),
    clients: summaries,
    runtime: 'GITHUB_ACTIONS',
    trigger: triggerState,
    trigger_count: triggerCount,
    inner_finance_trigger_count:innerFinanceTriggerCount,
    project_trigger_handlers:projectTriggerHandlers,
    fbs_ingest_stages: sellmonitorGithubFbsStageSnapshot_(),
    fbs_supply_stage: sellmonitorGithubFbsSupplyStageSnapshot_(),
    trigger_ok: triggerCount === 1 && innerFinanceTriggerCount === innerFinanceHandlers.length && innerFinanceHandlers.every(function(handler) { return projectTriggerHandlers.indexOf(handler) >= 0; })
  };
}

function sellmonitorGithubTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return {ok: true, skipped: true, reason: 'worker_lock_busy'};
  try {
    var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
    var sh = cc.getSheetByName(SMC_GH.CLIENTS_SHEET);
    if (!sh) throw new Error('CONTROL_CENTER Clients sheet missing');
    var lr = sh.getLastRow();
    if (lr < 2) return {ok: true, processedClients: 0, processedCommands: 0};

    var width = Math.max(20, sh.getLastColumn());
    var head = sh.getRange(1, 1, 1, width).getDisplayValues()[0];
    var map = {};
    head.forEach(function(x, i) { if (x) map[String(x).trim()] = i; });

    ['spreadsheet_id','enabled','client_name','store_id','state','status'].forEach(function(k) {
      if (map[k] == null) throw new Error('CONTROL_CENTER missing column: ' + k);
    });

    var rawRows = sh.getRange(2, 1, lr - 1, width).getValues();
    var clients = [];
    for (var i = 0; i < rawRows.length; i++) {
      var r = rawRows[i];
      var enabled = r[map.enabled] === true || String(r[map.enabled]).toUpperCase() === 'TRUE';
      var spreadsheetId = String(r[map.spreadsheet_id] || '').trim();
      var storeId = String(r[map.store_id] || '').trim();
      var name = String(r[map.client_name] || '').trim();
      var status = String(r[map.status] || '').trim();
      if (!enabled || !spreadsheetId) continue;
      if (storeId === 'new_store_template' || /MASTER TEMPLATE/i.test(name) || status === 'template_only') continue;
      clients.push({values:r,row:i + 2,spreadsheetId:spreadsheetId,storeId:storeId,name:name,status:status});
    }

    var processedClients = 0, processedCommands = 0, errors = [];
    var props = PropertiesService.getScriptProperties();
    var start = Number(props.getProperty('SMC_GH_CLIENT_CURSOR') || 0);
    if (!isFinite(start) || start < 0) start = 0;
    if (clients.length) {
      start = Math.floor(start) % clients.length;
      // Advance before running any remote command. If this execution hits the
      // Apps Script wall-clock limit, the next minute starts from another client.
      props.setProperty('SMC_GH_CLIENT_CURSOR', String((start + 1) % clients.length));
    }

    for (var step = 0; step < clients.length && processedClients < SMC_GH.MAX_CLIENTS_PER_TICK; step++) {
      var item = clients[(start + step) % clients.length];
      var r = item.values, row = item.row;
      var external = sellmonitorGithubExternalDataPlaneInfo_(item.storeId);
      if (external) {
        // Keep paused clients visible without spending a productive worker slot.
        sellmonitorGithubSetControl_(sh, row, map, {
          last_seen:new Date(),
          worker_version:SMC_GH.VERSION,
          status:external.status,
          state:external.state,
          error:external.error,
          qc_status:external.qcStatus
        });
        continue;
      }
      try {
        var result = sellmonitorGithubProcessClient_(item.spreadsheetId);
        processedClients++;
        processedCommands += Number(result.processedCommands || 0);
        sellmonitorGithubSetControl_(sh, row, map, {
          last_seen: new Date(),
          worker_version: SMC_GH.VERSION,
          error: '',
          status: result.ready ? 'READY' : (result.processedCommands ? 'worker_ok' : 'idle'),
          state: result.ready ? 'READY' : 'ACTIVE',
          qc_status: result.ready ? 'PASS' : (map.qc_status != null ? r[map.qc_status] : '')
        });
      } catch (e) {
        processedClients++;
        errors.push({spreadsheetId: item.spreadsheetId, error: String(e.message || e)});
        sellmonitorGithubSetControl_(sh, row, map, {
          last_seen: new Date(),
          worker_version: SMC_GH.VERSION,
          status: 'ERROR',
          state: 'ERROR',
          error: String(e.message || e).slice(0, 1500)
        });
        sellmonitorGithubLog_(cc, item.spreadsheetId, 'GITHUB_WORKER', 'ERROR', String(e.message || e), {});
      }
    }

    SpreadsheetApp.flush();
    return {
      ok: errors.length === 0,
      version: SMC_GH.VERSION,
      startClient: clients.length ? clients[start].storeId : '',
      processedClients: processedClients,
      processedCommands: processedCommands,
      errors: errors
    };
  } finally {
    lock.releaseLock();
  }
}

function sellmonitorGithubInnerFinanceTickSanych() { return sellmonitorGithubInnerFinanceTick('sanych_wb'); }
function sellmonitorGithubInnerFinanceTickAir() { return sellmonitorGithubInnerFinanceTick('air_wb'); }
function sellmonitorGithubInnerFinanceTickHozyayushka() { return sellmonitorGithubInnerFinanceTick('hozyayushka_wb'); }

function sellmonitorGithubInnerFinanceTick(requestedStoreId) {
  // Each cabinet has its own minute trigger and lease; slow Sellmonitor calls do not serialize the others.
  var financeLock = LockService.getUserLock();
  if (!financeLock.tryLock(30000)) return {ok:true,skipped:true,reason:'shared_gateway_lock_busy'};
  var financeLeaseToken='', financeLeaseKey='', financeLeaseUntilKey='';
  var financeLockHeld=true, leaseProps=PropertiesService.getScriptProperties();
  var cc=null,cfg=null,storeId='';
  try {
    var now=Date.now();
    // A previous global-lease worker may still be finishing during rollout.
    var legacyUntil=Number(leaseProps.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS')||0);
    if (!requestedStoreId && legacyUntil>now) return {ok:true,skipped:true,reason:'legacy_inner_finance_lease_busy'};
    var storeIds=Object.keys(SMC_INNER_FINANCE_STORES);
    if (!storeIds.length) return {ok:true,processed:false,reason:'no_inner_finance_stores'};
    if (requestedStoreId && storeIds.indexOf(String(requestedStoreId)) < 0) throw new Error('INNER_FINANCE_UNKNOWN_STORE:' + requestedStoreId);
    var props=leaseProps;
    var cursor=Number(props.getProperty('SMC_INNER_FINANCE_STORE_CURSOR')||0);
    if (!isFinite(cursor)||cursor<0) cursor=0;
    cursor=Math.floor(cursor)%storeIds.length;
    var candidates=requestedStoreId?[String(requestedStoreId)]:storeIds;
    for (var offset=0;offset<candidates.length;offset++) {
      var candidate=requestedStoreId?candidates[offset]:storeIds[(cursor+offset)%storeIds.length];
      var candidateUntilKey='SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_'+candidate;
      var candidateUntil=Number(props.getProperty(candidateUntilKey)||0);
      if (candidateUntil>now) continue;
      storeId=candidate;
      cfg=SMC_INNER_FINANCE_STORES[storeId];
      financeLeaseKey='SMC_INNER_FINANCE_ACTIVE_TOKEN_'+storeId;
      financeLeaseUntilKey=candidateUntilKey;
      if (!requestedStoreId) props.setProperties({
        SMC_INNER_FINANCE_STORE_CURSOR:String((cursor+offset+1)%storeIds.length)
      },false);
      financeLeaseToken=Utilities.getUuid();
      props.setProperties({
        [financeLeaseUntilKey]:String(now+8*60*1000),
        [financeLeaseKey]:financeLeaseToken
      },false);
      break;
    }
    if (!storeId) {
      var busyStoreId=requestedStoreId?String(requestedStoreId):'';
      var busyUntil=busyStoreId?Number(leaseProps.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_'+busyStoreId)||0):0;
      return {
        ok:true,skipped:true,
        reason:busyStoreId?'inner_finance_lease_busy':'all_inner_finance_store_leases_busy',
        store_id:busyStoreId,
        lease_until_ms:busyUntil,
        lease_remaining_ms:Math.max(0,busyUntil-Date.now())
      };
    }
    financeLock.releaseLock();
    financeLockHeld=false;

    cc=SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
    var sync=sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc)||{};
    if (sync.attempted) {
      var syncStatus=sync.ok===false?'ERROR':sync.deferred?'WAITING_SOURCE':sync.partial?'PARTIAL':'DONE';
      var syncMessage=sync.deferred
        ? String(sync.reason||'awaiting_monday_report')+'; next_retry_at='+String(sync.next_retry_at||'')
        : sync.ok===false?sync.error:sync.partial?String(sync.date)+'; report_due='+String(sync.source_report_due_at||''):sync.date;
      sellmonitorGithubLog_(cc,cfg.spreadsheetId,'INNER_FINANCE_MONTHLY_PARTITION',syncStatus,syncMessage,sync);
    }
    SpreadsheetApp.flush();
    return Object.assign({ok:sync.ok!==false,version:SMC_GH.VERSION,store_id:storeId},sync);
  } catch(e) {
    var message=String(e&&e.message?e.message:e).slice(0,1500);
    if(cc&&cfg)sellmonitorGithubLog_(cc,cfg.spreadsheetId,'INNER_FINANCE_MONTHLY_PARTITION','ERROR',message,{});
    var schemaDiagnostic=String(PropertiesService.getScriptProperties().getProperty('SMC_INNER_MCP_TOOL_SCHEMA_V5')||PropertiesService.getScriptProperties().getProperty('SMC_INNER_MCP_TOOL_SCHEMA_V4')||'');
    return {ok:false,version:SMC_GH.VERSION,store_id:cfg?cfg.storeId:'',error:message,schema_diagnostic:schemaDiagnostic.slice(0,1100)};
  } finally {
    if(financeLockHeld)financeLock.releaseLock();
    if(financeLeaseToken&&financeLeaseKey&&financeLeaseUntilKey){
      var releaseProps=PropertiesService.getScriptProperties();
      if(String(releaseProps.getProperty(financeLeaseKey)||'')===financeLeaseToken){
        releaseProps.deleteProperty(financeLeaseUntilKey);
        releaseProps.deleteProperty(financeLeaseKey);
      }
    }
  }
}
function sellmonitorGithubQueueSlot_(ss, q) {
  var from = 1200, to = Math.min(2023, q.getMaxRows());
  if (to < from) return 0;
  var vals = q.getRange(from, 1, to - from + 1, 8).getValues();
  var reusable = null;

  function ts_(v) {
    if (v instanceof Date && !isNaN(v)) return v.getTime();
    var d = new Date(v || 0);
    return d instanceof Date && !isNaN(d) ? d.getTime() : 0;
  }

  for (var i = 0; i < vals.length; i++) {
    var id = String(vals[i][0] || '').trim();
    var st = String(vals[i][4] || '').trim();
    if (!id && !st) return from + i;
    if (!/^(DONE|ERROR|CANCELLED)/.test(st)) continue;
    var t = ts_(vals[i][6]) || ts_(vals[i][5]) || ts_(vals[i][1]);
    if (!reusable || t < reusable.t) reusable = {row:from+i, t:t, values:vals[i]};
  }
  if (!reusable) return 0;

  var archive = ss.getSheetByName('97_Архив_очереди');
  if (archive) {
    var ar = archive.getLastRow() + 1;
    if (archive.getMaxColumns() < 10) archive.insertColumnsAfter(archive.getMaxColumns(), 10 - archive.getMaxColumns());
    if (ar > archive.getMaxRows()) archive.insertRowsAfter(archive.getMaxRows(), Math.max(100, ar - archive.getMaxRows()));
    // Canonical archive layout: archived_at, source_row, then original queue A:H.
    // D-1 gates read id/status/result from C/G/J; raw A:H archival makes
    // completed source jobs invisible and causes false "PROD not registered".
    archive.getRange(ar, 1, 1, 10).setValues([[new Date(), reusable.row].concat(reusable.values)]);
  }
  q.getRange(reusable.row, 1, 1, 8).clearContent();
  SpreadsheetApp.flush();
  return reusable.row;
}

/* SELLMONITOR_CATALOG_REPAIR_LIVE_ACCEPTANCE_V1 */
function sellmonitorGithubRefreshInnerCatalog_(ss, storeId) {
  var fin = ss.getSheetByName('84_Финансы_периоды');
  var raw = ss.getSheetByName('90_RAW_finance');
  var prod = ss.getSheetByName('04_Товары');
  if (!fin || !raw || !prod) throw new Error('Inner catalog: required sheets missing');

  // Каталог строится из всех доступных фактов: финансов, дневного свода,
  // текущей выгрузки карточек и уже заведённых SKU. Финансы не являются
  // условием существования товара.
  var universe = {}, latest = {}, rawLatest = {}, chunk = 2500;
  function addSku(nm, seller) {
    nm = String(nm || '').trim();
    if (!/^\d+$/.test(nm)) return;
    var u = universe[nm] || (universe[nm] = {nm:nm, seller:''});
    if (seller && !u.seller) u.seller = String(seller);
  }

  var lr = fin.getLastRow();
  for (var st = 2; st <= lr; st += chunk) {
    var n = Math.min(chunk, lr - st + 1);
    var a = fin.getRange(st,1,n,8).getValues();
    var trust = fin.getRange(st,39,n,1).getDisplayValues();
    for (var i=0; i<n; i++) {
      if (String(a[i][0] || '') !== String(storeId)) continue;
      if (String(trust[i][0] || '') !== 'FACTUAL_INNER_ANALYTICS') continue;
      addSku(a[i][6], a[i][7]);
    }
  }

  var centralCfg = SMC_WB_INNER_SUMMARY_V1.stores[String(storeId || '')];
  if (centralCfg && centralCfg.id) {
    try {
      var central = SpreadsheetApp.openById(centralCfg.id);
      var day = central.getSheetByName(SMC_WB_INNER_SUMMARY_V1.tabs.day);
      if (day && day.getLastRow() > 1) {
        var headers = day.getRange(1,1,1,day.getLastColumn()).getDisplayValues()[0];
        var nmIx = headers.indexOf('nmId'), sellerIx = headers.indexOf('seller_article');
        if (sellerIx < 0) sellerIx = headers.indexOf('Артикул продавца');
        if (sellerIx < 0 && headers.length > 7) sellerIx = 7; // fixed central schema: H = seller article
        if (nmIx >= 0) {
          for (var ds=2; ds<=day.getLastRow(); ds+=chunk) {
            var dn=Math.min(chunk,day.getLastRow()-ds+1);
            day.getRange(ds,1,dn,day.getLastColumn()).getValues().forEach(function(r) {
              addSku(r[nmIx], sellerIx>=0 ? r[sellerIx] : '');
            });
          }
        }
      }
    } catch (centralError) {
      // Central archive may be temporarily unavailable; finance/raw/existing
      // sources remain usable. Do not mask failures from the required workbook.
      console.warn('Inner catalog central universe unavailable: ' + String(centralError).slice(0,180));
    }
  }

  var old = {};
  if (prod.getLastRow() > 1) {
    prod.getRange(2,2,prod.getLastRow()-1,26).getValues().forEach(function(r) {
      var nm=String(r[0] || '').trim();
      if (nm) { old[nm]={title:String(r[1] || ''),ops:r.slice(20,26),seller:String(r[19] || '')}; addSku(nm,r[19]); }
    });
  }

  // Product-list rows are themselves a factual source of SKU identity. Scan a
  // bounded recent window but collect all stores' IDs matching this store.
  var rr=raw.getLastRow(), scanned=0, maxScan=20000, batch=500;
  while (rr>1 && scanned<maxScan) {
    var count=Math.min(batch,rr-1,maxScan-scanned), rawStart=rr-count+1;
    var vals=raw.getRange(rawStart,1,count,11).getValues();
    for (var j=count-1;j>=0;j--) {
      var r=vals[j];
      if (String(r[0] || '')!=='inner_product_list'
          || String(r[4] || '')!=='FACTUAL_INNER_ANALYTICS'
          || String(r[5] || '').indexOf('|' + storeId + '|')<0) continue;
      var nm=String(r[7] || '').trim();
      if (!/^\d+$/.test(nm)) continue;
      addSku(nm,r[8]);
      if (rawLatest[nm]) continue;
      var obj={};
      try { obj=JSON.parse(String(r[10] || '{}')); } catch(e) {}
      rawLatest[nm]={o:obj,sync:r[2],seller:String(r[8] || '')};
    }
    scanned+=count; rr=rawStart-1;
  }
  Object.keys(rawLatest).forEach(function(nm){latest[nm]=rawLatest[nm];});

  var ids=Object.keys(universe).sort(function(a,b){return Number(a)-Number(b);});
  if (!ids.length) throw new Error('Inner catalog: verified SKU universe empty ' + storeId);

  var items=ids.map(function(nm) {
    var l=latest[nm] || {o:{},seller:''}, o=l.o || {}, u=universe[nm];
    var stock=o.stock && o.stock.count!=null ? Number(o.stock.count) : '';
    var title=String(o.name || u.seller || (old[nm] && old[nm].title) || ('SKU ' + nm));
    var seller=String(o.supplierArticle || l.seller || u.seller || (old[nm] && old[nm].seller) || '');
    var category=String(o.subjectName || o.categoryName || '');
    var status=latest[nm]
      ? (stock!=='' && stock<=0 ? 'Нет остатка' : (stock==='' ? 'Нет текущего остатка' : 'В продаже'))
      : 'Нет свежих данных';
    var buy=o.commonOrdersStat && o.commonOrdersStat.soldOrdersPercent!=null
      ? Number(o.commonOrdersStat.soldOrdersPercent)/100 : '';
    return {
      nm:nm,title:title,brand:String(o.brand || ''),category:category,
      rating:o.rating==null?'':Number(o.rating),
      reviews:o.reviewsCount==null?'':Number(o.reviewsCount),
      buy:buy,stock:stock,status:status,
      url:String(o.url || ('https://www.wildberries.ru/catalog/' + nm + '/detail.aspx')),
      sync:l.sync || '',seller:seller,
      ops:(old[nm] && old[nm].ops) || ['','','','','','']
    };
  });
  items.sort(function(a,b) {
    var aa=Number(a.stock),bb=Number(b.stock);
    if (!isFinite(aa)) aa=-1;
    if (!isFinite(bb)) bb=-1;
    return bb-aa || String(a.title).localeCompare(String(b.title));
  });

  var rows=items.map(function(x,i) {
    return [i+1,x.nm,x.title,x.brand,x.category,'','','','','','',x.rating,x.reviews,x.reviews,x.buy,x.stock,'',x.status,x.url,x.sync,x.seller].concat(x.ops);
  });
  if (rows.length+1>prod.getMaxRows()) prod.insertRowsAfter(prod.getMaxRows(),rows.length+1-prod.getMaxRows());
  prod.getRange(2,1,Math.max(1,prod.getMaxRows()-1),27).clearContent();
  if (rows.length) prod.getRange(2,1,rows.length,27).setValues(rows);
  if (rows.length) prod.getRange(2,15,rows.length,1).setNumberFormat('0.0%');
  prod.setFrozenRows(1);
  SpreadsheetApp.flush();

  var readback=rows.length ? prod.getRange(2,1,rows.length,27).getValues() : [];
  var written={}, duplicates=[];
  readback.forEach(function(r){var nm=String(r[1] || '').trim();if(written[nm])duplicates.push(nm);written[nm]=1;});
  var missing=ids.filter(function(nm){return !written[nm];});
  var unexpected=Object.keys(written).filter(function(nm){return !universe[nm];});
  if (missing.length || unexpected.length || duplicates.length || readback.length!==ids.length) {
    throw new Error('Inner catalog readback mismatch: expected='+ids.length+',read='+readback.length+
      ',missing='+missing.slice(0,20).join(',')+',unexpected='+unexpected.slice(0,20).join(',')+
      ',duplicates='+duplicates.slice(0,20).join(','));
  }
  var metadataCount=Object.keys(latest).length;
  var stocks=sellmonitorGithubSyncStocksFromInner_(ss);
  return {
    ok:true,skuComplete:true,storeId:storeId,skuCount:rows.length,
    rawMetadataFound:metadataCount,missingMetadataCount:rows.length-metadataCount,
    scannedRawRows:scanned,stocks:stocks,
    source:'Sellmonitor finance + central daily facts + RAW product list + existing SKU catalog; readback verified'
  };
}
function sellmonitorGithubSyncStocksFromInner_(ss) {
  var prod = ss.getSheetByName('04_Товары');
  var stocks = ss.getSheetByName('06_Остатки');
  if (!prod || !stocks) return {ok:false, reason:'04/06 sheets missing'};
  var lr = prod.getLastRow();
  var headers = [
    'Артикул WB',
    'Название товара',
    'Бренд',
    'Остаток, шт · SELLMONITOR INNER SNAPSHOT',
    'Остаток Sellmonitor · SNAPSHOT (raw)',
    'Статус карточки · SNAPSHOT',
    'Фулфилмент · SNAPSHOT',
    'Продажи rolling 30д · НЕТ CURRENT INNER ФАКТА',
    'Средние продажи/день · НЕТ CURRENT INNER ФАКТА',
    'Запас, дней · НЕТ CURRENT INNER ФАКТА',
    'Сигнал запаса · CURRENT SNAPSHOT'
  ];
  stocks.getRange(1,1,1,headers.length).setValues([headers]);
  stocks.getRange(2,1,Math.max(1,stocks.getMaxRows()-1),headers.length).clearContent();
  if (lr <= 1) {
    SpreadsheetApp.flush();
    return {ok:true, rows:0, source:'04_Товары · Sellmonitor Inner'};
  }
  var src = prod.getRange(2,1,lr-1,21).getValues();
  var rows = [];
  src.forEach(function(r) {
    var nm = String(r[1] || '').trim();
    if (!/^\d+$/.test(nm)) return;
    var stock = r[15];
    var status = String(r[17] || '').trim();
    var signal = '';
    if (stock !== '' && stock != null && isFinite(Number(stock))) {
      signal = Number(stock) <= 0 ? '🔴 НЕТ ОСТАТКА' : '🟢 ЕСТЬ ОСТАТОК · current snapshot';
    } else {
      signal = '⚪ НЕТ CURRENT STOCK ФАКТА';
    }
    rows.push([
      nm,
      r[2] || '',
      r[3] || '',
      stock,
      stock === '' || stock == null ? '' : String(stock),
      status,
      '',
      '',
      '',
      '',
      signal
    ]);
  });
  if (rows.length) {
    if (rows.length + 1 > stocks.getMaxRows()) stocks.insertRowsAfter(stocks.getMaxRows(), rows.length + 1 - stocks.getMaxRows());
    stocks.getRange(2,1,rows.length,headers.length).setValues(rows);
  }
  stocks.setFrozenRows(1);
  SpreadsheetApp.flush();
  return {ok:true, rows:rows.length, source:'04_Товары · Sellmonitor Inner current snapshot'};
}

function sellmonitorGithubMaintainSearchLane_(ss, q) {
  var from = 1780, to = Math.min(1840, q.getMaxRows());
  if (to < from) return {ok:false, reason:'search lane missing'};
  var vals = q.getRange(from,1,to-from+1,8).getValues();
  var blanks = 0, terminals = [];
  vals.forEach(function(r,i) {
    var id = String(r[0] || '').trim(), st = String(r[4] || '').trim();
    if (!id && !st) blanks++;
    else if (/^(DONE|ERROR|CANCELLED)/.test(st)) terminals.push({row:from+i, values:r});
  });
  if (blanks >= 5) return {ok:true, blanks:blanks, recycled:0};
  var archive = ss.getSheetByName('97_Архив_очереди');
  var recycled = 0;
  for (var i = 0; i < terminals.length && blanks < 10; i++) {
    if (archive) {
      var ar = archive.getLastRow()+1;
      if (archive.getMaxColumns() < 10) archive.insertColumnsAfter(archive.getMaxColumns(), 10 - archive.getMaxColumns());
      if (ar > archive.getMaxRows()) archive.insertRowsAfter(archive.getMaxRows(),100);
      archive.getRange(ar,1,1,10).setValues([[new Date(), terminals[i].row].concat(terminals[i].values)]);
    }
    q.getRange(terminals[i].row,1,1,8).clearContent();
    recycled++; blanks++;
  }
  if (recycled) SpreadsheetApp.flush();
  return {ok:true, blanks:blanks, recycled:recycled};
}

function sellmonitorGithubRefreshWbSearch_(ss, payload) {
  payload=payload||{};
  var auth=sellmonitorGithubResolveWbAuth_(ss), token=auth.token, tz=ss.getSpreadsheetTimeZone();
  var prod=ss.getSheetByName('04_Товары'),out=ss.getSheetByName('07_Поиск');
  if(!prod||!out)throw new Error('WB search: 04_Товары/07_Поиск missing');

  var catalog={},activeIds=[],allIds=[];
  if(prod.getLastRow()>1){
    prod.getRange(2,1,prod.getLastRow()-1,21).getValues().forEach(function(r){
      var nm=String(r[1]||'').trim();if(!/^\d+$/.test(nm))return;
      var status=String(r[17]||'').trim().toLowerCase();
      catalog[nm]={title:String(r[2]||r[20]||''),brand:String(r[3]||''),sellerArticle:String(r[20]||''),status:status};
      allIds.push(Number(nm));if(status!=='архив')activeIds.push(Number(nm));
    });
  }
  var ids=activeIds.length?activeIds:allIds;
  if(!ids.length)throw new Error('WB search: no numeric nmIds in current catalog');

  var now=new Date(),endDate=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1,12),startDate=new Date(endDate);startDate.setDate(startDate.getDate()-6);
  var pastEnd=new Date(startDate);pastEnd.setDate(pastEnd.getDate()-1);var pastStart=new Date(pastEnd);pastStart.setDate(pastStart.getDate()-6);
  var from=String(payload.from||Utilities.formatDate(startDate,tz,'yyyy-MM-dd')),to=String(payload.to||Utilities.formatDate(endDate,tz,'yyyy-MM-dd')),
      pastFrom=String(payload.pastFrom||Utilities.formatDate(pastStart,tz,'yyyy-MM-dd')),pastTo=String(payload.pastTo||Utilities.formatDate(pastEnd,tz,'yyyy-MM-dd'));

  var rows=[],seen={},calls=0,officialError='';
  try {
    for(var off=0;off<ids.length;off+=50){
      var batch=ids.slice(off,off+50),body={currentPeriod:{start:from,end:to},pastPeriod:{start:pastFrom,end:pastTo},nmIds:batch,topOrderBy:'openCard',includeSubstitutedSKUs:true,includeSearchTexts:true,orderBy:{field:'avgPosition',mode:'asc'},limit:30};
      var res=sellmonitorGithubWbJson_('https://seller-analytics-api.wildberries.ru/api/v2/search-report/product/search-texts','post',token,body);calls++;
      var items=res&&res.data&&Array.isArray(res.data.items)?res.data.items:[];
      items.forEach(function(x){
        var nm=String(x.nmId||'').trim(),q=String(x.text||'').trim();if(!/^\d+$/.test(nm)||!q)return;
        var pos=x.avgPosition&&x.avgPosition.current!=null?Number(x.avgPosition.current):'',freq=x.frequency&&x.frequency.current!=null?Number(x.frequency.current):'';
        if(pos!==''&&!isFinite(pos))pos='';if(freq!==''&&!isFinite(freq))freq='';
        var key=nm+'|'+q.toLowerCase(),old=seen[key];if(old&&Number(old[4]||0)>=Number(freq||0))return;
        var zone=pos===''?'Н/Д':pos<=3?'ТОП-3':pos<=10?'ТОП-10':pos<=30?'11–30':pos<=100?'31–100':'>100',
            pri=pos!==''&&pos<=10?'УДЕРЖИВАТЬ':Number(freq||0)>=1000?'ВЫСОКИЙ · частотный запрос вне ТОП-10':Number(freq||0)>=300?'СРЕДНИЙ · есть потенциал роста':'НИЗКИЙ',cc=catalog[nm]||{};
        seen[key]=[nm,String(x.name||cc.title||''),q,pos,freq,'','',to,now,'','',zone,pri];
      });
      if(off+50<ids.length)Utilities.sleep(1200);
    }
  } catch(e) {
    officialError=String(e&&e.message||e);
    if(!/Jam subscription|Authorization error|HTTP 403/.test(officialError))throw e;
  }

  var trust='FACTUAL_WB_ANALYTICS',source='WB Analytics /api/v2/search-report/product/search-texts';
  if(officialError){
    trust='FACTUAL_PUBLIC_SERP';source='WB public SERP';
    function normalizeQuery(s){s=String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^0-9a-zа-я]+/g,' ');s=s.replace(/\b\d+(?:[.,]\d+)?\s*(?:шт|штук|кг|г|л|мл|м|см|мм)\b/g,' ').replace(/\b(?:набор|комплект|упаковка|уп)\b/g,' ');return s.split(/\s+/).filter(function(x){return x.length>1&&['для','из','на','по','с'].indexOf(x)<0;}).slice(0,7).join(' ').trim();}
    function products_(o){if(!o||typeof o!=='object')return[];var a=[o.products,o.data&&o.data.products,o.data&&o.data.items,o.result&&o.result.products,o.result&&o.result.items];for(var i=0;i<a.length;i++)if(Array.isArray(a[i]))return a[i];return[];}
    function pid_(o){var n=Number(o&&(o.id||o.nmId||o.nmID));return isFinite(n)&&n>0?n:0;}
    function publicGet_(query,page){
      var bases=['https://search.wb.ru/exactmatch/ru/common/v4/search','https://search.wb.ru/exactmatch/ru/common/v5/search','https://www.wildberries.ru/__internal/search/exactmatch/ru/common/v18/search'],last='';
      var qs='?appType=1&curr=rub&dest=-1257786&query='+encodeURIComponent(query)+'&resultset=catalog&limit=100&page='+page+'&sort=popular&spp=30&suppressSpellcheck=false';
      for(var bi=0;bi<bases.length;bi++){for(var at=0;at<3;at++){try{var rr=UrlFetchApp.fetch(bases[bi]+qs,{method:'get',muteHttpExceptions:true,followRedirects:true,headers:{Accept:'application/json,text/plain,*/*','User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/129 Safari/537.36',Referer:'https://www.wildberries.ru/'}}),code=rr.getResponseCode(),txt=rr.getContentText();if(code===200){try{return JSON.parse(txt||'{}');}catch(j){last='non-json';break;}}last='HTTP '+code;if((code===429||code>=500)&&at<2){Utilities.sleep(800*Math.pow(2,at));continue;}break;}catch(ex){last=String(ex&&ex.message||ex);if(at<2){Utilities.sleep(800*Math.pow(2,at));continue;}}}}throw new Error('PUBLIC_SERP_BLOCKED '+last);
    }
    var limit=Math.min(ids.length,Math.max(10,Math.min(60,Number(payload.publicMaxSku||60)||60))),publicIds=ids.slice(0,limit),queries={};
    publicIds.forEach(function(n){var q=normalizeQuery((catalog[String(n)]||{}).title||'');if(q)(queries[q]||(queries[q]=[])).push(n);});
    var qkeys=Object.keys(queries),publicCalls=0;
    for(var qi=0;qi<qkeys.length;qi++){var q=qkeys[qi],targets=queries[q],found={};for(var page=1;page<=2;page++){var obj=publicGet_(q,page),ps=products_(obj);publicCalls++;if(!ps.length)break;for(var pi=0;pi<ps.length;pi++){var nm=pid_(ps[pi]);if(targets.indexOf(nm)>=0&&!found[nm])found[nm]={position:(page-1)*ps.length+pi+1,name:String(ps[pi].name||ps[pi].title||'')};}if(Object.keys(found).length===targets.length)break;Utilities.sleep(120);}Object.keys(found).forEach(function(nm){var x=found[nm],cc=catalog[nm]||{},pos=x.position,zone=pos<=3?'ТОП-3':pos<=10?'ТОП-10':pos<=30?'11–30':pos<=100?'31–100':'>100',pri=pos<=10?'УДЕРЖИВАТЬ':'PUBLIC SERP · контролировать';seen[nm+'|'+q.toLowerCase()]=[nm,x.name||cc.title||'',q,pos,'','','',to,now,'','',zone,pri];});if(qi<qkeys.length-1)Utilities.sleep(180);}
    calls=publicCalls;
    if(Object.keys(seen).length<3)throw new Error('PUBLIC_SERP_BLOCKED too few factual rows='+Object.keys(seen).length);
  }

  Object.keys(seen).forEach(function(k){rows.push(seen[k]);});
  rows.sort(function(a,b){return Number(a[0])-Number(b[0])||Number(b[4]||0)-Number(a[4]||0)||Number(a[3]||9999)-Number(b[3]||9999);});
  var headers=['Артикул WB','Товар','Поисковый запрос','Позиция · SNAPSHOT','Частотность · SNAPSHOT','Конкуренция · SNAPSHOT','Товаров в выдаче · SNAPSHOT','Дата позиции · SNAPSHOT','Обновлено запроса · SNAPSHOT','Продажи товара rolling 30д · SNAPSHOT','Выручка товара rolling 30д, ₽ · SNAPSHOT','Зона позиции · расчёт из SNAPSHOT','Приоритет SEO · расчёт из SNAPSHOT'];
  out.getRange(1,1,1,headers.length).setValues([headers]);if(out.getMaxRows()>1)out.getRange(2,1,out.getMaxRows()-1,headers.length).clearContent();
  if(rows.length){if(rows.length+1>out.getMaxRows())out.insertRowsAfter(out.getMaxRows(),rows.length+1-out.getMaxRows());out.getRange(2,1,rows.length,headers.length).setValues(rows);}
  out.setFrozenRows(1);SpreadsheetApp.flush();sellmonitorClientProperties_(ss.getId()).setProperty('SMC_WB_SEARCH_SNAPSHOT_AT_MS',String(Date.now()));
  return{ok:true,storeId:auth.storeId,clientId:auth.clientId,from:from,to:to,pastFrom:pastFrom,pastTo:pastTo,skuCount:ids.length,apiCalls:calls,positionRows:rows.length,source:source,trustStatus:trust,officialError:officialError?officialError.slice(0,220):'',secretsReturned:false};
}

function sellmonitorGithubRefreshGithubSearch_(ss, payload) {
  payload = payload || {};
  var storeId = String(payload.storeId || '').trim();
  var map = {
    air_wb: {cabinet:'air', file:'air.json'},
    hozyayushka_wb: {cabinet:'hozyushka', file:'hozyushka.json'}
  };
  var cfg = map[storeId];
  if (!cfg) throw new Error('GitHub search snapshot unsupported store: ' + storeId);
  var url = 'https://raw.githubusercontent.com/v88218429-netizen/zzzz/mainggg/wb_data/search/' + cfg.file + '?t=' + Date.now();
  var r = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true, followRedirects:true, headers:{Accept:'application/json'}});
  var code = r.getResponseCode();
  var text = r.getContentText();
  if (code !== 200) throw new Error('GitHub search snapshot HTTP ' + code + ' ' + String(text || '').slice(0,250));
  var snap = {};
  try { snap = JSON.parse(text || '{}'); }
  catch(e) { throw new Error('GitHub search snapshot non-JSON'); }
  var trust=String(snap.trust_status || '');
  if (['FACTUAL_WB_ANALYTICS','FACTUAL_PUBLIC_SERP'].indexOf(trust)<0) throw new Error('GitHub search snapshot trust gate failed: ' + trust);
  var createdAt = new Date(String(snap.created_at || ''));
  if (!(createdAt instanceof Date) || isNaN(createdAt)) throw new Error('GitHub search snapshot created_at invalid');
  var ageHours = (Date.now() - createdAt.getTime()) / 3600000;
  if (ageHours > 24) throw new Error('GitHub search snapshot stale: ' + Math.round(ageHours) + 'h');
  var result = sellmonitorGithubPublishRuntimeSearch_(cfg.cabinet, snap);
  if (!result || result.ok !== true || Number(result.search_rows || 0) <= 0) {
    throw new Error('GitHub search snapshot materialization failed: ' + sellmonitorGithubJson_(result || {}));
  }
  result.github_source = url.replace(/\?t=.*/, '');
  result.age_hours = Math.round(ageHours * 10) / 10;
  result.store_id = storeId;
  return result;
}

function sellmonitorGithubEnsureSearchRefresh_(ss, q) {
  var cfg = ss.getSheetByName('99_Настройки');
  if (!cfg) return {ok:false, reason:'settings missing'};
  var vals = cfg.getRange(1,1,Math.max(1,cfg.getLastRow()),2).getDisplayValues();
  function setting_(key, def) {
    for (var i=0;i<vals.length;i++) if (String(vals[i][0] || '').trim()===key) return String(vals[i][1] || '').trim();
    return def || '';
  }
  var enabled=String(setting_('SEARCH_REFRESH_ENABLED','TRUE')).toUpperCase()!=='FALSE';
  var storeId=setting_('ACTIVE_STORE_ID','');
  if (!enabled || !storeId) return {ok:true, enabled:enabled, queued:false, storeId:storeId};

  var props=sellmonitorClientProperties_(ss.getId());
  var publicToken=String(props.getProperty('SM_MCP_ACCESS_TOKEN') || '');
  var merchantId=setting_('SELLMONITOR_MERCHANT_ID','');
  var legacy=Boolean(publicToken&&merchantId);
  if (!legacy && storeId === 'sanych_wb') {
    return {ok:true,queued:false,storeId:storeId,source:'existing_sanych_search',reason:'Preserve proven Sanych search lane; GitHub snapshot lane targets AIR/Хозяюшка'};
  }
  var snapshotFile=legacy?'search_snapshot_config_v235':'__central_wb_search__';

  var hours=Math.max(1,Number(setting_('SEARCH_REFRESH_HOURS','6')) || 6);
  var lastMs=Number(props.getProperty('SMC_SEARCH_REFRESH_AT_MS') || 0);
  var now=Date.now();
  var due=!lastMs || (now-lastMs)>=hours*3600000;
  if (!due) return {ok:true,queued:false,storeId:storeId,lastRefreshAtMs:lastMs,hours:hours,source:snapshotFile};

  var from=1200,to=Math.min(2023,q.getMaxRows()),active=false;
  if (to>=from) {
    q.getRange(from,1,to-from+1,8).getValues().forEach(function(r) {
      var st=String(r[4] || ''), spec={};
      try { spec=JSON.parse(String(r[3] || '{}')); } catch(e) {}
      var file=String(spec.file || '');
      if ([snapshotFile,'search_position_monitor_sync_v238'].indexOf(file)<0) return;
      if (st==='PENDING'||st==='NEW'||st==='RUNNING'||st==='SCHEDULED') active=true;
    });
  }
  if (active) return {ok:true,queued:false,active:true,storeId:storeId,hours:hours,source:snapshotFile};

  var slot=sellmonitorGithubQueueSlot_(ss,q);
  if (!slot) return {ok:false,reason:'no queue slot for search refresh',storeId:storeId};
  var stamp=Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'yyyyMMdd-HHmmss');
  q.getRange(slot,1,1,8).setValues([[
    'AUTO-SEARCH-SNAPSHOT-'+storeId+'-'+stamp,
    new Date(),
    'RUN_REMOTE',
    JSON.stringify({file:snapshotFile,entrypoint:'REMOTE_MAIN',payload:{storeId:storeId}}),
    'PENDING','','',
    legacy
      ? 'Automatic factual search snapshot via Sellmonitor public MCP; monitor chains after success'
      : 'Automatic factual search snapshot via GitHub-derived WB facts (Analytics or public SERP); monitor chains after success'
  ]]);
  SpreadsheetApp.flush();
  return {ok:true,queued:true,row:slot,storeId:storeId,hours:hours,source:snapshotFile};
}

function sellmonitorGithubChainSearchMonitor_(ss,q,storeId) {
  var from=1200,to=Math.min(2023,q.getMaxRows());
  if (to>=from) {
    var rows=q.getRange(from,1,to-from+1,8).getValues();
    for (var i=0;i<rows.length;i++) {
      var st=String(rows[i][4] || ''), spec={};
      try { spec=JSON.parse(String(rows[i][3] || '{}')); } catch(e) {}
      if (String(spec.file || '')==='search_position_monitor_sync_v238' &&
          ['PENDING','NEW','RUNNING','SCHEDULED'].indexOf(st)>=0) {
        return {ok:true,queued:false,active:true,row:from+i};
      }
    }
  }
  var slot=sellmonitorGithubQueueSlot_(ss,q);
  if (!slot) return {ok:false,reason:'no queue slot for search monitor'};
  var stamp=Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'yyyyMMdd-HHmmss');
  q.getRange(slot,1,1,8).setValues([[
    'AUTO-SEARCH-MONITOR-'+storeId+'-'+stamp,
    new Date(),
    'RUN_REMOTE',
    JSON.stringify({file:'search_position_monitor_sync_v238',entrypoint:'REMOTE_MAIN',payload:{storeId:storeId}}),
    'PENDING','','',
    'Chained after successful factual search snapshot'
  ]]);
  SpreadsheetApp.flush();
  return {ok:true,queued:true,row:slot};
}

function sellmonitorGithubEnsureCoreRefresh_(ss, q) {
  var set = ss.getSheetByName('99_Настройки');
  var stocks = ss.getSheetByName('06_Остатки');
  if (!set || !stocks) return {ok:false, reason:'core sheets missing'};

  function setting_(key) {
    var vals = set.getRange(1,1,Math.max(1,set.getLastRow()),2).getDisplayValues();
    for (var i=0; i<vals.length; i++) {
      if (String(vals[i][0] || '').trim() === key) return String(vals[i][1] || '').trim();
    }
    return '';
  }

  var storeId = setting_('ACTIVE_STORE_ID');
  if (!storeId) return {ok:false, reason:'ACTIVE_STORE_ID missing'};
  var merchantId = setting_('SELLMONITOR_MERCHANT_ID');
  var props = sellmonitorClientProperties_(ss.getId());
  var publicToken = String(props.getProperty('SM_MCP_ACCESS_TOKEN') || '');
  var innerToken = String(props.getProperty('SM_INNER_MCP_ACCESS_TOKEN') || '');
  var useLegacyPublic = Boolean(merchantId && publicToken);
  var coreFile = useLegacyPublic ? 'snapshot_products_safe_v129' : '__central_inner_catalog__';
  var idPrefix = useLegacyPublic ? 'AUTO-SNAPSHOT-' : 'AUTO-INNER-CATALOG-';

  var lastMs = Number(props.getProperty('SMC_CORE_REFRESH_AT_MS') || 0);
  var now = new Date();
  var emptyStocks = stocks.getLastRow() <= 1;
  var stale = !lastMs || (now.getTime() - lastMs) >= 60 * 60000;

  var from=1200,to=Math.min(2023,q.getMaxRows()),active=false;
  if (to >= from) {
    q.getRange(from,1,to-from+1,8).getValues().forEach(function(r) {
      var st=String(r[4] || ''), spec={};
      try { spec=JSON.parse(String(r[3] || '{}')); } catch(e) {}
      if (String(spec.file || '') !== coreFile) return;
      if (st==='PENDING'||st==='NEW'||st==='RUNNING'||st==='SCHEDULED') active=true;
    });
  }

  if ((!emptyStocks && !stale) || active) {
    return {
      ok:true, queued:false, active:active, emptyStocks:emptyStocks, stale:stale,
      lastRefreshAtMs:lastMs || null, source:coreFile
    };
  }
  if (!useLegacyPublic && !innerToken) {
    return {ok:false, reason:'Inner OAuth missing for inner-native core refresh', source:coreFile};
  }

  var slot=sellmonitorGithubQueueSlot_(ss,q);
  if (!slot) return {ok:false, reason:'worker-safe queue full with no terminal row to recycle'};
  q.getRange(slot,1,1,8).setValues([[
    idPrefix + storeId + '-' + Utilities.formatDate(now,ss.getSpreadsheetTimeZone(),'yyyyMMdd-HHmmss'),
    now,'RUN_REMOTE',
    JSON.stringify({file:coreFile,entrypoint:'REMOTE_MAIN',payload:{storeId:storeId}}),
    'PENDING','','',
    useLegacyPublic
      ? 'Hourly current product/stock snapshot via authorized public Sellmonitor MCP'
      : 'Hourly lightweight current catalog/stock refresh via authorized Sellmonitor Inner'
  ]]);
  SpreadsheetApp.flush();
  return {ok:true,queued:true,row:slot,emptyStocks:emptyStocks,stale:stale,source:coreFile};
}

/* ---------- WB ads cluster intelligence ---------- */

function sellmonitorGithubSetting_(ss, key, def) {
  var sh = ss.getSheetByName('99_Настройки');
  if (!sh) return def == null ? '' : def;
  var n = Math.max(1, sh.getLastRow());
  var rows = sh.getRange(1, 1, n, 2).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === String(key)) return String(rows[i][1] || '').trim();
  }
  return def == null ? '' : def;
}

function sellmonitorGithubResolveWbAuth_(ss) {
  var cid = String(sellmonitorGithubSetting_(ss, 'FBS_CLIENT_ID', '') || '').trim();
  var storeId = String(sellmonitorGithubSetting_(ss, 'ACTIVE_STORE_ID', '') || '').trim();
  if (!cid) throw new Error('WB ads clusters: FBS_CLIENT_ID missing');
  var reg = ss.getSheetByName('97_FBS_Клиенты');
  if (!reg) throw new Error('WB ads clusters: 97_ФБС_Клиенты missing'.replace('ФБС','FBS'));
  var vals = reg.getRange(2, 1, Math.max(1, reg.getLastRow() - 1), 14).getDisplayValues();
  var prop = '';
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === cid) {
      prop = String(vals[i][11] || '').trim();
      break;
    }
  }
  var sp = sellmonitorClientProperties_(ss.getId());
  var token = String((prop && sp.getProperty(prop)) || sp.getProperty('FBS_CLIENT__' + cid + '__WB_API_TOKEN') || '');
  if (!token) throw new Error('WB ads clusters: WB token missing for ' + cid);
  return {clientId:cid, storeId:storeId, propertyName:prop, token:token};
}

function sellmonitorGithubWbJson_(url, method, token, payload) {
  var opt = {
    method: method || 'get',
    headers: {Authorization:token, Accept:'application/json'},
    muteHttpExceptions: true,
    followRedirects: true
  };
  if (payload != null) {
    opt.contentType = 'application/json';
    opt.payload = JSON.stringify(payload);
  }
  var r = null;
  for (var attempt = 0; attempt < 5; attempt++) {
    r = UrlFetchApp.fetch(url, opt);
    var code = r.getResponseCode();
    if (code === 429 && attempt < 4) {
      Utilities.sleep(Math.min(12000, 1200 * Math.pow(2, attempt)));
      continue;
    }
    var text = r.getContentText();
    if (code < 200 || code >= 300) {
      throw new Error('WB ads HTTP ' + code + ' ' + String(text || '').slice(0, 350));
    }
    if (!text) return {};
    try { return JSON.parse(text); }
    catch (e) { throw new Error('WB ads non-JSON response'); }
  }
  throw new Error('WB ads request exhausted retries');
}

function sellmonitorGithubEnsureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  var current = sh.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  var bad = current.length !== headers.length;
  for (var i = 0; i < headers.length && !bad; i++) if (String(current[i] || '') !== headers[i]) bad = true;
  if (bad) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  sh.setFrozenRows(1);
  return sh;
}

function sellmonitorGithubDateKey_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var s = String(v || '').trim();
  var m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  var d = new Date(s);
  return isNaN(d) ? '' : Utilities.formatDate(d, tz, 'yyyy-MM-dd');
}

function sellmonitorGithubNumber_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var s = String(v == null ? '' : v).replace(/\s/g,'').replace('%','').replace(',','.');
  var n = Number(s);
  return isFinite(n) ? n : 0;
}

function sellmonitorGithubMedian_(a) {
  var v = (a || []).filter(function(x){ return isFinite(Number(x)); }).map(Number).sort(function(x,y){return x-y;});
  if (!v.length) return 0;
  var m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m-1] + v[m]) / 2;
}

function sellmonitorGithubBaseContributionPerSale_(ss, nmId) {
  var sh = ss.getSheetByName('02_Недели');
  if (!sh || sh.getLastRow() < 3) return 0;
  var matches = sh.createTextFinder(String(nmId)).matchEntireCell(true).findAll();
  var rows = {};
  for (var i=0;i<matches.length;i++) {
    var cell=matches[i];
    if (cell.getColumn() !== 6) continue;
    var row=cell.getRow();
    var param=String(sh.getRange(row,9).getDisplayValue() || '');
    if (['fin_Profit','expAdCosts','fin_sales_total_qnt'].indexOf(param)>=0) rows[param]=row;
  }
  if (!rows.fin_Profit || !rows.expAdCosts || !rows.fin_sales_total_qnt) return 0;
  var lastCol=sh.getLastColumn(), start=14, width=Math.max(0,lastCol-start+1);
  if (!width) return 0;
  var headers=sh.getRange(2,start,1,width).getDisplayValues()[0];
  var profit=sh.getRange(rows.fin_Profit,start,1,width).getValues()[0];
  var ads=sh.getRange(rows.expAdCosts,start,1,width).getValues()[0];
  var sales=sh.getRange(rows.fin_sales_total_qnt,start,1,width).getValues()[0];
  var candidates=[];
  for (var c=0;c<width && candidates.length<8;c++) {
    if (!/^\d{2}\.\d{2}\.\d{4}$/.test(String(headers[c] || ''))) continue;
    var q=sellmonitorGithubNumber_(sales[c]);
    if (q<=0) continue;
    var x=(sellmonitorGithubNumber_(profit[c])+sellmonitorGithubNumber_(ads[c]))/q;
    if (isFinite(x) && x>0) candidates.push(x);
  }
  return sellmonitorGithubMedian_(candidates);
}


function sellmonitorGithubOrganicSearchMap_(ss, nmId) {
  var sh=ss.getSheetByName('07_Поиск'), out={};
  if(!sh || sh.getLastRow()<2)return out;
  var width=Math.min(sh.getLastColumn(),30), h=sh.getRange(1,1,1,width).getDisplayValues()[0], ix={};
  h.forEach(function(x,i){ix[String(x||'').trim()]=i;});
  var nmCol=ix['Артикул WB'], qCol=ix['Поисковый запрос'], pCol=ix['Позиция · SNAPSHOT'], fCol=ix['Частотность · SNAPSHOT'];
  if(nmCol==null || qCol==null)return out;
  var found=sh.createTextFinder(String(nmId)).matchEntireCell(true).findAll();
  found.forEach(function(cell){
    if(cell.getColumn()!==nmCol+1)return;
    var r=sh.getRange(cell.getRow(),1,1,width).getValues()[0], q=String(r[qCol]||'').trim();
    if(!q)return;
    out[q]={position:pCol==null?0:sellmonitorGithubNumber_(r[pCol]),frequency:fCol==null?0:sellmonitorGithubNumber_(r[fCol])};
  });
  return out;
}

function sellmonitorGithubCampaignPairs_(ss) {
  var sh=ss.getSheetByName('90_RAW_ads_campaigns');
  if (!sh || sh.getLastRow()<2) return [];
  var width=Math.min(sh.getLastColumn(),40);
  var h=sh.getRange(1,1,1,width).getDisplayValues()[0], ix={};
  h.forEach(function(x,i){ix[String(x || '').trim()]=i;});
  ['advert_id','nmId'].forEach(function(k){if(ix[k]==null)throw new Error('WB ads clusters: campaigns missing '+k);});
  var rows=sh.getRange(2,1,sh.getLastRow()-1,width).getValues(), out={}, list=[];
  rows.forEach(function(r){
    var ad=String(r[ix.advert_id] || '').trim(), nm=String(r[ix.nmId] || '').trim();
    if (!/^\d+$/.test(ad) || !/^\d+$/.test(nm)) return;
    var status=ix.status==null?'':String(r[ix.status] || '').trim();
    if (status && ['7','9','11'].indexOf(status)<0) return;
    var search=ix.search==null?true:(r[ix.search]===true || String(r[ix.search]).toUpperCase()==='TRUE');
    if (!search) return;
    var key=ad+'|'+nm;
    if(out[key])return;
    out[key]=true;
    list.push({
      advertId:Number(ad), nmId:Number(nm),
      sellerArticle:ix.seller_article==null?'':String(r[ix.seller_article] || ''),
      campaignName:ix.campaign_name==null?'':String(r[ix.campaign_name] || ''),
      paymentType:ix.payment_type==null?'':String(r[ix.payment_type] || ''),
      bidType:ix.bid_type==null?'':String(r[ix.bid_type] || ''),
      search:true,
      recommendations:ix.recommendations==null?false:(r[ix.recommendations]===true || String(r[ix.recommendations]).toUpperCase()==='TRUE'),
      bidSearchKopecks:ix.bid_search_kopecks==null?0:sellmonitorGithubNumber_(r[ix.bid_search_kopecks]),
      bidRecommendationsKopecks:ix.bid_recommendations_kopecks==null?0:sellmonitorGithubNumber_(r[ix.bid_recommendations_kopecks])
    });
  });
  return list;
}

function sellmonitorGithubParseClusterBidsByPair_(obj) {
  var out={};
  function walk(x) {
    if (!x) return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x !== 'object') return;
    var ad=Number(x.advertId || x.advert_id || 0), nm=Number(x.nmId || x.nm_id || 0);
    var q=String(x.normQuery || x.norm_query || x.query || '').trim();
    var bid=x.bidKopecks!=null?x.bidKopecks:(x.bid_kopecks!=null?x.bid_kopecks:(x.id_kopecks!=null?x.id_kopecks:x.bid));
    if (ad && nm && q && bid!=null && isFinite(Number(bid))) {
      var key=ad+'|'+nm;
      if(!out[key])out[key]={};
      out[key][q]=Number(bid);
    }
    Object.keys(x).forEach(function(k){ if (typeof x[k]==='object') walk(x[k]); });
  }
  walk(obj);
  return out;
}

function sellmonitorGithubParseClusterStatesByPair_(obj) {
  var out={};
  function put(key,arr,state) {
    if(!out[key])out[key]={};
    (arr || []).forEach(function(x){
      var q=typeof x==='string'?x:String((x||{}).normQuery || (x||{}).norm_query || (x||{}).query || '');
      if(q)out[key][q]=state;
    });
  }
  function walk(x) {
    if(!x || typeof x!=='object')return;
    var ad=Number(x.advertId || x.advert_id || 0), nm=Number(x.nmId || x.nm_id || 0);
    if(ad && nm && x.normQueries){
      var key=ad+'|'+nm;
      put(key,x.normQueries.active,'active');
      put(key,x.normQueries.excluded,'excluded');
    }
    Object.keys(x).forEach(function(k){if(typeof x[k]==='object')walk(x[k]);});
  }
  walk(obj);
  return out;
}

function sellmonitorGithubAnalyzeAdsClusters_(rows, baseContribution) {
  var g={};
  (rows || []).forEach(function(r){
    var q=String(r.normQuery || r.norm_query || '').trim();
    if(!q)return;
    var x=g[q] || (g[q]={normQuery:q,views:0,viewsComplete:true,spendComplete:true,ordersComplete:true,clicks:0,atbs:0,orders:0,shks:0,spend:0,bidKopecks:Number(r.clusterBidKopecks || r.cluster_bid_kopecks || 0),state:r.clusterState || r.cluster_state || ''});
    if(r.views==null||r.views==='')x.viewsComplete=false;
    else x.views+=Number(r.views);
    if(r.orders==null||r.orders==='')x.ordersComplete=false;
    else x.orders+=Number(r.orders);
    var spendValue=r.spend!=null&&r.spend!==''?r.spend:(r.spendRub!=null&&r.spendRub!==''?r.spendRub:r.spend_rub);
    if(spendValue==null||spendValue==='')x.spendComplete=false;
    else x.spend+=Number(spendValue);
    x.clicks+=Number(r.clicks||0);x.atbs+=Number(r.atbs||0);x.shks+=Number(r.shks||0);
    if(Number(r.clusterBidKopecks||r.cluster_bid_kopecks||0)>0)x.bidKopecks=Number(r.clusterBidKopecks||r.cluster_bid_kopecks);
    if(r.clusterState||r.cluster_state)x.state=r.clusterState||r.cluster_state;
  });
  var base=Math.max(0,Number(baseContribution||0)), safeCpa=base>0?base*0.8:0, result=[];
  Object.keys(g).forEach(function(q){
    var x=g[q], ctr=x.viewsComplete&&x.views>0?x.clicks/x.views*100:null, cpc=x.spendComplete&&x.clicks>0?x.spend/x.clicks:null;
    var cr=x.ordersComplete&&x.clicks>0?x.orders/x.clicks:null, cpa=x.spendComplete&&x.ordersComplete&&x.orders>0?x.spend/x.orders:null;
    var safeCpc=safeCpa>0&&cr!=null?safeCpa*cr:null, safeCpm=safeCpc!=null&&ctr!=null?safeCpc*(ctr/100)*1000:null;
    var action='НАБЛЮДАТЬ', reason='Недостаточно данных для жёсткого решения';
    if(!x.spendComplete||!x.ordersComplete){
      action='ТРЕБУЕТ ДАННЫХ';reason='Недоступны точные расходы или заказы рекламного кластера';
    }else if(x.orders===0 && x.clicks>=20 && x.spend>=Math.max(250,base*0.5)){
      action='ИСКЛЮЧИТЬ / МИНУСОВАТЬ';reason='Достаточный объём кликов и расход без заказов';
    }else if(x.orders>0 && safeCpa>0 && cpa>safeCpa*1.15){
      action='СНИЗИТЬ СТАВКУ';reason='CPA выше безопасного рекламного бюджета на заказ';
    }else if(x.orders>=2 && safeCpa>0 && cpa<=safeCpa){
      action='ОСТАВИТЬ / МАСШТАБИРОВАТЬ';reason='CPA укладывается в базовую экономику товара';
    }else if(x.orders>0 && (!safeCpa || cpa<=base)){
      action='ОСТАВИТЬ';reason='Есть подтверждённые заказы; blanket-отключение не требуется';
    }
    var ratio=(cpc!=null&&cpc>0&&safeCpc!=null&&safeCpc>0)?Math.min(1,safeCpc/cpc):0;
    var targetBid=x.bidKopecks>0&&ratio>0?Math.max(1,Math.floor(x.bidKopecks*ratio)):0;
    result.push({
      normQuery:q,views:x.viewsComplete?x.views:null,clicks:x.clicks,atbs:x.atbs,orders:x.ordersComplete?x.orders:null,shks:x.shks,spend:x.spendComplete?x.spend:null,
      ctr:ctr,cpc:cpc,cr:cr,cpa:cpa,baseContribution:base,safeCpa:safeCpa,safeCpc:safeCpc,safeCpm:safeCpm,
      currentBidKopecks:x.bidKopecks,targetBidKopecks:targetBid,state:x.state,action:action,reason:reason
    });
  });
  result.sort(function(a,b){return b.spend-a.spend;});
  return result;
}

function sellmonitorGithubRefreshAdsClusters_(ss, payload) {
  payload=payload||{};
  var auth;
  try {
    auth=sellmonitorGithubResolveWbAuth_(ss);
  } catch(e) {
    if (/WB token missing for/.test(String(e && e.message || e))) {
      return {ok:true,skipped:true,reason:'WB_ANALYTICS_TOKEN_MISSING'};
    }
    throw e;
  }
  var token=auth.token, tz=ss.getSpreadsheetTimeZone();
  var pairs=sellmonitorGithubCampaignPairs_(ss);
  if(!pairs.length)return{ok:true,skipped:true,reason:'no active search campaign pairs'};
  var now=new Date(), fromDate=new Date(now);
  fromDate.setDate(fromDate.getDate()-Math.max(3,Math.min(31,Number(payload.days||14))));
  var from=String(payload.from || Utilities.formatDate(fromDate,tz,'yyyy-MM-dd'));
  var to=String(payload.to || Utilities.formatDate(now,tz,'yyyy-MM-dd'));
  var pairMap={};pairs.forEach(function(p){pairMap[p.advertId+'|'+p.nmId]=p;});
  var bidMaps={}, stateMaps={}, rawRows=[];
  for(var b=0;b<pairs.length;b+=100){
    var batch=pairs.slice(b,b+100);
    var snake=batch.map(function(p){return{advert_id:p.advertId,nm_id:p.nmId};});
    var camel=batch.map(function(p){return{advertId:p.advertId,nmId:p.nmId};});
    try{
      var bo=sellmonitorGithubWbJson_('https://advert-api.wildberries.ru/adv/v0/normquery/get-bids','post',token,{items:snake});
      var parsedBids=sellmonitorGithubParseClusterBidsByPair_(bo);
      Object.keys(parsedBids).forEach(function(k){bidMaps[k]=parsedBids[k];});
    }catch(e){}
    try{
      var lo=sellmonitorGithubWbJson_('https://advert-api.wildberries.ru/adv/v0/normquery/list','post',token,{items:camel});
      var parsedStates=sellmonitorGithubParseClusterStatesByPair_(lo);
      Object.keys(parsedStates).forEach(function(k){stateMaps[k]=parsedStates[k];});
    }catch(e){}
    var stats=sellmonitorGithubWbJson_('https://advert-api.wildberries.ru/adv/v1/normquery/stats','post',token,{from:from,to:to,items:camel});
    var items=stats.items || stats;
    if(!Array.isArray(items))items=[];
    items.forEach(function(item){
      var ad=Number(item.advertId||item.advert_id||0), daily=item.dailyStats||item.daily_stats||[];
      daily.forEach(function(day){
        var date=String(day.date||'').slice(0,10), st=day.stat||day.stats||day;
        var arr=Array.isArray(st)?st:[st];
        arr.forEach(function(x){
          if(!x)return;
          var nm=Number(x.nmId||x.nm_id||item.nmId||item.nm_id||0), key=ad+'|'+nm, p=pairMap[key]||{};
          var q=String(x.normQuery||x.norm_query||x.query||'').trim();if(!q)return;
          var bm=bidMaps[key]||{}, sm=stateMaps[key]||{};
          rawRows.push({
            storeId:auth.storeId,date:date,advertId:ad,nmId:nm,sellerArticle:p.sellerArticle||'',campaignName:p.campaignName||'',
            paymentType:p.paymentType||'',bidType:p.bidType||'',normQuery:q,
            views:x.views==null?null:Number(x.views),clicks:Number(x.clicks||0),atbs:Number(x.atbs||0),orders:x.orders==null?null:Number(x.orders),shks:Number(x.shks||0),
            ctr:x.ctr==null?null:Number(x.ctr),cpc:x.cpc==null?null:Number(x.cpc),cpm:x.cpm==null?null:Number(x.cpm),avgPos:x.avgPos==null&&x.avg_pos==null?null:Number(x.avgPos==null?x.avg_pos:x.avgPos),
            spend:x.spend==null?null:Number(x.spend),clusterBidKopecks:Number(bm[q]||0),clusterState:String(sm[q]||''),
            campaignSearchBidKopecks:Number(p.bidSearchKopecks||0),campaignRecommendationsBidKopecks:Number(p.bidRecommendationsKopecks||0),
            campaignSearch:Boolean(p.search),campaignRecommendations:Boolean(p.recommendations)
          });
        });
      });
    });
    Utilities.sleep(6200);
  }

  var headers=['store_id','date','advert_id','nmId','seller_article','campaign_name','payment_type','bid_type','norm_query','views','clicks','atbs','orders','shks','ctr','cpc','cpm','avg_pos','spend_rub','cluster_bid_kopecks','cluster_state','campaign_search_bid_kopecks','campaign_recommendations_bid_kopecks','source','trust_status','loaded_at','period_from','period_to'];
  var sh=sellmonitorGithubEnsureSheet_(ss,'90_RAW_ads_clusters',headers), keep=[];
  if(sh.getLastRow()>1){
    var old=sh.getRange(2,1,sh.getLastRow()-1,headers.length).getValues();
    old.forEach(function(r){var d=sellmonitorGithubDateKey_(r[1],tz);if(String(r[0])!==auth.storeId || d<from || d>to)keep.push(r);});
  }
  var loaded=new Date();
  var newRows=rawRows.map(function(x){return[
    x.storeId,x.date,x.advertId,x.nmId,x.sellerArticle,x.campaignName,x.paymentType,x.bidType,x.normQuery,x.views,x.clicks,x.atbs,x.orders,x.shks,x.ctr,x.cpc,x.cpm,x.avgPos,x.spend,x.clusterBidKopecks,x.clusterState,x.campaignSearchBidKopecks,x.campaignRecommendationsBidKopecks,
    'WB Promotion /adv/v1/normquery/stats','FACTUAL_WB_ADS_CLUSTER',loaded,from,to
  ];});
  var all=keep.concat(newRows);
  if(sh.getMaxRows()>1)sh.getRange(2,1,sh.getMaxRows()-1,headers.length).clearContent();
  if(all.length){if(all.length+1>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),all.length+1-sh.getMaxRows());sh.getRange(2,1,all.length,headers.length).setValues(all);}

  var diagHeaders=['store_id','period_from','period_to','advert_id','nmId','seller_article','campaign_name','norm_query','organic_position','query_frequency','spend_rub','views','clicks','atbs','orders','shks','ctr_pct','cpc_rub','cr_click_order_pct','cpa_rub','base_contribution_per_sale_rub','safe_cpa_rub','safe_cpc_rub','safe_cpm_rub','current_cluster_bid_kopecks','target_cluster_bid_kopecks','cluster_state','action','reason','evidence_status','refreshed_at'];
  var diag=sellmonitorGithubEnsureSheet_(ss,'84_Реклама_диагностика',diagHeaders), diagRows=[];
  pairs.forEach(function(p){
    var subset=rawRows.filter(function(x){return x.advertId===p.advertId&&x.nmId===p.nmId;});
    if(!subset.length)return;
    var base=sellmonitorGithubBaseContributionPerSale_(ss,p.nmId), a=sellmonitorGithubAnalyzeAdsClusters_(subset,base);
    var organic=sellmonitorGithubOrganicSearchMap_(ss,p.nmId);
    a.forEach(function(x){
      var org=organic[x.normQuery]||{}, action=x.action, reason=x.reason;
      if(Number(org.position||0)>0 && Number(org.position)<=10 && action==='ОСТАВИТЬ / МАСШТАБИРОВАТЬ'){
        action='ОСТАВИТЬ / СНИЗИТЬ ДЛЯ ТЕСТА';
        reason += '; органическая позиция уже ТОП-' + Math.round(Number(org.position));
      }
      diagRows.push([
        auth.storeId,from,to,p.advertId,p.nmId,p.sellerArticle,p.campaignName,x.normQuery,org.position||'',org.frequency||'',x.spend,x.views,x.clicks,x.atbs,x.orders,x.shks,x.ctr,x.cpc,x.cr*100,x.cpa==null?'':x.cpa,x.baseContribution,x.safeCpa,x.safeCpc,x.safeCpm,x.currentBidKopecks,x.targetBidKopecks,x.state,action,reason,'FACTUAL_WB_CLUSTER; ORGANIC_POSITION='+ (Number(org.position||0)>0?'OBSERVED':'UNAVAILABLE') +'; ECONOMICS='+ (base>0?'DERIVED':'INCOMPLETE'),loaded
      ]);
    });
  });
  if(diag.getMaxRows()>1)diag.getRange(2,1,diag.getMaxRows()-1,diagHeaders.length).clearContent();
  if(diagRows.length){if(diagRows.length+1>diag.getMaxRows())diag.insertRowsAfter(diag.getMaxRows(),diagRows.length+1-diag.getMaxRows());diag.getRange(2,1,diagRows.length,diagHeaders.length).setValues(diagRows);}

  var traffic=ss.getSheetByName('90_RAW_ads_traffic'), totals={};
  if(traffic&&traffic.getLastRow()>1){
    var tw=Math.min(traffic.getLastColumn(),30), th=traffic.getRange(1,1,1,tw).getDisplayValues()[0], ti={};
    th.forEach(function(x,i){ti[String(x||'').trim()]=i;});
    var tv=traffic.getRange(2,1,traffic.getLastRow()-1,tw).getValues();
    tv.forEach(function(r){
      var d=sellmonitorGithubDateKey_(r[ti.date],tz),ad=Number(r[ti.advert_id]||0),nm=Number(r[ti.nmId]||0);
      if(d<from||d>to||!ad||!nm)return;var k=ad+'|'+nm,x=totals[k]||(totals[k]={spend:0,orders:0});
      x.spend+=sellmonitorGithubNumber_(r[ti.spend_rub]);x.orders+=sellmonitorGithubNumber_(r[ti.orders]);
    });
  }
  var zoneHeaders=['store_id','period_from','period_to','advert_id','nmId','seller_article','campaign_name','total_campaign_spend_rub','search_cluster_spend_rub','recommendations_spend_rub','recommendations_spend_status','total_campaign_orders','search_cluster_orders','search_enabled','recommendations_enabled','evidence_status','refreshed_at'];
  var zone=sellmonitorGithubEnsureSheet_(ss,'84_Реклама_зоны',zoneHeaders), zoneRows=[];
  pairs.forEach(function(p){
    var subset=rawRows.filter(function(x){return x.advertId===p.advertId&&x.nmId===p.nmId;}), searchSpend=0,searchOrders=0;
    subset.forEach(function(x){searchSpend+=Number(x.spend||0);searchOrders+=Number(x.orders||0);});
    var total=totals[p.advertId+'|'+p.nmId]||{spend:0,orders:0}, rec='', recStatus='Н/Д';
    if(p.search&&p.recommendations&&total.spend>=searchSpend){rec=Math.max(0,total.spend-searchSpend);recStatus='CALCULATED: total campaign spend - exact search cluster spend';}
    zoneRows.push([auth.storeId,from,to,p.advertId,p.nmId,p.sellerArticle,p.campaignName,total.spend,searchSpend,rec,recStatus,total.orders,searchOrders,p.search,p.recommendations,'SEARCH=FACTUAL_WB_CLUSTER; RECOMMENDATIONS=CALCULATED_WHEN_POSSIBLE',loaded]);
  });
  if(zone.getMaxRows()>1)zone.getRange(2,1,zone.getMaxRows()-1,zoneHeaders.length).clearContent();
  if(zoneRows.length){if(zoneRows.length+1>zone.getMaxRows())zone.insertRowsAfter(zone.getMaxRows(),zoneRows.length+1-zone.getMaxRows());zone.getRange(2,1,zoneRows.length,zoneHeaders.length).setValues(zoneRows);}
  SpreadsheetApp.flush();
  sellmonitorClientProperties_(ss.getId()).setProperty('SMC_ADS_CLUSTER_REFRESH_AT_MS',String(Date.now()));
  return{ok:true,storeId:auth.storeId,clientId:auth.clientId,from:from,to:to,pairs:pairs.length,rawRows:newRows.length,diagnosticRows:diagRows.length,zoneRows:zoneRows.length,secretsReturned:false};
}

function sellmonitorGithubEnsureAdsClusterRefresh_(ss, q) {
  var enabled=String(sellmonitorGithubSetting_(ss,'ADS_CLUSTER_REFRESH_ENABLED','TRUE')).toUpperCase()!=='FALSE';
  if(!enabled)return{ok:true,enabled:false,queued:false};
  if(!ss.getSheetByName('90_RAW_ads_campaigns'))return{ok:true,enabled:true,queued:false,reason:'90_RAW_ads_campaigns missing'};
  try {
    sellmonitorGithubResolveWbAuth_(ss);
  } catch(e) {
    if (/WB token missing for/.test(String(e && e.message || e))) {
      return {ok:true,enabled:true,queued:false,skipped:true,reason:'WB_ANALYTICS_TOKEN_MISSING'};
    }
    throw e;
  }
  var hours=Math.max(1,Number(sellmonitorGithubSetting_(ss,'ADS_CLUSTER_REFRESH_HOURS','6'))||6);
  var props=sellmonitorClientProperties_(ss.getId()),last=Number(props.getProperty('SMC_ADS_CLUSTER_REFRESH_AT_MS')||0),due=!last||(Date.now()-last)>=hours*3600000;
  var from=1200,to=Math.min(2023,q.getMaxRows()),active=false,factualAdsActive=false;
  if(to>=from)q.getRange(from,1,to-from+1,8).getValues().forEach(function(r){var st=String(r[4]||''),id=String(r[0]||''),spec={};try{spec=JSON.parse(String(r[3]||'{}'));}catch(e){}var file=String(spec.file||''),isActive=['PENDING','NEW','RUNNING','SCHEDULED'].indexOf(st)>=0;if(!isActive)return;if(['__central_ads_clusters__','wb_ads_cluster_intelligence_v1'].indexOf(file)>=0)active=true;if(file==='wb_ads_bulk_ingest_v167'||/^ADS-VERIFY-/.test(id))factualAdsActive=true;});
  if(factualAdsActive)return{ok:true,enabled:true,queued:false,active:active,skipped:true,reason:'FACTUAL_ADS_PRIORITY'};
  if(!due||active)return{ok:true,enabled:true,queued:false,active:active,lastRefreshAtMs:last||null,hours:hours};
  var slot=sellmonitorGithubQueueSlot_(ss,q);if(!slot)return{ok:false,reason:'no queue slot for ads cluster refresh'};
  var storeId=sellmonitorGithubSetting_(ss,'ACTIVE_STORE_ID',''),stamp=Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'yyyyMMdd-HHmmss');
  q.getRange(slot,1,1,8).setValues([['AUTO-ADS-CLUSTERS-'+storeId+'-'+stamp,new Date(),'RUN_REMOTE',JSON.stringify({file:'wb_ads_cluster_intelligence_v1',entrypoint:'REMOTE_MAIN',payload:{storeId:storeId,days:14}}),'PENDING','','','Automatic WB search-cluster spend/bids/economics refresh']]);
  SpreadsheetApp.flush();
  return{ok:true,enabled:true,queued:true,row:slot,hours:hours};
}



function sellmonitorGithubCoreBacklog_(q, ss) {
  var from=1200,to=Math.min(2023,q.getMaxRows()),now=Date.now(),count=0,files=[];
  if(to>=from)q.getRange(from,1,to-from+1,8).getValues().forEach(function(r){
    var st=String(r[4]||'');
    if(['PENDING','NEW','RUNNING','SCHEDULED'].indexOf(st)<0)return;
    var due=r[1] instanceof Date?r[1].getTime():Date.parse(String(r[1]||''));
    if(st==='SCHEDULED'&&isFinite(due)&&due>now)return;
    var id=String(r[0]||''),spec={};try{spec=JSON.parse(String(r[3]||'{}'));}catch(e){}
    var f=String(spec.file||'');
    var critical=/^D1-/.test(id)||/^D1-GAP-/.test(id)||[
      'daily_prevday_close_v268','daily_prevday_gate_v269','daily_prevday_gate_v312','d1_gap_watchdog_v310',
      'mcp_inner_call_v183','inner_product_harvest_fast_v311','inner_harvest_to_raw_v217','finance_period_normalize_incremental_v227',
      'inner_live_today_sync_v260','orders_live_fast_v261',
      'traffic_refresh_enqueue_v256','traffic_refresh_gate_v257','traffic_daily_sync_v255','wb_ads_bulk_ingest_v167',
      'rnp_finance_columns_fast_v307','rnp_latest_period_inner_sync_v224','rnp_period_headers_sync_v198','rnp_store_aggregate_v231',
      'finance_daily_coverage_guard_v226','coverage_freshness_sync_v161','connection_status_sync_v192'
    ].indexOf(f)>=0;
    if(critical){count++;if(files.indexOf(f)<0)files.push(f);}
  });

  var coverageGaps=0;
  if(ss){
    var cov=ss.getSheetByName('00_Покрытие_фактов');
    if(cov){
      var v=Number(cov.getRange('H2').getValue());
      coverageGaps=isFinite(v)?Math.max(0,v):0;
      if(coverageGaps){count+=coverageGaps;if(files.indexOf('COVERAGE_GAP')<0)files.push('COVERAGE_GAP');}
    }
  }
  return{count:count,activeCount:Math.max(0,count-coverageGaps),files:files,coverageGaps:coverageGaps};
}

function sellmonitorGithubSyncCoreQc_(ss,storeId) {
  var qc=ss.getSheetByName('13_Контроль_качества'),fin=ss.getSheetByName('84_Финансы_периоды'),ads=ss.getSheetByName('84_Статус_реклама_WB'),q=ss.getSheetByName('97_Управление');
  if(!qc||!fin||!q)return{ok:true,skipped:true};
  var tz=ss.getSpreadsheetTimeZone();
  function dk(v){if(v instanceof Date)return Utilities.formatDate(v,tz,'yyyy-MM-dd');var s=String(v||'');if(/^\d{4}-\d{2}-\d{2}/.test(s))return s.slice(0,10);var m=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2):'';}
  var days={},n=Math.max(0,fin.getLastRow()-1);
  if(n){var core=fin.getRange(2,1,n,7).getValues(),trust=fin.getRange(2,39,n,1).getDisplayValues();for(var i=0;i<n;i++){if(String(core[i][0]||'')!==storeId||String(trust[i][0]||'')!=='FACTUAL_INNER_ANALYTICS'||Number(core[i][5]||0)!==1)continue;var f=dk(core[i][3]),t=dk(core[i][4]),nm=String(core[i][6]||'');if(!f||!nm)continue;var nx=new Date(f+'T12:00:00');nx.setDate(nx.getDate()+1);if(dk(nx)!==t)continue;(days[f]||(days[f]={}))[nm]=1;}}
  var dkeys=Object.keys(days).sort(),last=dkeys.length?dkeys[dkeys.length-1]:'',trustedRows=0;dkeys.forEach(function(d){trustedRows+=Object.keys(days[d]).length;});
  var adDays={},lastAds='';if(ads&&ads.getLastRow()>1){ads.getRange(2,1,ads.getLastRow()-1,4).getValues().forEach(function(r){if(String(r[0]||'')!==storeId)return;var st=String(r[2]||''),d=dk(r[1]);if(d&&/ТОЧНО WB ADS/.test(st))adDays[d]=1;});var ak=Object.keys(adDays).sort();lastAds=ak.length?ak[ak.length-1]:'';}
  var backlog=sellmonitorGithubCoreBacklog_(q,ss);
  var labels=qc.getRange(1,1,Math.max(1,qc.getLastRow()),1).getDisplayValues();
  function setRow(label,value,status,meaning){for(var i=0;i<labels.length;i++){if(String(labels[i][0]||'')===label){qc.getRange(i+1,2,1,3).setValues([[value,status,meaning]]);return;}}}
  setRow('RAW / normalized finance',trustedRows+' trusted SKU-day · last '+(last||'NO_DATA'),last?'OK · FACTUAL_INNER_ANALYTICS':'БЛОКЕР','Trusted daily finance only; partial periods are excluded.');
  var y=new Date();y.setDate(y.getDate()-1);var yk=Utilities.formatDate(y,tz,'yyyy-MM-dd');
  setRow('Последний trusted Inner день',last||'NO_DATA',last===yk?'OK':'ОЖИДАЕТ ЗАКРЫТИЯ INNER','Actual latest FACTUAL_INNER_ANALYTICS daily period.');
  setRow('Активная очередь CORE',backlog.activeCount+' active · '+backlog.coverageGaps+' coverage gaps',backlog.activeCount?'В РАБОТЕ':(backlog.coverageGaps?'ОЖИДАЕТ ИСТОЧНИК':'OK'),'Active factual jobs are distinct from source-lag coverage gaps; derived work waits only for active core.');
  if(ads)setRow('WB Ads factual source',Object.keys(adDays).length+' exact days · до '+(lastAds||'NO_DATA'),lastAds?'OK · FACTUAL_WB_ADS':'НЕТ ФАКТА','Official WB Promotion factual status.');
  return{ok:true,lastTrusted:last,lastAds:lastAds,coreBacklog:backlog.count};
}

function sellmonitorGithubCaptureHourlyLive_(ss,storeId) {
  var live=ss.getSheetByName('84_Live_сегодня');
  if(!live||live.getLastRow()<2)return{ok:true,skipped:true,reason:'live sheet empty'};
  var tz=ss.getSpreadsheetTimeZone(),now=new Date(),day=Utilities.formatDate(now,tz,'yyyy-MM-dd'),hour=Number(Utilities.formatDate(now,tz,'H')),hourKey=day+' '+('0'+hour).slice(-2)+':00';
  function dk(v){if(v instanceof Date)return Utilities.formatDate(v,tz,'yyyy-MM-dd');var s=String(v||'');return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):'';}
  function N(v){if(v===''||v==null)return 0;var n=Number(v);return isFinite(n)?n:0;}
  var a=live.getRange(2,1,live.getLastRow()-1,22).getValues(),agg={rows:0,orders:0,orderRub:0,paid:0,sales:0,returns:0,revenue:0,innerAd:0,prime:0,expenses:0,profit:0,payout:0,stock:0},trust={},fresh='';
  a.forEach(function(r){if(String(r[1]||'')!==storeId||dk(r[0])!==day)return;agg.rows++;agg.orders+=N(r[4]);agg.orderRub+=N(r[5]);agg.paid+=N(r[6]);agg.sales+=N(r[7]);agg.returns+=N(r[8]);agg.revenue+=N(r[9]);agg.innerAd+=N(r[10]);agg.prime+=N(r[11]);agg.expenses+=N(r[12]);agg.profit+=N(r[13]);agg.payout+=N(r[16]);agg.stock+=N(r[17]);trust[String(r[19]||'')]=1;try{var j=JSON.parse(String(r[21]||'{}')),x=j&&j.accounts&&j.accounts[0]&&j.accounts[0].dataIsUpTo;if(x&&String(x)>fresh)fresh=String(x);}catch(e){}});
  if(!agg.rows)return{ok:true,skipped:true,reason:'no current store live rows'};

  var ad={available:false,views:0,clicks:0,spend:0,atbs:0,orders:0,shks:0,salesRub:0},ar=ss.getSheetByName('90_RAW_ads_traffic');
  if(ar&&ar.getLastRow()>1){var av=ar.getRange(2,1,ar.getLastRow()-1,20).getValues(),ded={};av.forEach(function(r){if(String(r[0]||'')!==storeId||dk(r[1])!==day||String(r[16]||'')!=='FACTUAL_WB_ADS')return;var k=String(r[2]||'')+'|'+String(r[3]||''),tm=r[17] instanceof Date?r[17].getTime():Date.parse(String(r[17]||''));if(!ded[k]||tm>=ded[k].tm)ded[k]={tm:isFinite(tm)?tm:0,r:r};});Object.keys(ded).forEach(function(k){var r=ded[k].r;ad.available=true;ad.views+=N(r[5]);ad.clicks+=N(r[6]);ad.spend+=N(r[9]);ad.atbs+=N(r[10]);ad.orders+=N(r[11]);ad.shks+=N(r[13]);ad.salesRub+=N(r[14]);});}

  var tr={available:false,open:0,cart:0,orders:0,organic:0},ts=ss.getSheetByName('84_Трафик_дни');
  if(ts&&ts.getLastRow()>1){ts.getRange(2,1,ts.getLastRow()-1,20).getValues().forEach(function(r){if(String(r[0]||'')!==storeId||dk(r[1])!==day)return;var src=String(r[4]||''),zone=String(r[5]||'');if(src==='TOTAL'&&zone==='ALL_ENTRYPOINTS'){tr.available=true;tr.open+=N(r[8]);tr.cart+=N(r[9]);tr.orders+=N(r[10]);}else if(src==='ORGANIC_DERIVED'&&zone==='ALL_ENTRYPOINTS'){tr.organic+=N(r[8]);}});}

  var headers=['hour_key','snapshot_at','date','hour','store_id','live_rows','orders_count','orders_sum_rub','paid_orders_count','sales_count','returns_count','revenue_rub','inner_ad_rub','prime_cost_rub','expenses_rub','profit_rub','payout_rub','stock_count_sum','live_trust','source_data_is_up_to','ads_fact_available','ads_views','ads_clicks','ads_spend_rub','ads_atbs','ads_orders','ads_shks','ads_sales_rub','traffic_fact_available','traffic_open','traffic_cart','traffic_orders','organic_clicks','baseline_same_hour_n','baseline_orders_median','baseline_revenue_median','orders_vs_baseline_pct','revenue_vs_baseline_pct','alert_level','alert_reason'];
  var sh=sellmonitorGithubEnsureSheet_(ss,'84_Live_часы',headers),last=sh.getLastRow(),hist=last>1?sh.getRange(2,1,last-1,headers.length).getValues():[];
  var same=[],prev=null,rowIndex=0;
  hist.forEach(function(r,i){if(String(r[4]||'')!==storeId)return;if(String(r[0]||'')===hourKey)rowIndex=i+2;var rd=dk(r[2]),rh=Number(r[3]);if(rd<day&&rh===hour)same.push(r);if(rd===day&&rh===hour-1)prev=r;});
  same=same.slice(-14);
  function med(vals){vals=vals.filter(function(x){return isFinite(Number(x));}).map(Number).sort(function(a,b){return a-b;});if(!vals.length)return'';var m=Math.floor(vals.length/2);return vals.length%2?vals[m]:(vals[m-1]+vals[m])/2;}
  var bOrd=med(same.map(function(r){return r[6];})),bRev=med(same.map(function(r){return r[11];})),op=bOrd!==''&&bOrd>0?(agg.orders/bOrd-1):'',rp=bRev!==''&&bRev>0?(agg.revenue/bRev-1):'',level=same.length?'OK':'BASELINE_PENDING',reasons=[];
  if(prev&&N(prev[6])>agg.orders){level='DATA_ANOMALY';reasons.push('cumulative orders decreased vs previous hour');}
  if(hour>=8&&same.length){if(bOrd>=5&&op!==''&&op<=-0.40){level='CRITICAL';reasons.push('orders '+Math.round(op*100)+'% vs same-hour median');}else if(bOrd>=5&&op!==''&&op<=-0.25&&level!=='CRITICAL'){level='WARNING';reasons.push('orders '+Math.round(op*100)+'% vs same-hour median');}if(bRev>=5000&&rp!==''&&rp<=-0.40){level='CRITICAL';reasons.push('revenue '+Math.round(rp*100)+'% vs same-hour median');}else if(bRev>=5000&&rp!==''&&rp<=-0.25&&level==='OK'){level='WARNING';reasons.push('revenue '+Math.round(rp*100)+'% vs same-hour median');}}
  var row=[hourKey,now,new Date(day+'T12:00:00'),hour,storeId,agg.rows,agg.orders,agg.orderRub,agg.paid,agg.sales,agg.returns,agg.revenue,agg.innerAd,agg.prime,agg.expenses,agg.profit,agg.payout,agg.stock,Object.keys(trust).join(','),fresh,ad.available,ad.available?ad.views:'',ad.available?ad.clicks:'',ad.available?ad.spend:'',ad.available?ad.atbs:'',ad.available?ad.orders:'',ad.available?ad.shks:'',ad.available?ad.salesRub:'',tr.available,tr.available?tr.open:'',tr.available?tr.cart:'',tr.available?tr.orders:'',tr.available?tr.organic:'',same.length,bOrd,bRev,op,rp,level,reasons.join('; ')];
  if(rowIndex)sh.getRange(rowIndex,1,1,row.length).setValues([row]);else sh.getRange(Math.max(2,sh.getLastRow()+1),1,1,row.length).setValues([row]);
  sh.setFrozenRows(1);sh.getRange('B:B').setNumberFormat('dd.MM.yyyy HH:mm');sh.getRange('C:C').setNumberFormat('dd.MM.yyyy');sh.getRange('AK:AL').setNumberFormat('0.0%');

  if(['WARNING','CRITICAL','DATA_ANOMALY'].indexOf(level)>=0){var ah=['alert_key','created_at','store_id','date','hour','level','reason','orders','revenue','ads_spend','baseline_n','ack'];var al=sellmonitorGithubEnsureSheet_(ss,'84_Live_алерты',ah),key=storeId+'|'+hourKey,found=0;if(al.getLastRow()>1){var keys=al.getRange(2,1,al.getLastRow()-1,1).getDisplayValues();for(var i=0;i<keys.length;i++)if(String(keys[i][0])===key){found=i+2;break;}}var rr=[key,now,storeId,new Date(day+'T12:00:00'),hour,level,reasons.join('; '),agg.orders,agg.revenue,ad.available?ad.spend:'',same.length,false];if(found)al.getRange(found,1,1,rr.length).setValues([rr]);else al.getRange(Math.max(2,al.getLastRow()+1),1,1,rr.length).setValues([rr]);}
  SpreadsheetApp.flush();
  return{ok:true,storeId:storeId,hourKey:hourKey,orders:agg.orders,revenue:agg.revenue,profit:agg.profit,adsFact:ad.available,trafficFact:tr.available,baselineN:same.length,alertLevel:level,alertReason:reasons.join('; ')};
}

function sellmonitorGithubClientStep_(label, fn) {
  try {
    return fn();
  } catch (e) {
    var message = String(e && e.message ? e.message : e);
    if (message.indexOf('CLIENT_STEP[') === 0) throw e;
    throw new Error('CLIENT_STEP[' + label + ']: ' + message);
  }
}

function sellmonitorGithubGridTargetRows_(lastRow, minimumRows, reserveRows) {
  var last = Math.max(0, Number(lastRow) || 0);
  var minimum = Math.max(1, Number(minimumRows) || 1);
  var reserve = Math.max(0, Number(reserveRows) || 0);
  return Math.max(minimum, last + reserve);
}

function sellmonitorGithubRepairTrafficCapacity_(ss) {
  var storeId = String(sellmonitorGithubSetting_(ss, 'ACTIVE_STORE_ID', '') || '').trim();
  var stores = {sanych_wb:true, air_wb:true, hozyayushka_wb:true};
  if (!stores[storeId]) return {ok:true, skipped:true, storeId:storeId, reason:'not_target'};
  // Sanych's historical workbook exceeds the editable Sheets document limit.
  // Its traffic is now written to bounded monthly partitions; do not let a
  // best-effort grid trim block unrelated queued work or risk altering history.
  if (storeId === 'sanych_wb') {
    return {ok:true, skipped:true, storeId:storeId, reason:'external_monthly_partitions'};
  }
  var raw = ss.getSheetByName('90_RAW_traffic');
  var daily = ss.getSheetByName('84_Трафик_дни');
  var view = ss.getSheetByName('14_Трафик');
  var codeSheet = ss.getSheetByName('97_Код');
  var backup = ss.getSheetByName('97_Резерв');
  if (!raw || !daily || !view || !codeSheet || !backup) {
    throw new Error('Traffic capacity repair: required sheets missing for ' + storeId);
  }

  var codeRows = codeSheet.getRange(2, 1, Math.max(1, codeSheet.getLastRow() - 1), 5).getValues();
  var sourceRow = 0, source = '', active = false;
  for (var i = 0; i < codeRows.length; i++) {
    if (String(codeRows[i][0] || '').trim() !== 'traffic_daily_sync_v255') continue;
    sourceRow = i + 2;
    source = String(codeRows[i][3] || '');
    active = codeRows[i][4] === true || String(codeRows[i][4]).toUpperCase() === 'TRUE';
    break;
  }
  if (!sourceRow || !active || !source) {
    return {ok:true, skipped:true, storeId:storeId, reason:'active traffic_daily_sync_v255 not found'};
  }

  var dailyPatched = source.indexOf('var dailyClear=Math.max(1,daily.getLastRow()-1,norm.length)') >= 0 &&
    source.indexOf('var dailyNeed=norm.length+1') >= 0;
  var viewPatched = source.indexOf('var viewClear=Math.max(1,view.getLastRow()-2,vr.length)') >= 0 &&
    source.indexOf('var viewNeed=vr.length+2') >= 0;
  var patchStatus = dailyPatched && viewPatched ? 'already_patched' : 'not_needed';
  var backupRow = null;
  if (!dailyPatched || !viewPatched) {
    var dailyOld = 'daily.getRange(2,1,Math.max(1,daily.getMaxRows()-1),20).clearContent();if(norm.length)daily.getRange(2,1,norm.length,20).setValues(norm);';
    var dailyNew = 'var dailyClear=Math.max(1,daily.getLastRow()-1,norm.length);daily.getRange(2,1,dailyClear,20).clearContent();if(norm.length){var dailyNeed=norm.length+1;if(dailyNeed>daily.getMaxRows())daily.insertRowsAfter(daily.getMaxRows(),dailyNeed-daily.getMaxRows());daily.getRange(2,1,norm.length,20).setValues(norm);}';
    var viewOld = 'view.getRange(3,1,Math.max(1,view.getMaxRows()-2),30).clearContent();if(vr.length)view.getRange(3,1,vr.length,30).setValues(vr);';
    var viewNew = 'var viewClear=Math.max(1,view.getLastRow()-2,vr.length);view.getRange(3,1,viewClear,30).clearContent();if(vr.length){var viewNeed=vr.length+2;if(viewNeed>view.getMaxRows())view.insertRowsAfter(view.getMaxRows(),viewNeed-view.getMaxRows());view.getRange(3,1,vr.length,30).setValues(vr);}';
    var marker = "if(!sid||!cid)throw new Error('storeId/clientId missing');";
    if ((dailyPatched || source.split(dailyOld).length === 2) &&
        (viewPatched || source.split(viewOld).length === 2) &&
        source.split(marker).length === 2) {
      var next = source.replace(marker, marker + "if(p.dryRun===true)return{ok:true,dryRun:true,storeId:sid,clientId:cid,grid:{raw:{rows:raw.getMaxRows(),last:raw.getLastRow(),cols:raw.getMaxColumns()},daily:{rows:daily.getMaxRows(),last:daily.getLastRow(),cols:daily.getMaxColumns()},view:{rows:view.getMaxRows(),last:view.getLastRow(),cols:view.getMaxColumns()}}};");
      if (!dailyPatched) next = next.replace(dailyOld, dailyNew);
      if (!viewPatched) next = next.replace(viewOld, viewNew);
      backupRow = backup.getLastRow() + 1;
      if (backupRow > backup.getMaxRows()) {
        backup.insertRowsAfter(backup.getMaxRows(), Math.max(100, backupRow - backup.getMaxRows()));
      }
      backup.getRange(backupRow, 1, 1, 6).setValues([[
        new Date(), 'sheet:' + ss.getId(), 'traffic_daily_sync_v255', 'SERVER_JS', '1', source
      ]]);
      SpreadsheetApp.flush();
      codeSheet.getRange(sourceRow, 4).setValue(next);
      SpreadsheetApp.flush();
      source = next;
      patchStatus = 'patched_and_backed_up';
    } else {
      return {
        ok:true, skipped:true, storeId:storeId, sourceRow:sourceRow,
        reason:'traffic source differs from the reviewed writer; no rows or grid cells changed'
      };
    }
  }

  // Only trailing blank rows are removed. getLastRow includes formulas and values;
  // the writer expands the sheets before later writes, so collection remains open-ended.
  function trim_(sheet) {
    var before = {rows:sheet.getMaxRows(), last:sheet.getLastRow()};
    var target = sellmonitorGithubGridTargetRows_(before.last, 1000, 500);
    if (target < before.rows) sheet.deleteRows(target + 1, before.rows - target);
    return {
      before:before,
      after:{rows:sheet.getMaxRows(), last:sheet.getLastRow()},
      rowsRemoved:Math.max(0, before.rows - sheet.getMaxRows()),
      reserveRows:Math.max(0, sheet.getMaxRows() - sheet.getLastRow())
    };
  }
  var rawResult = trim_(raw);
  var dailyResult = trim_(daily);
  var viewResult = trim_(view);
  SpreadsheetApp.flush();
  return {
    ok:true, storeId:storeId, sourceRow:sourceRow, patchStatus:patchStatus, backupRow:backupRow,
    raw:rawResult, daily:dailyResult, view:viewResult,
    writer:'preserve every populated row; trim only trailing blank grid rows; grow before next write'
  };
}

function sellmonitorGithubExternalDataPlaneInfo_(storeId) {
  if (String(storeId || '').trim() !== 'sanych_wb') return null;
  return {
    status:'EXTERNAL_PARTITIONS_PARTIAL',
    state:'ACTIVE',
    qcStatus:'BLOCKED',
    error:'Legacy workbook exceeds Sheets write capacity; client-queue writes are paused. Traffic and finance are partitioned; remaining daily datasets still require migration.'
  };
}

function sellmonitorGithubProcessClient_(spreadsheetId) {
  var authState = sellmonitorGithubClientStep_('client_auth', function() {
    return sellmonitorGithubEnsureClientAuth_(spreadsheetId);
  });
  var ss = sellmonitorGithubClientStep_('open_client', function() {
    return SpreadsheetApp.openById(spreadsheetId);
  });
  var q = ss.getSheetByName('97_Управление');
  var code = ss.getSheetByName('97_Код');
  if (!q || !code) throw new Error('Client missing 97_Управление/97_Код: ' + spreadsheetId);

  var trafficCapacity = sellmonitorGithubClientStep_('traffic_capacity_repair', function() {
    return sellmonitorGithubRepairTrafficCapacity_(ss);
  });

  sellmonitorGithubClientStep_('ui_onboarding', function() {
    return sellmonitorGithubEnsureUiOnboarding_(ss, q);
  });
  var staleRepaired = sellmonitorGithubClientStep_('stale_queue_repair', function() {
    return sellmonitorGithubRepairStaleRunning_(q);
  });
  var searchLane = sellmonitorGithubClientStep_('search_lane_maintenance', function() {
    return sellmonitorGithubMaintainSearchLane_(ss, q);
  });
  var coreRefresh = sellmonitorGithubClientStep_('core_refresh_schedule', function() {
    return sellmonitorGithubEnsureCoreRefresh_(ss, q);
  });
  var operational = sellmonitorGithubClientStep_('operational_history', function() {
    return sellmonitorGithubEnsureOperationalHistory_(ss, q);
  });
  var qcSync = sellmonitorGithubClientStep_('core_quality_sync', function() {
    return sellmonitorGithubSyncCoreQc_(ss, String(sellmonitorGithubSetting_(ss,'ACTIVE_STORE_ID','')));
  });
  var coreBacklog = sellmonitorGithubClientStep_('core_backlog', function() {
    return sellmonitorGithubCoreBacklog_(q,ss);
  });
  var searchRefresh = coreBacklog.activeCount ? {ok:true,queued:false,skipped:true,reason:'ACTIVE_CORE_BACKLOG'} :
    sellmonitorGithubClientStep_('search_refresh_schedule', function() {
      return sellmonitorGithubEnsureSearchRefresh_(ss, q);
    });
  var adsClusterRefresh = coreBacklog.activeCount ? {ok:true,queued:false,skipped:true,reason:'ACTIVE_CORE_BACKLOG'} :
    sellmonitorGithubClientStep_('ads_cluster_refresh_schedule', function() {
      return sellmonitorGithubEnsureAdsClusterRefresh_(ss, q);
    });

  var processed = 0, last = null;
  while (processed < SMC_GH.MAX_COMMANDS_PER_CLIENT) {
    var row = sellmonitorGithubClientStep_('next_queue_row', function() {
      return sellmonitorGithubNextPendingRow_(q);
    });
    if (!row) break;
    last = sellmonitorGithubClientStep_('queue_row_' + row, function() {
      return sellmonitorGithubExecuteQueueRow_(ss, q, code, row);
    });
    processed++;
  }

  var ready = false;
  var connect = ss.getSheetByName('00_API_Подключение');
  if (connect) {
    var values = sellmonitorGithubClientStep_('read_connection_status', function() {
      return connect.getRange('A17:B25').getDisplayValues();
    });
    var allOk = true;
    for (var i = 0; i < values.length; i++) {
      var label = String(values[i][0] || '');
      var value = String(values[i][1] || '').toUpperCase();
      if (!label) continue;
      if (/QC/.test(label)) {
        if (value !== 'READY' && value !== 'ГОТОВО' && value !== 'PASS') allOk = false;
      } else if (/^\d+\./.test(label)) {
        if (!/(ГОТОВО|READY|OK|ПОДКЛЮЧЕН|ACTIVE)/.test(value)) allOk = false;
      }
    }
    ready = allOk && values.length > 0 && sellmonitorGithubClientStep_('recent_exact_ready', function() {
      return sellmonitorGithubRecentExactReady_(ss, 7);
    });
  }

  return {ok: true, spreadsheetId: spreadsheetId, auth: authState, trafficCapacity: trafficCapacity, processedCommands: processed, staleRepaired: staleRepaired, searchLane: searchLane, coreRefresh: coreRefresh, operational: operational, qcSync: qcSync, coreBacklog: coreBacklog, searchRefresh: searchRefresh, adsClusterRefresh: adsClusterRefresh, last: last, ready: ready};
}

function sellmonitorGithubRepairStaleRunning_(q) {
  var from = 1200, to = Math.min(2023, q.getMaxRows());
  if (to < from) return 0;
  var vals = q.getRange(from, 1, to - from + 1, 8).getValues();
  var now = new Date(), repaired = 0, retried = 0;

  // A new central tick owns the same ScriptLock as the previous tick. Therefore
  // a pre-existing RUNNING row older than a short grace period cannot still be
  // executing in the central worker; it is an orphan left by timeout/termination.
  var retrySafe = {
    mcp_inner_call_v183:1,
    inner_product_harvest_fast_v311:1,
    inner_harvest_to_raw_v217:1,
    finance_period_normalize_incremental_v227:1,
    inner_live_today_sync_v260:1,
    orders_live_fast_v261:1,
    traffic_daily_sync_v255:1,
    wb_ads_bulk_ingest_v167:1,
    rnp_enrichment_sync_v305:1,
    rnp_snapshot_history_v304:1,
    rnp_finance_columns_fast_v307:1,
    rnp_latest_period_inner_sync_v224:1,
    rnp_store_aggregate_v231:1,
    search_position_monitor_sync_v238:1,
    search_intelligence_sync_v240:1,
    search_traffic_intelligence_v271:1,
    search_intelligence_qc_v242:1,
    wb_ads_cluster_intelligence_v1:1,
    __central_github_search__:1,
    __central_wb_search__:1,
    __central_ads_clusters__:1
  };

  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][4] || '') !== 'RUNNING') continue;
    var spec = {};
    try { spec = JSON.parse(String(vals[i][3] || '{}')); } catch (e) {}
    var file = String(spec.file || '');
    var started = vals[i][5] instanceof Date ? vals[i][5] :
      (vals[i][1] instanceof Date ? vals[i][1] : new Date(vals[i][5] || vals[i][1]));
    var age = started instanceof Date && !isNaN(started) ? (now.getTime() - started.getTime()) / 60000 : 999999;
    if (age < 2) continue;

    var row = from + i;
    if (retrySafe[file]) {
      q.getRange(row, 5, 1, 4).setValues([[
        'PENDING','',new Date(),
        'Recovered orphan RUNNING after '+Math.round(age)+'m; same canonical id requeued, no duplicate task.'
      ]]);
      retried++;
    } else {
      q.getRange(row, 5, 1, 4).setValues([[
        'CANCELLED_INTERRUPTED_WORKER','',new Date(),
        'Interrupted RUNNING recovered after '+Math.round(age)+'m; non-idempotent job not auto-replayed.'
      ]]);
    }
    repaired++;
  }
  if (repaired) SpreadsheetApp.flush();
  return {repaired:repaired,retriedSameId:retried};
}

function sellmonitorGithubRecentExactReady_(ss, lookbackDays) {
  var sh = ss.getSheetByName('01_Дни');
  if (!sh) return false;
  var tz = ss.getSpreadsheetTimeZone();
  var lastCol = Math.max(14, sh.getLastColumn());
  var width = Math.min(lastCol - 13, 120);
  if (width <= 0) return false;

  var stat = sh.getRange(1, 14, 1, width).getDisplayValues()[0];
  var head = sh.getRange(2, 14, 1, width).getDisplayValues()[0];
  var byDay = {};
  for (var i = 0; i < head.length; i++) {
    var h = String(head[i] || '').trim();
    var m = h.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!m) continue; // ignore PREVIEW and non-day columns
    byDay[m[3] + '-' + m[2] + '-' + m[1]] = String(stat[i] || '').toUpperCase();
  }

  var n = Math.max(3, Math.min(14, Number(lookbackDays || 7)));
  var now = new Date();
  for (var d = 1; d <= n; d++) {
    var x = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d, 12);
    var key = Utilities.formatDate(x, tz, 'yyyy-MM-dd');
    var st = byDay[key] || '';
    if (!/(🟢|ФАКТ|1\/1)/.test(st)) return false;
    if (/(🔴|НЕТ ФАКТА|Н\/Д|ПРЕДВ)/.test(st)) return false;
  }
  return true;
}


function sellmonitorGithubHydrateCurrentSnapshot_(ss, storeId) {
  var days = ss.getSheetByName('01_Дни');
  var prod = ss.getSheetByName('04_Товары');
  if (!days || !prod || days.getLastRow() < 3 || prod.getLastRow() < 2) {
    return {ok:true, skipped:true, reason:'days/products unavailable'};
  }

  var pm = {};
  var pv = prod.getRange(2,1,prod.getLastRow()-1,21).getValues();
  pv.forEach(function(r) {
    var nm = String(r[1] || '').trim();
    if (!nm) return;
    pm[nm] = {
      rating: r[11] === '' || r[11] == null ? '' : Number(r[11]),
      stock: r[15] === '' || r[15] == null ? '' : Number(r[15])
    };
  });

  var star = {};
  var rs = ss.getSheetByName('84_Рейтинг_срез');
  if (rs && rs.getLastRow() > 1) {
    rs.getRange(2,1,rs.getLastRow()-1,12).getValues().forEach(function(r) {
      var nm = String(r[0] || '').trim();
      if (!nm) return;
      star[nm] = {
        rating_rating:r[3], rating_5:r[4], rating_4:r[5], rating_3:r[6],
        rating_2:r[7], rating_1:r[8]
      };
    });
  }

  var n = days.getLastRow() - 2;
  var meta = days.getRange(3,1,n,9).getValues();
  var cur = days.getRange(3,13,n,1).getValues();
  var changed = 0, stockSum = 0, stockCount = 0;
  Object.keys(pm).forEach(function(nm) {
    var v = pm[nm].stock;
    if (v !== '' && isFinite(v)) { stockSum += Number(v); stockCount++; }
  });

  for (var i=0; i<n; i++) {
    var level = String(meta[i][0] || '');
    var nm = String(meta[i][5] || '').trim();
    var code = String(meta[i][8] || '').trim();
    var v = '';

    if (level === 'SKU' && nm && code === 'stocks_Store_4' && pm[nm] && pm[nm].stock !== '') {
      v = pm[nm].stock;
    } else if (level === 'МАГАЗИН' && code === 'stocks_Store_4' && stockCount) {
      v = stockSum;
    } else if (level === 'SKU' && nm && code === 'rating_rating' && pm[nm] && pm[nm].rating !== '') {
      v = pm[nm].rating;
    } else if (level === 'SKU' && nm && /^rating_[1-5]$/.test(code) && star[nm] && star[nm][code] !== '' && star[nm][code] != null) {
      v = star[nm][code];
    } else if (level === 'SKU' && nm && code === 'rating_rating' && star[nm] && star[nm].rating_rating !== '' && star[nm].rating_rating != null) {
      v = star[nm].rating_rating;
    } else {
      continue;
    }
    if (String(cur[i][0]) !== String(v)) {
      cur[i][0] = v;
      changed++;
    }
  }
  if (changed) {
    days.getRange(3,13,n,1).setValues(cur);
    SpreadsheetApp.flush();
  }
  return {ok:true, storeId:storeId, changed:changed, productCount:Object.keys(pm).length, stockSkuCount:stockCount};
}


function sellmonitorGithubSyncCoverageBoard_(ss, storeId) {
  var sh=ss.getSheetByName('00_Покрытие_фактов');
  var fin=ss.getSheetByName('84_Финансы_периоды');
  var cat=ss.getSheetByName('04_Товары');
  var set=ss.getSheetByName('99_Настройки');
  if (!sh || !fin || !set) return {ok:true,skipped:true,reason:'coverage inputs missing'};

  var tz=ss.getSpreadsheetTimeZone();
  var sv=set.getRange(1,1,Math.max(1,set.getLastRow()),2).getDisplayValues(), cfg={};
  sv.forEach(function(r){ if(r[0]) cfg[String(r[0]).trim()]=String(r[1]||'').trim(); });
  var storeName=cfg.STORE_NAME || storeId;
  function dk(v) {
    if (v instanceof Date) return Utilities.formatDate(v,tz,'yyyy-MM-dd');
    var s=String(v||'').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);
    var m=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    return m ? m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2) : '';
  }
  function dateObj(s){ return new Date(s+'T12:00:00'); }

  var byDay={}, firstSeen={}, n=Math.max(0,fin.getLastRow()-1);
  if (n) {
    var core=fin.getRange(2,1,n,7).getValues();
    var trust=fin.getRange(2,39,n,1).getDisplayValues();
    for (var i=0;i<n;i++) {
      if (String(core[i][0]||'')!==storeId || String(trust[i][0]||'')!=='FACTUAL_INNER_ANALYTICS') continue;
      var f=dk(core[i][3]), t=dk(core[i][4]), days=Number(core[i][5]||0), nm=String(core[i][6]||'').trim();
      if (!f || !nm || days!==1) continue;
      var expected=new Date(dateObj(f)); expected.setDate(expected.getDate()+1);
      if (dk(expected)!==t) continue;
      (byDay[f]||(byDay[f]={}))[nm]=1;
      if (!firstSeen[nm] || f<firstSeen[nm]) firstSeen[nm]=f;
    }
  }

  var catalogIds={}, catalogRows=cat?Math.max(0,cat.getLastRow()-1):0;
  if (cat && catalogRows) {
    // B:T = NM ID through last Sellmonitor refresh; the date is column T.
    cat.getRange(2,2,catalogRows,19).getDisplayValues().forEach(function(r) {
      var nm=String(r[0]||'').trim(), seen=dk(r[18]);
      if (!/^\d+$/.test(nm)) return;
      catalogIds[nm]=1;
      if (!firstSeen[nm]) firstSeen[nm]=seen || Utilities.formatDate(new Date(),tz,'yyyy-MM-dd');
    });
  }

  var today=new Date(), end=new Date(today.getFullYear(),today.getMonth(),today.getDate()-1,12);
  var start=new Date(end); start.setDate(start.getDate()-29);
  var days=[], maxExpected=0, lastComplete='', problem=[];
  for(var d=new Date(start); d<=end; d.setDate(d.getDate()+1)){
    var key=Utilities.formatDate(d,tz,'yyyy-MM-dd');
    var actual=byDay[key]||{}, expectedIds={};
    Object.keys(actual).forEach(function(nm){expectedIds[nm]=1;});
    Object.keys(catalogIds).forEach(function(nm) {
      if (firstSeen[nm] && firstSeen[nm]<=key) expectedIds[nm]=1;
    });
    var expectedCount=Object.keys(expectedIds).length;
    var actualIds=Object.keys(actual), missingIds=Object.keys(expectedIds).filter(function(nm){return !actual[nm];});
    var actualCount=actualIds.length, complete=expectedCount>0 && actualCount===expectedCount;
    if (expectedCount>maxExpected) maxExpected=expectedCount;
    if (complete) lastComplete=key;
    if (!complete) problem.push({key:key,count:actualCount,expected:expectedCount});
    days.push({key:key,count:actualCount,expected:expectedCount,missing:missingIds,complete:complete});
  }

  sh.getRange('B2').setValue(storeName);
  sh.getRange('E2').setValue(lastComplete?dateObj(lastComplete):'');
  sh.getRange('H2').setValue(problem.length);
  sh.getRange('A3').setValue('Окно контроля');
  sh.getRange('B3').setValue('Последние 30 дней');
  sh.getRange('D3').setValue('SKU в каталоге сейчас');
  sh.getRange('E3').setValue(Object.keys(catalogIds).length);
  sh.getRange('G3').setValue('Дней неполных');
  sh.getRange('H3').setValue(problem.length);
  sh.getRange('A4').setValue('Проблемные даты · 30 дней');
  sh.getRange('B4').setValue(problem.length?problem.slice(-12).map(function(x){return x.key.slice(8,10)+'.'+x.key.slice(5,7)+' '+x.count+'/'+x.expected;}).join('  |  '):'—');

  sh.getRange(8,1,1,10).setValues([['Дата','Магазин','SKU-факты','Ожидаемо SKU','Покрытие SKU','Статус факта','Строгий запасной источник','Комментарий','Что проверить','Источник']]);
  if (sh.getLastRow()>8) sh.getRange(9,1,sh.getLastRow()-8,10).clearContent();

  var out=[];
  days.slice().reverse().forEach(function(x){
    var pct=x.expected?x.count/x.expected:0;
    var status=x.expected===0?'⚪ НЕТ СОСТАВА КАТАЛОГА':
      (x.count===0?'🔴 НЕТ ФАКТА':(x.complete?'🟢 ПОЛНЫЙ ФАКТ':'🟠 ЧАСТИЧНО'));
    var missingText=x.missing.length?x.missing.slice(0,12).join(', ')+(x.missing.length>12?' … ещё '+(x.missing.length-12):''):'';
    out.push([
      dateObj(x.key),storeName,x.count,x.expected,pct,status,'—',
      x.expected===0?'Не удалось определить ожидаемый набор артикулов':
        (x.complete?'Все ожидаемые SKU имеют фактическую строку':
          (x.count===0?'Нет trusted daily FACTUAL_INNER_ANALYTICS':
            'Есть факты, но нет строк по '+x.missing.length+' SKU')),
      x.complete?'—':(missingText||'Проверить даты и состав каталога'),
      'Sellmonitor Inner · FACTUAL_INNER_ANALYTICS'
    ]);
  });
  if(out.length) sh.getRange(9,1,out.length,10).setValues(out);
  if(out.length) { sh.getRange(9,1,out.length,1).setNumberFormat('dd.mm.yyyy'); sh.getRange(9,5,out.length,1).setNumberFormat('0.0%'); }
  SpreadsheetApp.flush();
  return {ok:true,storeId:storeId,lastComplete:lastComplete,maxExpectedSku:maxExpected,catalogSkuCount:Object.keys(catalogIds).length,problemDays:problem.length,windowDays:days.length};
}
function sellmonitorGithubEnsureOperationalHistory_(ss, q) {
  var set = ss.getSheetByName('99_Настройки');
  if (!set) return {ok:true, skipped:true, reason:'settings missing'};
  var vals = set.getRange(1,1,Math.max(1,set.getLastRow()),2).getDisplayValues();
  var cfg = {};
  vals.forEach(function(r){ if (r[0]) cfg[String(r[0]).trim()] = String(r[1] || '').trim(); });
  var storeId = cfg.ACTIVE_STORE_ID || '';
  if (!storeId) return {ok:true, skipped:true, reason:'ACTIVE_STORE_ID missing'};

  var props = sellmonitorClientProperties_(ss.getId());
  var now = Date.now();
  var coverage = {ok:true,skipped:true,reason:'fresh'};
  var coverageAt = Number(props.getProperty('SMC_COVERAGE_BOARD_AT_MS') || 0);
  if (!coverageAt || now-coverageAt >= 15*60000) {
    coverage = sellmonitorGithubSyncCoverageBoard_(ss, storeId);
    props.setProperty('SMC_COVERAGE_BOARD_AT_MS', String(now));
  }
  var lastHydrate = Number(props.getProperty('SMC_OPERATIONAL_HYDRATE_AT_MS') || 0);
  var hydrate = {ok:true, skipped:true, reason:'fresh'};
  if (!lastHydrate || now-lastHydrate >= 30*60000) {
    hydrate = sellmonitorGithubHydrateCurrentSnapshot_(ss, storeId);
    props.setProperty('SMC_OPERATIONAL_HYDRATE_AT_MS', String(now));
  }

  var from=1200, to=Math.min(2023,q.getMaxRows());
  var active = {};
  if (to >= from) {
    var qa=q.getRange(from,1,to-from+1,5).getValues();
    qa.forEach(function(r) {
      var st=String(r[4] || '');
      if (['PENDING','RUNNING','NEW','SCHEDULED'].indexOf(st)<0) return;
      try {
        var s=JSON.parse(String(r[3] || '{}'));
        if (s.file) active[String(s.file)] = true;
      } catch(e) {}
    });
  }

  function queue_(tag,file,payload) {
    if (active[file]) return 0;
    var row=sellmonitorGithubQueueSlot_(ss,q);
    if (!row) return 0;
    q.getRange(row,1,1,5).setValues([[
      'AUTO-'+tag+'-'+storeId+'-'+Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'yyyyMMdd-HHmmss'),
      new Date(),'RUN_REMOTE',
      JSON.stringify({file:file,entrypoint:'REMOTE_MAIN',payload:payload || {storeId:storeId}}),
      'PENDING'
    ]]);
    active[file]=true;
    return row;
  }

  var queued = {};

  // D-1 coverage is core work. Keep exactly one watchdog alive even when a
  // previous repair stopped cleanly on PARTIAL_INNER_ANALYTICS.
  var d1At = Number(props.getProperty('SMC_D1_WATCHDOG_AT_MS') || 0);
  if ((!d1At || now-d1At >= 15*60000) && !active.d1_gap_watchdog_v310) {
    var d1r=queue_('D1-GAP','d1_gap_watchdog_v310',{storeId:storeId,lookback:14});
    if (d1r) { queued.d1Watchdog=d1r; props.setProperty('SMC_D1_WATCHDOG_AT_MS',String(now)); }
  }

  // Current operational facts bypass long full-sync/backfill lanes.
  var liveAt = Number(props.getProperty('SMC_LIVE_TODAY_AT_MS') || 0);
  if ((!liveAt || now-liveAt >= 15*60000) && !active.inner_live_today_sync_v260) {
    var lr=queue_('LIVE-TODAY','inner_live_today_sync_v260',{storeId:storeId});
    if (lr) { queued.liveToday=lr; props.setProperty('SMC_LIVE_TODAY_AT_MS',String(now)); }
  }

  var trafficAt = Number(props.getProperty('SMC_TRAFFIC_REFRESH_AT_MS') || 0);
  if ((!trafficAt || now-trafficAt >= 60*60000) && !active.traffic_refresh_enqueue_v256) {
    var tr=queue_('TRAFFIC-REFRESH','traffic_refresh_enqueue_v256',{storeId:storeId});
    if (tr) { queued.traffic=tr; props.setProperty('SMC_TRAFFIC_REFRESH_AT_MS',String(now)); }
  }

  var snapAt = Number(props.getProperty('SMC_SNAPSHOT_HISTORY_AT_MS') || 0);
  if ((!snapAt || now-snapAt >= 60*60000) && !active.rnp_snapshot_history_v304) {
    var sr=queue_('SNAPSHOT-HISTORY','rnp_snapshot_history_v304',{storeId:storeId});
    if (sr) { queued.snapshot=sr; props.setProperty('SMC_SNAPSHOT_HISTORY_AT_MS',String(now)); }
  }

  var enrAt = Number(props.getProperty('SMC_RNP_ENRICH_AT_MS') || 0);
  if ((!enrAt || now-enrAt >= 60*60000) && !active.rnp_enrichment_sync_v305) {
    var er=queue_('RNP-ENRICH','rnp_enrichment_sync_v305',{storeId:storeId,sheetIndex:0,offset:0,chunkRows:150});
    if (er) { queued.enrichment=er; props.setProperty('SMC_RNP_ENRICH_AT_MS',String(now)); }
  }

  SpreadsheetApp.flush();
  return {ok:true,storeId:storeId,coverage:coverage,hydrate:hydrate,queued:queued};
}

function sellmonitorGithubNextPendingRow_(q) {
  var from = 1200;
  var to = Math.min(2023, q.getMaxRows());
  if (to < from) return 0;
  var vals = q.getRange(from, 1, to - from + 1, 8).getValues();
  var now = new Date().getTime(), best = null;

  function priority_(id, file, spec) {
    id = String(id || '');
    file = String(file || '');
    spec = spec || {};

    // Authentication/onboarding must outrank every data job; without it no factual source can recover.
    if (file === 'client_onboard_stage1_v1') return -4;
    // Emergency/current facts: never wait behind historical RNP, ads or SEO.
    if (/^ADS-VERIFY-/.test(id)) return -3;
    if (/^FORCE-SEARCH-/.test(id)) return -2;
    if (
      file === 'snapshot_products_safe_v129'
      || file === '__central_inner_catalog__'
      || file === 'inner_sku_rnp_layout_v300'
      || /^AUTO-SNAPSHOT-/.test(id)
      || /^AUTO-INNER-CATALOG-/.test(id)
    ) return -1;

    // P0: dependencies that actually create yesterday's factual finance.
    // A D-1 gate must never outrank its own source/parser/normalizer.
    if (file === 'daily_prevday_close_v268') return 0;
    if (/^D1-/.test(id) && file === 'mcp_inner_call_v183') return 0;
    if ([
      'inner_product_harvest_fast_v311',
      'inner_harvest_to_raw_v217',
      'finance_period_normalize_incremental_v227'
    ].indexOf(file) >= 0) return 0;

    // P1: D-1 coordination + current operational facts + critical post steps.
    // Gate retries are intentionally below their dependencies so PROD/PARSE/NORM
    // and RNP post jobs can finish instead of being starved by a 30s retry loop.
    if ([
      'daily_prevday_gate_v269',
      'daily_prevday_gate_v312',
      'd1_gap_watchdog_v310',
      'inner_prevday_preview_v270',
      'inner_live_today_sync_v260',
      'rnp_finance_columns_fast_v307',
      'rnp_latest_period_inner_sync_v224',
      'rnp_period_headers_sync_v198',
      'rnp_store_aggregate_v231',
      'finance_daily_coverage_guard_v226',
      'coverage_freshness_sync_v161',
      'connection_status_sync_v192'
    ].indexOf(file) >= 0) return 1;
    if (/^orders_/.test(file) || file === 'k2_inventory_pool_sync_v246') return 1;

    // P2: current factual advertising/traffic + snapshot history. Materializing an
    // already-fetched search snapshot into the store-aware history is local and cheap.
    if (['traffic_daily_sync_v255','wb_ads_bulk_ingest_v167','traffic_refresh_enqueue_v256','traffic_refresh_gate_v257','rnp_snapshot_history_v304','search_position_monitor_sync_v238'].indexOf(file) >= 0) return 2;
    if (/^(ads_|calculator_ads_|quality_ads_|traffic_|wb_ads_)/.test(file) && file !== 'wb_ads_cluster_intelligence_v1') return 2;

    // P3: historical enrichment is useful but must never delay live/D-1.
    if (file === 'rnp_enrichment_sync_v305') return 3;
    if (file === 'store_autopilot_v207') return 3;

    // P5: search snapshots/intelligence are derived monitoring work.
    if ([
      '__central_github_search__',
      '__central_wb_search__',
      'search_snapshot_config_v235',
      'search_intelligence_sync_v240',
      'search_traffic_intelligence_v271',
      'search_intelligence_qc_v242'
    ].indexOf(file) >= 0) return 5;

    // P6: ads-cluster/competitor/cosmetic derived work stays last.
    if (file === 'wb_ads_cluster_intelligence_v1' || file === '__central_ads_clusters__') return 6;

    // P4: orchestration/backfill that can create more work.
    if ([
      'store_autopilot_v207',
      'queue_scheduler_tick_v263',
      'store_full_sync_gate_v248',
      'inner_backfill_gate_v250',
      'inner_backfill_enqueue_v185'
    ].indexOf(file) >= 0) return 4;

    // P6: competitor/cosmetic/derived work stays last.
    if (/^(search_competitor_|snapshot_)/.test(file) || /^SEARCH-COMP/.test(id)) return 6;
    if (/^search_/.test(file) || /^SEARCH-/.test(id)) return 5;

    return 4;
  }

  for (var i = 0; i < vals.length; i++) {
    var cmd = String(vals[i][2] || '');
    var st = String(vals[i][4] || '');
    if (cmd !== 'RUN_REMOTE') continue;
    if (st !== 'PENDING' && st !== 'NEW' && st !== 'SCHEDULED') continue;

    var due = vals[i][1] instanceof Date ? vals[i][1].getTime() : new Date(vals[i][1]).getTime();
    if (st === 'SCHEDULED' && isFinite(due) && due > now) continue;

    var spec = {};
    try { spec = JSON.parse(String(vals[i][3] || '{}')); } catch (e) {}
    var id = String(vals[i][0] || '');
    var file = String(spec.file || '');
    var p = priority_(id, file, spec);
    var ageKey = isFinite(due) ? due : 0;

    if (!best || p < best.priority || (p === best.priority && ageKey < best.ageKey) ||
        (p === best.priority && ageKey === best.ageKey && i < best.i)) {
      best = {row: from + i, priority: p, ageKey: ageKey, i: i};
    }
  }
  return best ? best.row : 0;
}

function sellmonitorGithubEnsureUiOnboarding_(ss, q) {
  var ui = ss.getSheetByName('00_API_Подключение');
  var set = ss.getSheetByName('99_Настройки');
  if (!ui || !set || ui.getRange('A15').getValue() !== true) return {ok:true, armed:false};

  function setting(k) {
    var v = set.getRange(1, 1, Math.max(1, set.getLastRow()), 2).getDisplayValues();
    for (var i = 0; i < v.length; i++) if (String(v[i][0]) === k) return String(v[i][1] || '').trim();
    return '';
  }

  var storeId = setting('ACTIVE_STORE_ID');
  var storeName = setting('STORE_NAME') || String(ui.getRange('B5').getDisplayValue() || '').trim();
  var profile = setting('FBS_CLIENT_ID');
  if (!storeId || !storeName || !profile) return {ok:false, armed:true, reason:'store/profile settings missing'};

  var from = 1200, to = Math.min(2023, q.getMaxRows());
  var vals = q.getRange(from, 1, to - from + 1, 5).getValues();
  var prefix = 'ONBOARD-' + storeId + '-';
  for (var i = 0; i < vals.length; i++) {
    var id = String(vals[i][0] || '');
    var st = String(vals[i][4] || '');
    if (id.indexOf(prefix) === 0 && (st === 'PENDING' || st === 'RUNNING' || st === 'NEW' || st === 'SCHEDULED')) {
      return {ok:true, armed:true, deduped:true, row:from+i};
    }
  }

  var slot = sellmonitorGithubQueueSlot_(ss, q);
  if (!slot) return {ok:false, armed:true, reason:'worker-safe queue full with no terminal row to recycle'};

  q.getRange(slot, 1, 1, 5).setValues([[
    prefix + Date.now(),
    new Date(),
    'RUN_REMOTE',
    JSON.stringify({file:'client_onboard_stage1_v1',entrypoint:'REMOTE_MAIN',payload:{storeId:storeId,storeName:storeName,profile:profile}}),
    'PENDING'
  ]]);
  SpreadsheetApp.flush();
  return {ok:true, armed:true, queued:true, row:slot};
}

function sellmonitorGithubExecuteQueueRow_(ss, q, codeSheet, row) {
  var data = q.getRange(row, 1, 1, 8).getValues()[0];
  var id = String(data[0] || ('GH-' + row));
  var cmd = String(data[2] || '');
  var specText = String(data[3] || '{}');
  if (cmd !== 'RUN_REMOTE') throw new Error('Unsupported queue command: ' + cmd);

  q.getRange(row, 5, 1, 2).setValues([['RUNNING', new Date()]]);
  SpreadsheetApp.flush();

  try {
    var spec = JSON.parse(specText || '{}');
    var file = String(spec.file || '').trim();
    var entrypoint = String(spec.entrypoint || 'REMOTE_MAIN').trim();
    if (!file) throw new Error('RUN_REMOTE file missing');
    if (file === '__central_ads_clusters__') {
      var adsClusterResult = sellmonitorGithubRefreshAdsClusters_(ss, spec.payload || {});
      q.getRange(row,5,1,4).setValues([['DONE', data[5] || new Date(), new Date(), sellmonitorGithubJson_(adsClusterResult)]]);
      sellmonitorGithubLog_(SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID), ss.getId(), file, 'DONE', id, adsClusterResult);
      return {id:id,file:file,ok:true,result:adsClusterResult};
    }
    if (file === '__central_github_search__') {
      var githubSearchResult = sellmonitorGithubRefreshGithubSearch_(ss, spec.payload || {});
      q.getRange(row,5,1,4).setValues([['DONE', data[5] || new Date(), new Date(), sellmonitorGithubJson_(githubSearchResult)]]);
      sellmonitorGithubLog_(SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID), ss.getId(), file, 'DONE', id, githubSearchResult);
      return {id:id,file:file,ok:true,result:githubSearchResult};
    }
    if (file === '__central_wb_search__') {
      var wbSearchResult = sellmonitorGithubRefreshWbSearch_(ss, spec.payload || {});
      wbSearchResult.chainedMonitor = sellmonitorGithubChainSearchMonitor_(ss, q, String((spec.payload || {}).storeId || ''));
      q.getRange(row,5,1,4).setValues([['DONE', data[5] || new Date(), new Date(), sellmonitorGithubJson_(wbSearchResult)]]);
      sellmonitorGithubLog_(SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID), ss.getId(), file, 'DONE', id, wbSearchResult);
      return {id:id,file:file,ok:true,result:wbSearchResult};
    }
    if (file === '__central_inner_catalog__') {
      var centralResult = sellmonitorGithubRefreshInnerCatalog_(ss, String((spec.payload || {}).storeId || ''));
      sellmonitorClientProperties_(ss.getId()).setProperty('SMC_CORE_REFRESH_AT_MS', String(Date.now()));
      var centralStatus = centralResult.skuComplete
        ? (Number(centralResult.missingMetadataCount || 0) ? 'DONE_PARTIAL_METADATA' : 'DONE')
        : 'ERROR';
      q.getRange(row,5,1,4).setValues([[centralStatus, data[5] || new Date(), new Date(), sellmonitorGithubJson_(centralResult)]]);
      sellmonitorGithubLog_(SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID), ss.getId(), file, centralStatus, id, centralResult);
      return {id:id,file:file,ok:true,result:centralResult};
    }
    if (file === 'k2_inventory_pool_sync_v246') {
      var cfg = ss.getSheetByName('99_Настройки');
      var hasK2 = false;
      if (cfg) {
        var cv = cfg.getRange(1,1,Math.max(1,cfg.getLastRow()),2).getDisplayValues();
        for (var ci=0; ci<cv.length; ci++) {
          if (String(cv[ci][0] || '').trim() === 'K2_SOURCE_SPREADSHEET_ID' && String(cv[ci][1] || '').trim()) {
            hasK2 = true; break;
          }
        }
      }
      if (!hasK2) {
        var skipped = {ok:true, skipped:true, reason:'K2_SOURCE_SPREADSHEET_ID not configured for this cabinet'};
        q.getRange(row,5,1,4).setValues([['DONE', data[5] || new Date(), new Date(), sellmonitorGithubJson_(skipped)]]);
        sellmonitorGithubLog_(SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID), ss.getId(), file, 'DONE', id, skipped);
        return {id:id, file:file, ok:true, result:skipped};
      }
    }
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(entrypoint)) throw new Error('Invalid entrypoint: ' + entrypoint);

    var source = sellmonitorGithubLoadSource_(codeSheet, file);
    source = sellmonitorGithubRebindSource_(source, ss.getId());
    var payload = spec.payload || {};
    var __SM_PAYLOAD__ = payload;
    var wrapped = '(function(__payload){\n' + source + '\n;return ' + entrypoint + '(__payload);\n})(__SM_PAYLOAD__)';
    var result = eval(wrapped);
    if (file === 'inner_live_today_sync_v260' && result && result.ok === true) {
      result.hourly = sellmonitorGithubCaptureHourlyLive_(ss, String((spec.payload || {}).storeId || sellmonitorGithubSetting_(ss,'ACTIVE_STORE_ID','')));
    }
    if (file === 'inner_sku_rnp_layout_v300' && result && result.ok === true) {
      result.innerStocks = sellmonitorGithubSyncStocksFromInner_(ss);
    }
    if (file === 'snapshot_products_safe_v129' && result && result.ok === true) {
      sellmonitorClientProperties_(ss.getId()).setProperty('SMC_CORE_REFRESH_AT_MS', String(Date.now()));
    }
    if (file === 'search_snapshot_config_v235' && result && result.ok === true) {
      var searchStoreId=String((spec.payload || {}).storeId || '');
      result.chainedMonitor=sellmonitorGithubChainSearchMonitor_(ss,q,searchStoreId);
    }
    if (file === 'search_position_monitor_sync_v238' && result && result.ok === true) {
      sellmonitorClientProperties_(ss.getId()).setProperty('SMC_SEARCH_REFRESH_AT_MS', String(Date.now()));
    }
    var resultText = sellmonitorGithubJson_(result);

    q.getRange(row, 5, 1, 4).setValues([['DONE', data[5] || new Date(), new Date(), resultText]]);
    sellmonitorGithubLog_(
      SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID),
      ss.getId(),
      file,
      'DONE',
      id,
      result
    );
    return {id: id, file: file, ok: true, result: result};
  } catch (e) {
    var msg = String(e && (e.stack || e.message) || e).slice(0, SMC_GH.MAX_RESULT_CHARS);
    var queueFile = String(file || 'unknown').replace(/[^A-Za-z0-9_-]/g,'').slice(0,80);
    var taggedMessage = 'QUEUE_FILE[' + queueFile + ']: ' + msg;
    q.getRange(row, 5, 1, 4).setValues([['ERROR', data[5] || new Date(), new Date(), taggedMessage]]);
    throw new Error(taggedMessage);
  }
}

function sellmonitorGithubLoadSource_(codeSheet, file) {
  var canonical = {
    mcp_inner_call_v183: 1,
    store_autopilot_v207: 1,
    search_monitor_refresh_gate_v214: 1,
    daily_prevday_close_v268: 1,
    daily_prevday_gate_v269: 1,
    daily_prevday_gate_v312: 1,
    inner_product_harvest_fast_v311: 1,
    inner_sku_rnp_layout_v300: 1,
    rnp_snapshot_history_v304: 1,
    rnp_enrichment_sync_v305: 1,
    rnp_finance_columns_fast_v307: 1,
    traffic_refresh_enqueue_v256: 1,
    traffic_refresh_gate_v257: 1,
    traffic_daily_sync_v255: 1,
    wb_ads_bulk_ingest_v167: 1,
    inner_live_today_sync_v260: 1,
    orders_live_fast_v261: 1,
    d1_gap_watchdog_v310: 1
  };

  function collect_(sheet) {
    if (!sheet) return [];
    var lr = sheet.getLastRow();
    if (lr < 2) return [];
    var vals = sheet.getRange(2, 1, lr - 1, 6).getValues();
    var parts = [];
    vals.forEach(function(r, i) {
      var name = String(r[0] || '').trim();
      var enabled = r[4] === true || String(r[4]).toUpperCase() === 'TRUE';
      if (name !== file || !enabled) return;
      var part = Number(r[2]);
      if (!isFinite(part) || part <= 0) part = i + 1;
      parts.push({part: part, code: String(r[3] || '')});
    });
    parts.sort(function(a, b) { return a.part - b.part; });
    return parts;
  }

  var parts = [];
  if (canonical[file]) {
    var master = SpreadsheetApp.openById('1z5mewokRdEDfzXacyevXvCpHCuO_pbQs6nDJVhuextQ');
    parts = collect_(master.getSheetByName('97_Код'));
    if (!parts.length) throw new Error('Canonical production code missing: ' + file);
  } else {
    parts = collect_(codeSheet);
  }

  if (!parts.length) throw new Error('Active code not found: ' + file);
  var loadedSource = parts.map(function(x) { return x.code; }).join('\n');
  if (file === 'inner_product_harvest_fast_v311') {
    var targetNeedle = "String(r[1])!=='get_product_list'";
    var sameNeedle = "String(z[1])==='get_product_list'";
    if (loadedSource.split(targetNeedle).length !== 2 || loadedSource.split(sameNeedle).length !== 2) {
      throw new Error('Inner product parser source alias patch anchor mismatch');
    }
    loadedSource = loadedSource
      .replace(targetNeedle, "['get_product_list','analytics_get_product_list'].indexOf(String(r[1]))<0")
      .replace(sameNeedle, "['get_product_list','analytics_get_product_list'].indexOf(String(z[1]))>=0");
  }
  if (['mcp_inner_call_v183','inner_live_today_sync_v260','inner_live_today_probe_v259'].indexOf(file) >= 0 && loadedSource.indexOf('SMC_DNS_FETCH_RETRY_V1') < 0) {
    if (loadedSource.indexOf('UrlFetchApp.fetch(') < 0) throw new Error('Sellmonitor source fetch wrapper anchor missing: ' + file);
    loadedSource = '/* SMC_DNS_FETCH_RETRY_V1 */\n' + loadedSource.replace(/UrlFetchApp\.fetch\(/g,'sellmonitorGithubFetchWithDnsRetry_(');
  }
  return loadedSource;
}

function sellmonitorGithubRebindSource_(source, spreadsheetId) {
  var id = JSON.stringify(String(spreadsheetId));
  return String(source)
    .replace(/SpreadsheetApp\.getActiveSpreadsheet\(\)/g, 'SpreadsheetApp.openById(' + id + ')')
    .replace(/SpreadsheetApp\.getActive\(\)/g, 'SpreadsheetApp.openById(' + id + ')')
    .replace(/PropertiesService\.getScriptProperties\(\)/g, 'sellmonitorClientProperties_(' + id + ')')
    .replace(/LockService\.getDocumentLock\(\)/g, 'LockService.getScriptLock()');
}

function sellmonitorClientProperties_(spreadsheetId) {
  var primary = PropertiesService.getUserProperties();
  var legacy = PropertiesService.getScriptProperties();
  var prefix = 'SMC__' + String(spreadsheetId) + '__';
  function key(k) { return prefix + String(k); }
  function migrateOne(k) {
    var kk = key(k), v = primary.getProperty(kk);
    if (v != null) return v;
    v = legacy.getProperty(kk);
    if (v != null) {
      primary.setProperty(kk, String(v));
      return v;
    }
    // Sanych predates per-client namespacing. Its public Sellmonitor MCP token
    // is a real legacy credential and may be migrated once into the client scope.
    // Inner OAuth tokens are intentionally NOT treated as public-MCP tokens.
    if (
      String(spreadsheetId) === '1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI'
      && String(k) === 'SM_MCP_ACCESS_TOKEN'
    ) {
      v = legacy.getProperty('SM_MCP_ACCESS_TOKEN');
      if (v != null) {
        primary.setProperty(kk, String(v));
        return v;
      }
    }
    // Migrate only explicit client-scoped legacy keys; preserve old values.
    var legacyKeysByClient = {};
    legacyKeysByClient['1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo'] = [
      'FBS_CLIENT__AIR__WB_API_TOKEN'
    ];
    legacyKeysByClient['1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64'] = [
      'FBS_CLIENT__FBS_14I5XGBA9NIG__WB_API_TOKEN'
    ];
    legacyKeysByClient['1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI'] = [
      'FBS_CLIENT__SANYCH__WB_API_TOKEN',
      'SM_INNER_MCP_ACCESS_TOKEN',
      'SM_INNER_MCP_REFRESH_TOKEN',
      'SM_INNER_MCP_EXPIRES_AT',
      'SM_INNER_MCP_CLIENT_ID',
      'SM_INNER_MCP_TOKEN_ENDPOINT'
    ];
    var allowedLegacyKeys = legacyKeysByClient[String(spreadsheetId)] || [];
    if (allowedLegacyKeys.indexOf(String(k)) >= 0) {
      v = legacy.getProperty(String(k));
      if (v != null) {
        primary.setProperty(kk, String(v));
        return v;
      }
    }
    return null;
  }
  return {
    getProperty: function(k) { return migrateOne(k); },
    setProperty: function(k, v) {
      primary.setProperty(key(k), String(v));
      return this;
    },
    deleteProperty: function(k) {
      primary.deleteProperty(key(k));
      legacy.deleteProperty(key(k));
      return this;
    },
    getProperties: function() {
      var out = {}, a = legacy.getProperties(), b = primary.getProperties();
      Object.keys(a).forEach(function(k) {
        if (k.indexOf(prefix) === 0) out[k.slice(prefix.length)] = a[k];
      });
      Object.keys(b).forEach(function(k) {
        if (k.indexOf(prefix) === 0) out[k.slice(prefix.length)] = b[k];
      });
      Object.keys(out).forEach(function(k) {
        if (primary.getProperty(key(k)) == null) primary.setProperty(key(k), String(out[k]));
      });
      return out;
    },
    setProperties: function(obj, deleteOthers) {
      if (deleteOthers) this.deleteAllProperties();
      var out = {};
      Object.keys(obj || {}).forEach(function(k) { out[key(k)] = String(obj[k]); });
      primary.setProperties(out, false);
      return this;
    },
    deleteAllProperties: function() {
      var a = legacy.getProperties(), b = primary.getProperties();
      Object.keys(a).forEach(function(k) { if (k.indexOf(prefix) === 0) legacy.deleteProperty(k); });
      Object.keys(b).forEach(function(k) { if (k.indexOf(prefix) === 0) primary.deleteProperty(k); });
      return this;
    }
  };
}

function sellmonitorGithubFetchWithDnsRetry_(url, options) {
  var waits=[1000,2000,4000,8000,12000],lastError=null;
  for(var attempt=0;attempt<=waits.length;attempt++){
    try{return UrlFetchApp.fetch(url,options);}
    catch(e){
      lastError=e;
      var message=String(e&&(e.message||e.stack)||e);
      var dnsUnavailable=/Address unavailable|Could not resolve|Temporary failure in name resolution|UnknownHost/i.test(message);
      if(!dnsUnavailable||attempt===waits.length)throw new Error('SELLMONITOR_DNS_RETRY_EXHAUSTED attempts='+(attempt+1)+'; '+message.slice(0,240));
      Utilities.sleep(waits[attempt]);
    }
  }
  throw lastError||new Error('SELLMONITOR_DNS_RETRY_EXHAUSTED');
}
function sellmonitorGithubEnsureClientAuth_(spreadsheetId) {
  var props = sellmonitorClientProperties_(spreadsheetId);
  var access = String(props.getProperty('SM_INNER_MCP_ACCESS_TOKEN') || '');
  var refresh = String(props.getProperty('SM_INNER_MCP_REFRESH_TOKEN') || '');
  var expiresAt = Number(props.getProperty('SM_INNER_MCP_EXPIRES_AT') || 0);
  var refreshed = false;

  if (refresh && (!access || !expiresAt || expiresAt <= Date.now() + 120000)) {
    var cid = String(props.getProperty('SM_INNER_MCP_CLIENT_ID') || '');
    var endpoint = String(props.getProperty('SM_INNER_MCP_TOKEN_ENDPOINT') || '');
    if (!endpoint) {
      try {
        var meta = sellmonitorGithubFetchWithDnsRetry_('https://sellmonitor.com/mcp/inner-analytics/.well-known/oauth-authorization-server', {
          method:'get', headers:{Accept:'application/json'}, muteHttpExceptions:true, followRedirects:true
        });
        if (meta.getResponseCode() >= 200 && meta.getResponseCode() < 300) {
          endpoint = String((JSON.parse(meta.getContentText()) || {}).token_endpoint || '');
          if (endpoint) props.setProperty('SM_INNER_MCP_TOKEN_ENDPOINT', endpoint);
        }
      } catch (e) {}
    }
    if (cid && endpoint) {
      var payload = 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refresh) +
        '&client_id=' + encodeURIComponent(cid);
      var rr = sellmonitorGithubFetchWithDnsRetry_(endpoint, {
        method:'post',
        contentType:'application/x-www-form-urlencoded',
        payload:payload,
        headers:{Accept:'application/json'},
        muteHttpExceptions:true
      });
      var body = {};
      try { body = JSON.parse(rr.getContentText()); } catch (e) {}
      if (rr.getResponseCode() >= 200 && rr.getResponseCode() < 300 && body.access_token) {
        access = String(body.access_token);
        props.setProperty('SM_INNER_MCP_ACCESS_TOKEN', access);
        if (body.refresh_token) {
          refresh = String(body.refresh_token);
          props.setProperty('SM_INNER_MCP_REFRESH_TOKEN', refresh);
        }
        if (body.expires_in) {
          expiresAt = Date.now() + Number(body.expires_in) * 1000 - 60000;
          props.setProperty('SM_INNER_MCP_EXPIRES_AT', String(expiresAt));
        }
        refreshed = true;
      }
    }
  }

  // Public /mcp/sellmonitor and Inner Analytics use different OAuth credentials.
  // Never copy the Inner token into SM_MCP_ACCESS_TOKEN.

  return {
    ok: Boolean(access),
    inner_access: Boolean(access),
    refresh_token: Boolean(refresh),
    legacy_alias: Boolean(props.getProperty('SM_MCP_ACCESS_TOKEN')),
    refreshed: refreshed,
    expires_at: expiresAt || null
  };
}

function sellmonitorGithubSetControl_(sh, row, map, values) {
  Object.keys(values || {}).forEach(function(k) {
    if (map[k] == null) return;
    sh.getRange(row, map[k] + 1).setValue(values[k]);
  });
}

function sellmonitorGithubLog_(cc, spreadsheetId, stage, status, message, meta) {
  var sh = cc.getSheetByName(SMC_GH.LOG_SHEET);
  if (!sh) return;
  sh.appendRow([
    new Date(),
    spreadsheetId,
    stage,
    status,
    String(message || '').slice(0, 1500),
    sellmonitorGithubJson_(meta)
  ]);
}

function sellmonitorGithubJson_(value) {
  var text;
  try { text = JSON.stringify(value == null ? {} : value); }
  catch (e) { text = JSON.stringify({string: String(value)}); }
  return text.length > SMC_GH.MAX_RESULT_CHARS
    ? text.slice(0, SMC_GH.MAX_RESULT_CHARS) + '…'
    : text;
}


function sellmonitorGithubPlatformReady() {
  var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
  var clients = cc.getSheetByName(SMC_GH.CLIENTS_SHEET);
  var runtime = cc.getSheetByName('Worker_Runtime');
  var now = new Date();

  if (clients && clients.getLastRow() >= 2) {
    var width = Math.max(20, clients.getLastColumn());
    var head = clients.getRange(1, 1, 1, width).getDisplayValues()[0];
    var map = {};
    head.forEach(function(x, i) { if (x) map[String(x).trim()] = i; });
    var vals = clients.getRange(2, 1, clients.getLastRow() - 1, width).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][map.spreadsheet_id] || '') !== '1z5mewokRdEDfzXacyevXvCpHCuO_pbQs6nDJVhuextQ') continue;
      sellmonitorGithubSetControl_(clients, i + 2, map, {
        state: 'READY',
        status: 'template_ready',
        error: '',
        last_seen: now,
        last_sync: now,
        worker_version: SMC_GH.VERSION,
        qc_status: 'PASS',
        ready_at: now
      });
      break;
    }
  }

  if (runtime) {
    var rv = runtime.getRange(2, 1, Math.max(1, runtime.getLastRow() - 1), 6).getValues();
    rv.forEach(function(r, i) {
      var component = String(r[0] || '');
      if (component === 'Central executor') {
        runtime.getRange(i + 2, 2, 1, 5).setValues([[
          'READY',
          'GitHub Actions -> authorized Apps Script adapter; Make removed from runtime',
          true,
          now,
          'none'
        ]]);
      }
      if (component === 'Make OAuth router') {
        runtime.getRange(i + 2, 2, 1, 5).setValues([[
          'REMOVED_NOT_USED',
          'Not part of Sellmonitor production runtime',
          false,
          now,
          'none'
        ]]);
      }
      if (component === 'READY gate') {
        runtime.getRange(i + 2, 2).setValue('FAIL_CLOSED_PER_CLIENT');
        runtime.getRange(i + 2, 3).setValue(
          'Platform READY. Each client reaches READY only after WB + Sellmonitor OAuth + SKU + backfill + analytics + QC.'
        );
        runtime.getRange(i + 2, 5).setValue(now);
      }
    });
  }

  SpreadsheetApp.flush();
  return {ok: true, platform: 'READY', version: SMC_GH.VERSION};
}


function sellmonitorGithubWebJson_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


function sellmonitorGithubOAuthHtml_(ok, title, detail) {
  var safeTitle = String(title || '').replace(/[<>&"]/g, function(c) {
    return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c];
  });
  var safeDetail = String(detail || '').replace(/[<>&"]/g, function(c) {
    return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c];
  });
  var bg = ok ? '#ecfdf5' : '#fff7ed';
  var border = ok ? '#10b981' : '#f97316';
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + safeTitle + '</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#f7f7f8;margin:0;padding:32px">' +
    '<div style="max-width:620px;margin:40px auto;background:white;border:1px solid #ddd;border-left:6px solid '+border+';border-radius:14px;padding:26px">' +
    '<h2 style="margin-top:0">' + safeTitle + '</h2><p style="line-height:1.5">' + safeDetail + '</p>' +
    '<p style="color:#666">Это окно можно закрыть. Таблица продолжит загрузку автоматически.</p></div></body></html>'
  );
}

function sellmonitorGithubParseInnerMcp_(text) {
  text = String(text || '').trim();
  try { return JSON.parse(text); } catch (ignored) {}
  var messages = [];
  text.split(/\r?\n/).forEach(function(line) {
    if (line.indexOf('data:') !== 0) return;
    var payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try { messages.push(JSON.parse(payload)); } catch (ignored) {}
  });
  return messages.length ? messages[0] : null;
}

function sellmonitorGithubMcpData_(response) {
  var item = response;
  if (Array.isArray(item)) item = item.filter(function(x) { return x && x.id === 2; })[0] || item[0];
  if (item && item.error) throw new Error('INNER_MCP_RPC_ERROR');
  var result = item && item.result ? item.result : {};
  if (Array.isArray(result.content)) {
    var primary = null, primarySet = false;
    var metadataKeys = ['freshness','sourceFreshness','source_freshness','partial','coverage','source_updated','source_status'];
    function mergeKnownMetadata_(target, source) {
      if (!target || !source || typeof target !== 'object' || typeof source !== 'object') return;
      metadataKeys.forEach(function(key) {
        if (!Object.prototype.hasOwnProperty.call(source,key)) return;
        if (!Object.prototype.hasOwnProperty.call(target,key) || target[key] == null) {
          target[key] = source[key];
        } else if (key.toLowerCase().indexOf('freshness') >= 0 &&
                   target[key] && source[key] &&
                   typeof target[key] === 'object' && typeof source[key] === 'object') {
          Object.keys(source[key]).forEach(function(category) {
            if (!Object.prototype.hasOwnProperty.call(target[key],category)) target[key][category] = source[key][category];
          });
        }
      });
      if (target.data && source.data && typeof target.data === 'object' && typeof source.data === 'object') {
        mergeKnownMetadata_(target.data,source.data);
      }
    }
    for (var i = 0; i < result.content.length; i++) {
      var part = result.content[i];
      if (!part || part.type !== 'text' || !part.text) continue;
      var parsed;
      try { parsed = JSON.parse(part.text); }
      catch (ignored) {
        if (!primarySet) throw new Error('INNER_MCP_RESPONSE_NOT_JSON');
        continue;
      }
      if (!primarySet) { primary = parsed; primarySet = true; }
      else mergeKnownMetadata_(primary,parsed);
    }
    if (primarySet) return primary;
  }
  return result.structuredContent || result;
}
function sellmonitorGithubInnerDiagnosticShape_(data) {
  function keys(value) {
    return value && typeof value === 'object' ? Object.keys(value).slice(0,40) : [];
  }
  var payload = data && data.data;
  var products = [];
  try { products = sellmonitorGithubInnerProducts_(data); } catch (ignored) {}
  var freshnessCandidates = [
    data && data.freshness, data && data.sourceFreshness, data && data.source_freshness,
    payload && payload.freshness, payload && payload.sourceFreshness, payload && payload.source_freshness
  ];
  var freshness = freshnessCandidates.filter(function(x) { return x && typeof x === 'object'; })[0] || {};
  return {
    top_keys:keys(data),
    data_type:Array.isArray(payload) ? 'array' : typeof payload,
    data_keys:keys(payload),
    freshness_keys:keys(data && (data.freshness || data.sourceFreshness || data.source_freshness)),
    nested_freshness_keys:keys(payload && (payload.freshness || payload.sourceFreshness || payload.source_freshness)),
    category_keys:keys(freshness.categories || freshness),
    accounts_type:Array.isArray(freshness.accounts) ? 'array' : typeof freshness.accounts,
    accounts_count:Array.isArray(freshness.accounts) ? freshness.accounts.length : (freshness.accounts && typeof freshness.accounts === 'object' ? Object.keys(freshness.accounts).length : 0),
    sample_account_schema:(function(){
      var accounts=Array.isArray(freshness.accounts)?freshness.accounts:
        (freshness.accounts&&typeof freshness.accounts==='object'?Object.keys(freshness.accounts).slice(0,2).map(function(k){return freshness.accounts[k];}):[]);
      return accounts.slice(0,2).map(function(account){
        var result={keys:keys(account),types:{}};
        if(account&&typeof account==='object')Object.keys(account).slice(0,20).forEach(function(k){
          var v=account[k];
          result.types[k]=Array.isArray(v)?'array':(v===null?'null':typeof v);
        });
        ['categories','freshness','sources','datasets'].forEach(function(k){
          if(account&&account[k]&&typeof account[k]==='object')result[k+'_keys']=keys(account[k]);
        });
        return result;
      });
    })(),
    products_count:Array.isArray(products) ? products.length : 0
  };
}

function sellmonitorGithubStartInnerFinanceOAuth_(cfg) {
  var props = sellmonitorClientProperties_(cfg.spreadsheetId);
  var existingUrl = String(props.getProperty('SM_INNER_MCP_AUTH_URL') || '').trim();
  if (existingUrl && props.getProperty('SM_INNER_MCP_STATE') &&
      props.getProperty('SM_INNER_MCP_CODE_VERIFIER') && props.getProperty('SM_INNER_MCP_CLIENT_ID')) {
    return existingUrl;
  }

  var base = SMC_INNER_FINANCE.endpoint, metadata = {};
  var metadataResponse = sellmonitorGithubFetchWithDnsRetry_(base + '/.well-known/oauth-authorization-server', {
    method:'get',headers:{Accept:'application/json'},muteHttpExceptions:true,followRedirects:true
  });
  if (metadataResponse.getResponseCode() < 200 || metadataResponse.getResponseCode() >= 300) {
    throw new Error('INNER_OAUTH_METADATA_HTTP_' + metadataResponse.getResponseCode());
  }
  try { metadata = JSON.parse(metadataResponse.getContentText() || '{}'); }
  catch (e) { throw new Error('INNER_OAUTH_METADATA_INVALID'); }

  var redirect = String(ScriptApp.getService().getUrl() || '').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\//.test(redirect)) {
    throw new Error('CENTRAL_OAUTH_REDIRECT_URL_INVALID');
  }
  var cid = String(props.getProperty('SM_INNER_MCP_CLIENT_ID') || '').trim();
  var tokenEndpoint = String(props.getProperty('SM_INNER_MCP_TOKEN_ENDPOINT') || metadata.token_endpoint || '').trim();
  if (!cid) {
    var registerEndpoint = String(metadata.registration_endpoint || (base + '/oauth/register'));
    var registration = sellmonitorGithubFetchWithDnsRetry_(registerEndpoint, {
      method:'post',contentType:'application/json',
      payload:JSON.stringify({
        client_name:'Sellmonitor Control Center · ' + cfg.storeName,
        redirect_uris:[redirect],
        token_endpoint_auth_method:'none',
        grant_types:['authorization_code','refresh_token'],
        response_types:['code'],
        scope:'mcp'
      }),
      headers:{Accept:'application/json'},muteHttpExceptions:true,followRedirects:false
    });
    var registrationBody = {};
    try { registrationBody = JSON.parse(registration.getContentText() || '{}'); } catch (e) {}
    if (registration.getResponseCode() < 200 || registration.getResponseCode() >= 300 || !registrationBody.client_id) {
      throw new Error('INNER_OAUTH_REGISTRATION_HTTP_' + registration.getResponseCode());
    }
    cid = String(registrationBody.client_id);
  }
  if (!tokenEndpoint) throw new Error('INNER_OAUTH_TOKEN_ENDPOINT_MISSING');

  var verifier = Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
  var challengeBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,verifier,Utilities.Charset.UTF_8);
  var challenge = Utilities.base64EncodeWebSafe(challengeBytes).replace(/=+$/,'');
  var state = cfg.spreadsheetId + '.' + Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
  var authorizeEndpoint = String(metadata.authorization_endpoint || (base + '/oauth/authorize'));
  var query = {
    response_type:'code',client_id:cid,redirect_uri:redirect,scope:'mcp',state:state,
    code_challenge:challenge,code_challenge_method:'S256'
  };
  var url = authorizeEndpoint + '?' + Object.keys(query).map(function(k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(query[k]);
  }).join('&');
  props.setProperties({
    SM_INNER_MCP_CLIENT_ID:cid,
    SM_INNER_MCP_REDIRECT_URI:redirect,
    SM_INNER_MCP_CODE_VERIFIER:verifier,
    SM_INNER_MCP_STATE:state,
    SM_INNER_MCP_TOKEN_ENDPOINT:tokenEndpoint,
    SM_INNER_MCP_AUTH_URL:url
  },false);
  return url;
}

function sellmonitorGithubInnerMcpCallWithToken_(token, tool, args) {
  var endpoint = SMC_INNER_FINANCE.endpoint;
  function post(body, sessionId) {
    var headers = {Authorization:'Bearer ' + token,Accept:'application/json, text/event-stream'};
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    var response = sellmonitorGithubFetchWithDnsRetry_(endpoint, {
      method:'post',contentType:'application/json',payload:JSON.stringify(body),
      headers:headers,muteHttpExceptions:true
    });
    var responseHeaders = response.getAllHeaders();
    var session = String(responseHeaders['Mcp-Session-Id'] || responseHeaders['mcp-session-id'] || sessionId || '');
    return {http:response.getResponseCode(),session:session,json:sellmonitorGithubParseInnerMcp_(response.getContentText())};
  }
  var init = post({
    jsonrpc:'2.0',id:1,method:'initialize',
    params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Sellmonitor Control Center',version:SMC_GH.VERSION}}
  },'');
  if (init.http < 200 || init.http >= 300) throw new Error('INNER_MCP_INITIALIZE_HTTP_' + init.http);
  post({jsonrpc:'2.0',method:'notifications/initialized',params:{}},init.session);
  var call = post({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:tool,arguments:args || {}}},init.session);
  if (call.http < 200 || call.http >= 300) throw new Error('INNER_MCP_CALL_HTTP_' + call.http);
  return sellmonitorGithubMcpData_(call.json);
}

function sellmonitorGithubInnerMcpCall_(spreadsheetId, tool, args) {
  var props = sellmonitorClientProperties_(spreadsheetId);
  var auth = sellmonitorGithubEnsureClientAuth_(spreadsheetId);
  if (!auth.ok) throw new Error('INNER_MCP_AUTH_REQUIRED');
  var token = String(props.getProperty('SM_INNER_MCP_ACCESS_TOKEN') || '');
  try {
    return sellmonitorGithubInnerMcpCallWithToken_(token,tool,args);
  } catch (e) {
    if (!/HTTP_401/.test(String(e.message || e))) throw e;
    props.deleteProperty('SM_INNER_MCP_ACCESS_TOKEN');
    auth = sellmonitorGithubEnsureClientAuth_(spreadsheetId);
    if (!auth.ok) throw new Error('INNER_MCP_REFRESH_REQUIRED');
    token = String(props.getProperty('SM_INNER_MCP_ACCESS_TOKEN') || '');
    return sellmonitorGithubInnerMcpCallWithToken_(token,tool,args);
  }
}

function sellmonitorGithubOAuthCallback_(e) {
  try {
    var p = e && e.parameter ? e.parameter : {};
    var state = String(p.state || '');
    var dot = state.indexOf('.');
    if (dot < 20) throw new Error('OAuth state malformed');

    var spreadsheetId = state.slice(0, dot);
    var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
    var clients = cc.getSheetByName(SMC_GH.CLIENTS_SHEET);
    if (!clients) throw new Error('CONTROL_CENTER Clients missing');

    var vals = clients.getDataRange().getValues();
    var head = vals[0] || [], map = {};
    head.forEach(function(x, i) { if (x) map[String(x).trim()] = i; });
    var clientRow = 0, enabled = false;
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][map.spreadsheet_id] || '') === spreadsheetId) {
        clientRow = i + 1;
        enabled = vals[i][map.enabled] === true || String(vals[i][map.enabled] || '').toUpperCase() === 'TRUE';
        break;
      }
    }
    if (!clientRow || !enabled) throw new Error('Unknown or disabled client');

    var props = sellmonitorClientProperties_(spreadsheetId);
    var expectedState = String(props.getProperty('SM_INNER_MCP_STATE') || '');
    if (!expectedState || expectedState !== state) throw new Error('OAuth state mismatch');
    if (p.error) throw new Error('Sellmonitor OAuth: ' + String(p.error_description || p.error));

    var code = String(p.code || '');
    if (!code) throw new Error('OAuth code missing');

    var cid = String(props.getProperty('SM_INNER_MCP_CLIENT_ID') || '');
    var redirect = String(props.getProperty('SM_INNER_MCP_REDIRECT_URI') || '');
    var verifier = String(props.getProperty('SM_INNER_MCP_CODE_VERIFIER') || '');
    if (!cid || !redirect || !verifier) throw new Error('OAuth session incomplete');

    function form(o) {
      return Object.keys(o).map(function(k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]);
      }).join('&');
    }
    function parseMcp(t) {
      t = String(t || '').trim();
      try { return JSON.parse(t); } catch (x) {}
      var a = [];
      t.split(/\r?\n/).forEach(function(l) {
        if (l.indexOf('data:') === 0) {
          var d = l.slice(5).trim();
          if (d && d !== '[DONE]') {
            try { a.push(JSON.parse(d)); } catch (x) {}
          }
        }
      });
      return a.length === 1 ? a[0] : (a[0] || null);
    }
    function dataOf(o) {
      if (Array.isArray(o)) o = o.filter(function(x){ return x && x.id === 2; })[0] || o[0];
      var r = o && o.result ? o.result : {}, c = r.content;
      if (Array.isArray(c)) {
        for (var j = 0; j < c.length; j++) {
          if (c[j] && c[j].type === 'text' && c[j].text) {
            try { return JSON.parse(c[j].text); } catch (x) { return {text:c[j].text}; }
          }
        }
      }
      return r.structuredContent || r;
    }

    var base = 'https://sellmonitor.com/mcp/inner-analytics';
    var tokenEndpoint = String(props.getProperty('SM_INNER_MCP_TOKEN_ENDPOINT') || '');
    if (!tokenEndpoint) {
      var metaResp = sellmonitorGithubFetchWithDnsRetry_(base + '/.well-known/oauth-authorization-server', {
        method:'get', headers:{Accept:'application/json'}, muteHttpExceptions:true, followRedirects:true
      });
      var metaJson = {};
      try { metaJson = JSON.parse(metaResp.getContentText()); } catch (x) {}
      tokenEndpoint = String(metaJson.token_endpoint || '');
    }
    if (!tokenEndpoint) throw new Error('OAuth token endpoint missing from metadata');
    var tr = UrlFetchApp.fetch(tokenEndpoint, {
      method:'post',
      contentType:'application/x-www-form-urlencoded',
      payload:form({
        grant_type:'authorization_code',
        code:code,
        redirect_uri:redirect,
        client_id:cid,
        code_verifier:verifier
      }),
      headers:{Accept:'application/json'},
      muteHttpExceptions:true
    });
    var tj = {};
    try { tj = JSON.parse(tr.getContentText()); } catch (x) {}
    if (tr.getResponseCode() < 200 || tr.getResponseCode() >= 300 || !tj.access_token) {
      throw new Error('OAuth token exchange HTTP ' + tr.getResponseCode());
    }

    props.setProperty('SM_INNER_MCP_ACCESS_TOKEN', tj.access_token);
    if (tj.refresh_token) props.setProperty('SM_INNER_MCP_REFRESH_TOKEN', tj.refresh_token);
    if (tj.expires_in) props.setProperty('SM_INNER_MCP_EXPIRES_AT', String(Date.now() + Number(tj.expires_in) * 1000 - 60000));
    props.deleteProperty('SM_INNER_MCP_STATE');
    props.deleteProperty('SM_INNER_MCP_CODE_VERIFIER');
    props.deleteProperty('SM_INNER_MCP_AUTH_URL');
    props.deleteProperty('SMC_INNER_FINANCE_OAUTH_URL_LOGGED');

    var token = tj.access_token;
    function post(body, sid) {
      var h = {Authorization:'Bearer ' + token, Accept:'application/json, text/event-stream'};
      if (sid) h['Mcp-Session-Id'] = sid;
      var rr = UrlFetchApp.fetch(base, {
        method:'post',
        contentType:'application/json',
        payload:JSON.stringify(body),
        headers:h,
        muteHttpExceptions:true
      });
      var hh = rr.getAllHeaders();
      return {
        http:rr.getResponseCode(),
        sid:String(hh['Mcp-Session-Id'] || hh['mcp-session-id'] || sid || ''),
        json:parseMcp(rr.getContentText()),
        text:rr.getContentText()
      };
    }

    var init = post({
      jsonrpc:'2.0', id:1, method:'initialize',
      params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Sellmonitor Sheet Onboarding',version:'2.0'}}
    }, '');
    if (init.http < 200 || init.http >= 300) throw new Error('MCP initialize HTTP ' + init.http);
    post({jsonrpc:'2.0',method:'notifications/initialized',params:{}}, init.sid);

    var ss = SpreadsheetApp.openById(spreadsheetId);
    var ui = ss.getSheetByName('00_API_Подключение');
    var set = ss.getSheetByName('99_Настройки');
    var reg = ss.getSheetByName('85_Подключение');
    var q = ss.getSheetByName('97_Управление');
    if (!ui || !set || !reg || !q) throw new Error('Client onboarding sheets missing');

    function getSetting(k) {
      var n = Math.max(1, set.getLastRow());
      var a = set.getRange(1,1,n,2).getDisplayValues();
      for (var z = 0; z < a.length; z++) if (String(a[z][0]) === k) return String(a[z][1] || '').trim();
      return '';
    }
    function setSetting(k, v, d) {
      var n = Math.max(1, set.getLastRow());
      var a = set.getRange(1,1,n,1).getValues(), row = 0;
      for (var z = 0; z < a.length; z++) if (String(a[z][0]) === k) { row = z + 1; break; }
      if (!row) {
        row = set.getLastRow() + 1;
        set.getRange(row,1,1,3).setValues([[k,v,d || '']]);
      } else {
        set.getRange(row,2).setValue(v);
        if (d) set.getRange(row,3).setValue(d);
      }
    }
    function queueSlot() {
      var a = q.getRange(1200,1,824,10).getValues();
      for (var z = 0; z < a.length; z++) if (!String(a[z][0] || '') && !String(a[z][4] || '')) return 1200 + z;
      throw new Error('Queue full');
    }

    var storeName = getSetting('STORE_NAME') || String(ui.getRange('B5').getDisplayValue() || '').trim();
    var storeId = getSetting('ACTIVE_STORE_ID') || String(ui.getRange('B6').getDisplayValue() || '').trim();
    var profile = getSetting('FBS_CLIENT_ID');

    var call = post({
      jsonrpc:'2.0', id:2, method:'tools/call',
      params:{name:'list_marketplace_accounts',arguments:{marketplaceCode:'wb',nameQuery:storeName}}
    }, init.sid);
    if (call.http < 200 || call.http >= 300) throw new Error('list_marketplace_accounts HTTP ' + call.http);

    var data = dataOf(call.json), candidates = [];
    function walk(x) {
      if (x == null) return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (typeof x !== 'object') return;
      var id = x.marketplaceAccountId || x.marketplace_account_id || x.id;
      if (id && isFinite(Number(id))) {
        candidates.push({
          id:Number(id),
          name:String(x.name || x.title || x.accountName || x.marketplaceAccountName || x.storeName || ''),
          obj:x
        });
      }
      Object.keys(x).forEach(function(k){ if (x[k] && typeof x[k] === 'object') walk(x[k]); });
    }
    walk(data);
    var seen = {}, unique = [];
    candidates.forEach(function(x){ if (!seen[x.id]) { seen[x.id] = 1; unique.push(x); } });
    if (!unique.length) throw new Error('WB marketplaceAccountId not found');

    var needle = storeName.toLowerCase();
    var pick = unique.filter(function(x){ return x.name && x.name.toLowerCase().indexOf(needle) >= 0; })[0] || unique[0];
    var accountId = pick.id;
    var merchantId = Number(pick.obj.merchantId || pick.obj.merchant_id || 0) || '';

    reg.getRange('A14:L14').setValues([[
      storeId,true,storeName,'wb','',merchantId,'',profile,'2025-01-01','CONNECTED',profile,accountId
    ]]);

    setSetting('SELLMONITOR_INNER_ACCOUNT_ID', accountId);
    if (merchantId) setSetting('SELLMONITOR_MERCHANT_ID', merchantId);
    setSetting('SM_INNER_MCP_STATUS','AUTHORIZED','Sellmonitor Inner OAuth выполнен');
    setSetting('MCP_STATUS','AUTHORIZED','Sellmonitor OAuth выполнен');

    ui.getRange('B8').setValue(accountId);
    ui.getRange('B13').setValue('ГОТОВО');
    ui.getRange('E13').setValue('АВТОРИЗАЦИЯ ГОТОВА');
    ui.getRange('B20').setValue('ГОТОВО');
    ui.getRange('B21').setValue('ГОТОВО · ' + storeId + ' · account ' + accountId);

    var queue = q.getRange(1200,1,824,8).getValues();
    for (var z = 0; z < queue.length; z++) {
      var qid = String(queue[z][0] || '');
      var qst = String(queue[z][4] || '');
      if (qid.indexOf('OAUTH-CAPTURE-' + storeId + '-') === 0 && (qst === 'PENDING' || qst === 'SCHEDULED' || qst === 'NEW')) {
        q.getRange(1200 + z,5).setValue('CANCELLED_REPLACED_DIRECT_CALLBACK');
      }
    }

    var canaryPrefix = 'POST-OAUTH-CANARY-' + storeId + '-';
    var hasCanary = false;
    var q2 = q.getRange(1200,1,824,5).getValues();
    for (var z = 0; z < q2.length; z++) {
      if (String(q2[z][0] || '').indexOf(canaryPrefix) === 0 && ['PENDING','RUNNING','NEW','SCHEDULED','DONE'].indexOf(String(q2[z][4] || '')) >= 0) {
        hasCanary = true; break;
      }
    }
    if (!hasCanary) {
      var row = queueSlot();
      q.getRange(row,1,1,5).setValues([[
        canaryPrefix + Date.now(), new Date(), 'RUN_REMOTE',
        JSON.stringify({file:'client_post_oauth_canary_v300',entrypoint:'REMOTE_MAIN',payload:{storeId:storeId}}),
        'PENDING'
      ]]);
    }
    ui.getRange('B22').setValue('ПРОВЕРКА · OAuth persistence canary');

    if (map.sellmonitor_account_id != null) clients.getRange(clientRow, map.sellmonitor_account_id + 1).setValue(accountId);
    if (map.status != null) clients.getRange(clientRow, map.status + 1).setValue('oauth_authorized');
    if (map.state != null) clients.getRange(clientRow, map.state + 1).setValue('ACTIVE');
    if (map.error != null) clients.getRange(clientRow, map.error + 1).clearContent();

    SpreadsheetApp.flush();
    return sellmonitorGithubOAuthHtml_(true, 'Sellmonitor подключён', storeName + ': авторизация завершена.');
  } catch (err) {
    try {
      var state2 = String(e && e.parameter ? e.parameter.state || '' : '');
      var dot2 = state2.indexOf('.');
      if (dot2 > 20) {
        var sid2 = state2.slice(0, dot2);
        var ss2 = SpreadsheetApp.openById(sid2);
        var ui2 = ss2.getSheetByName('00_API_Подключение');
        if (ui2) {
          ui2.getRange('B13').setValue('ОШИБКА OAUTH');
          ui2.getRange('B20').setValue('ОШИБКА · ' + String(err.message || err).slice(0,180));
        }
      }
    } catch (ignored) {}
    return sellmonitorGithubOAuthHtml_(false, 'Авторизация не завершена', String(err && err.message ? err.message : err));
  }
}

function sellmonitorGithubSha256Hex_(value) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value || ''),
    Utilities.Charset.UTF_8
  );
  return digest.map(function(b) {
    var n = b < 0 ? b + 256 : b;
    return ('0' + n.toString(16)).slice(-2);
  }).join('');
}

function sellmonitorGithubWebAuth_(token, action) {
  token = String(token || '');
  var tokenHash = sellmonitorGithubSha256Hex_(token);
  var readonlyHash = String(SMC_GH.AI_MANAGER_READONLY_SECRET_SHA256 || '').trim().toLowerCase();
  if (String(action || '') === 'all' && readonlyHash && tokenHash === readonlyHash) return;
  var expectedHash = String(SMC_GH.WEBHOOK_SECRET_SHA256 || '').trim().toLowerCase();
  if (!expectedHash || expectedHash === '__sellmonitor_github_webhook_secret_sha256__') {
    throw new Error('SELLMONITOR_WEBHOOK_HASH_NOT_COMPILED');
  }
  if (sellmonitorGithubSha256Hex_(token) !== expectedHash) {
    throw new Error('UNAUTHORIZED');
  }
}


const SMC_WB_TRAFFIC = Object.freeze({
  SPREADSHEET_ID: '11ULokTx74QjziZjThJ0lfxFiMQW42-WV4315cG7eIuU',
  DATASETS: {
    ads: {
      sheet: '12_ADS_CAMPAIGN_DAY',
      width: 15,
      source_width: 13,
      key_columns: [0, 1, 2, 3],
      source: 'WB /adv/v3/fullstats',
      quality: 'EXACT_CAMPAIGN_NM_DAY',
      numeric_columns: [2, 3, 4, 5, 6, 7, 8, 9],
      headers: ['store_id','date','advert_id','nmId','views','clicks','atbs','orders','spend_rub','order_sum_rub','source','quality','seller_article','load_timestamp','coverage_status']
    },
    funnel: {
      sheet: '13_FUNNEL_DAY',
      width: 11,
      source_width: 9,
      key_columns: [0, 1, 2],
      source: 'WB Analytics products/history',
      quality: null,
      numeric_columns: [2, 4, 5, 6, 7],
      headers: ['store_id','date','nmId','vendorCode','open_count','cart_count','order_count','order_sum_rub','source','load_timestamp','coverage_status']
    },
    organic: {
      sheet: '19_ORGANIC_DERIVED',
      width: 16,
      source_width: 14,
      key_columns: [0, 1, 2],
      source: 'WB Analytics products/history + WB /adv/v3/fullstats',
      quality: null,
      numeric_columns: [4, 5, 6, 11, 12, 13],
      headers: ['store_id','date','nmId','vendorCode','total_open_count','paid_clicks','organic_clicks','source_total','source_paid','formula','derivation_status','campaigns_checked','campaigns_without_period_statistics','campaigns_with_null_payload','load_timestamp','coverage_status']
    },
    ads_poll: {
      sheet: '15_ADS_POLL_SNAPSHOT',
      width: 19,
      source_width: 17,
      key_columns: [0, 1, 2],
      source: 'WB /adv/v3/fullstats',
      grain: 'DAILY_CUMULATIVE_OBSERVED_AT_POLL',
      source_column: 15,
      grain_column: 16,
      numeric_columns: [3,4,5,6,7,8,9,10,11,12,13,14],
      headers: ['store_id','observed_at','date','campaign_sku_rows','campaigns_with_rows','views','clicks','cart_adds','orders','spend_rub','order_sum_rub','ctr','cpc_rub','drr','roas','source','measurement_grain','load_timestamp','coverage_status']
    },
    funnel_poll: {
      sheet: '16_FUNNEL_POLL_SNAPSHOT',
      width: 15,
      source_width: 13,
      key_columns: [0, 1, 2],
      source: 'WB Analytics products/history',
      grain: 'DAILY_CUMULATIVE_OBSERVED_AT_POLL',
      source_column: 11,
      grain_column: 12,
      numeric_columns: [3,4,5,6,7,8,9,10],
      headers: ['store_id','observed_at','date','sku_rows','open_count','cart_count','order_count','order_sum_rub','open_to_cart','cart_to_order','open_to_order','source','measurement_grain','load_timestamp','coverage_status']
    }
  }
});


const SMC_WB_TRAFFIC_PARTITIONS = Object.freeze({
  registryId: '1E7HSGJgamzKZkdNdDNyp0f1iI2mLhhbpfi04-sOytBs',
  registrySheet: 'Части',
  schemaVersion: 'traffic-month-v1',
  shops: {
    ap: {storeId:'sanych_wb', name:'Саныч'},
    aa: {storeId:'air_wb', name:'AIR'},
    yv: {storeId:'hozyayushka_wb', name:'Хозяюшка'}
  }
});

function sellmonitorGithubTrafficPartHeaders_() {
  return ['part_id','platform','shop_id','dataset','layer','period_start','period_end',
    'part_number','schema_version','file_id','file_url','source_endpoint','source_kind',
    'run_id','fetched_at','row_count','distinct_key_count','min_date','max_date',
    'checksum','status','qc_status','error','supersedes_part_id'];
}

function sellmonitorGithubTrafficPartKey_(row, indexes) {
  return indexes.map(function(index) {
    var value = row[index];
    if (value instanceof Date && !isNaN(value.getTime())) {
      return Utilities.formatDate(value, 'GMT', 'yyyy-MM-dd');
    }
    return String(value == null ? '' : value).trim();
  }).join('|');
}

function sellmonitorGithubTrafficPartChecksum_(rows) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows), Utilities.Charset.UTF_8
  );
  return bytes.map(function(b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function sellmonitorGithubTrafficPartRegistry_(partRow) {
  var registry = SpreadsheetApp.openById(SMC_WB_TRAFFIC_PARTITIONS.registryId);
  var sheet = registry.getSheetByName(SMC_WB_TRAFFIC_PARTITIONS.registrySheet);
  if (!sheet) throw new Error('WB_TRAFFIC_PART_REGISTRY_TAB_MISSING');
  var headers = sellmonitorGithubTrafficPartHeaders_();
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  var existingHeaders = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  for (var h = 0; h < 7; h++) {
    if (String(existingHeaders[h] || '').trim() !== headers[h]) {
      throw new Error('WB_TRAFFIC_PART_REGISTRY_HEADER_MISMATCH:' + (h + 1));
    }
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  var last = sheet.getLastRow(), found = [];
  if (last > 1) {
    sheet.getRange(2, 1, last - 1, headers.length).getValues().forEach(function(row, i) {
      if (String(row[0] || '').trim() === String(partRow[0])) found.push(i + 2);
    });
  }
  if (found.length > 1) throw new Error('WB_TRAFFIC_PART_REGISTRY_DUPLICATE_PART_ID:' + partRow[0]);
  var target = found.length ? found[0] : Math.max(2, last + 1);
  if (target > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), target - sheet.getMaxRows());
  sheet.getRange(target, 1, 1, headers.length).setValues([partRow]);
  return {row:target, created:found.length === 0};
}

function sellmonitorGithubTrafficPartFile_(shop, dataset, month, cfg) {
  var shopCfg = SMC_WB_TRAFFIC_PARTITIONS.shops[shop];
  if (!shopCfg) throw new Error('WB_TRAFFIC_PART_UNKNOWN_STORE:' + shop);
  var partId = 'WB-' + shopCfg.storeId + '-' + dataset + '-' + month + '-v1';
  var props = PropertiesService.getScriptProperties();
  var propKey = 'WB_TRAFFIC_PART_V1_' + shopCfg.storeId + '_' + dataset + '_' + month;
  var fileId = String(props.getProperty(propKey) || '').trim();
  var registry = SpreadsheetApp.openById(SMC_WB_TRAFFIC_PARTITIONS.registryId);
  var registrySheet = registry.getSheetByName(SMC_WB_TRAFFIC_PARTITIONS.registrySheet);
  if (!registrySheet) throw new Error('WB_TRAFFIC_PART_REGISTRY_TAB_MISSING');
  if (!fileId && registrySheet.getLastRow() > 1) {
    var found = [];
    registrySheet.getRange(2, 1, registrySheet.getLastRow() - 1, 10).getDisplayValues().forEach(function(row) {
      if (String(row[0] || '').trim() === partId) found.push(String(row[9] || '').trim());
    });
    if (found.length > 1) throw new Error('WB_TRAFFIC_PART_REGISTRY_DUPLICATE_PART_ID:' + partId);
    if (found.length === 1) {
      if (!found[0]) throw new Error('WB_TRAFFIC_PART_REGISTRY_FILE_ID_MISSING:' + partId);
      fileId = found[0];
    }
  }
  // Keep auxiliary datasets beside their base monthly facts instead of creating
  // another Drive file for every data type. This also lets the scheduled worker
  // append organic and polling observations without requesting DriveApp access.
  var baseDataset = dataset === 'organic' || dataset === 'funnel_poll' ? 'funnel'
    : dataset === 'ads_poll' ? 'ads' : '';
  if (!fileId && baseDataset && registrySheet.getLastRow() > 1) {
    var basePartId = 'WB-' + shopCfg.storeId + '-' + baseDataset + '-' + month + '-v1';
    var baseMatches = [];
    registrySheet.getRange(2, 1, registrySheet.getLastRow() - 1, 10).getDisplayValues().forEach(function(row) {
      if (String(row[0] || '').trim() === basePartId) baseMatches.push(String(row[9] || '').trim());
    });
    if (baseMatches.length > 1) throw new Error('WB_TRAFFIC_BASE_PART_REGISTRY_DUPLICATE:' + basePartId);
    if (baseMatches.length === 1) {
      if (!baseMatches[0]) throw new Error('WB_TRAFFIC_BASE_PART_FILE_ID_MISSING:' + basePartId);
      fileId = baseMatches[0];
      props.setProperty(propKey, fileId);
    }
  }
  if (!fileId && baseDataset) {
    throw new Error('WB_TRAFFIC_BASE_PART_REQUIRED:' + shopCfg.storeId + ':' + baseDataset + ':' + month);
  }
  var headers = cfg.headers.concat(['sync_run_id','record_key']);
  var ss, created = false;
  if (fileId) {
    ss = SpreadsheetApp.openById(fileId);
  } else {
    // Keep each bounded monthly partition addressable through the storage registry.
    // SpreadsheetApp.create needs no Drive-wide permission; moving new files into
    // Drive folders used to block scheduled publication without a broad OAuth grant.
    ss = SpreadsheetApp.create('WB — ' + shopCfg.name + ' — ' + dataset + ' — ' + month);
    fileId = ss.getId();
    props.setProperty(propKey, fileId);
    created = true;
  }
  var sheetName = dataset === 'organic' ? 'facts_organic'
    : dataset === 'ads_poll' ? 'facts_ads_poll'
    : dataset === 'funnel_poll' ? 'facts_funnel_poll' : 'facts';
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    if (sheetName === 'facts' && created) {
      var tabs = ss.getSheets();
      sheet = tabs.length ? tabs[0] : ss.insertSheet('facts');
      if (sheet.setName) sheet.setName('facts');
    } else {
      sheet = ss.insertSheet(sheetName);
    }
  }
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  if (sheet.getMaxRows() < 2) sheet.insertRowsAfter(sheet.getMaxRows(), 2 - sheet.getMaxRows());
  if (!sheet.getLastRow()) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  var liveHeaders = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  if (headers.some(function(h, i) { return String(liveHeaders[i] || '').trim() !== h; })) {
    throw new Error('WB_TRAFFIC_PART_HEADER_MISMATCH:' + partId);
  }
  return {id:fileId, partId:partId, sheet:sheet, headers:headers};
}

function sellmonitorGithubInnerMetric_(object, path, divisor) {
  var value = object;
  for (var i = 0; i < path.length; i++) {
    if (value == null || !Object.prototype.hasOwnProperty.call(value,path[i])) return '';
    value = value[path[i]];
  }
  if (value == null || value === '') return '';
  var number = Number(value);
  return isFinite(number) ? number / (divisor || 1) : '';
}

function sellmonitorGithubInnerFinanceRows_(cfg, from, to, products, loadedAt, sourceState) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to))) {
    throw new Error('INNER_FINANCE_DATE_INVALID');
  }
  var days = Math.round((new Date(to + 'T12:00:00Z') - new Date(from + 'T12:00:00Z')) / 86400000);
  if (days !== 1) throw new Error('INNER_FINANCE_DAILY_PERIOD_REQUIRED');
  if (!Array.isArray(products) || !products.length) throw new Error('INNER_FINANCE_EMPTY_PRODUCTS');
  var partial = !!(sourceState && sourceState.partial === true);
  var freshness = sourceState && sourceState.freshness ? sourceState.freshness : {};
  function fresh(name) {
    return !partial || sellmonitorGithubInnerCategoryFresh_(freshness, name);
  }
  var productsFresh = fresh('products');
  var ordersFresh = fresh('orders');
  var postOrdersFresh = fresh('postaggregated_orders');
  var stocksFresh = fresh('stocks');
  var financeRowsFresh = fresh('financial_operations') && fresh('financial_report_rows');
  var wbExpensesFresh = fresh('wb_expenses');
  var postExpensesFresh = fresh('postaggregated_expenses');
  var fullExpenseFresh = financeRowsFresh && wbExpensesFresh && postExpensesFresh;
  if (partial && !productsFresh) throw new Error('INNER_FINANCE_PARTIAL_PRODUCTS_STALE');
  if (partial && !ordersFresh && !postOrdersFresh && !stocksFresh) {
    throw new Error('INNER_FINANCE_PARTIAL_NO_FRESH_FACT_CATEGORIES');
  }
  function metric(product, path, divisor, allowed) {
    return allowed ? sellmonitorGithubInnerMetric_(product,path,divisor) : '';
  }
  var now = loadedAt || new Date();
  var loadedAtValue = now instanceof Date && !isNaN(now.getTime()) ? now.toISOString() : String(now);
  var rows = [], seen = {};
  products.forEach(function(product) {
    var nmId = String(product && (product.id != null ? product.id : product.article) || '').trim();
    if (!nmId) throw new Error('INNER_FINANCE_PRODUCT_ID_MISSING');
    if (seen[nmId]) throw new Error('INNER_FINANCE_DUPLICATE_PRODUCT:' + nmId);
    seen[nmId] = true;
    var other = metric(product,['otherExpenses','price'],100,wbExpensesFresh);
    var additional = metric(product,['additionalExpenses','price'],100,wbExpensesFresh);
    var otherTotal = other === '' || additional === '' ? '' : other + additional;
    rows.push([
      cfg.storeId,cfg.accountId,'wb',from,to,days,nmId,
      productsFresh ? String(product.supplierArticle || '') : '',
      metric(product,['orderedAmount','count'],null,ordersFresh),
      metric(product,['orderedAmount','price'],100,ordersFresh),
      metric(product,['payedAmountFromOrders','count'],null,postOrdersFresh),
      metric(product,['netSalesAmount','count'],null,postOrdersFresh),
      metric(product,['returnedAmount','count'],null,postOrdersFresh),
      metric(product,['returnedAmount','price'],100,financeRowsFresh),
      metric(product,['revenueAmount','price'],100,financeRowsFresh),
      metric(product,['revenueWithMarketplaceDiscount','price'],100,financeRowsFresh),
      metric(product,['marketplaceDiscountAmount','price'],100,financeRowsFresh),
      metric(product,['primeCostExpenses','price'],100,postExpensesFresh),
      metric(product,['commission','price'],100,financeRowsFresh),
      metric(product,['logistic','price'],100,financeRowsFresh),
      metric(product,['deliveryLogistic','price'],100,financeRowsFresh),
      metric(product,['returnLogistic','price'],100,financeRowsFresh),
      metric(product,['storage','price'],100,wbExpensesFresh),
      metric(product,['ad','price'],100,wbExpensesFresh),
      metric(product,['fines','price'],100,wbExpensesFresh),
      metric(product,['paidAcceptance','price'],100,wbExpensesFresh),
      metric(product,['deduction','price'],100,wbExpensesFresh),
      metric(product,['tax','price'],100,wbExpensesFresh),
      otherTotal,
      metric(product,['expensesAmount','price'],100,fullExpenseFresh),
      metric(product,['profitAmount','price'],100,fullExpenseFresh),
      metric(product,['payoutAmount','price'],100,financeRowsFresh),
      metric(product,['marginality','percent'],100,fullExpenseFresh),
      metric(product,['returnOnInvestment','percent'],100,fullExpenseFresh),
      metric(product,['payedAmountFromOrders','percent'],100,postOrdersFresh && ordersFresh),
      metric(product,['averageProfitPrice'],100,fullExpenseFresh),
      metric(product,['stock','count'],null,stocksFresh),
      metric(product,['stockPrimeCost'],100,stocksFresh && postExpensesFresh),
      partial ? 'PARTIAL_INNER_ANALYTICS' : 'FACTUAL_INNER_ANALYTICS',
      partial ? 'SELLMONITOR_INNER_MCP_PARTIAL' : 'SELLMONITOR_INNER_MCP',
      loadedAtValue,'','',cfg.storeName
    ]);
  });
  if (rows.some(function(row) { return row.length !== SMC_INNER_FINANCE_HEADERS.length; })) {
    throw new Error('INNER_FINANCE_SCHEMA_WIDTH_MISMATCH');
  }
  return rows;
}
function sellmonitorGithubInnerFinanceChecksum_(rows) {
  var canonical = rows.map(function(row) {
    return row.map(function(value,index) {
      // loaded_at (40) and sync_run_id (44) change on a safe retry; neither
      // is source data. Excluding them keeps read-back checks stable while
      // every business field and the immutable record_key remain covered.
      if (index === 40 || index === 44) return '';
      if (value == null || value === '') return '';
      // Sheets may store numeric-looking WB nmId strings as numbers; hash the ID consistently.
      if (index === 3 || index === 4) return sellmonitorGithubInnerFinanceStoredDateKey_(value);
      if (index === 6) return String(value).trim();
      if (value instanceof Date && !isNaN(value.getTime())) {
        return Utilities.formatDate(value,'GMT',"yyyy-MM-dd'T'HH:mm:ss'Z'");
      }
      if (typeof value === 'number' && isFinite(value)) {
        var rounded = Math.round(value * 1000000) / 1000000;
        return Object.is(rounded,-0) ? 0 : rounded;
      }
      return value;
    });
  });
  return sellmonitorGithubTrafficPartChecksum_(canonical);
}

function sellmonitorGithubInnerFinanceStoredDateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value,'Europe/Moscow','yyyy-MM-dd');
  }
  var s=String(value==null?'':value).trim();
  var iso=s.match(/^(\d{4}-\d{2}-\d{2})/);
  if(iso)return iso[1];
  var us=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(us)return us[3]+'-'+('0'+us[1]).slice(-2)+'-'+('0'+us[2]).slice(-2);
  var ru=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if(ru)return ru[3]+'-'+('0'+ru[2]).slice(-2)+'-'+('0'+ru[1]).slice(-2);
  throw new Error('INNER_FINANCE_STORED_DATE_INVALID');
}

function sellmonitorGithubInnerFinanceStoredKey_(row) {
  return [
    String(row[0]==null?'':row[0]).trim(),
    sellmonitorGithubInnerFinanceStoredDateKey_(row[3]),
    sellmonitorGithubInnerFinanceStoredDateKey_(row[4]),
    String(row[6]==null?'':row[6]).trim()
  ].join('|');
}

function sellmonitorGithubInnerFinanceStoredPayload_(row) {
  var payload=row.slice(0,44);
  payload[3]=sellmonitorGithubInnerFinanceStoredDateKey_(payload[3]);
  payload[4]=sellmonitorGithubInnerFinanceStoredDateKey_(payload[4]);
  payload.splice(40,1); // loaded_at changes on an identical source retry
  return JSON.stringify(payload);
}

function sellmonitorGithubWriteInnerFinancePart_(cfg, rows, from, runId) {
  if (!rows.length) throw new Error('INNER_FINANCE_EMPTY_WRITE_REFUSED');
  var month = String(from).slice(0,7);
  var partCfg = {
    headers:SMC_INNER_FINANCE_HEADERS,
    schemaVersion:SMC_INNER_FINANCE.schemaVersion,
    key_columns:[0,3,4,6],
    source:'Sellmonitor Inner product analytics',
    sourceKind:'SELLMONITOR_INNER_MCP'
  };
  var part = sellmonitorGithubTrafficPartFile_(cfg.shopKey,'inner_finance',month,partCfg);
  var sheet = part.sheet, width = part.headers.length, oldLast = sheet.getLastRow(), byKey = {};
  var storedRows = {}, duplicateRows = [];
  if (oldLast > 1) {
    sheet.getRange(2,1,oldLast - 1,width).getValues().forEach(function(row, offset) {
      if (!row[0]) return;
      var key = sellmonitorGithubInnerFinanceStoredKey_(row);
      if (!key || key.indexOf('||') >= 0) throw new Error('INNER_FINANCE_STORED_KEY_INVALID');
      if (Object.prototype.hasOwnProperty.call(byKey,key)) {
        if (sellmonitorGithubInnerFinanceStoredPayload_(storedRows[key]) !== sellmonitorGithubInnerFinanceStoredPayload_(row)) {
          throw new Error('INNER_FINANCE_DUPLICATE_STORED_CONFLICT:' + key);
        }
        duplicateRows.push({row_index:offset+2,key:key,row:row});
        return;
      }
      byKey[key] = row;
      storedRows[key] = row;
    });
  }

  var archivedDuplicates = 0;
  if (duplicateRows.length) {
    var partSpreadsheet = SpreadsheetApp.openById(part.id);
    var archiveName = 'facts_duplicate_archive';
    var archiveSheet = partSpreadsheet.getSheetByName(archiveName);
    if (!archiveSheet) archiveSheet = partSpreadsheet.insertSheet(archiveName);
    var archiveHeaders = ['archived_at','source_row','duplicate_key','archive_run_id'].concat(part.headers);
    if (archiveSheet.getLastRow() === 0) {
      if (archiveSheet.getMaxColumns() < archiveHeaders.length) {
        archiveSheet.insertColumnsAfter(archiveSheet.getMaxColumns(), archiveHeaders.length - archiveSheet.getMaxColumns());
      }
      archiveSheet.getRange(1,1,1,archiveHeaders.length).setValues([archiveHeaders]);
    } else {
      var archiveHead = archiveSheet.getRange(1,1,1,archiveHeaders.length).getDisplayValues()[0];
      if (archiveHeaders.some(function(value,index) { return String(archiveHead[index] || '').trim() !== value; })) {
        throw new Error('INNER_FINANCE_DUPLICATE_ARCHIVE_HEADER_MISMATCH');
      }
    }
    var archivedAt = new Date();
    var archiveRows = duplicateRows.map(function(x) {
      return [archivedAt,x.row_index,x.key,String(runId)].concat(x.row);
    });
    var archiveStart = archiveSheet.getLastRow() + 1;
    var archiveEnd = archiveStart + archiveRows.length - 1;
    if (archiveSheet.getMaxRows() < archiveEnd) archiveSheet.insertRowsAfter(archiveSheet.getMaxRows(), archiveEnd - archiveSheet.getMaxRows());
    archiveSheet.getRange(archiveStart,1,archiveRows.length,archiveHeaders.length).setValues(archiveRows);
    var archiveReadback = archiveSheet.getRange(archiveStart,1,archiveRows.length,archiveHeaders.length).getValues();
    if (JSON.stringify(archiveReadback) !== JSON.stringify(archiveRows)) {
      throw new Error('INNER_FINANCE_DUPLICATE_ARCHIVE_READBACK_MISMATCH');
    }
    archivedDuplicates = duplicateRows.length;
  }

  var added = 0, updated = 0, partialPreserved = 0, duplicateInputKeys = 0, inputByKey = {};
  rows.forEach(function(row) {
    if (row.length !== SMC_INNER_FINANCE_HEADERS.length || row[0] !== cfg.storeId || row[3] !== from) {
      throw new Error('INNER_FINANCE_ROW_OUTSIDE_TARGET_PERIOD');
    }
    var key = sellmonitorGithubInnerFinanceStoredKey_(row);
    if (!key || key.indexOf('||') >= 0) throw new Error('INNER_FINANCE_ROW_KEY_INVALID');
    if (Object.prototype.hasOwnProperty.call(inputByKey,key)) {
      if (sellmonitorGithubInnerFinanceStoredPayload_(inputByKey[key]) !== sellmonitorGithubInnerFinanceStoredPayload_(row)) {
        throw new Error('INNER_FINANCE_DUPLICATE_INPUT_CONFLICT:' + key);
      }
      duplicateInputKeys++;
      return;
    }
    inputByKey[key] = row;
    if (Object.prototype.hasOwnProperty.call(byKey,key)) {
      var existing = byKey[key];
      if (row[38] === 'PARTIAL_INNER_ANALYTICS' && String(existing[38] || '') === 'FACTUAL_INNER_ANALYTICS') {
        partialPreserved++;
        return;
      }
      if (row[38] === 'PARTIAL_INNER_ANALYTICS') {
        for (var metricIndex = 8; metricIndex <= 37; metricIndex++) {
          if (row[metricIndex] === '' && existing[metricIndex] !== '') row[metricIndex] = existing[metricIndex];
        }
      }
      updated++;
    } else {
      added++;
    }
    byKey[key] = row.concat([String(runId),key]);
  });
  var merged = Object.keys(byKey).map(function(key) { return byKey[key]; });
  merged.sort(function(a,b) {
    return sellmonitorGithubInnerFinanceStoredDateKey_(a[3]).localeCompare(sellmonitorGithubInnerFinanceStoredDateKey_(b[3])) ||
      String(a[6]).localeCompare(String(b[6]));
  });
  var allTrusted = merged.every(function(row) { return String(row[38] || '') === 'FACTUAL_INNER_ANALYTICS'; });
  var datasetClass = allTrusted ? 'trusted_inner_daily_rows' : 'mixed_trust_inner_daily_rows';
  var partialRows = merged.length - merged.filter(function(row) { return String(row[38] || '') === 'FACTUAL_INNER_ANALYTICS'; }).length;
  var needed = merged.length + 1;
  if (sheet.getMaxRows() < needed) sheet.insertRowsAfter(sheet.getMaxRows(),needed - sheet.getMaxRows());
  if (merged.length) sheet.getRange(2,1,merged.length,width).setValues(merged);
  if (oldLast > needed) sheet.getRange(needed + 1,1,oldLast - needed,width).clearContent();
  SpreadsheetApp.flush();
  var readback = merged.length ? sheet.getRange(2,1,merged.length,width).getValues() : [];
  var digest = sellmonitorGithubInnerFinanceChecksum_(merged);
  if (sellmonitorGithubInnerFinanceChecksum_(readback) !== digest) throw new Error('INNER_FINANCE_PART_READBACK_CHECKSUM_MISMATCH');
  var dates = merged.map(function(row) { return sellmonitorGithubInnerFinanceStoredDateKey_(row[3]); }).filter(Boolean).sort();
  var monthParts = month.split('-');
  var monthEnd = Utilities.formatDate(new Date(Date.UTC(Number(monthParts[0]),Number(monthParts[1]),0)),'GMT','yyyy-MM-dd');
  var url = 'https://docs.google.com/spreadsheets/d/' + part.id + '/edit';
  var registryRow = [
    part.partId,'WB',cfg.storeId,'inner_finance',datasetClass,
    month + '-01',monthEnd,1,SMC_INNER_FINANCE.schemaVersion,part.id,url,
    'analytics_get_product_list','SELLMONITOR_INNER_MCP',String(runId),new Date(),merged.length,
    Object.keys(byKey).length,dates[0] || '',dates[dates.length - 1] || '',digest,'OK','PASS','',''
  ];
  sellmonitorGithubTrafficPartRegistry_(registryRow);
  return {
    part_id:part.partId,file_id:part.id,url:url,rows:merged.length,distinct_keys:Object.keys(byKey).length,
    added:added,updated:updated,min_date:dates[0] || '',max_date:dates[dates.length - 1] || '',
    checksum:digest,qc_status:'PASS',trusted_rows:merged.length - partialRows,partial_rows:partialRows,
    partial_preserved:partialPreserved,archived_duplicate_rows:archivedDuplicates,deduplicated_input_keys:duplicateInputKeys
  };
}
function sellmonitorGithubInnerProducts_(data) {
  if (!data) throw new Error('INNER_FINANCE_SOURCE_EMPTY');
  var value = data.data;
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.products)) return value.products;
  if (value && Array.isArray(value.items)) return value.items;
  if (Array.isArray(data.products)) return data.products;
  return [];
}

function sellmonitorGithubInnerFreshness_(data) {
  var candidates = [
    data && data.freshness,
    data && data.sourceFreshness,
    data && data.source_freshness,
    data && data.data && data.data.freshness,
    data && data.data && data.data.sourceFreshness,
    data && data.data && data.data.source_freshness
  ];
  for (var i = 0; i < candidates.length; i++) {
    var value = candidates[i];
    if (!value) continue;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch (ignored) { continue; }
    }
    if (!value || typeof value !== 'object') continue;
    if (value.categories && typeof value.categories === 'object') return value.categories;
    if (Array.isArray(value.accounts)) {
      for (var j = 0; j < value.accounts.length; j++) {
        var account = value.accounts[j];
        if (account && account.categories && typeof account.categories === 'object') {
          return account.categories;
        }
      }
    }
    if (value.orders || value.products || value.stocks || value.financial_report_rows) return value;
  }
  return {};
}

function sellmonitorGithubInnerCategoryFresh_(freshness, name) {
  var category = freshness && freshness[name];
  return !!category && category.covered === true && category.stale !== true;
}
function sellmonitorGithubNextDate_(dateKey) {
  var parts = String(dateKey).split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(parts[0],parts[1] - 1,parts[2] + 1)),'GMT','yyyy-MM-dd');
}

// Sellmonitor Inner publishes trusted weekly analytics on Mondays.
// Recheck each date at noon Moscow time, then retry every six hours if still partial.
function sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey) {
  var parts = String(dateKey).split('-').map(Number);
  var date = new Date(Date.UTC(parts[0],parts[1] - 1,parts[2]));
  var daysUntilMonday = (8 - date.getUTCDay()) % 7;
  if (daysUntilMonday === 0) daysUntilMonday = 7;
  return Date.UTC(parts[0],parts[1] - 1,parts[2] + daysUntilMonday,9,0,0,0);
}

function sellmonitorGithubInnerFinanceCoverageGaps_(cfg,startDate,endDate,minimum) {
  var countsByDate=Object.create(null), loadedMonths=Object.create(null);
  var current=String(startDate||''), last=String(endDate||''), min=Number(minimum||50);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(current) || !/^\d{4}-\d{2}-\d{2}$/.test(last) || current>last) throw new Error('INNER_FINANCE_COVERAGE_WINDOW_INVALID');
  while (current<=last) {
    var month=current.slice(0,7);
    if (!loadedMonths[month]) {
      var partCfg={headers:SMC_INNER_FINANCE_HEADERS,schemaVersion:SMC_INNER_FINANCE.schemaVersion,key_columns:[0,3,4,6],source:'Sellmonitor Inner product analytics',sourceKind:'SELLMONITOR_INNER_MCP'};
      var part=sellmonitorGithubTrafficPartFile_(cfg.shopKey,'inner_finance',month,partCfg), rowsByDate=Object.create(null);
      var sheet=part.sheet, lastRow=sheet?sheet.getLastRow():0;
      if (lastRow>1) sheet.getRange(2,1,lastRow-1,SMC_INNER_FINANCE_HEADERS.length).getValues().forEach(function(row) {
        if (String(row[0]||'')!==String(cfg.storeId)||String(row[38]||'')!=='FACTUAL_INNER_ANALYTICS') return;
        var date=sellmonitorGithubInnerFinanceStoredDateKey_(row[3]),nm=String(row[6]||'').trim();
        if (!date||!nm||date.slice(0,7)!==month) return;
        if (!rowsByDate[date]) rowsByDate[date]=Object.create(null);
        rowsByDate[date][nm]=true;
      });
      loadedMonths[month]=rowsByDate;
    }
    var distinct=Object.keys(loadedMonths[month][current]||{}).length;
    countsByDate[current]=distinct;
    current=sellmonitorGithubNextDate_(current);
  }
  return Object.keys(countsByDate).sort().filter(function(day) { return countsByDate[day]<min; })
    .map(function(day) { return {date:day,factual_skus:countsByDate[day],minimum_skus:min}; });
}

function sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc) {
  var props = sellmonitorClientProperties_(cfg.spreadsheetId);
  var auth = sellmonitorGithubEnsureClientAuth_(cfg.spreadsheetId);
  if (!auth.ok || !auth.refresh_token || !props.getProperty('SM_INNER_MCP_CLIENT_ID')) {
    try {
      var authorizationUrl = sellmonitorGithubStartInnerFinanceOAuth_(cfg);
      if (cc && String(props.getProperty('SMC_INNER_FINANCE_OAUTH_URL_LOGGED') || '') !== authorizationUrl) {
        sellmonitorGithubLog_(cc,cfg.spreadsheetId,'INNER_OAUTH_REQUIRED','WAITING_USER',
          'Sellmonitor Inner требует подтверждения доступа для продолжения выгрузки.',
          {store_id:cfg.storeId,authorization_url:authorizationUrl});
        props.setProperty('SMC_INNER_FINANCE_OAUTH_URL_LOGGED',authorizationUrl);
      }
      return {skipped:true,reason:'authorization_required'};
    } catch (authError) {
      var authMessage = String(authError && authError.message ? authError.message : authError).slice(0,1000);
      if (cc) sellmonitorGithubLog_(cc,cfg.spreadsheetId,'INNER_OAUTH_REQUIRED','ERROR',authMessage,{store_id:cfg.storeId});
      return {skipped:true,reason:'authorization_setup_failed',error:authMessage};
    }
  }
  var dateKey = String(props.getProperty('SMC_INNER_FINANCE_NEXT_DATE') || SMC_INNER_FINANCE.initialDate);
  var cutoff = Utilities.formatDate(new Date(Date.now() - 86400000),'Europe/Moscow','yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('INNER_FINANCE_NEXT_DATE_INVALID');
  var isHistorical = false;
  var isPartialReplay = false;
  var partialQueueKey = 'SMC_INNER_FINANCE_PARTIAL_DATES';
  var partialReplayAtKey = 'SMC_INNER_FINANCE_PARTIAL_REPLAY_AT_MS';
  var partialDates = [];
  try {
    var savedPartialDates = JSON.parse(props.getProperty(partialQueueKey) || '[]');
    if (Array.isArray(savedPartialDates)) {
      partialDates = savedPartialDates.map(function(x) { return String(x || ''); })
        .filter(function(x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); });
    }
  } catch (ignored) {}
  partialDates = partialDates.filter(function(d,index,all) { return all.indexOf(d) === index; }).sort();
  var now = Date.now();
  var coverageReplay = false;
  var lastPartialReplay = Number(props.getProperty(partialReplayAtKey) || 0);
  var partialReplayIntervalMs = 6 * 60 * 60 * 1000;
  // Per-date replay prevents one successful report from blocking unrelated due dates.
  // Existing store-level rate limit and lease remain authoritative.
  var sanychPerDate = cfg.storeId === 'sanych_wb';
  var dateBackoffKey = 'SMC_INNER_FINANCE_PARTIAL_DATE_BACKOFF_V1';
  var dateBackoff = {};
  if (sanychPerDate) {
    var savedBackoff = props.getProperty(dateBackoffKey);
    if (savedBackoff) {
      try {
        var parsedBackoff = JSON.parse(savedBackoff);
        if (!parsedBackoff || typeof parsedBackoff !== 'object' || Array.isArray(parsedBackoff)) throw new Error('shape');
        partialDates.forEach(function(day) {
          var stamp = Number(parsedBackoff[day] || 0);
          if (!isFinite(stamp) || stamp < 0) throw new Error('stamp');
          if (stamp) dateBackoff[day] = stamp;
        });
      } catch (ignoredBackoff) {
        partialDates.forEach(function(day) { dateBackoff[day] = lastPartialReplay; });
      }
    } else {
      var lastGood = Date.parse(String(props.getProperty('SMC_INNER_FINANCE_LAST_SUCCESS_AT') || ''));
      var lastDefer = Date.parse(String(props.getProperty('SMC_INNER_FINANCE_LAST_DEFERRED_AT') || ''));
      // The old writer records last-success beside the last replay and clears last-deferred.
      // If that evidence is absent, preserve the pre-existing cooldown on migration.
      if (!(isFinite(lastGood) && !isFinite(lastDefer) && lastGood >= lastPartialReplay && lastGood - lastPartialReplay < 60000)) {
        partialDates.forEach(function(day) { dateBackoff[day] = lastPartialReplay; });
      }
    }
  }
  function lastReplayForDay(day) { return sanychPerDate ? Number(dateBackoff[day] || 0) : lastPartialReplay; }
  function persistReplayForDay(day, stamp) {
    if (!sanychPerDate) return;
    if (stamp) dateBackoff[day] = stamp; else delete dateBackoff[day];
    props.setProperty(dateBackoffKey, JSON.stringify(dateBackoff));
  }
  var eligiblePartialDates = partialDates.filter(function(d) {
    return sellmonitorGithubInnerWeeklyReportDueAtMs_(d) <= now;
  });
  var replayDate = eligiblePartialDates.filter(function(day) { return now - lastReplayForDay(day) >= partialReplayIntervalMs; })[0] || '';
  var pendingPartialDates = partialDates.filter(function(d) { return d !== replayDate; });
  if (replayDate) {
    dateKey = replayDate;
    isPartialReplay = true;
  } else if (dateKey > cutoff || partialDates.indexOf(dateKey) >= 0) {
    var coverageStart = Utilities.formatDate(new Date(Date.parse(cutoff + 'T00:00:00Z') - 13 * 86400000),'GMT','yyyy-MM-dd');
    var coverageMinimum = Number(cfg.minProductCount || 50);
    var coverageGaps = sellmonitorGithubInnerFinanceCoverageGaps_(cfg,coverageStart,cutoff,coverageMinimum)
      .filter(function(gap) { return pendingPartialDates.indexOf(String(gap.date || '')) < 0; });
    if (coverageGaps.length) {
      dateKey = coverageGaps[0].date;
      coverageReplay = true;
    } else if (pendingPartialDates.length) {
      var pendingSourceDue=Infinity,pendingRetryAt=Infinity;
      pendingPartialDates.forEach(function(day) {
        var dueAt=sellmonitorGithubInnerWeeklyReportDueAtMs_(day);
        pendingSourceDue=Math.min(pendingSourceDue,dueAt);
        var retryAt=dueAt>now?dueAt:Math.max(now+60000,lastReplayForDay(day)+partialReplayIntervalMs);
        pendingRetryAt=Math.min(pendingRetryAt,retryAt);
      });
      var waitingForSource=pendingSourceDue>now;
      return {
        ok:true,attempted:false,deferred:true,partial:true,
        reason:waitingForSource?'awaiting_monday_report':'partial_replay_cooldown',
        date:pendingPartialDates[0],
        next_date:String(props.getProperty('SMC_INNER_FINANCE_NEXT_DATE') || dateKey),
        source_report_due_at:new Date(pendingSourceDue).toISOString(),
        next_retry_at:new Date(pendingRetryAt).toISOString(),
        pending_dates:pendingPartialDates.slice(),
        source_rows:0,finance_rows:0,coverage_checked:true,
        coverage_window_start:coverageStart,coverage_window_end:cutoff
      };
    } else if (dateKey > cutoff) {
      dateKey = String(props.getProperty('SMC_INNER_FINANCE_BACKFILL_NEXT_DATE') || SMC_INNER_FINANCE.historicalStartDate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('INNER_FINANCE_BACKFILL_DATE_INVALID');
      if (dateKey >= SMC_INNER_FINANCE.historicalEndDateExclusive) {
        return {skipped:true,reason:'caught_up',next_date:String(props.getProperty('SMC_INNER_FINANCE_NEXT_DATE') || SMC_INNER_FINANCE.initialDate),latest_complete_date:cutoff,coverage_checked:true,coverage_window_start:coverageStart,coverage_window_end:cutoff};
      }
      isHistorical = true;
    }
  }
  now = Date.now();
  var lastAttemptKey = 'SMC_INNER_FINANCE_LAST_ATTEMPT_MS_' + cfg.storeId;
  var lastAttempt = Number(props.getProperty(lastAttemptKey) || 0);
  if (lastAttempt && now - lastAttempt < SMC_INNER_FINANCE.retryIntervalMs) {
    return {skipped:true,reason:'retry_cooldown',next_date:dateKey};
  }

  props.setProperty(lastAttemptKey,String(now));
  try {
    var nextDay = sellmonitorGithubNextDate_(dateKey);
    var data = sellmonitorGithubInnerMcpCall_(cfg.spreadsheetId,'analytics_get_product_list',{
      marketplaceCode:'wb',marketplaceAccountId:cfg.accountId,
      from:dateKey,to:nextDay,after:0,limit:2000
    });
    var partial = !!(data && data.partial === true);
    var freshness = sellmonitorGithubInnerFreshness_(data);
    var products = sellmonitorGithubInnerProducts_(data);
    var minimum = Number(cfg.minProductCount || 50);
    var freshCategories = Object.keys(freshness).filter(function(name) {
      return sellmonitorGithubInnerCategoryFresh_(freshness,name);
    });
    var productsFresh = sellmonitorGithubInnerCategoryFresh_(freshness,'products');
    var hasFreshFactCategory =
      sellmonitorGithubInnerCategoryFresh_(freshness,'orders') ||
      sellmonitorGithubInnerCategoryFresh_(freshness,'postaggregated_orders') ||
      sellmonitorGithubInnerCategoryFresh_(freshness,'stocks');
    if (partial && (!freshCategories.length || !productsFresh || !hasFreshFactCategory || products.length < minimum)) {
      var queuedDates = partialDates.filter(function(d) { return d !== dateKey; });
      queuedDates.push(dateKey);
      queuedDates = queuedDates.filter(function(d,index,all) { return all.indexOf(d) === index; }).sort();
      props.setProperty(partialQueueKey,JSON.stringify(queuedDates));
      var deferredAt = Date.now();
      var reportDueAt = sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey);
      if (isHistorical) props.setProperty('SMC_INNER_FINANCE_BACKFILL_NEXT_DATE',nextDay);
      else if (!isPartialReplay && !coverageReplay) props.setProperty('SMC_INNER_FINANCE_NEXT_DATE',nextDay);
      if (isPartialReplay || deferredAt >= reportDueAt) {
        props.setProperty(partialReplayAtKey,String(deferredAt));
        persistReplayForDay(dateKey,deferredAt);
      }
      props.setProperty('SMC_INNER_FINANCE_LAST_ERROR','');
      props.setProperty('SMC_INNER_FINANCE_LAST_DEFERRED_AT',new Date(deferredAt).toISOString());
      return {
        ok:true,attempted:true,deferred:true,partial:true,date:dateKey,
        next_date:String(props.getProperty('SMC_INNER_FINANCE_NEXT_DATE') || nextDay),
        reason:deferredAt < reportDueAt ? 'awaiting_monday_report' : 'source_still_partial_after_monday',
        source_report_due_at:new Date(reportDueAt).toISOString(),
        next_retry_at:new Date(deferredAt < reportDueAt ? reportDueAt : deferredAt + partialReplayIntervalMs).toISOString(),
        fresh_categories:freshCategories,source_rows:products.length,finance_rows:0
      };
    }
    if (products.length < minimum) throw new Error('INNER_FINANCE_SOURCE_COVERAGE_LOW:' + products.length + '<' + minimum);
    var rows = sellmonitorGithubInnerFinanceRows_(cfg,dateKey,nextDay,products,new Date(),{partial:partial,freshness:freshness});
    var runId = 'INNER-' + cfg.storeId + '-' + dateKey + '-' + now;
    var part = sellmonitorGithubWriteInnerFinancePart_(cfg,rows,dateKey,runId);

    var nextPartialDates = partialDates.filter(function(d) { return d !== dateKey; });
    if (partial) nextPartialDates.push(dateKey);
    if (nextPartialDates.length) {
      props.setProperty(partialQueueKey,JSON.stringify(nextPartialDates));
    } else {
      props.deleteProperty(partialQueueKey);
    }
    if (isPartialReplay || (partial && Date.now() >= sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey))) {
      var replayStamp = Date.now();
      props.setProperty(partialReplayAtKey,String(replayStamp));
      persistReplayForDay(dateKey, partial ? replayStamp : 0);
    }

    if (!isPartialReplay && !coverageReplay) {
      if (isHistorical) props.setProperty('SMC_INNER_FINANCE_BACKFILL_NEXT_DATE',nextDay);
      else props.setProperty('SMC_INNER_FINANCE_NEXT_DATE',nextDay);
    }
    if (partial) {
      props.setProperty('SMC_INNER_FINANCE_LAST_PARTIAL_AT',new Date().toISOString());
      props.setProperty('SMC_INNER_FINANCE_LAST_DEFERRED_AT',new Date().toISOString());
    } else {
      props.setProperty('SMC_INNER_FINANCE_LAST_SUCCESS_AT',new Date().toISOString());
      props.deleteProperty('SMC_INNER_FINANCE_LAST_DEFERRED_AT');
    }
    props.setProperty('SMC_INNER_FINANCE_LAST_ERROR','');
    return {
      ok:true,attempted:true,date:dateKey,next_date:String(props.getProperty('SMC_INNER_FINANCE_NEXT_DATE') || nextDay),
      historical:isHistorical,partial_replay:isPartialReplay,coverage_replay:coverageReplay,partial:partial,deferred:partial,
      reason:partial ? (Date.now() < sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey) ? 'awaiting_monday_report' : 'source_still_partial_after_monday') : '',
      source_report_due_at:partial ? new Date(sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey)).toISOString() : '',
      next_retry_at:partial ? new Date(Math.max(sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey),Date.now() + partialReplayIntervalMs)).toISOString() : '',
      fresh_categories:freshCategories,source_rows:products.length,finance_rows:rows.length,part:part
    };
  } catch (e) {
    var message = String(e && e.message ? e.message : e).slice(0,1000);
    props.setProperty('SMC_INNER_FINANCE_LAST_ERROR',message);
    return {ok:false,attempted:true,date:dateKey,error:message};
  }
}
function sellmonitorGithubWriteWbTrafficPartitions_(prepared, runId, skipDailyView) {
  var output = {};
  ['ads','funnel','organic','ads_poll','funnel_poll'].forEach(function(dataset) {
    var cfg = SMC_WB_TRAFFIC.DATASETS[dataset], table = prepared[dataset] || {rows:[]};
    var dateIndex = (dataset === 'ads' || dataset === 'funnel' || dataset === 'organic') ? 1 : 2;
    var groups = {};
    table.rows.forEach(function(row, index) {
      var rawShop = String(row[0] || '').trim();
      var shopCfg = SMC_WB_TRAFFIC_PARTITIONS.shops[rawShop];
      if (!shopCfg) throw new Error('WB_TRAFFIC_PART_UNKNOWN_STORE:' + rawShop);
      var day = row[dateIndex] instanceof Date && !isNaN(row[dateIndex].getTime())
        ? Utilities.formatDate(row[dateIndex], 'Europe/Moscow', 'yyyy-MM-dd')
        : String(row[dateIndex] || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('WB_TRAFFIC_PART_INVALID_DATE:' + dataset + ':' + index);
      var month = day.slice(0, 7), groupKey = rawShop + '|' + month;
      (groups[groupKey] || (groups[groupKey] = {shop:rawShop, month:month, input:[]})).input.push(row);
    });
    var groupKeys = Object.keys(groups).sort();
    var datasetResult = {written:0, added:0, updated:0, distinct_keys:0, parts:[], skipped:groupKeys.length === 0};
    groupKeys.forEach(function(groupKey) {
      var group = groups[groupKey], part = sellmonitorGithubTrafficPartFile_(group.shop, dataset, group.month, cfg);
      var sheet = part.sheet, width = part.headers.length;
      var keyIndexes = cfg.key_columns.slice();
      var oldLast = sheet.getLastRow(), byKey = {};
      if (oldLast > 1) {
        sheet.getRange(2, 1, oldLast - 1, width).getValues().forEach(function(row, offset) {
          if (!row[0]) return;
          var key = sellmonitorGithubTrafficPartKey_(row, keyIndexes);
          if (!key || Object.prototype.hasOwnProperty.call(byKey, key)) {
            throw new Error('WB_TRAFFIC_PART_DUPLICATE_EXISTING_KEY:' + part.partId + ':' + key);
          }
          byKey[key] = row;
        });
      }
      var added = 0, updated = 0;
      group.input.forEach(function(row) {
        var key = sellmonitorGithubTrafficPartKey_(row, keyIndexes);
        if (!key || key.indexOf('||') >= 0) throw new Error('WB_TRAFFIC_PART_INVALID_KEY:' + part.partId);
        var full = row.slice();
        full.push(String(runId), key);
        if (Object.prototype.hasOwnProperty.call(byKey, key)) updated++;
        else added++;
        byKey[key] = full;
      });
      var dateFirst = Object.keys(byKey).map(function(key) { return byKey[key]; });
      dateFirst.sort(function(a,b) {
        var ad = String(a[dateIndex] instanceof Date ? Utilities.formatDate(a[dateIndex], 'GMT', 'yyyy-MM-dd') : a[dateIndex] || '');
        var bd = String(b[dateIndex] instanceof Date ? Utilities.formatDate(b[dateIndex], 'GMT', 'yyyy-MM-dd') : b[dateIndex] || '');
        return ad.localeCompare(bd) || sellmonitorGithubTrafficPartKey_(a,keyIndexes).localeCompare(sellmonitorGithubTrafficPartKey_(b,keyIndexes));
      });
      var needed = dateFirst.length + 1;
      if (sheet.getMaxRows() < needed) sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows());
      if (dateFirst.length) sheet.getRange(2, 1, dateFirst.length, width).setValues(dateFirst);
      if (oldLast > needed) sheet.getRange(needed + 1, 1, oldLast - needed, width).clearContent();
      var dates = dateFirst.map(function(row) {
        return String(row[dateIndex] instanceof Date ? Utilities.formatDate(row[dateIndex], 'GMT', 'yyyy-MM-dd') : row[dateIndex] || '');
      }).filter(Boolean).sort();
      var startDay = group.month + '-01';
      var parts = group.month.split('-'), next = new Date(Date.UTC(Number(parts[0]), Number(parts[1]), 0));
      var endDay = Utilities.formatDate(next, 'GMT', 'yyyy-MM-dd');
      var digest = sellmonitorGithubTrafficPartChecksum_(dateFirst);
      var url = 'https://docs.google.com/spreadsheets/d/' + part.id + '/edit';
      var registryRow = [
        part.partId,'WB',SMC_WB_TRAFFIC_PARTITIONS.shops[group.shop].storeId,dataset,
        'normalized_source_rows',startDay,endDay,1,SMC_WB_TRAFFIC_PARTITIONS.schemaVersion,
        part.id,url,cfg.source,dataset === 'organic' ? 'DERIVED_FROM_WB_OFFICIAL_APIS' : 'WB_OFFICIAL_API_NORMALIZED',String(runId),new Date(),
        dateFirst.length,Object.keys(byKey).length,dates[0] || '',dates[dates.length - 1] || '',
        digest,'OK','PASS','',''
      ];
      sellmonitorGithubTrafficPartRegistry_(registryRow);
      var summary = {
        part_id:part.partId,shop_id:SMC_WB_TRAFFIC_PARTITIONS.shops[group.shop].storeId,
        dataset:dataset,month:group.month,file_id:part.id,url:url,
        rows:dateFirst.length,distinct_keys:Object.keys(byKey).length,
        added:added,updated:updated,min_date:dates[0] || '',max_date:dates[dates.length - 1] || '',
        checksum:digest,qc_status:'PASS'
      };
      datasetResult.parts.push(summary);
      datasetResult.written += group.input.length;
      datasetResult.added += added;
      datasetResult.updated += updated;
      datasetResult.distinct_keys += group.input.length;
    });
    output[dataset] = datasetResult;
  });
  output.daily_view = skipDailyView === true
    ? {ok:true,skipped:true,reason:'daily_view_deferred_until_all_datasets_are_published'}
    : sellmonitorGithubWriteWbTrafficDailyView_(prepared, runId);
  return {ok:skipDailyView === true || (output.daily_view.lite_tables && output.daily_view.lite_tables.ok === true),
    schema_version:SMC_WB_TRAFFIC_PARTITIONS.schemaVersion, run_id:String(runId), datasets:output};
}

function sellmonitorGithubWriteWbTrafficDailyView_(prepared, runId, options) {
  options = options || {};
  var headers = ['Дата','Магазин','Показы рекламы','Клики рекламы','Расход рекламы, ₽','Заказы рекламы',
    'Переходы в карточку','В корзину','Заказы воронки','Сумма заказов воронки, ₽',
    'Платные клики · сверка','Органические клики · расчёт','Статус органики',
    'Строк рекламы','Строк воронки','Строк органики','Идентификатор сбора'];
  var registry = SpreadsheetApp.openById(SMC_WB_TRAFFIC_PARTITIONS.registryId);
  var sheet = registry.getSheetByName('Дневная_витрина');
  if (!sheet) sheet = registry.insertSheet('Дневная_витрина');
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  var last = sheet.getLastRow();
  if (!last) {
    if (sheet.getMaxRows() < 1) sheet.insertRowsAfter(sheet.getMaxRows(), 1 - sheet.getMaxRows());
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
    last = 1;
  } else {
    var existingHeaders = sheet.getRange(1,1,1,headers.length).getDisplayValues()[0];
    if (headers.some(function(value,index){return String(existingHeaders[index]||'').trim()!==value;})) {
      throw new Error('WB_TRAFFIC_DAILY_VIEW_HEADER_MISMATCH');
    }
  }
  var shopNames = {};
  Object.keys(SMC_WB_TRAFFIC_PARTITIONS.shops).forEach(function(alias){
    shopNames[alias] = SMC_WB_TRAFFIC_PARTITIONS.shops[alias].name;
  });
  var grouped = {};
  function keyFor(row) {
    var alias = String(row[0] || '').trim();
    if (!shopNames[alias]) throw new Error('WB_TRAFFIC_DAILY_VIEW_UNKNOWN_STORE:' + alias);
    var day = row[1] instanceof Date && !isNaN(row[1].getTime())
      ? Utilities.formatDate(row[1], 'Europe/Moscow', 'yyyy-MM-dd')
      : String(row[1] || '').trim().slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('WB_TRAFFIC_DAILY_VIEW_INVALID_DATE:' + day);
    var key = alias + '|' + day;
    if (!grouped[key]) grouped[key] = {
      alias:alias, day:day, name:shopNames[alias], runId:String(runId),
      ads:{rows:0,values:{views:{sum:0,unknown:false},clicks:{sum:0,unknown:false},spend:{sum:0,unknown:false},orders:{sum:0,unknown:false}}},
      funnel:{rows:0,values:{opens:{sum:0,unknown:false},carts:{sum:0,unknown:false},orders:{sum:0,unknown:false},rub:{sum:0,unknown:false}}},
      organic:{rows:0,complete:true,values:{total:{sum:0,unknown:false},paid:{sum:0,unknown:false},clicks:{sum:0,unknown:false}}}
    };
    return grouped[key];
  }
  function addMetric(target, raw) {
    if (raw === '' || raw == null || typeof raw === 'boolean' || !isFinite(Number(raw))) {
      target.unknown = true;
      return;
    }
    target.sum += Number(raw);
  }
  (prepared.ads && prepared.ads.rows || []).forEach(function(row){
    var group=keyFor(row); group.ads.rows++;
    addMetric(group.ads.values.views,row[4]); addMetric(group.ads.values.clicks,row[5]);
    addMetric(group.ads.values.orders,row[7]); addMetric(group.ads.values.spend,row[8]);
  });
  (prepared.funnel && prepared.funnel.rows || []).forEach(function(row){
    var group=keyFor(row); group.funnel.rows++;
    addMetric(group.funnel.values.opens,row[4]); addMetric(group.funnel.values.carts,row[5]);
    addMetric(group.funnel.values.orders,row[6]); addMetric(group.funnel.values.rub,row[7]);
  });
  (prepared.organic && prepared.organic.rows || []).forEach(function(row){
    var group=keyFor(row); group.organic.rows++;
    if (String(row[10] || '') !== 'DERIVED_COMPLETE') group.organic.complete=false;
    addMetric(group.organic.values.total,row[4]); addMetric(group.organic.values.paid,row[5]);
    addMetric(group.organic.values.clicks,row[6]);
  });
  function metricValue(dataset, name) {
    var item=dataset.values[name];
    return dataset.rows && !item.unknown ? item.sum : '';
  }
  function sumOf(dataset,name) { return dataset.values[name].sum; }
  function allKnown(dataset) {
    return dataset.rows>0 && Object.keys(dataset.values).every(function(name){return !dataset.values[name].unknown;});
  }
  var freshRows=[];
  if (options.precomputedRows != null) {
    if (!Array.isArray(options.precomputedRows)) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_NOT_ARRAY');
    var precomputedStore = String(options.storeName || '').trim();
    if (!precomputedStore) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_STORE_REQUIRED');
    var seenPrecomputed = {};
    freshRows = options.precomputedRows.map(function(row,index) {
      if (!Array.isArray(row) || row.length !== headers.length) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_WIDTH:' + index);
      var day = String(row[0] || '').trim().slice(0,10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_DATE:' + index);
      if (String(row[1] || '').trim() !== precomputedStore) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_STORE:' + index);
      var key = precomputedStore + '|' + day;
      if (seenPrecomputed[key]) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_DUPLICATE:' + key);
      seenPrecomputed[key] = true;
      [2,3,4,5,6,7,8,9,10,11,13,14,15].forEach(function(column) {
        var value = row[column];
        if (value === '' || value == null) return;
        if (typeof value === 'boolean' || !isFinite(Number(value))) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_NUMBER:' + index + ':' + column);
      });
      if (['ПОЛНЫЙ РАСЧЁТ','РАСХОЖДЕНИЕ · значения скрыты','НЕПОЛНО · не считать нулём'].indexOf(String(row[12] || '')) < 0) {
        throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_STATUS:' + index);
      }
      if (String(row[16] || '') !== String(runId)) throw new Error('WB_TRAFFIC_DAILY_VIEW_PRECOMPUTED_RUN:' + index);
      var copied = row.slice();
      copied[0] = day;
      return copied;
    });
  } else {
  Object.keys(grouped).sort(function(a,b){return grouped[a].day.localeCompare(grouped[b].day)||grouped[a].name.localeCompare(grouped[b].name);}).forEach(function(key){
    var g=grouped[key], organicStatus='НЕПОЛНО · не считать нулём', paidClicks='', organicClicks='';
    var trafficMetricsKnown = g.ads.rows>0 && !g.ads.values.clicks.unknown &&
      g.funnel.rows>0 && !g.funnel.values.opens.unknown && g.organic.rows>0 && g.organic.complete &&
      !g.organic.values.total.unknown && !g.organic.values.paid.unknown && !g.organic.values.clicks.unknown;
    var reconciles = trafficMetricsKnown &&
      sumOf(g.ads,'clicks')===sumOf(g.organic,'paid') &&
      sumOf(g.funnel,'opens')===sumOf(g.organic,'total') &&
      sumOf(g.organic,'clicks')===sumOf(g.organic,'total')-sumOf(g.organic,'paid');
    if (reconciles) {
      organicStatus='ПОЛНЫЙ РАСЧЁТ'; paidClicks=sumOf(g.organic,'paid'); organicClicks=sumOf(g.organic,'clicks');
    } else if (g.ads.rows && g.funnel.rows && g.organic.rows && allKnown(g.ads) && allKnown(g.funnel) && allKnown(g.organic) && g.organic.complete) {
      organicStatus='РАСХОЖДЕНИЕ · значения скрыты';
    }
    freshRows.push([
      g.day,g.name,
      metricValue(g.ads,'views'),metricValue(g.ads,'clicks'),metricValue(g.ads,'spend'),metricValue(g.ads,'orders'),
      metricValue(g.funnel,'opens'),metricValue(g.funnel,'carts'),metricValue(g.funnel,'orders'),metricValue(g.funnel,'rub'),
      paidClicks,organicClicks,organicStatus,g.ads.rows,g.funnel.rows,g.organic.rows,String(runId)
    ]);
  });
  }
  if (options.storeName) freshRows = freshRows.filter(function(row){return String(row[1]||'')===options.storeName;});
  if (!freshRows.length && options.archiveOnly === true && last <= 1) return {ok:true,archive_only:true,fresh_rows:0,rows:0,added:0,updated:0,max_date:''};
  var byKey={};
  if (last>1) sheet.getRange(2,1,last-1,headers.length).getValues().forEach(function(row,index){
    if (String(row[0]||'').trim()==='') return;
    var date=row[0] instanceof Date && !isNaN(row[0].getTime())
      ? Utilities.formatDate(row[0], 'Europe/Moscow', 'yyyy-MM-dd') : String(row[0]).trim().slice(0,10);
    var name=String(row[1]||'').trim(), key=name+'|'+date;
    if (!date || !name || Object.prototype.hasOwnProperty.call(byKey,key)) throw new Error('WB_TRAFFIC_DAILY_VIEW_DUPLICATE_KEY:' + key);
    byKey[key]=row;
  });
  var added=0,updated=0;
  freshRows.forEach(function(row){
    var key=row[1]+'|'+row[0];
    if (Object.prototype.hasOwnProperty.call(byKey,key)) updated++; else added++;
    byKey[key]=row;
  });
  var allRows=Object.keys(byKey).map(function(key){return byKey[key];});
  allRows.sort(function(a,b){
    var ad=a[0] instanceof Date?Utilities.formatDate(a[0],'Europe/Moscow','yyyy-MM-dd'):String(a[0]||'');
    var bd=b[0] instanceof Date?Utilities.formatDate(b[0],'Europe/Moscow','yyyy-MM-dd'):String(b[0]||'');
    return ad.localeCompare(bd)||String(a[1]||'').localeCompare(String(b[1]||''));
  });
  if (options.writeArchive !== false) {
  var needed=allRows.length+1;
    if (sheet.getMaxRows()<needed) sheet.insertRowsAfter(sheet.getMaxRows(),needed-sheet.getMaxRows());
    sheet.getRange(2,1,allRows.length,headers.length).setValues(allRows);
    if (last>needed) sheet.getRange(needed+1,1,last-needed,headers.length).clearContent();
    SpreadsheetApp.flush();
    var check=sheet.getRange(2,1,allRows.length,headers.length).getValues(), seen={};
    check.forEach(function(row){var key=String(row[1]||'')+'|'+String(row[0]||'');if(seen[key])throw new Error('WB_TRAFFIC_DAILY_VIEW_READBACK_DUPLICATE:' + key);seen[key]=true;});
    if (check.length!==allRows.length) throw new Error('WB_TRAFFIC_DAILY_VIEW_READBACK_ROW_COUNT');
  }
  if (options.archiveOnly === true) return {ok:true,archive_only:true,fresh_rows:freshRows.length,rows:allRows.length,added:added,updated:updated,max_date:allRows.length?String(allRows[allRows.length-1][0]):'',reconciled:freshRows.filter(function(row){return row[12]==='ПОЛНЫЙ РАСЧЁТ';}).length};
  var liteTables = sellmonitorGithubWriteWbTrafficLiteTables_(allRows, options.storeName);
  var dashboard = options.storeName
    ? {ok:true,skipped:true,reason:'summary_scope_only',stores:[options.storeName]}
    : sellmonitorGithubWriteWbTrafficDashboards_(freshRows, runId, options.storeName);
  return {ok:liteTables.ok===true,fresh_rows:freshRows.length,no_daily_facts:freshRows.length===0,rows:allRows.length,added:added,updated:updated,max_date:allRows.length?String(allRows[allRows.length-1][0]):'',
    reconciled:freshRows.filter(function(row){return row[12]==='ПОЛНЫЙ РАСЧЁТ';}).length,lite_tables:liteTables,dashboard:dashboard};
}

// AIR Light route: append new observed days only; never rewrite a historical date or old workbook.
// Existing dates are corrected through the separately audited native publisher.
function sellmonitorGithubAirLightTrafficAppend_(book,sheet,headers,rows,dayValue) {
  if(book.getId()!=='1-j79hqo5cKfz72SVqWzgFTV4eJeaNH2W5RsPr1P4rNg')throw Error('WB_AIR_LIGHT_DESTINATION_MISMATCH');
  var expected=headers.concat(['Состояние дня']), last=sheet.getLastRow();
  if(last<1)throw Error('WB_AIR_LIGHT_HEADER_MISSING');
  var actual=sheet.getRange(1,1,1,expected.length).getDisplayValues()[0];
  if(JSON.stringify(actual.map(String))!==JSON.stringify(expected))throw Error('WB_AIR_LIGHT_HEADER_MISMATCH');
  var prior=last>1?sheet.getRange(2,1,last-1,1).getValues():[],seen=Object.create(null),pending=[];
  prior.forEach(function(r){var d=dayValue(r[0]);if(!d)return;if(seen[d])throw Error('WB_AIR_LIGHT_EXISTING_DUPLICATE');seen[d]=true;});
  rows.forEach(function(r){var d=dayValue(r[0]);if(!/^\d{4}-\d{2}-\d{2}$/.test(d))throw Error('WB_AIR_LIGHT_DATE_INVALID');if(seen[d])return;seen[d]=true;
    pending.push(r.concat(['Предварительно · покрытие проверить']));
  });
  if(!pending.length)return {ok:true,inserted:0,readback:true};
  var first=last+1,need=last+pending.length;
  if(need>sheet.getMaxRows())throw Error('WB_AIR_LIGHT_RESERVED_ROWS_EXHAUSTED');
  sheet.getRange(first,1,pending.length,expected.length).setValues(pending);
  SpreadsheetApp.flush();
  var back=sheet.getRange(first,1,pending.length,expected.length).getValues();
  pending.forEach(function(r,k){if(dayValue(back[k][0])!==dayValue(r[0]))throw Error('WB_AIR_LIGHT_DATE_READBACK');for(var n=1;n<expected.length;n++){var a=r[n],b=back[k][n];if(a==null)a='';if(b==null)b='';if(typeof a==='number'&&typeof b==='number'){if(Math.abs(a-b)>1e-8)throw Error('WB_AIR_LIGHT_NUMBER_READBACK');}else if(String(a)!==String(b))throw Error('WB_AIR_LIGHT_CELL_READBACK');}});
  return {ok:true,inserted:pending.length,readback:true};
}
function sellmonitorGithubWriteWbTrafficLiteTables_(dailyRows, onlyStore) {
  var stores = {
    'Саныч':'1kdeQ-N80Ul0WvekuPxM1QS8FRz0I3g5eOpsgcK0g9Ls',
    'Хозяюшка':'1H_UpoQa0ZsY3hnnS6R4cM2xXiqezFRYa0ZDLhVYfZbQ',
    'AIR':'1-j79hqo5cKfz72SVqWzgFTV4eJeaNH2W5RsPr1P4rNg'
  };
  var headers = ['Дата','Показы рекламы','Клики рекламы','Расход рекламы, ₽','Заказы рекламы',
    'Переходы в карточку','Добавления в корзину','Заказы воронки','Сумма заказов воронки, ₽',
    'Клики рекламы для сверки','Органические клики (расчёт)','Статус расчёта органики',
    'Строк рекламы','Строк воронки','Строк расчёта органики','Идентификатор сбора','Источники'];
  function dayValue(value) {
    return value instanceof Date && !isNaN(value.getTime())
      ? Utilities.formatDate(value,'Europe/Moscow','yyyy-MM-dd')
      : String(value || '').trim().slice(0,10);
  }
  var written = [], skipped = [], failed = [];
  Object.keys(stores).forEach(function(name) {
    if (onlyStore && name !== onlyStore) return;
    try {
      var book = SpreadsheetApp.openById(stores[name]);
      var sheet = book.getSheetByName('04_Трафик');
      if (!sheet) throw new Error('WB_TRAFFIC_LITE_TAB_MISSING:' + name);
      var rows = dailyRows.filter(function(row){return String(row[1]||'')===name;}).map(function(row) {
        return [dayValue(row[0]),row[2],row[3],row[4],row[5],row[6],row[7],row[8],row[9],
          row[10],row[11],row[12],row[13],row[14],row[15],row[16],
          'WB Promotion /adv/v3/fullstats; WB Analytics products/history'];
      });
      if (!rows.length) {
        skipped.push(name);
        return;
      }
      rows.sort(function(a,b){return String(a[0]).localeCompare(String(b[0]));});
      var seen = {};
      rows.forEach(function(row) {
        var key=String(row[0])+'|'+name;
        if (seen[key]) throw new Error('WB_TRAFFIC_LITE_DUPLICATE:' + key);
        seen[key]=true;
      });
      if(name==='AIR') {
        sellmonitorGithubAirLightTrafficAppend_(book,sheet,headers,rows,dayValue);
        written.push(name); return;
      }
      var last=sheet.getLastRow();
      var currentRows=last>1?sheet.getRange(2,1,last-1,headers.length).getValues():[];
      var currentByDate={};
      currentRows.forEach(function(row,index){
        var key=dayValue(row[0]);
        if(!key)return;
        if(Object.prototype.hasOwnProperty.call(currentByDate,key))throw new Error('WB_TRAFFIC_LITE_EXISTING_DUPLICATE:'+key);
        currentByDate[key]=row;
      });
      var archiveName='Архив_04Трафик_изменённые_факты';
      var archiveHeaders=['Архивировано','Причина'].concat(headers,['Контрольная сумма версии']);
      var materialIndexes=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,16];
      function versionSignature(row){
        return JSON.stringify(materialIndexes.map(function(index){return row[index]==null?'':row[index];}));
      }
      var archiveRows=[];
      rows.forEach(function(row){
        var prior=currentByDate[row[0]];
        if(prior&&versionSignature(prior)!==versionSignature(row)){
          archiveRows.push([new Date(),'Исправление факта после сверки источника'].concat(prior,versionSignature(prior)));
        }
      });
      if(archiveRows.length){
        var archive=book.getSheetByName(archiveName);
        if(!archive)archive=book.insertSheet(archiveName);
        if(!archive.getLastRow()){
          archive.getRange(1,1,1,archiveHeaders.length).setValues([archiveHeaders]);
        }else{
          var liveArchiveHeaders=archive.getRange(1,1,1,archiveHeaders.length).getDisplayValues()[0];
          if(archiveHeaders.some(function(value,index){return String(liveArchiveHeaders[index]||'').trim()!==value;}))
            throw new Error('WB_TRAFFIC_LITE_ARCHIVE_HEADER_MISMATCH:'+name);
        }
        var archiveLast=archive.getLastRow(), savedVersions={};
        if(archiveLast>1){
          archive.getRange(2,archiveHeaders.length,archiveLast-1,1).getDisplayValues().forEach(function(row){savedVersions[String(row[0]||'')]=true;});
        }
        var pendingArchive=archiveRows.filter(function(row){if(savedVersions[row[archiveHeaders.length-1]])return false;savedVersions[row[archiveHeaders.length-1]]=true;return true;});
        if(pendingArchive.length){
          archive.getRange(archiveLast+1,1,pendingArchive.length,archiveHeaders.length).setValues(pendingArchive);
          SpreadsheetApp.flush();
          var archivedCheck=archive.getRange(archiveLast+1,archiveHeaders.length,pendingArchive.length,1).getDisplayValues();
          if(archivedCheck.some(function(row,index){return String(row[0]||'')!==pendingArchive[index][archiveHeaders.length-1];}))
            throw new Error('WB_TRAFFIC_LITE_ARCHIVE_READBACK_MISMATCH:'+name);
        }
      }
      if (last) {
        var existingHeaders=sheet.getRange(1,1,1,headers.length).getDisplayValues()[0];
        if (headers.some(function(value,index){return String(existingHeaders[index]||'').trim()!==value;})) {
          throw new Error('WB_TRAFFIC_LITE_HEADER_MISMATCH:' + name);
        }
      } else {
        sheet.getRange(1,1,1,headers.length).setValues([headers]);
        last=1;
      }
      var needed=rows.length+1;
      if (sheet.getMaxRows()<needed) sheet.insertRowsAfter(sheet.getMaxRows(),needed-sheet.getMaxRows());
      if (last>1) sheet.getRange(2,1,last-1,headers.length).clearContent();
      sheet.getRange(2,1,rows.length,headers.length).setValues(rows);
      if (last>needed) sheet.getRange(needed+1,1,last-needed,headers.length).clearContent();
      sheet.setFrozenRows(1);
      sheet.getRange(2,4,rows.length,1).setNumberFormat('#,##0.00');
      sheet.getRange(2,9,rows.length,1).setNumberFormat('#,##0.00');
      SpreadsheetApp.flush();
      var check=sheet.getRange(2,1,rows.length,headers.length).getValues(), readSeen={};
      check.forEach(function(row) {
        var key=dayValue(row[0])+'|'+name;
        if (readSeen[key]) throw new Error('WB_TRAFFIC_LITE_READBACK_DUPLICATE:' + key);
        readSeen[key]=true;
      });
      if (check.length!==rows.length) throw new Error('WB_TRAFFIC_LITE_READBACK_ROW_COUNT:' + name);
      if (dayValue(check[check.length-1][0])!==rows[rows.length-1][0]) {
        throw new Error('WB_TRAFFIC_LITE_READBACK_MAX_DATE:' + name);
      }
      written.push(name);
    } catch(err) {
      failed.push(name+':'+String(err && err.message ? err.message : err).slice(0,240));
    }
  });
  return {ok:failed.length===0,written:written.length,stores:written,skipped:skipped,failed:failed};
}

function sellmonitorGithubWriteWbTrafficDashboards_(dailyRows, runId, onlyStore) {
  var stores = {
    'Саныч':'1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI',
    'AIR':'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
    'Хозяюшка':'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64'
  };
  var expectedLabels = ['Трафик всего','Органика','Реклама · переходы','Реклама, ₽'];
  var runDate = Utilities.formatDate(new Date(runId), 'Europe/Moscow', 'yyyy-MM-dd');
  var byStore = {};
  dailyRows.forEach(function(row) {
    var day=row[0] instanceof Date && !isNaN(row[0].getTime())
      ? Utilities.formatDate(row[0],'Europe/Moscow','yyyy-MM-dd')
      : String(row[0]||'').trim().slice(0,10);
    if (day===runDate) byStore[String(row[1])] = row;
  });
  var written = 0, missing = [], failed = [];
  Object.keys(stores).forEach(function(name) {
    if (onlyStore && name !== onlyStore) return;
    if (name==='AIR') return; // Old AIR dashboard is archive-only; Light uses operative view.
    try {
      var ss = SpreadsheetApp.openById(stores[name]);
      var sheet = ss.getSheetByName('00_Дашборд');
      if (!sheet) throw new Error('WB_TRAFFIC_DASHBOARD_TAB_MISSING:' + name);
      var labels = sheet.getRange(7,9,4,1).getDisplayValues().map(function(row){return String(row[0]||'').trim();});
      if (labels.some(function(label,index){return label!==expectedLabels[index];})) {
        throw new Error('WB_TRAFFIC_DASHBOARD_LABEL_MISMATCH:' + name);
      }
      var row = byStore[name] || null;
      var complete = row && row[12] === 'ПОЛНЫЙ РАСЧЁТ';
      function valueOrDash(value) { return value === '' || value == null ? '—' : Number(value); }
      var values = [
        [row ? valueOrDash(row[6]) : '—', row ? 'WB Analytics · ' + runDate : 'Нет строк за ' + runDate],
        [complete ? valueOrDash(row[11]) : '—', complete ? 'Расчёт из воронки минус реклама · ' + runDate : 'Неполные исходные клики · ' + runDate],
        [row ? valueOrDash(row[3]) : '—', row ? 'WB /adv/v3/fullstats · ' + runDate : 'Нет строк за ' + runDate],
        [row ? valueOrDash(row[4]) : '—', row ? 'WB /adv/v3/fullstats · ' + runDate : 'Нет строк за ' + runDate]
      ];
      sheet.getRange(7,10,4,2).setValues(values);
      SpreadsheetApp.flush();
      var readback = sheet.getRange(7,10,4,2).getValues();
      if (JSON.stringify(readback)!==JSON.stringify(values)) throw new Error('WB_TRAFFIC_DASHBOARD_READBACK_MISMATCH:' + name);
      written++;
      if (!row || !complete) missing.push(name);
    } catch(err) {
      failed.push(name+':'+String(err && err.message ? err.message : err).slice(0,240));
    }
  });
  return {ok:missing.length===0 && failed.length===0,written:written,date:runDate,partial_stores:missing,failed_stores:failed};
}

function sellmonitorGithubPublishWbFinance_(body) {
  body = body || {};
  var shopName = String(body.shop || '').trim();
  var shops = {
    'Саныч': {id:'sanych_wb', sourceShop:'AP'},
    'Хозяюшка': {id:'hozyayushka_wb', sourceShop:'YV'},
    'AIR': {id:'air_wb', sourceShop:'AA'}
  };
  var shopCfg = shops[shopName];
  if (!shopCfg) throw new Error('WB_FINANCE_UNKNOWN_SHOP');
  var month = String(body.month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month) || Number(month.slice(5)) < 1 || Number(month.slice(5)) > 12) {
    throw new Error('WB_FINANCE_MONTH_INVALID');
  }
  var rows = body.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 10000) throw new Error('WB_FINANCE_BATCH_INVALID');
  var runId = String(body.sync_run_id || '').trim();
  if (!runId || isNaN(new Date(runId).getTime())) throw new Error('WB_FINANCE_RUN_ID_INVALID');
  var columns = [
    'Магазин','Report ID','Отчет с','Отчет по','Дата создания','RR Date','RRD ID','Тип документа','Операция','Категория',
    'Штраф, ₽','Удержание, ₽','Хранение, ₽','Приемка, ₽','Доплата, ₽','Всего списаний, ₽','Причина WB','nmId','Артикул продавца','Товар',
    'Склад','Схема','Order ID','Order UID','SRID','Sticker ID','Дата заказа','Дата продажи','Логистика, ₽','К выплате, ₽','Статус проверки','Комментарий',
    'sync_run_id','record_key'
  ];
  var dateIndex = 5, idIndex = 6;
  var inputByKey = {}, normalized = [];
  rows.forEach(function(sourceRow, i) {
    if (!Array.isArray(sourceRow) || sourceRow.length !== 32 || String(sourceRow[0] || '').trim() !== shopName) {
      throw new Error('WB_FINANCE_ROW_INVALID:' + i);
    }
    var day = String(sourceRow[dateIndex] || '').trim().slice(0, 10);
    var rrdId = String(sourceRow[idIndex] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.slice(0, 7) !== month || !/^\d+$/.test(rrdId)) {
      throw new Error('WB_FINANCE_ID_OR_DATE_INVALID:' + i);
    }
    var key = [shopCfg.id, day, rrdId].join('|');
    if (Object.prototype.hasOwnProperty.call(inputByKey, key)) throw new Error('WB_FINANCE_DUPLICATE_INPUT:' + key);
    var row = sourceRow.map(function(value) { return value == null ? '' : value; });
    [10,11,12,13,14,15,28,29].forEach(function(col) {
      if (row[col] === '') return;
      var value = Number(String(row[col]).replace(',', '.'));
      if (!isFinite(value)) throw new Error('WB_FINANCE_NUMBER_INVALID:' + i + ':' + col);
      row[col] = value;
    });
    row.forEach(function(value, col) {
      if (typeof value !== 'string' || [10,11,12,13,14,15,28,29].indexOf(col) >= 0) return;
      if (/^[=+\-@]/.test(value)) row[col] = "'" + value;
    });
    row[dateIndex] = day;
    row.push(runId, key);
    inputByKey[key] = row;
    normalized.push(row);
  });

  var partId = 'WB-' + shopCfg.id + '-finance-charges-' + month + '-v1';
  var props = PropertiesService.getScriptProperties();
  var propKey = 'WB_FINANCE_PART_V1_' + shopCfg.id + '_' + month;
  var fileId = String(props.getProperty(propKey) || '').trim();
  var registry = SpreadsheetApp.openById(SMC_WB_TRAFFIC_PARTITIONS.registryId);
  var registrySheet = registry.getSheetByName(SMC_WB_TRAFFIC_PARTITIONS.registrySheet);
  if (!registrySheet) throw new Error('WB_FINANCE_PART_REGISTRY_TAB_MISSING');
  if (!fileId && registrySheet.getLastRow() > 1) {
    var matches = [];
    registrySheet.getRange(2, 1, registrySheet.getLastRow() - 1, 10).getDisplayValues().forEach(function(row) {
      if (String(row[0] || '').trim() === partId) matches.push(String(row[9] || '').trim());
    });
    if (matches.length > 1) throw new Error('WB_FINANCE_PART_REGISTRY_DUPLICATE:' + partId);
    if (matches.length === 1) {
      if (!matches[0]) throw new Error('WB_FINANCE_PART_FILE_ID_MISSING:' + partId);
      fileId = matches[0];
    }
  }
  var ss;
  if (fileId) ss = SpreadsheetApp.openById(fileId);
  else {
    ss = SpreadsheetApp.create('WB — ' + shopName + ' — начисления — ' + month);
    fileId = ss.getId();
    props.setProperty(propKey, fileId);
  }
  var sheet = ss.getSheetByName('facts');
  if (!sheet) {
    var existingSheets = ss.getSheets();
    sheet = existingSheets.length ? existingSheets[0] : ss.insertSheet('facts');
    if (sheet.setName) sheet.setName('facts');
  }
  if (sheet.getMaxColumns() < columns.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), columns.length - sheet.getMaxColumns());
  if (!sheet.getLastRow()) sheet.getRange(1, 1, 1, columns.length).setValues([columns]);
  var liveHeaders = sheet.getRange(1, 1, 1, columns.length).getDisplayValues()[0];
  if (columns.some(function(h, i) { return String(liveHeaders[i] || '').trim() !== h; })) throw new Error('WB_FINANCE_PART_HEADER_MISMATCH:' + partId);

  var oldLast = sheet.getLastRow(), byKey = {}, added = 0, updated = 0;
  if (oldLast > 1) {
    sheet.getRange(2, 1, oldLast - 1, columns.length).getValues().forEach(function(row) {
      if (!row[0]) return;
      var key = String(row[columns.length - 1] || '').trim();
      if (!key || Object.prototype.hasOwnProperty.call(byKey, key)) throw new Error('WB_FINANCE_PART_DUPLICATE_EXISTING_KEY:' + partId + ':' + key);
      byKey[key] = row;
    });
  }
  normalized.forEach(function(row) {
    var key = String(row[columns.length - 1]);
    if (Object.prototype.hasOwnProperty.call(byKey, key)) updated++;
    else added++;
    byKey[key] = row;
  });
  var allRows = Object.keys(byKey).map(function(key) { return byKey[key]; });
  var financeDateTimeZone = ss.getSpreadsheetTimeZone() || 'Europe/Moscow';
  function financeDateKey(value, index) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return Utilities.formatDate(value, financeDateTimeZone, 'yyyy-MM-dd');
    }
    var text = String(value || '').trim();
    var iso = text.match(/^(\\d{4}-\\d{2}-\\d{2})/);
    if (iso) return iso[1];
    var parsed = new Date(text);
    if (!isNaN(parsed.getTime())) return Utilities.formatDate(parsed, financeDateTimeZone, 'yyyy-MM-dd');
    throw new Error('WB_FINANCE_PART_DATE_INVALID:' + index);
  }
  allRows.sort(function(a,b) {
    return financeDateKey(a[dateIndex], 'sort').localeCompare(financeDateKey(b[dateIndex], 'sort')) ||
      String(a[columns.length - 1] || '').localeCompare(String(b[columns.length - 1] || ''));
  });
  if (sheet.getMaxRows() < allRows.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), allRows.length + 1 - sheet.getMaxRows());
  if (allRows.length) sheet.getRange(2, 1, allRows.length, columns.length).setValues(allRows);
  if (oldLast > allRows.length + 1) sheet.getRange(allRows.length + 2, 1, oldLast - allRows.length - 1, columns.length).clearContent();
  var dates = allRows.map(function(row, index) { return financeDateKey(row[dateIndex], index); }).filter(Boolean).sort();
  var monthParts = month.split('-');
  var monthEnd = Utilities.formatDate(new Date(Date.UTC(Number(monthParts[0]), Number(monthParts[1]), 0)), 'GMT', 'yyyy-MM-dd');
  var checksum = sellmonitorGithubTrafficPartChecksum_(allRows);
  sellmonitorGithubTrafficPartRegistry_([
    partId,'WB',shopCfg.id,'finance_charges','normalized_source_rows',month + '-01',monthEnd,1,
    'finance-charge-month-v1',fileId,'https://docs.google.com/spreadsheets/d/' + fileId + '/edit',
    'WB Finance API /api/finance/v1/sales-reports/detailed','WB_OFFICIAL_FINANCE_API',runId,new Date(),
    allRows.length,Object.keys(byKey).length,dates[0] || '',dates[dates.length - 1] || '',checksum,'OK','PASS','',''
  ]);
  SpreadsheetApp.flush();
  return {ok:true,action:'publish_wb_finance',part_id:partId,shop_id:shopCfg.id,month:month,file_id:fileId,
    url:'https://docs.google.com/spreadsheets/d/' + fileId + '/edit',written:normalized.length,
    added:added,updated:updated,distinct_keys:normalized.length,min_date:dates[0] || '',max_date:dates[dates.length - 1] || '',qc_status:'PASS'};
}


function sellmonitorGithubPublishWbPenaltySnapshot_(body) {
  body = body || {};
  var targetId = '1Hj6jxJGN1cnJQbcsov0P2kbysNkO_EbERRgNMcajd74';
  var headers = [
    'Магазин','Дата штрафа','Причина / категория','Артикул продавца','Артикул WB',
    'Сумма штрафа, ₽','Стикер МП','Что было заказано','Что пришло',
    'Фото 1','Фото 2','Фото 3','Фото 4','Фото 5','Order ID','Report ID','RRD ID'
  ];
  var input = body.rows;
  var runId = String(body.sync_run_id || '').trim();
  if (!runId || isNaN(new Date(runId).getTime())) throw new Error('WB_PENALTY_RUN_ID_INVALID');
  if (!Array.isArray(input) || !input.length || input.length > 25000) throw new Error('WB_PENALTY_ROWS_INVALID');
  var seen = {}, rows = [];
  input.forEach(function(sourceRow, i) {
    if (!Array.isArray(sourceRow) || sourceRow.length !== headers.length) throw new Error('WB_PENALTY_ROW_WIDTH:' + i);
    var row = sourceRow.map(function(v) { return v == null ? '' : v; });
    if (!String(row[0] || '').trim()) throw new Error('WB_PENALTY_SHOP_MISSING:' + i);
    var dateText = String(row[1] || '').trim().slice(0, 10);
    var date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
      date = new Date(dateText + 'T12:00:00+03:00');
    } else if (/^\d{2}\.\d{2}\.\d{4}$/.test(dateText)) {
      var p = dateText.split('.');
      date = new Date(p[2] + '-' + p[1] + '-' + p[0] + 'T12:00:00+03:00');
    }
    if (!(date instanceof Date) || isNaN(date.getTime())) throw new Error('WB_PENALTY_DATE_INVALID:' + i);
    row[1] = date;
    [4,5,14,16].forEach(function(col) {
      if (row[col] === '') return;
      var n = Number(String(row[col]).replace(',', '.'));
      if (!isFinite(n)) throw new Error('WB_PENALTY_NUMBER_INVALID:' + i + ':' + col);
      row[col] = n;
    });
    var key = [row[0], dateText, row[15], row[16]].join('|');
    if (seen[key]) throw new Error('WB_PENALTY_DUPLICATE_KEY:' + i);
    seen[key] = true;
    rows.push(row);
  });
  var ss = SpreadsheetApp.openById(targetId);
  var sheet = ss.getSheetByName('_FF_14д');
  if (!sheet) throw new Error('WB_PENALTY_TARGET_TAB_MISSING');
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  var needed = rows.length + 1;
  if (sheet.getMaxRows() < needed) sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows());
  var oldLast = sheet.getLastRow();
  var headerCell = sheet.getRange(1, 1);
  if (headerCell.getFormula()) headerCell.clearContent();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  if (oldLast > needed) sheet.getRange(needed + 1, 1, oldLast - needed, headers.length).clearContent();
  var dates = rows.map(function(row) { return row[1]; }).sort(function(a,b) { return a.getTime() - b.getTime(); });
  return {ok:true,action:'publish_wb_penalties_snapshot',spreadsheet_id:targetId,sheet:'_FF_14д',
    written:rows.length,distinct_keys:Object.keys(seen).length,min_date:Utilities.formatDate(dates[0],ss.getSpreadsheetTimeZone(),'yyyy-MM-dd'),
    max_date:Utilities.formatDate(dates[dates.length - 1],ss.getSpreadsheetTimeZone(),'yyyy-MM-dd'),sync_run_id:runId};
}

function sellmonitorGithubNormalizeWbTrafficRows_(dataset, inputRows, observedAt) {
  var cfg = SMC_WB_TRAFFIC.DATASETS[dataset];
  if (!cfg) throw new Error('WB_TRAFFIC_UNKNOWN_DATASET');
  if (!Array.isArray(inputRows)) throw new Error('WB_TRAFFIC_ROWS_NOT_ARRAY');
  if (inputRows.length > 25000) throw new Error('WB_TRAFFIC_ROW_LIMIT_EXCEEDED');
  var stores = {ap:true, aa:true, yv:true};
  var seen = {};
  var maxDate = '';
  var rows = inputRows.map(function(sourceRow, rowIndex) {
    if (!Array.isArray(sourceRow) || sourceRow.length !== cfg.source_width) {
      throw new Error('WB_TRAFFIC_INVALID_ROW_WIDTH:' + rowIndex);
    }
    var storeId = String(sourceRow[0] || '').trim();
    var day = String(sourceRow[1] || '').trim();
    var nmId = Number(sourceRow[dataset === 'ads' ? 3 : 2]);
    if (!stores[storeId]) throw new Error('WB_TRAFFIC_UNKNOWN_STORE:' + rowIndex);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        isNaN(new Date(day + 'T00:00:00Z').getTime()) ||
        new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) {
      throw new Error('WB_TRAFFIC_INVALID_DATE:' + rowIndex);
    }
    if (!isFinite(nmId) || nmId <= 0 || Math.floor(nmId) !== nmId) {
      throw new Error('WB_TRAFFIC_INVALID_NMID:' + rowIndex);
    }
    var actualSource = dataset === 'ads' ? String(sourceRow[10] || '')
      : dataset === 'organic' ? String(sourceRow[7] || '') + ' + ' + String(sourceRow[8] || '')
      : String(sourceRow[8] || '');
    if (actualSource !== cfg.source) {
      throw new Error('WB_TRAFFIC_SOURCE_MISMATCH:' + rowIndex);
    }
    if (cfg.quality && String(sourceRow[11] || '') !== cfg.quality) {
      throw new Error('WB_TRAFFIC_QUALITY_MISMATCH:' + rowIndex);
    }
    var key = cfg.key_columns.map(function(i) { return String(sourceRow[i] || ''); }).join('|');
    if (seen[key]) throw new Error('WB_TRAFFIC_DUPLICATE_KEY:' + key);
    seen[key] = true;
    var row = sourceRow.slice();
    var textColumn = dataset === 'ads' ? 12 : 3;
    var textValue = String(row[textColumn] == null ? '' : row[textColumn]);
    if (/^[=+\-@]/.test(textValue)) row[textColumn] = "'" + textValue;
    cfg.numeric_columns.forEach(function(i) {
      if (row[i] === '' || row[i] == null) {
        row[i] = '';
      } else {
        var n = Number(row[i]);
        if (!isFinite(n)) throw new Error('WB_TRAFFIC_INVALID_NUMBER:' + rowIndex + ':' + i);
        row[i] = n;
      }
    });
    row[1] = new Date(day + 'T12:00:00+03:00');
    row.push(new Date(observedAt), 'SOURCE_OK');
    if (day > maxDate) maxDate = day;
    return row;
  });
  return {rows: rows, max_date: maxDate};
}


function sellmonitorGithubNormalizeWbPollRows_(dataset, inputRows, loadedAt) {
  var cfg = SMC_WB_TRAFFIC.DATASETS[dataset];
  if (!cfg || !cfg.grain) throw new Error('WB_TRAFFIC_UNKNOWN_POLL_DATASET');
  if (!Array.isArray(inputRows)) throw new Error('WB_TRAFFIC_POLL_ROWS_NOT_ARRAY');
  if (inputRows.length > 25000) throw new Error('WB_TRAFFIC_POLL_ROW_LIMIT_EXCEEDED');
  var stores = {ap:true, aa:true, yv:true}, seen = {};
  var loadDate = new Date(loadedAt);
  if (!(loadDate instanceof Date) || isNaN(loadDate.getTime())) throw new Error('WB_TRAFFIC_POLL_LOAD_TIME_INVALID');
  var rows = inputRows.map(function(sourceRow, rowIndex) {
    if (!Array.isArray(sourceRow) || sourceRow.length !== cfg.source_width) throw new Error('WB_TRAFFIC_POLL_INVALID_ROW_WIDTH:' + rowIndex);
    var storeId = String(sourceRow[0] || '').trim();
    var observed = new Date(String(sourceRow[1] || ''));
    var day = String(sourceRow[2] || '').trim();
    if (!stores[storeId]) throw new Error('WB_TRAFFIC_POLL_UNKNOWN_STORE:' + rowIndex);
    if (!(observed instanceof Date) || isNaN(observed.getTime())) throw new Error('WB_TRAFFIC_POLL_INVALID_OBSERVED_AT:' + rowIndex);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day + 'T00:00:00Z').getTime()) ||
        new Date(day + 'T00:00:00Z').toISOString().slice(0,10) !== day) throw new Error('WB_TRAFFIC_POLL_INVALID_DATE:' + rowIndex);
    if (String(sourceRow[cfg.source_column] || '') !== cfg.source) throw new Error('WB_TRAFFIC_POLL_SOURCE_MISMATCH:' + rowIndex);
    if (String(sourceRow[cfg.grain_column] || '') !== cfg.grain) throw new Error('WB_TRAFFIC_POLL_GRAIN_MISMATCH:' + rowIndex);
    var key = storeId + '|' + observed.toISOString() + '|' + day;
    if (seen[key]) throw new Error('WB_TRAFFIC_POLL_DUPLICATE_KEY:' + key);
    seen[key] = true;
    var row = sourceRow.slice();
    cfg.numeric_columns.forEach(function(i) {
      if (row[i] === '' || row[i] == null) row[i] = '';
      else {
        var n = Number(row[i]);
        if (!isFinite(n)) throw new Error('WB_TRAFFIC_POLL_INVALID_NUMBER:' + rowIndex + ':' + i);
        row[i] = n;
      }
    });
    row[1] = observed;
    row[2] = new Date(day + 'T12:00:00+03:00');
    row.push(loadDate, 'SOURCE_OK');
    return row;
  });
  return {rows:rows};
}


function sellmonitorGithubAppendWbPollRows_(ss, dataset, table) {
  var cfg = SMC_WB_TRAFFIC.DATASETS[dataset];
  var sh = ss.getSheetByName(cfg.sheet);
  if (!sh) sh = ss.insertSheet(cfg.sheet);
  if (sh.getMaxColumns() < cfg.width) sh.insertColumnsAfter(sh.getMaxColumns(), cfg.width - sh.getMaxColumns());
  if (sh.getMaxRows() < table.rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), table.rows.length + 1 - sh.getMaxRows());
  if (!sh.getLastRow()) sh.getRange(1,1,1,cfg.width).setValues([cfg.headers]);
  var headers = sh.getRange(1,1,1,cfg.width).getDisplayValues()[0];
  if (cfg.headers.some(function(h,i){return String(headers[i]||'').trim() !== h;})) throw new Error('WB_TRAFFIC_POLL_HEADER_MISMATCH:' + cfg.sheet);

  function iso_(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (!(d instanceof Date) || isNaN(d.getTime())) throw new Error('WB_TRAFFIC_POLL_EXISTING_TIME_INVALID');
    return d.toISOString();
  }
  function day_(value) {
    if (value instanceof Date && !isNaN(value.getTime())) return Utilities.formatDate(value, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
    var s = String(value||'').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var d = new Date(s);
    if (!(d instanceof Date) || isNaN(d.getTime())) throw new Error('WB_TRAFFIC_POLL_EXISTING_DATE_INVALID');
    return Utilities.formatDate(d, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  function key_(row) { return String(row[0]||'') + '|' + iso_(row[1]) + '|' + day_(row[2]); }

  var last = sh.getLastRow(), existing = {};
  if (last > 1) {
    sh.getRange(2,1,last-1,3).getValues().forEach(function(row,i){
      if (!row[0]) return;
      var key = key_(row);
      if (existing[key]) throw new Error('WB_TRAFFIC_POLL_DUPLICATE_EXISTING_KEY:' + key);
      existing[key] = i + 2;
    });
  }
  var additions = [], updates = [];
  table.rows.forEach(function(row){
    var key = key_(row), target = existing[key];
    if (target) updates.push({row:target,values:row});
    else additions.push(row);
  });
  updates.forEach(function(x){sh.getRange(x.row,1,1,cfg.width).setValues([x.values]);});
  if (additions.length) {
    var first = sh.getLastRow() + 1;
    if (sh.getMaxRows() < first + additions.length - 1) sh.insertRowsAfter(sh.getMaxRows(), first + additions.length - 1 - sh.getMaxRows());
    sh.getRange(first,1,additions.length,cfg.width).setValues(additions);
    if (sh.getRange(first,2,additions.length,1).setNumberFormat) {
      sh.getRange(first,2,additions.length,1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
      sh.getRange(first,3,additions.length,1).setNumberFormat('dd.MM.yyyy');
      sh.getRange(first,cfg.width-1,additions.length,1).setNumberFormat('dd.MM.yyyy HH:mm:ss');
    }
  }
  return {written:table.rows.length,added:additions.length,updated:updates.length,skipped:false};
}



// JEM-independent, factual WB advertising search-cluster history.
// These are advertising clusters, NEVER organic search rank or individual queries.

// Source-authenticated current campaign/SKU settings, stored separately
// from historical day-grained advertising metrics.

// Dedicated per-cabinet view. Ads clusters are query families, NOT measured
// organic ranking; the separate organic position sheet remains untouched.
// Batch adjacent updates to avoid thousands of individual spreadsheet RPCs.
function sellmonitorGithubBatchUpdateRows_(sh, updates, width) {
  if (!updates.length) return;
  updates.sort(function(a,b){ return a.index-b.index; });
  var first=0, buffer=[];
  function flush_() {
    if(buffer.length) sh.getRange(first,1,buffer.length,width).setValues(buffer);
    buffer=[];
  }
  updates.forEach(function(entry) {
    if(buffer.length && entry.index !== first+buffer.length) flush_();
    if(!buffer.length) first=entry.index;
    buffer.push(entry.row);
  });
  flush_();
}

function sellmonitorGithubClearDuplicateRows_(sh, rowIndexes, width) {
  var rows = Array.from(new Set(rowIndexes)).sort(function(a,b){return a-b;});
  if (!rows.length) return 0;
  var first = rows[0], previous = rows[0];
  function clear_(start, end) {
    sh.getRange(start, 1, end - start + 1, width).clearContent();
  }
  for (var i = 1; i < rows.length; i++) {
    if (rows[i] !== previous + 1) {
      clear_(first, previous);
      first = rows[i];
    }
    previous = rows[i];
  }
  clear_(first, previous);
  return rows.length;
}

function sellmonitorGithubPublishCabinetAdClusters_(shop, records, observedAt) {
  var bookId = ({
    aa:'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
    yv:'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64'
  })[shop];
  if (!bookId) return {ok:true,skipped:true,reason:'central_hub_is_sanych_view'};
  var ss=SpreadsheetApp.openById(bookId);
  var headers=['Дата','Артикул WB','Кампания','Рекламный поисковый кластер',
    'Показы','Клики','Корзины','Заказы','Единиц','Расход ₽',
    'Средняя позиция рекламы','CTR %','CPC ₽','CPM ₽',
    'Источник','Достоверность','Время наблюдения'];
  var name='18_WB_Рекламные_кластеры';
  var sh=ss.getSheetByName(name);
  if (!sh) sh=ss.insertSheet(name);
  if (sh.getMaxColumns()<headers.length)
    sh.insertColumnsAfter(sh.getMaxColumns(),headers.length-sh.getMaxColumns());
  if (!sh.getLastRow()) sh.getRange(1,1,1,headers.length).setValues([headers]);
  var current=sh.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if (headers.some(function(h,i){return h!==String(current[i]||'');}))
    throw new Error('WB_CABINET_CLUSTER_HEADER_MISMATCH');
  function key(row){return [row[0],row[1],row[2],String(row[3]||'').toLowerCase()].join('|');}
  var seen={}, duplicateRowsByKey={};
  if (sh.getLastRow()>1) sh.getRange(2,1,sh.getLastRow()-1,4).getValues().forEach(function(row,i){
    if (!row[0]) return;
    var rawDate=row[0] instanceof Date ? Utilities.formatDate(row[0],ss.getSpreadsheetTimeZone(),'yyyy-MM-dd') : String(row[0]||'');
    var k=[rawDate,row[1],row[2],String(row[3]||'').toLowerCase()].join('|');
    if (Object.prototype.hasOwnProperty.call(seen,k)) {
      if (!duplicateRowsByKey[k]) duplicateRowsByKey[k]=[];
      duplicateRowsByKey[k].push(i+2);
      return;
    }
    seen[k]=i+2;
  });
  var updates=[],adds=[],incomingKeys={};
  records.forEach(function(r){
    // Source CSV order: shop, date, advert, nm, query, 10 stats, source, quality.
    var day=String(r[1]||'');
    var cluster=String(r[4]||'');
    var values=[day,Number(r[3]),Number(r[2]),cluster].concat(r.slice(5,17)).concat([observedAt]);
    if (/^[=+\-@]/.test(cluster)) values[3]="'"+cluster;
    var k=key([day,Number(r[3]),Number(r[2]),cluster]);
    incomingKeys[k]=true;
    var found=seen[k];
    if(found) updates.push({index:found,row:values});
    else adds.push(values);
  });
  sellmonitorGithubBatchUpdateRows_(sh,updates,headers.length);
  var duplicateRowsToClear=[];
  Object.keys(incomingKeys).forEach(function(k){
    (duplicateRowsByKey[k]||[]).forEach(function(index){duplicateRowsToClear.push(index);});
  });
  var duplicatesRemoved=sellmonitorGithubClearDuplicateRows_(sh,duplicateRowsToClear,headers.length);
  if (adds.length){
    var first=sh.getLastRow()+1;
    if (sh.getMaxRows()<first+adds.length-1)
      sh.insertRowsAfter(sh.getMaxRows(),first+adds.length-1-sh.getMaxRows());
    sh.getRange(first,1,adds.length,headers.length).setValues(adds);
  }
  sh.setFrozenRows(1);
  SpreadsheetApp.flush();
  return {ok:true,shop:shop,written:records.length,added:adds.length,updated:updates.length,
          duplicate_rows_removed:duplicatesRemoved};
}

// Feed existing AIR/Hozyushka campaign diagnostics using official facts,
// never interpreting advertising settings as JEM search position statistics.
function sellmonitorGithubPublishClientCampaignCatalog_(shop, input, observedAt) {
  var id=({aa:'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
    yv:'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64'})[shop];
  if(!id)return {ok:true,skipped:true};
  var ss=SpreadsheetApp.openById(id);
  var headers=['advert_id','nmId','seller_article','campaign_name','status',
    'payment_type','bid_type','search','recommendations','bid_search_kopecks',
    'bid_recommendations_kopecks','subject_id','subject_name','updated_at',
    'catalog_status','loaded_at'];
  var sh=ss.getSheetByName('90_RAW_ads_campaigns');
  if(!sh)sh=ss.insertSheet('90_RAW_ads_campaigns');
  if(sh.getMaxColumns()<headers.length)
    sh.insertColumnsAfter(sh.getMaxColumns(),headers.length-sh.getMaxColumns());
  if(!sh.getLastRow())sh.getRange(1,1,1,headers.length).setValues([headers]);
  var actual=sh.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if(headers.some(function(h,i){return String(actual[i]||'')!==h;}))
    throw new Error('WB_CLIENT_CAMPAIGN_HEADER_MISMATCH');
  var previous={},positions={};
  if(sh.getLastRow()>1)sh.getRange(2,1,sh.getLastRow()-1,headers.length).getValues().forEach(function(r,i){
    if(!r[0]||!r[1])return;
    var key=String(r[0])+'|'+String(r[1]);
    if(Object.prototype.hasOwnProperty.call(previous,key))throw new Error('WB_CLIENT_CAMPAIGN_EXISTING_DUPLICATE');
    previous[key]=r;positions[key]=i+2;
  });
  var newKeys={},updates=[],adds=[];
  (input||[]).forEach(function(row,i){
    if(!Array.isArray(row)||row.length!==16||row[0]!==shop)throw new Error('WB_CLIENT_CAMPAIGN_BAD_ROW:'+i);
    var ad=Number(row[1]),nm=Number(row[2]),status=Number(row[4]);
    if(!Number.isSafeInteger(ad)||ad<=0||!Number.isSafeInteger(nm)||nm<=0||!Number.isInteger(status))
      throw new Error('WB_CLIENT_CAMPAIGN_BAD_ID:'+i);
    var key=ad+'|'+nm;
    if(Object.prototype.hasOwnProperty.call(newKeys,key))throw new Error('WB_CLIENT_CAMPAIGN_DUPLICATE:'+i);
    newKeys[key]=true;
    var old=previous[key]||[];
    var name=String(row[3]||'');
    if(/^[=+@-]/.test(name))name="'"+name;
    function bid(v){if(v==null||v==='')return '';var n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new Error('WB_CLIENT_CAMPAIGN_BAD_BID');return n;}
    var r=[ad,nm,old[2]||'',name,status,String(row[6]||''),String(row[5]||''),
      row[10]===true||String(row[10]).toLowerCase()==='true',
      row[11]===true||String(row[11]).toLowerCase()==='true',
      bid(row[8]),bid(row[9]),old[11]||'',old[12]||'',String(row[12]||''),
      'LIVE_WB_V2_NO_JEM',new Date(observedAt)];
    if(positions[key])updates.push({index:positions[key],row:r});else adds.push(r);
  });
  sellmonitorGithubBatchUpdateRows_(sh,updates,headers.length);
  if(adds.length){
    var start=sh.getLastRow()+1;
    if(sh.getMaxRows()<start+adds.length-1)
      sh.insertRowsAfter(sh.getMaxRows(),start+adds.length-1-sh.getMaxRows());
    sh.getRange(start,1,adds.length,headers.length).setValues(adds);
  }
  SpreadsheetApp.flush();
  return {ok:true,written:input.length,updated:updates.length,added:adds.length};
}

function sellmonitorGithubPublishCampaignSettings_(body) {
  body = body || {};
  var shop = String(body.shop || '');
  if (['ap','aa','yv'].indexOf(shop) < 0 ||
      body.source !== 'WB /api/advert/v2/adverts' ||
      body.quality !== 'FACT_CURRENT_CAMPAIGN_SKU_SETTINGS') {
    throw new Error('WB_CAMPAIGN_SETTINGS_PROVENANCE_INVALID');
  }
  var input = body.rows;
  if (!Array.isArray(input) || input.length < 1 || input.length > 30000) {
    throw new Error('WB_CAMPAIGN_SETTINGS_INVALID_ROWS');
  }
  var observedAt = new Date(String(body.observed_at || ''));
  if (isNaN(observedAt.getTime())) throw new Error('WB_CAMPAIGN_SETTINGS_OBSERVATION_INVALID');
  var ss = SpreadsheetApp.openById(SMC_WB_TRAFFIC.SPREADSHEET_ID);
  var headers = ['store_id','advert_id','nmId','campaign_name','status',
    'bid_type','payment_type','currency','search_bid_kopecks',
    'recommendation_bid_kopecks','search_placement','recommendation_placement',
    'updated_at','observed_at','source','quality','loaded_at'];
  var name = '19_AD_CAMPAIGN_SETTINGS';
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getMaxColumns() < headers.length)
    sh.insertColumnsAfter(sh.getMaxColumns(),headers.length-sh.getMaxColumns());
  if (!sh.getLastRow()) sh.getRange(1,1,1,headers.length).setValues([headers]);
  var actual = sh.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if (headers.some(function(h,i){return h!==String(actual[i]||'');}))
    throw new Error('WB_CAMPAIGN_SETTINGS_HEADER_MISMATCH');
  var existing={};
  if (sh.getLastRow()>1) {
    sh.getRange(2,1,sh.getLastRow()-1,3).getValues().forEach(function(row,i){
      if (!row[0]) return;
      var key=[row[0],row[1],row[2]].join('|');
      if (Object.prototype.hasOwnProperty.call(existing,key))
        throw new Error('WB_CAMPAIGN_SETTINGS_EXISTING_DUPLICATE');
      existing[key]=i+2;
    });
  }
  var seen={}, updates=[], additions=[];
  input.forEach(function(row,i){
    if (!Array.isArray(row)||row.length!==16||row[0]!==shop||
        row[14]!==body.source||row[15]!==body.quality)
      throw new Error('WB_CAMPAIGN_SETTINGS_INVALID_ROW:'+i);
    var advert=Number(row[1]), nm=Number(row[2]), status=Number(row[4]);
    if (!Number.isSafeInteger(advert)||advert<=0||!Number.isSafeInteger(nm)||nm<=0||
        !Number.isInteger(status)) throw new Error('WB_CAMPAIGN_SETTINGS_INVALID_ID:'+i);
    [8,9].forEach(function(col){
      if (row[col]!=='' && row[col]!==null && row[col]!==undefined &&
          (!Number.isSafeInteger(Number(row[col])) || Number(row[col])<0))
        throw new Error('WB_CAMPAIGN_SETTINGS_INVALID_BID:'+i);
    });
    if (String(row[13]) !== body.observed_at)
      throw new Error('WB_CAMPAIGN_SETTINGS_TIME_MISMATCH:'+i);
    var normalized=row.slice();
    normalized[1]=advert; normalized[2]=nm; normalized[4]=status;
    normalized[3]=String(normalized[3]||'');
    if (/^[=+\-@]/.test(normalized[3])) normalized[3]="'"+normalized[3];
    [8,9].forEach(function(col) {
      normalized[col]=row[col]==='' || row[col]==null ? '' : Number(row[col]);
    });
    normalized[13]=observedAt;
    normalized.push(new Date());
    var key=[shop,advert,nm].join('|');
    if (Object.prototype.hasOwnProperty.call(seen,key))
      throw new Error('WB_CAMPAIGN_SETTINGS_DUPLICATE:'+i);
    seen[key]=true;
    if (Object.prototype.hasOwnProperty.call(existing,key))
      updates.push({index:existing[key],row:normalized});
    else additions.push(normalized);
  });
  sellmonitorGithubBatchUpdateRows_(sh,updates,headers.length);
  if (additions.length) {
    var first=sh.getLastRow()+1;
    if (sh.getMaxRows()<first+additions.length-1)
      sh.insertRowsAfter(sh.getMaxRows(),first+additions.length-1-sh.getMaxRows());
    sh.getRange(first,1,additions.length,headers.length).setValues(additions);
  }
  var clientCatalog=sellmonitorGithubPublishClientCampaignCatalog_(shop,input,body.observed_at);
  if(!clientCatalog.skipped&&clientCatalog.written!==input.length)
    throw new Error('WB_CLIENT_CAMPAIGN_ROW_COUNT_MISMATCH');
  SpreadsheetApp.flush();
  return {ok:true, action:'publish_campaign_settings', shop:shop,
          written:input.length, added:additions.length, updated:updates.length,
          client_catalog:clientCatalog};
}


// WB_CAMPAIGN_V3_CANDIDATE_PROBE_V1_BEGIN — read-only private retention proof; no apply action.
function wbCampaignCandidateProbeNeed_(ok,code){if(!ok)throw new Error('WB_CAMPAIGN_V3_'+code);}
function wbCampaignCandidateProbeStamp_(v){
  return v instanceof Date?v.getTime():typeof v==='string'&&v?Date.parse(v):NaN;
}
function wbCampaignCandidateProbeFields_(){
  return ['alias','advert_id','nm_id','name','status','bid_type','payment_type','currency','placements','search_bid','recommendation_bid','combined_bid','updated_at','source','quality'];
}
function wbCampaignCandidateProbeKey_(ad,nm){return String(ad)+'|'+(nm==null?'campaign':String(nm));}
function wbCampaignCandidateProbeBid_(v){return v==null||v===''?null:v;}
function wbCampaignCandidateProbeCheck_(body,now,known,others,legacyRows,nativeRows){
  var need=wbCampaignCandidateProbeNeed_, alias=String(body.alias||''),fields=wbCampaignCandidateProbeFields_(),
      V2='WB /api/advert/v2/adverts',V3='WB /api/advert/v3/adverts',ACTIVE=[4,9,11],statuses=[4,7,9,11];
  need(['ap','aa','yv'].indexOf(alias)>=0&&body.mode==='PROBE'&&body.source==='WB_CAMPAIGN_V3_CANDIDATE_V1','MODE');
  var observed=Date.parse(String(body.observed_at||''));
  need(isFinite(observed)&&observed<=now&&now-observed<=20*60000,'FRESHNESS');
  function id(v){need(typeof v==='number'&&Number.isSafeInteger(v)&&v>0,'ID');return String(v);}
  function array(v,max){need(Array.isArray(v)&&v.length<=max,'ARRAY');return v;}
  var catalog=Object.create(null),listing=Object.create(null),v3=Object.create(null),rows=Object.create(null),campaigns=Object.create(null);
  array(body.catalog,5000).forEach(function(v){var k=id(v);need(!catalog[k],'CATALOG_DUP');catalog[k]=true;});
  var own=Object.keys(known),cat=Object.keys(catalog),matched=cat.filter(function(k){return !!known[k];});
  need(own.length>0&&cat.length>0&&matched.length>=0.65*own.length&&matched.length>=0.65*cat.length,'ACCOUNT_SCOPE');
  others.forEach(function(other){need(!cat.some(function(k){return !!other[k];}),'FOREIGN_CATALOG');});
  array(body.listing,30000).forEach(function(r){
    need(Array.isArray(r)&&r.length===2&&statuses.indexOf(r[1])>=0,'LISTING_ROW');
    var k=id(r[0]);need(!listing[k],'LISTING_DUP');listing[k]={status:r[1]};
  });
  array(body.v3_campaigns,30000).forEach(function(r){
    need(Array.isArray(r)&&r.length===3&&statuses.indexOf(r[1])>=0,'V3_EVIDENCE');
    var k=id(r[0]),t=wbCampaignCandidateProbeStamp_(r[2]);
    need(!v3[k]&&isFinite(t)&&t<=observed,'V3_TIMESTAMP');v3[k]={status:r[1],updated:t};
  });
  function canonical(r){
    need(r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===fields.length&&fields.every(function(f){return Object.prototype.hasOwnProperty.call(r,f);})&&r.alias===alias,'ROW_SCHEMA');
    var ad=id(r.advert_id),nm=r.nm_id==null?null:id(r.nm_id),key=wbCampaignCandidateProbeKey_(ad,nm),
        ts=wbCampaignCandidateProbeStamp_(r.updated_at);
    need(statuses.indexOf(r.status)>=0&&isFinite(ts)&&ts<=observed,'ROW_STATUS_TIME');
    need(r.name==null||typeof r.name==='string'&&r.name.length<=500,'NAME');
    need(['manual','unified'].indexOf(r.bid_type)>=0&&typeof r.payment_type==='string'&&r.payment_type.length>0&&typeof r.currency==='string'&&r.currency.length>0,'SEMANTIC');
    var p=array(r.placements,2),seen=Object.create(null);
    p.forEach(function(x){need(['search','recommendation','recommendations','combined'].indexOf(x)>=0&&!seen[x],'PLACEMENT');seen[x]=true;});
    ['search_bid','recommendation_bid','combined_bid'].forEach(function(f){need(r[f]===null||typeof r[f]==='number'&&Number.isSafeInteger(r[f])&&r[f]>=0,'BID');});
    if(nm===null)need(r.search_bid===null&&r.recommendation_bid===null&&r.combined_bid===null,'CAMPAIGN_BID');
    if(r.source===V3){
      need(r.quality==='FACT_CURRENT_CAMPAIGN_SKU_SETTINGS_V3'&&v3[ad]&&v3[ad].status===r.status&&v3[ad].updated===ts,'V3_PROVENANCE');
      if(r.bid_type==='unified'){
        need(p.length===1&&p[0]==='combined'&&r.search_bid===null&&r.recommendation_bid===null,'COMBINED');
        if(nm!==null&&ACTIVE.indexOf(r.status)>=0)need(r.combined_bid!==null,'ACTIVE_BID');
      }else{
        need(p.length>0&&!seen.combined&&r.combined_bid===null,'MANUAL');
        need(seen.search||r.search_bid===null,'DISABLED_BID');
        need(seen.recommendation||seen.recommendations||r.recommendation_bid===null,'DISABLED_BID');
        if(nm!==null&&ACTIVE.indexOf(r.status)>=0){
          need(!seen.search||r.search_bid!==null,'ACTIVE_BID');
          need(!(seen.recommendation||seen.recommendations)||r.recommendation_bid!==null,'ACTIVE_BID');
        }
      }
      if(ACTIVE.indexOf(r.status)>=0){
        need(listing[ad]&&listing[ad].status===r.status,'ACTIVE_STATUS');
        if(nm!==null)need(catalog[nm],'ACTIVE_FOREIGN_SKU');
      }
    }else{
      need(r.source===V2&&['MISSING_FROM_V3_HISTORICAL','STALE_V3_RETAIN_V2'].indexOf(r.quality)>=0,'RETAIN_PROVENANCE');
      need(r.status===7&&r.combined_bid===null&&(!listing[ad]||listing[ad].status===7),'RETAIN_NOT_CLOSED');
      if(r.quality==='STALE_V3_RETAIN_V2')
        need(listing[ad]&&listing[ad].status===7&&v3[ad]&&v3[ad].status!==7&&v3[ad].updated<ts,'STALE_EVIDENCE');
      else if(nm===null)need(!v3[ad],'MISSING_CAMPAIGN_EVIDENCE');
    }
    return {key:key,ad:ad,nm:nm,ts:ts,row:r};
  }
  array(body.rows,40000).forEach(function(r){
    var z=canonical(r);need(!rows[z.key],'ROW_DUP');rows[z.key]=z;
    if(z.nm===null)campaigns[z.ad]=z;
  });
  need(Object.keys(campaigns).length>0,'EMPTY');
  var active=0,activePairs=Object.create(null);
  Object.keys(rows).forEach(function(k){
    var z=rows[k],head=campaigns[z.ad];need(!!head,'CAMPAIGN_HEAD');
    if(z.nm!==null&&z.row.source===V3&&ACTIVE.indexOf(z.row.status)>=0){
      need(head.row.source===V3&&head.row.status===z.row.status,'ACTIVE_HEAD');
      activePairs[z.ad]=(activePairs[z.ad]||0)+1;
    }
  });
  Object.keys(listing).forEach(function(ad){
    if(ACTIVE.indexOf(listing[ad].status)<0)return;
    active++;
    var h=campaigns[ad];
    need(h&&h.row.source===V3&&h.row.status===listing[ad].status&&activePairs[ad]>0,'ACTIVE_COVERAGE');
  });
  // Every observed v3 campaign has a current head or a dated retained completed head.
  Object.keys(v3).forEach(function(ad){need(!!campaigns[ad],'V3_CAMPAIGN_MISSING');});
  var legacy=Object.create(null),legacyCampaign=Object.create(null),legacyHistoricalOutside=0,legacyActiveOutside=0;
  legacyRows.forEach(function(r){
    if(String(r[0])!==alias)return;
    var ad=id(r[1]),nm=id(r[2]),key=wbCampaignCandidateProbeKey_(ad,nm);
    need(!legacy[key]&&r[14]===V2&&r[15]==='FACT_CURRENT_CAMPAIGN_SKU_SETTINGS','LEGACY_PROVENANCE');
    legacy[key]=r;(legacyCampaign[ad]||(legacyCampaign[ad]=[])).push(r);
    if(!rows[key]){
      if(ACTIVE.indexOf(Number(r[4]))>=0)legacyActiveOutside++;
      else legacyHistoricalOutside++;
    }
  });
  function legacyEqual(z,r,withBid){
    var x=z.row,p=x.placements;
    return Number(r[4])===x.status&&String(r[3]||'')===String(x.name||'')&&String(r[5]||'')===x.bid_type&&String(r[6]||'')===x.payment_type&&String(r[7]||'')===x.currency&&
      (r[10]===true)===(p.indexOf('search')>=0)&&(r[11]===true)===(p.indexOf('recommendations')>=0||p.indexOf('recommendation')>=0)&&
      wbCampaignCandidateProbeStamp_(r[12])===z.ts&&(!withBid||
        wbCampaignCandidateProbeBid_(r[8])===x.search_bid&&wbCampaignCandidateProbeBid_(r[9])===x.recommendation_bid);
  }
  var retained=0,retainedLegacyPass=0,retainedLegacyMissing=0,retainedLegacyMismatch=0;
  Object.keys(rows).forEach(function(k){
    var z=rows[k];if(z.row.source!==V2)return;retained++;
    var baselines=z.nm===null?(legacyCampaign[z.ad]||[]):(legacy[k]?[legacy[k]]:[]);
    if(!baselines.length)retainedLegacyMissing++;
    else if(baselines.some(function(r){return legacyEqual(z,r,z.nm!==null);}))retainedLegacyPass++;
    else retainedLegacyMismatch++;
  });
  // Candidate-sheet readback comparator, if independently present. Never create or update it here.
  var nativePresent=nativeRows!==null,nativeMatches=0,nativeMismatch=0,nativeMissing=0,nativeOutside=0;
  if(nativePresent){
    var seen=Object.create(null);
    nativeRows.forEach(function(r){
      if(r.alias!==alias)return;
      var k=wbCampaignCandidateProbeKey_(r.advert_id,r.nm_id);need(!seen[k],'NATIVE_DUP');seen[k]=true;
      if(!rows[k]){nativeOutside++;return;}
      var expected=rows[k].row;
      if(fields.every(function(f){return JSON.stringify(r[f])===JSON.stringify(expected[f]);}))nativeMatches++;
      else nativeMismatch++;
    });
    nativeMissing=Object.keys(rows).filter(function(k){return !seen[k];}).length;
  }
  return {ok:true,action:'wb_campaign_settings_v3_candidate_probe',alias:alias,probe:true,native_write:false,
    catalog_count:cat.length,matched_catalog:matched.length,listing_campaigns:Object.keys(listing).length,active_campaigns:active,
    candidate_rows:Object.keys(rows).length,retained_rows:retained,retained_legacy_pass:retainedLegacyPass,
    retained_legacy_missing:retainedLegacyMissing,retained_legacy_mismatch:retainedLegacyMismatch,
    legacy_historical_outside:legacyHistoricalOutside,legacy_active_outside:legacyActiveOutside,
    native_present:nativePresent,native_matches:nativeMatches,native_mismatch:nativeMismatch,native_missing:nativeMissing,native_outside:nativeOutside,
    retention_preflight_ready:retainedLegacyPass===retained&&legacyActiveOutside===0,
    migration_ready:false};
}
function sellmonitorGithubWbCampaignCandidateProbe_(body){
  var need=wbCampaignCandidateProbeNeed_,alias=String(body.alias||'');
  need(['ap','aa','yv'].indexOf(alias)>=0,'ALIAS');
  var stores=SMC_WB_INNER_SUMMARY_V1.stores,routes={ap:stores.sanych_wb.id,aa:stores.air_wb.id,yv:stores.hozyayushka_wb.id};
  var known=wbCurrentOpsKnown_(SpreadsheetApp.openById(routes[alias]).getSheetByName('01_Дни')),
      others=Object.keys(routes).filter(function(k){return k!==alias;}).map(function(k){
        return wbCurrentOpsKnown_(SpreadsheetApp.openById(routes[k]).getSheetByName('01_Дни'));
      });
  var book=SpreadsheetApp.openById(SMC_WB_TRAFFIC.SPREADSHEET_ID),old=book.getSheetByName('19_AD_CAMPAIGN_SETTINGS'),
      expectedOld=['store_id','advert_id','nmId','campaign_name','status','bid_type','payment_type','currency','search_bid_kopecks',
                   'recommendation_bid_kopecks','search_placement','recommendation_placement','updated_at','observed_at','source','quality','loaded_at'];
  var legacy=[];
  if(old){
    need(old.getLastRow()>=1&&JSON.stringify(old.getRange(1,1,1,expectedOld.length).getValues()[0])===JSON.stringify(expectedOld),'LEGACY_HEADER');
    if(old.getLastRow()>1)legacy=old.getRange(2,1,old.getLastRow()-1,expectedOld.length).getValues();
  }
  var sh=book.getSheetByName('19_AD_CAMPAIGN_SETTINGS_V3_CANDIDATE'),native=null,fields=wbCampaignCandidateProbeFields_();
  if(sh){
    need(sh.getLastRow()>=1&&JSON.stringify(sh.getRange(1,1,1,fields.length).getValues()[0])===JSON.stringify(fields),'NATIVE_HEADER');
    native=[];
    if(sh.getLastRow()>1)sh.getRange(2,1,sh.getLastRow()-1,fields.length).getValues().forEach(function(row){
      if(String(row[0])!==alias)return;
      var r={};fields.forEach(function(f,i){r[f]=row[i]===''?null:row[i];});
      try{r.placements=JSON.parse(String(r.placements));}catch(e){throw new Error('WB_CAMPAIGN_V3_NATIVE_PLACEMENTS');}
      native.push(r);
    });
  }
  return wbCampaignCandidateProbeCheck_(body,Date.now(),known,others,legacy,native);
}
// WB_CAMPAIGN_V3_CANDIDATE_PROBE_V1_END

function sellmonitorGithubPublishAdClusters_(body) {
  body = body || {};
  var shop = String(body.cabinet || '').trim();
  if (['ap','aa','yv'].indexOf(shop) < 0) throw new Error('WB_CLUSTER_UNKNOWN_STORE');
  if (String(body.source || '') !== 'WB /adv/v1/normquery/stats' ||
      String(body.quality || '') !== 'FACT_AD_CLUSTER_DAY_NOT_SEARCH_PHRASE') {
    throw new Error('WB_CLUSTER_PROVENANCE_MISMATCH');
  }
  var input = body.rows;
  if (!Array.isArray(input) || !input.length || input.length > 1000) {
    throw new Error('WB_CLUSTER_INVALID_BATCH');
  }
  var observedAt = new Date(String(body.observed_at || ''));
  if (isNaN(observedAt.getTime())) throw new Error('WB_CLUSTER_INVALID_OBSERVED_AT');
  var ss = SpreadsheetApp.openById(SMC_WB_TRAFFIC.SPREADSHEET_ID);
  var headers = ['store_id','date','advert_id','nmId','norm_query',
    'views','clicks','atbs','orders','ordered_units','spend_rub','ad_avg_pos',
    'ctr_percent','cpc_rub','cpm_rub','source','quality','load_timestamp','coverage_status'];
  var sheetName = '18_AD_CLUSTERS_DAY';
  var sh = ss.getSheetByName(sheetName);
  if (!sh) sh = ss.insertSheet(sheetName);
  if (sh.getMaxColumns() < headers.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  }
  if (sh.getLastRow() === 0) sh.getRange(1,1,1,headers.length).setValues([headers]);
  var actual = sh.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if (actual.some(function(h,i){return h !== headers[i];})) throw new Error('WB_CLUSTER_HEADER_MISMATCH');
  var tz = ss.getSpreadsheetTimeZone();
  function dateText(v) {
    if (v instanceof Date && !isNaN(v.getTime())) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return String(v || '').trim();
  }
  function rowKey(row) {
    return [String(row[0]),dateText(row[1]),String(row[2]),String(row[3]),
            String(row[4]).trim().toLowerCase()].join('|');
  }
  var existing = {};
  var last = sh.getLastRow();
  if (last > 1) {
    sh.getRange(2,1,last-1,5).getValues().forEach(function(row,i){
      if (!row[0]) return;
      var key = rowKey(row);
      if (Object.prototype.hasOwnProperty.call(existing,key)) throw new Error('WB_CLUSTER_EXISTING_DUPLICATE');
      existing[key] = i + 2;
    });
  }
  var incoming = {}, rows = [];
  input.forEach(function(row, i) {
    if (!Array.isArray(row) || row.length !== 17 || row[0] !== shop ||
        row[15] !== body.source || row[16] !== body.quality) {
      throw new Error('WB_CLUSTER_ROW_INVALID:' + i);
    }
    var date = String(row[1] || '');
    var asDate = new Date(date + 'T12:00:00+03:00');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        isNaN(asDate.getTime()) || asDate.toISOString().slice(0,10) !== date) {
      throw new Error('WB_CLUSTER_DATE_INVALID:' + i);
    }
    [2,3].forEach(function(col){
      var n=Number(row[col]);
      if (!isFinite(n)||n<=0||Math.floor(n)!==n) throw new Error('WB_CLUSTER_ID_INVALID:' + i);
    });
    var query=String(row[4]||'').trim();
    if (!query) throw new Error('WB_CLUSTER_QUERY_EMPTY:' + i);
    var data=row.slice();
    if (/^[=+\-@]/.test(query)) data[4]="'"+query;
    for(var col=5;col<=14;col++){
      if(data[col]==null||data[col]===''){data[col]='';continue;}
      var value=Number(data[col]);
      if(!isFinite(value)||value<0) throw new Error('WB_CLUSTER_NUMBER_INVALID:' + i + ':' + col);
      data[col]=value;
    }
    data[1] = asDate;
    data.push(observedAt, 'SOURCE_OK');
    var key = rowKey(row);
    if (Object.prototype.hasOwnProperty.call(incoming,key)) throw new Error('WB_CLUSTER_DUPLICATE_INPUT:' + i);
    incoming[key] = true;
    rows.push({key:key, values:data});
  });
  var appended=[], updates=[];
  rows.forEach(function(item) {
    var location = existing[item.key];
    if (location) {
      updates.push({index:location,row:item.values});
    } else {
      appended.push(item.values);
    }
  });
  sellmonitorGithubBatchUpdateRows_(sh,updates,headers.length);
  var updated=updates.length;
  if (appended.length) {
    var first=sh.getLastRow()+1;
    if (sh.getMaxRows()<first+appended.length-1)
      sh.insertRowsAfter(sh.getMaxRows(),first+appended.length-1-sh.getMaxRows());
    sh.getRange(first,1,appended.length,headers.length).setValues(appended);
  }
  var cabinet= sellmonitorGithubPublishCabinetAdClusters_(shop,input,body.observed_at);
  if (cabinet.written !== input.length && !cabinet.skipped)
    throw new Error('WB_CABINET_CLUSTER_COUNT_MISMATCH');
  SpreadsheetApp.flush();
  return {ok:true,action:'publish_ad_clusters',cabinet:shop,
          written:rows.length,added:appended.length,updated:updated,
          cabinet_publish:cabinet,
          source:body.source,quality:body.quality};
}

function sellmonitorGithubPublishWbTraffic_(body) {
  body = body || {};
  var status = body.sync_status || {};
  var shops = status.shops || {};
  ['ap','aa','yv'].forEach(function(shop) {
    if (!shops[shop] || shops[shop].ok !== true) {
      throw new Error('WB_TRAFFIC_SHOP_NOT_VERIFIED:' + shop);
    }
  });
  if (status.ok !== true || !status.finishedAt || isNaN(new Date(status.finishedAt).getTime())) {
    throw new Error('WB_TRAFFIC_SYNC_NOT_VERIFIED');
  }
  var datasets = body.datasets || {};
  var prepared = {};
  ['ads','funnel','organic'].forEach(function(name) {
    var sourceRows = datasets[name];
    if (sourceRows == null) sourceRows = [];
    prepared[name] = sellmonitorGithubNormalizeWbTrafficRows_(name, sourceRows, status.finishedAt);
  });
  ['ads_poll','funnel_poll'].forEach(function(name) {
    var sourceRows = datasets[name];
    if (sourceRows == null) sourceRows = [];
    prepared[name] = sellmonitorGithubNormalizeWbPollRows_(name, sourceRows, status.finishedAt);
  });
  if (body.daily_view_only === true) {
    var dailyView = sellmonitorGithubWriteWbTrafficDailyView_(prepared, status.finishedAt, {archiveOnly:true});
    return {ok:dailyView.archive_only === true,
      action:'publish_wb_traffic',sync_finished_at:status.finishedAt,
      partitions:{daily_view:dailyView}};
  }
  if (body.daily_view_store === true) {
    var storeName = String(body.store_name || '').trim();
    if (['Саныч','AIR','Хозяюшка'].indexOf(storeName) < 0) throw new Error('WB_TRAFFIC_DAILY_VIEW_STORE_INVALID');
    var dailyRows = body.daily_view_rows;
    if (dailyRows != null && !Array.isArray(dailyRows)) throw new Error('WB_TRAFFIC_DAILY_VIEW_ROWS_NOT_ARRAY');
    var storeView = sellmonitorGithubWriteWbTrafficDailyView_(prepared, status.finishedAt, {
      storeName:storeName,writeArchive:false,precomputedRows:dailyRows
    });
    return {ok:storeView.lite_tables && storeView.lite_tables.ok === true,
      action:'publish_wb_traffic',sync_finished_at:status.finishedAt,
      partitions:{daily_view:storeView}};
  }
  var partitions = body.skip_partitions === true
    ? {ok:true, skipped:true, reason:'already_published_in_bounded_chunks'}
    : sellmonitorGithubWriteWbTrafficPartitions_(prepared, status.finishedAt, body.skip_daily_view === true);
  if (body.partition_only === true) {
    return {ok:partitions.ok === true, action:'publish_wb_traffic', sync_finished_at:status.finishedAt, partitions:partitions};
  }
  var ss = SpreadsheetApp.openById(SMC_WB_TRAFFIC.SPREADSHEET_ID);
  var result = {ok:true, action:'publish_wb_traffic', sync_finished_at:status.finishedAt, datasets:{}, partitions:partitions};
  ['ads','funnel'].forEach(function(name) {
    var cfg = SMC_WB_TRAFFIC.DATASETS[name];
    var table = prepared[name];
    if (!table.rows.length) {
      result.datasets[name] = {written:0, skipped:true, reason:'empty_snapshot_preserved', max_date:''};
      return;
    }
    var sh = ss.getSheetByName(cfg.sheet);
    if (!sh) throw new Error('WB_TRAFFIC_TARGET_TAB_MISSING:' + cfg.sheet);
    var liveHeaders = sh.getRange(1, 1, 1, cfg.width).getDisplayValues()[0];
    if (cfg.headers.some(function(h, i) { return String(liveHeaders[i] || '').trim() !== h; })) {
      throw new Error('WB_TRAFFIC_HEADER_MISMATCH:' + cfg.sheet);
    }
    var oldLastRow = sh.getLastRow();
    var lastNeeded = table.rows.length + 1;
    if (sh.getMaxRows() < lastNeeded) sh.insertRowsAfter(sh.getMaxRows(), lastNeeded - sh.getMaxRows());
    sh.getRange(2, 1, table.rows.length, cfg.width).setValues(table.rows);
    if (oldLastRow > lastNeeded) {
      sh.getRange(lastNeeded + 1, 1, oldLastRow - lastNeeded, cfg.width).clearContent();
    }
    result.datasets[name] = {written:table.rows.length, skipped:false, max_date:table.max_date};
  });
  ['ads_poll','funnel_poll'].forEach(function(name) {
    var table = prepared[name];
    if (!table.rows.length) {
      result.datasets[name] = {written:0,added:0,updated:0,skipped:true,reason:'no_verified_current_day_observation'};
      return;
    }
    result.datasets[name] = sellmonitorGithubAppendWbPollRows_(ss, name, table);
  });
  var qualitySheetName = '17_TRAFFIC_QUALITY';
  var qualityHeaders = [
    'Магазин','Время сбора','Общий статус','Период рекламы','Статус рекламы',
    'Пояснение рекламы','Период воронки','Статус воронки','Пояснение воронки',
    'Кампании с пустым ответом','Идентификаторы кампаний'
  ];
  var qualitySheet = ss.getSheetByName(qualitySheetName);
  if (!qualitySheet) qualitySheet = ss.insertSheet(qualitySheetName);
  if (!qualitySheet.getLastRow()) {
    qualitySheet.getRange(1,1,1,qualityHeaders.length).setValues([qualityHeaders]);
  }
  var liveQualityHeaders = qualitySheet.getRange(1,1,1,qualityHeaders.length).getDisplayValues()[0];
  if (qualityHeaders.some(function(h,i){return String(liveQualityHeaders[i]||'').trim()!==h;})) {
    throw new Error('WB_TRAFFIC_QUALITY_HEADER_MISMATCH');
  }
  var qualityRows = [];
  ['ap','aa','yv'].forEach(function(shop) {
    var detail = shops[shop] || {};
    var errors = detail.errors || {};
    var warnings = detail.warnings || {};
    var nullCount = Number(detail.campaigns_with_null_payload || 0);
    var adsStatus = errors.promotion ? 'СБОЙ' : (nullCount ? 'ЧАСТИЧНО' : 'АКТУАЛЬНО');
    var adsNote = String(errors.promotion || warnings.promotion || '');
    if (!errors.promotion && nullCount) {
      adsNote = 'WB вернул пустой ответ для ' + nullCount +
        ' кампании/кампаний; строки не дополнялись нулями.';
    }
    var funnelStatus = errors.funnel ? 'СБОЙ' : 'АКТУАЛЬНО';
    var funnelNote = String(errors.funnel || warnings.funnel || '');
    var overall = status.complete === true ? 'ПОЛНО' :
      (status.ok === true ? 'ЧАСТИЧНО' : 'СБОЙ');
    qualityRows.push([
      shop, status.finishedAt, overall,
      Array.isArray(status.period) ? status.period.join(' — ') : '',
      adsStatus, adsNote,
      Array.isArray(status.funnel_period) ? status.funnel_period.join(' — ') : '',
      funnelStatus, funnelNote,
      nullCount,
      (detail.campaigns_with_null_payload_sample || []).join(', ')
    ]);
  });
  var oldQualityLastRow = qualitySheet.getLastRow();
  if (qualitySheet.getMaxRows() < qualityRows.length + 1) {
    qualitySheet.insertRowsAfter(qualitySheet.getMaxRows(), qualityRows.length + 1 - qualitySheet.getMaxRows());
  }
  qualitySheet.getRange(2,1,qualityRows.length,qualityHeaders.length).setValues(qualityRows);
  if (oldQualityLastRow > qualityRows.length + 1) {
    qualitySheet.getRange(qualityRows.length + 2,1,oldQualityLastRow-qualityRows.length-1,qualityHeaders.length).clearContent();
  }
  result.quality = {sheet:qualitySheetName,written:qualityRows.length,complete:status.complete === true};
  SpreadsheetApp.flush();
  return result;
}


const SMC_PORTFOLIO_SOURCES = Object.freeze({
  weekly_summary: {
    spreadsheet_id: '1hU24PrecF2hbeLbKfPEKRQbjXhdd8kONLTMsR4yNIug',
    ranges: {
      comparison: 'Сравнение!A1:AN160',
      air: 'AIR 09.09–16.09!A1:R120',
      sanych: 'Саныч 09.09–16.09!A1:R160',
      hozyushka: 'Хозяюшка 09.09–16.09!A1:R120'
    }
  },
  own_27: {
    spreadsheet_id: '1VQwf-QPeSjexrEculDjWt_hpuCKu7PLzLZhMFjP2VZM',
    ranges: {
      summary: 'Сводная!A1:BI1200',
      unit_economics: 'Юнитка!A1:AQ500',
      ff_history: 'История остатков ФФ!A1:J800',
      orders_history: 'Заказы!A1:J40000',
      order_lifecycle: '_WB_ORDER_FEED!A1:L7000',
      supply_plan: '_ORDER_ANALYSIS_TMP!A1:L1000',
      ozon_cabinets: 'Ozon кабинеты!A1:X1200',
      ozon_orders: 'Ozon Заказы!A1:V5000'
    }
  },
  sanych_sellmonitor: {
    spreadsheet_id: '1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI',
    ranges: {
      stocks: '06_Остатки!A1:Z300',
      positions: '07_Контроль_позиций!A1:R6000'
    }
  },
  air_sellmonitor: {
    spreadsheet_id: '1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo',
    ranges: {
      stocks: '06_Остатки!A1:Z300',
      positions: '07_Контроль_позиций!A1:R6000'
    }
  },
  hozyushka_sellmonitor: {
    spreadsheet_id: '1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64',
    ranges: {
      stocks: '06_Остатки!A1:Z300',
      positions: '07_Контроль_позиций!A1:R6000'
    }
  }
});

function sellmonitorGithubTrimRows_(values) {
  var end = values.length;
  while (end > 0) {
    var row = values[end - 1] || [];
    var nonEmpty = false;
    for (var i = 0; i < row.length; i++) {
      if (String(row[i] == null ? '' : row[i]).trim() !== '') {
        nonEmpty = true;
        break;
      }
    }
    if (nonEmpty) break;
    end--;
  }
  return values.slice(0, end);
}

function sellmonitorGithubCompactPositions_(values) {
  if (!values || !values.length) return values || [];
  var headerIdx = -1, idx = {};
  for (var i = 0; i < Math.min(values.length, 10); i++) {
    var labels = {};
    (values[i] || []).forEach(function(x, j) { labels[String(x || '').trim()] = j; });
    if (labels.nmId != null && labels['Частотность'] != null && labels['Текущая позиция'] != null) {
      headerIdx = i;
      idx = labels;
      break;
    }
  }
  if (headerIdx < 0) return values;
  var out = values.slice(0, headerIdx + 1);
  for (var r = headerIdx + 1; r < values.length; r++) {
    var row = values[r] || [];
    var sku = String(row[idx.nmId] || '').trim();
    var activeIdx = idx['Активен'];
    var active = activeIdx == null ? 'TRUE' : String(row[activeIdx] || '').trim().toUpperCase();
    var queryIdx = idx['Поисковый запрос'];
    var query = queryIdx == null ? '' : String(row[queryIdx] || '').trim();
    if (!/^\d+$/.test(sku)) continue;
    if (activeIdx != null && ['TRUE','1','ДА'].indexOf(active) < 0) continue;
    if (queryIdx != null && !query) continue;
    out.push(row);
  }
  return out;
}

function sellmonitorGithubReadRange_(ss, a1) {
  var bang = String(a1).indexOf('!');
  if (bang < 1) throw new Error('Invalid A1 range: ' + a1);
  var sheetName = String(a1).slice(0, bang);
  var localA1 = String(a1).slice(bang + 1);
  var sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error('Missing sheet: ' + sheetName + ' in ' + ss.getId());
  var requested = sh.getRange(localA1);
  var startRow = requested.getRow();
  var startCol = requested.getColumn();
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < startRow || lastCol < startCol) return [];
  var rows = Math.min(requested.getNumRows(), lastRow - startRow + 1);
  var cols = Math.min(requested.getNumColumns(), lastCol - startCol + 1);
  return sellmonitorGithubTrimRows_(sh.getRange(startRow, startCol, rows, cols).getDisplayValues());
}

function sellmonitorGithubPortfolioSources_() {
  var sources = JSON.parse(JSON.stringify(SMC_PORTFOLIO_SOURCES));
  var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
  var configSheet = cc.getSheetByName('WB_AI_PRIVATE_SOURCES');
  if (!configSheet) throw new Error('WB_AI_PRIVATE_SOURCES sheet missing');
  var rows = configSheet.getDataRange().getDisplayValues();
  var config = {};
  for (var i = 1; i < rows.length; i++) {
    var key = String(rows[i][0] || '').trim();
    if (key) config[key] = String(rows[i][1] || '').trim();
  }
  var primaryId = config.primary_unit_economics_spreadsheet_id;
  var primaryRange = config.primary_unit_economics_range;
  if (primaryId && primaryRange) {
    sources.primary_unit_economics = {
      spreadsheet_id: primaryId,
      ranges: {unit_economics: primaryRange}
    };
  }
  var crosswalkId = config.unit_economics_crosswalk_spreadsheet_id;
  var crosswalkRange = config.unit_economics_crosswalk_range;
  var catalogRange = config.unit_economics_crosswalk_catalog_range;
  if (crosswalkId && crosswalkRange && catalogRange) {
    sources.unit_economics_crosswalk = {
      spreadsheet_id: crosswalkId,
      ranges: {
        crosswalk: crosswalkRange,
        catalog: catalogRange,
        audit: config.unit_economics_audit_range || 'Аудит ассортимента!A1:K1000',
        verification: config.unit_economics_verification_range || 'Проверка товаров WB!A1:K1000'
      }
    };
  }
  return sources;
}


function sellmonitorGithubPortfolioSnapshot_(mode) {
  mode = String(mode || 'fast').toLowerCase();
  var heavyOwn27 = {
    orders_history: true,
    order_lifecycle: true,
    ozon_cabinets: true,
    ozon_orders: true
  };
  var out = {
    ok: true,
    started_at: new Date().toISOString(),
    runtime: 'GITHUB_ACTIONS_GOOGLE_ADAPTER',
    sources: {},
    errors: []
  };
  var sourceConfigs;
  try {
    sourceConfigs = sellmonitorGithubPortfolioSources_();
  } catch (configError) {
    sourceConfigs = JSON.parse(JSON.stringify(SMC_PORTFOLIO_SOURCES));
    out.errors.push({source: 'WB_AI_PRIVATE_SOURCES', error: String(configError.message || configError)});
  }
  Object.keys(sourceConfigs).forEach(function(sourceId) {
    var cfg = sourceConfigs[sourceId];
    var source = {
      spreadsheet_id: cfg.spreadsheet_id,
      modified_at: '',
      ranges: {}
    };
    try {
      var ss = SpreadsheetApp.openById(cfg.spreadsheet_id);
      Object.keys(cfg.ranges).forEach(function(rangeKey) {
        if (mode !== 'full' && sourceId === 'own_27' && heavyOwn27[rangeKey]) return;
        var a1 = cfg.ranges[rangeKey];
        try {
          var values = sellmonitorGithubReadRange_(ss, a1);
          if (rangeKey === 'positions') values = sellmonitorGithubCompactPositions_(values);
          source.ranges[rangeKey] = {
            a1: a1,
            values: values
          };
        } catch (rangeError) {
          source.ranges[rangeKey] = {a1: a1, values: [], error: String(rangeError.message || rangeError)};
          out.errors.push({source: sourceId, range: rangeKey, error: String(rangeError.message || rangeError)});
        }
      });
    } catch (sourceError) {
      source.error = String(sourceError.message || sourceError);
      out.errors.push({source: sourceId, error: source.error});
    }
    source.read_at = new Date().toISOString();
    out.sources[sourceId] = source;
  });
  out.generated_at = new Date().toISOString();
  return out;
}


function sellmonitorGithubPublishRuntimeSearch_(cabinet, snapshot) {
  var map = {
    air: {spreadsheet_id:'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo', store_id:'air_wb', name:'AIR'},
    hozyushka: {spreadsheet_id:'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64', store_id:'hozyayushka_wb', name:'Хозяюшка'}
  };
  var cfg = map[String(cabinet || '').toLowerCase()];
  if (!cfg) return {ok:true, skipped:true, reason:'cabinet_not_runtime_search_target'};
  snapshot = snapshot || {};
  var observedAt = String(snapshot.created_at || new Date().toISOString());
  var periodEnd = String(snapshot.period_end || observedAt.slice(0,10));
  var data = snapshot.data && typeof snapshot.data === 'object' ? snapshot.data : {};
  var rows = [], searchRows = [];
  Object.keys(data).forEach(function(k) {
    var x = data[k] || {};
    var rowSource = String(x.source || '');
    if (['wb_search_report','wb_public_search'].indexOf(rowSource) < 0) return;
    var nm = String(x.nm_id || x.nmId || '').trim();
    var title = String(x.name || x.title || '').trim();
    var query = String(x.query || '').trim();
    var pos = Number(x.position);
    if (!/^\d+$/.test(nm) || !query || !isFinite(pos)) return;
    var freq = x.frequency == null || x.frequency === '' ? '' : Number(x.frequency);
    if (freq !== '' && !isFinite(freq)) freq = '';
    var zone = pos <= 3 ? 'ТОП-3' : pos <= 10 ? 'ТОП-10' : pos <= 30 ? '11–30' : pos <= 100 ? '31–100' : '>100';
    var publicSerp = rowSource === 'wb_public_search';
    var pri = publicSerp
      ? (pos <= 10 ? 'УДЕРЖИВАТЬ · PUBLIC SERP' : 'ПОЗИЦИЯ · частотность Н/Д')
      : (pos <= 10 ? 'УДЕРЖИВАТЬ' : Number(freq || 0) >= 1000 ? 'ВЫСОКИЙ · частотный запрос вне ТОП-10' : Number(freq || 0) >= 300 ? 'СРЕДНИЙ · есть потенциал роста' : 'НИЗКИЙ');
    searchRows.push([nm,title,query,pos,freq,'','',periodEnd,observedAt,'','',zone,pri]);
    rows.push([true,nm,title,query,freq,pos,observedAt,'','','','',publicSerp ? 'WB PUBLIC SERP' : 'WB LIVE','','','','5',false,publicSerp ? 'WB public SERP · factual position · frequency unavailable' : 'WB Analytics search_positions · factual']);
  });
  searchRows.sort(function(a,b){return Number(a[0])-Number(b[0]) || Number(b[4]||0)-Number(a[4]||0) || Number(a[3])-Number(b[3]);});
  rows.sort(function(a,b){return Number(a[1])-Number(b[1]) || String(a[3]).localeCompare(String(b[3]));});
  if (!rows.length) return {ok:true, skipped:true, reason:'wb_search_no_query_rows', cabinet:cabinet, observed_at:observedAt};

  var ss=SpreadsheetApp.openById(cfg.spreadsheet_id);

  var search=ss.getSheetByName('07_Поиск');
  if (!search) search=ss.insertSheet('07_Поиск');
  var searchHeaders=['Артикул WB','Товар','Поисковый запрос','Позиция · SNAPSHOT','Частотность · SNAPSHOT','Конкуренция · SNAPSHOT','Товаров в выдаче · SNAPSHOT','Дата позиции · SNAPSHOT','Обновлено запроса · SNAPSHOT','Продажи товара rolling 30д · SNAPSHOT','Выручка товара rolling 30д, ₽ · SNAPSHOT','Зона позиции · расчёт из SNAPSHOT','Приоритет SEO · расчёт из SNAPSHOT'];
  if (search.getMaxColumns()<searchHeaders.length) search.insertColumnsAfter(search.getMaxColumns(),searchHeaders.length-search.getMaxColumns());
  if (search.getMaxRows()<searchRows.length+1) search.insertRowsAfter(search.getMaxRows(),searchRows.length+1-search.getMaxRows());
  search.getRange(1,1,1,searchHeaders.length).setValues([searchHeaders]);
  if (search.getMaxRows()>1) search.getRange(2,1,search.getMaxRows()-1,searchHeaders.length).clearContent();
  search.getRange(2,1,searchRows.length,searchHeaders.length).setValues(searchRows);
  search.setFrozenRows(1);

  var sh=ss.getSheetByName('07_Контроль_позиций');
  if (!sh) sh=ss.insertSheet('07_Контроль_позиций');
  if (sh.getMaxColumns()<18) sh.insertColumnsAfter(sh.getMaxColumns(),18-sh.getMaxColumns());
  if (sh.getMaxRows()<rows.length+3) sh.insertRowsAfter(sh.getMaxRows(),rows.length+3-sh.getMaxRows());

  sh.getRange(1,1,Math.max(3,sh.getMaxRows()),18).clearContent();
  sh.getRange('A1:R1').breakApart();
  sh.getRange('A1:R1').merge().setValue('КОНТРОЛЬ ПОИСКОВЫХ ПОЗИЦИЙ · WB LIVE RUNTIME');
  var snapshotTrust = String(snapshot.trust_status || '');
  var sourceLabel = snapshotTrust === 'FACTUAL_PUBLIC_SERP' ? 'WB public SERP · factual' : 'WB Analytics · factual';
  sh.getRange(2,1,1,18).setValues([[
    'Обновление','обновлено '+Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'dd.MM.yyyy HH:mm')+' · строк '+rows.length,
    'Источник',sourceLabel,'Активных',rows.length,'','','','','','','','','','','',''
  ]]);
  sh.getRange(3,1,1,18).setValues([[
    'Активен','nmId','Товар','Поисковый запрос','Частотность','Текущая позиция','Дата снимка',
    'Рекомендуемая цель','Плановая позиция','Эффективная цель','Отклонение','Статус',
    'Предыдущая позиция','Δ к прошлому','Дней вне цели','Порог алерта','Нужен алерт','Комментарий'
  ]]);
  sh.getRange(4,1,rows.length,18).setValues(rows);
  sh.getRange(4,1,rows.length,1).insertCheckboxes();
  sh.getRange(4,17,rows.length,1).insertCheckboxes();
  sh.setFrozenRows(3);

  var props=sellmonitorClientProperties_(ss.getId());
  props.setProperty('SMC_WB_SEARCH_SNAPSHOT_AT_MS',String(Date.now()));
  var q=ss.getSheetByName('97_Управление');
  var chained=q ? sellmonitorGithubChainSearchMonitor_(ss,q,cfg.store_id) : {ok:false,queued:false,reason:'97_Управление missing'};
  SpreadsheetApp.flush();
  return {
    ok:true,cabinet:cabinet,store_id:cfg.store_id,rows:rows.length,search_rows:searchRows.length,
    observed_at:observedAt,period_end:periodEnd,
    source:snapshotTrust === 'FACTUAL_PUBLIC_SERP' ? 'wb_public_search' : 'wb_search_report',
    trust_status:snapshotTrust || 'FACTUAL_WB_ANALYTICS',chained_monitor:chained,secretsReturned:false
  };
}

function sellmonitorGithubPublishDashboard_(dashboard) {
  dashboard = dashboard || {};
  var cc = SpreadsheetApp.openById(SMC_GH.CONTROL_CENTER_ID);
  var name = 'WB_AI_Manager';
  var sh = cc.getSheetByName(name) || cc.insertSheet(name);
  sh.clear({contentsOnly: true});
  var rows = [];
  function push() {
    var a = Array.prototype.slice.call(arguments);
    while (a.length < 8) a.push('');
    rows.push(a.slice(0, 8));
  }

  push('WB AI MANAGER', '', '', '', '', '', '', '');
  push('Обновлено', dashboard.generated_at || new Date().toISOString(), 'Статус', dashboard.overall_status || '',
    'Приёмка', dashboard.acceptance_status || 'не подтверждена',
    'Блокеров приёмки', dashboard.acceptance_blocker_count == null ? '' : dashboard.acceptance_blocker_count);
  push('', '', '', '', '', '', '', '');
  push('КАБИНЕТ', 'WB', 'СТАТУС', 'РЕШЕНИЙ', 'CRITICAL', 'WARNING', 'ОШИБОК АГЕНТОВ', '');
  (dashboard.cabinets || []).forEach(function(x) {
    push(x.name || x.id || '', x.wb_connected ? 'OK' : 'НЕТ', x.status || '', x.decisions || 0, x.critical || 0, x.warnings || 0, x.agent_errors || 0, '');
  });

  push('', '', '', '', '', '', '', '');
  push('ПРИОРИТЕТ', 'КАБИНЕТ', 'РЕШЕНИЕ', 'ДИАГНОЗ', 'УВЕРЕННОСТЬ', 'FOLLOW-UP', 'ОБЪЕКТ', '');
  (dashboard.top_actions || []).forEach(function(x) {
    push(x.priority || '', x.cabinet || '', x.title || '', x.diagnosis || '', x.confidence || '', x.follow_up || '', x.entity_id || '', '');
  });

  push('', '', '', '', '', '', '', '');
  push('ПРОБЛЕМЫ СОПОСТАВЛЕНИЯ ЮНИТ-ЭКОНОМИКИ',
    'КАБИНЕТ', 'nmID', 'ЭТАП', 'ПРИЧИНЫ', 'АРТИКУЛ', 'ТОВАР', 'ИСТОЧНИК / СТРОКА');
  var economicsDiagnostics = dashboard.economics_diagnostics_by_shop || {};
  var economicsShopNames = {ap:'Саныч', aa:'AIR', yv:'Хозяюшка'};
  Object.keys(economicsDiagnostics).sort().forEach(function(code) {
    (economicsDiagnostics[code] || []).forEach(function(x) {
      push('', economicsShopNames[code] || code, x.nm_id || '',
        x.stage || '', (x.reason_codes || []).join(', '),
        x.seller_article || '', x.product_name || '',
        (x.source || '') + (x.source_row ? ' / строка ' + x.source_row : ''));
    });
  });

  push('', '', '', '', '', '', '', '');
  push('ПРИЧИНЫ НЕПОЛНОГО ОБХОДА РЕКЛАМЫ',
    'КАБИНЕТ', 'КАМПАНИЯ', 'nmID', 'ТОЧКА СБОЯ', 'ОШИБКА', 'ВРЕМЯ', '');
  var sweepErrors = dashboard.optimizer_sweep_errors_by_shop || {};
  Object.keys(sweepErrors).sort().forEach(function(code) {
    (sweepErrors[code] || []).forEach(function(x) {
      push('', economicsShopNames[code] || code, x.campaign_id || '',
        x.nm_id || '', x.endpoint || '', x.error || '', x.observed_at || '', '');
    });
  });

  push('', '', '', '', '', '', '', '');
  push('ОШИБКИ ИСТОЧНИКОВ', 'ЭТАП', 'ОПИСАНИЕ', '', '', '', '', '');
  (dashboard.source_errors || []).forEach(function(x) {
    push('', x.stage || '', x.error || '', '', '', '', '', '');
  });

  push('', '', '', '', '', '', '', '');
  push('QUERY MANAGER', 'ЗНАЧЕНИЕ', '', '', '', '', '', '');
  var qs = dashboard.query_summary || {};
  [
    ['Статус', qs.query_status],
    ['Запросов', qs.query_rows],
    ['Нужно обновить факты', qs.refresh_fact],
    ['Protect top', qs.protect_top],
    ['Fix gap', qs.fix_gap],
    ['Avoid overbuy', qs.avoid_overbuy],
    ['Готовых действий', qs.ready_query_actions],
    ['Блокеров данных', qs.data_blockers]
  ].forEach(function(x) { push(x[0], x[1] == null ? '' : x[1], '', '', '', '', '', ''); });
  var blockedCounts = qs.blocked_reason_counts || {};
  Object.keys(blockedCounts).sort().forEach(function(reason) {
    push('Причина: ' + reason, blockedCounts[reason], '', '', '', '', '', '');
  });

  push('', '', '', '', '', '', '', '');
  push('ЗАДАЧИ ПО ЗАПРОСАМ', 'SKU', 'ЗАПРОС', 'ОЧЕРЕДЬ', 'РЕШЕНИЕ', 'СТАВКА СЕЙЧАС', 'ЦЕЛЬ', 'РЕЖИМ');
  (dashboard.query_tasks || []).forEach(function(x) {
    push('', x.sku || '', x.query || '', x.queue || '', x.decision || '', x.current_search_bid_rub == null ? '' : x.current_search_bid_rub, x.target_search_bid_rub == null ? '' : x.target_search_bid_rub, x.execution_mode || '');
  });

  push('', '', '', '', '', '', '', '');
  push('БЛОКЕРЫ ДАННЫХ', 'SKU', 'АРТИКУЛ', 'ПОИСКОВАЯ ФРАЗА', 'КАБИНЕТ', 'ПРИЧИНЫ', 'ЗНАЧЕНИЯ ФАКТОВ', 'ИСТОЧНИК И СВЕЖЕСТЬ');
  (dashboard.data_blockers || []).forEach(function(x) {
    var freshness = x.freshness || {};
    var timestamps = x.timestamps || {};
    var frequency = freshness.frequency || {};
    var position = freshness.position || {};
    var values = 'Частотность: ' + (x.frequency == null ? 'нет' : x.frequency) +
      '; позиция: ' + (x.position == null ? 'нет' : x.position);
    var freshnessText = 'Частотность: ' + (frequency.status || 'нет статуса') +
      ' (' + (frequency.at || timestamps.frequency || 'нет времени') + ')' +
      '; позиция: ' + (position.status || 'нет статуса') +
      ' (' + (position.at || timestamps.position || 'нет времени') + ')';
    push('', x.sku || '', x.seller_article || '', x.query || '', x.store_id || '',
      (x.blockers || []).join(', '), values, (x.source || '') + '; ' + freshnessText);
  });

  if (rows.length) {
    var currentRows = sh.getMaxRows();
    if (currentRows < rows.length) sh.insertRowsAfter(currentRows, rows.length - currentRows);
    sh.getRange(1, 1, rows.length, 8).setValues(rows);
    sh.getRange(1, 1, 1, 8).setFontWeight('bold').setFontSize(14);
    sh.getRange(4, 1, 1, 8).setFontWeight('bold');
    sh.setFrozenRows(4);
    sh.setColumnWidth(1, 130);
    sh.setColumnWidth(2, 130);
    sh.setColumnWidth(3, 320);
    sh.setColumnWidth(4, 360);
    sh.setColumnWidth(5, 120);
    sh.setColumnWidth(6, 320);
    sh.setColumnWidth(7, 150);
    sh.setColumnWidth(8, 130);
    sh.getDataRange().setVerticalAlignment('top').setWrap(true);
  }
  SpreadsheetApp.flush();
  return {ok: true, sheet: name, rows: rows.length, updated_at: new Date().toISOString()};
}

function doGet(e) {
  try {
    var params = e && e.parameter ? e.parameter : {};
    if ((params.code || params.error) && params.state) {
      return sellmonitorGithubOAuthCallback_(e);
    }
    var token = params.token || '';
    var action = String(params.action || 'health');

    if (action === 'oauth_callback') {
      return sellmonitorGithubOAuthCallback_(e);
    }

    if (action === 'bootstrap_once') {
      var props = PropertiesService.getScriptProperties();
      if (props.getProperty('SMC_BOOTSTRAP_ONCE_USED') === '1') {
        return sellmonitorGithubWebJson_({ok: false, error: 'BOOTSTRAP_ALREADY_USED'});
      }
      props.setProperty('SMC_BOOTSTRAP_ONCE_USED', '1');
      var bootstrapTrigger = sellmonitorGithubEnsureTrigger_();
      var bootstrapReady = sellmonitorGithubPlatformReady();
      var bootstrapTick = sellmonitorGithubTick();
      return sellmonitorGithubWebJson_({
        ok: Boolean(bootstrapTick && bootstrapTick.ok),
        action: action,
        trigger: bootstrapTrigger,
        platform: bootstrapReady,
        tick: bootstrapTick
      });
    }

    if (action === 'tick_once_v2') {
      var onceProps = PropertiesService.getScriptProperties();
      var onceKey = 'SMC_TICK_ONCE_V2_USED';
      if (onceProps.getProperty(onceKey) === '1') {
        return sellmonitorGithubWebJson_({ok: false, error: 'TICK_ONCE_V2_ALREADY_USED'});
      }
      onceProps.setProperty(onceKey, '1');
      var onceTrigger = sellmonitorGithubEnsureTrigger_();
      var onceReady = sellmonitorGithubPlatformReady();
      var onceTick = sellmonitorGithubTick();
      return sellmonitorGithubWebJson_({
        ok: Boolean(onceTick && onceTick.ok),
        action: action,
        trigger: onceTrigger,
        platform: onceReady,
        tick: onceTick
      });
    }

    if (action === 'tick_once_v3') {
      var onceProps3 = PropertiesService.getScriptProperties();
      var onceKey3 = 'SMC_TICK_ONCE_V4_USED';
      if (onceProps3.getProperty(onceKey3) === '1') {
        return sellmonitorGithubWebJson_({ok: false, error: 'TICK_ONCE_V3_ALREADY_USED'});
      }
      onceProps3.setProperty(onceKey3, '1');
      var onceTrigger3 = sellmonitorGithubEnsureTrigger_();
      var onceReady3 = sellmonitorGithubPlatformReady();
      var onceTick3 = sellmonitorGithubTick();
      return sellmonitorGithubWebJson_({
        ok: Boolean(onceTick3 && onceTick3.ok),
        action: action,
        trigger: onceTrigger3,
        platform: onceReady3,
        tick: onceTick3
      });
    }

    sellmonitorGithubWebAuth_(token);

    if (action === 'tick') {
      var trigger = sellmonitorGithubEnsureTrigger_();
      var ready = sellmonitorGithubPlatformReady();
      var tick = sellmonitorGithubTick();
      return sellmonitorGithubWebJson_({
        ok: Boolean(tick && tick.ok),
        action: action,
        trigger: trigger,
        platform: ready,
        tick: tick
      });
    }

    return sellmonitorGithubWebJson_({
      ok: true,
      service: 'sellmonitor-github-worker',
      version: SMC_GH.VERSION,
      health: sellmonitorGithubHealth()
    });
  } catch (err) {
    return sellmonitorGithubWebJson_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

function sellmonitorGithubWbSeedSpecs_(payload) {
  payload = payload || {};
  var tokens = payload.tokens || {};
  var specs = [
    {sheetId:'1SmsoG8zKx3hbTtTzS-zLekTFiWEQN8eIwHOxXq-5RHo', clientId:'AIR', key:'FBS_CLIENT__AIR__WB_API_TOKEN', token:String(tokens.AIR || '')},
    {sheetId:'1cVT_H_e8a519k_Gtph6fALWnBbtBrAQ2Jb_gFO3bM64', clientId:'FBS_14I5XGBA9NIG', key:'FBS_CLIENT__FBS_14I5XGBA9NIG__WB_API_TOKEN', token:String(tokens.FBS_14I5XGBA9NIG || '')},
    {sheetId:'1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI', clientId:'SANYCH', key:'FBS_CLIENT__SANYCH__WB_API_TOKEN', token:String(tokens.SANYCH || '')}
  ];
  return specs;
}
function sellmonitorGithubSeedWbTokens_(payload) {
  var specs=sellmonitorGithubWbSeedSpecs_(payload);
  var seeded = [];
  specs.forEach(function(x) {
    if (!x.token) return;
    if (x.token.length < 20) throw new Error('WB token payload invalid for ' + x.clientId);
    var clientProperties = sellmonitorClientProperties_(x.sheetId);
    clientProperties.setProperty(x.key, x.token);
    PropertiesService.getScriptProperties().setProperty(
      'SMC__' + x.sheetId + '__' + x.key,
      x.token
    );
    seeded.push(x.clientId);
  });
  return {ok:true, action:'seed_wb_tokens', seeded:seeded, count:seeded.length, secretsReturned:false};
}




function sellmonitorGithubOzonPerfDate_(value) {
  var d = value instanceof Date ? value : new Date(String(value || '') + 'T00:00:00Z');
  if (!isFinite(d.getTime())) throw new Error('OZON_PERF_INVALID_DATE');
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
function sellmonitorGithubOzonPerfNumber_(value, label, allowNegative) {
  if (value == null) return '';
  var raw=typeof value==='string'?value.trim():value;
  if(typeof raw==='string'){
    raw=raw.replace(/[\s\u00a0\u202f]/g,'').replace(/[₽]/g,'').replace(/руб\.?$/i,'');
    if(raw===''||/^(?:[-—–−]+|n\/a|na)$/i.test(raw))return '';
    raw=raw.replace(/,/g,'.');
  }
  var n=Number(raw);
  if (!isFinite(n) || (!allowNegative && n < 0)) {
    var shape=typeof raw==='string'?raw.replace(/[0-9]/g,'#').replace(/[A-Za-zА-Яа-я]/g,'a').replace(/[^#a]/g,'?').slice(0,24):typeof raw;
    throw new Error('OZON_PERF_INVALID_NUMBER:' + label + ':' + (!isFinite(n) ? 'nonnumeric' : 'negative')+':type='+typeof raw+':shape='+shape);
  }
  return n;
}
function sellmonitorGithubOzonPerfDigest_(value) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8);
  return bytes.map(function(b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function sellmonitorGithubOzonPerfRange_(sheet, row, startCol, values) {
  if (!values || !values.length) return;
  if (sheet.getMaxColumns() < startCol + values.length - 1) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), startCol + values.length - 1 - sheet.getMaxColumns());
  }
  sheet.getRange(row, startCol, 1, values.length).setValues([values]);
}
function sellmonitorGithubOzonPerfParsePeriod_(kind, value, shown) {
  if (value instanceof Date && isFinite(value.getTime())) {
    var from = Utilities.formatDate(value, 'UTC', 'yyyy-MM-dd');
    if (kind === 'month') {
      var p = from.split('-');
      return {from:p[0]+'-'+p[1]+'-01',to:Utilities.formatDate(new Date(Date.UTC(Number(p[0]),Number(p[1]),0)),'UTC','yyyy-MM-dd')};
    }
  }
  var s = String(shown || value || '').trim();
  if (kind === 'day') {
    var d = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!d) return null;
    return {from:d[3]+'-'+('0'+d[2]).slice(-2)+'-'+('0'+d[1]).slice(-2),to:d[3]+'-'+('0'+d[2]).slice(-2)+'-'+('0'+d[1]).slice(-2)};
  }
  if (kind === 'week') {
    var w=s.match(/^(\d{1,2})\.(\d{1,2})\s*[–-]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if(!w)return null;
    var y=Number(w[5]), y1=y-(Number(w[2])>Number(w[4])?1:0);
    return {from:y1+'-'+('0'+w[2]).slice(-2)+'-'+('0'+w[1]).slice(-2),to:y+'-'+('0'+w[4]).slice(-2)+'-'+('0'+w[3]).slice(-2)};
  }
  if (kind === 'month') {
    var m=s.toLowerCase().match(/^([а-яё]+)\s+(\d{4})$/);
    if(!m)return null;
    var map={января:1,февраля:2,марта:3,апреля:4,мая:5,июня:6,июля:7,августа:8,сентября:9,октября:10,ноября:11,декабря:12};
    var month=map[m[1]];
    if(!month)return null;
    var yr=Number(m[2]), mo=('0'+month).slice(-2);
    return {from:yr+'-'+mo+'-01',to:Utilities.formatDate(new Date(Date.UTC(yr,month,0)),'UTC','yyyy-MM-dd')};
  }
  return null;
}
function sellmonitorGithubPublishOzonPerformanceDaily_(body) {
  body=body||{};
  if(body.complete!==true)throw new Error('OZON_PERF_INCOMPLETE_PRESERVE');
  var store=String(body.store||'').trim();
  var cfg=store==='DOM'?{key:'DOM',name:'Дом',id:'1g57et2zqlVfbs0_BoRobb5G-4Z2MTXZd028V7u4Kd-Q'}:
    store==='HOZYAIKA'?{key:'HOZYAIKA',name:'Хозяюшка',id:'1Rl-IVihrZ56wKwDsf76wspZ53a8ntN3hCVN1gd4Tguo'}:null;
  if(!cfg)throw new Error('OZON_PERF_STORE_INVALID');
  var coverageFrom=String(body.coverage_from||''),coverageTo=String(body.coverage_to||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(coverageFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(coverageTo)||coverageFrom>coverageTo)throw new Error('OZON_PERF_COVERAGE_INVALID');
  var inputDaily=body.daily_rows||[],inputPeriods=body.period_rows||[];
  if(!inputDaily.length||!inputPeriods.length)throw new Error('OZON_PERF_EMPTY_EXPORT_PRESERVE');

  var dailyMap={},dailyByDate={},dailyKeys=[];
  inputDaily.forEach(function(x,i){
    var day=String(x.date||''),id=String(x.id||'').trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<coverageFrom||day>coverageTo||!id)throw new Error('OZON_PERF_DAILY_KEY_INVALID:'+String(i+1));
    var key=day+'|'+cfg.key+'|'+id;
    if(dailyMap[key])throw new Error('OZON_PERF_DAILY_DUPLICATE:'+key);
    var views=sellmonitorGithubOzonPerfNumber_(x.views,'views'),clicks=sellmonitorGithubOzonPerfNumber_(x.clicks,'clicks');
    var spend=sellmonitorGithubOzonPerfNumber_(x.moneySpent,'moneySpent',true),orders=sellmonitorGithubOzonPerfNumber_(x.orders,'orders');
    var orderMoney=sellmonitorGithubOzonPerfNumber_(x.ordersMoney,'ordersMoney',true);
    var row=[cfg.key,day,cfg.name,id,String(x.title||''),'','','',views,clicks,spend,orders,orderMoney,
      views!==''&&clicks!==''&&Number(views)>0?Number(clicks)/Number(views)*100:'',
      clicks!==''&&spend!==''&&Number(clicks)>0?Number(spend)/Number(clicks):'',
      orders!==''&&spend!==''&&Number(orders)>0?Number(spend)/Number(orders):'',
      orderMoney!==''&&spend!==''&&Number(orderMoney)>0?Number(spend)/Number(orderMoney)*100:'',
      'Ozon Performance API / statistics/daily/json',
      [views,clicks,spend,orders,orderMoney].some(function(v){return v===''})?'Неполные поля источника; пустое значение не заменено нулём; без SKU':'День закрыт; данные по кампании, без SKU; возможен пересчёт API',
      key];
    dailyMap[key]=row;dailyKeys.push(key);
    if(!dailyByDate[day])dailyByDate[day]={views:0,clicks:0,spend:0,orders:0,orderMoney:0,unknown:{}};
    var d=dailyByDate[day];
    [['views',views],['clicks',clicks],['spend',spend],['orders',orders],['orderMoney',orderMoney]].forEach(function(pair){
      if(pair[1]==='')d.unknown[pair[0]]=true;
      else d[pair[0]]+=Number(pair[1]);
    });
  });
  var dailyDates=Object.keys(dailyByDate).sort();
  var expectedDays=Math.round((new Date(coverageTo+'T00:00:00Z')-new Date(coverageFrom+'T00:00:00Z'))/86400000)+1;
  if(dailyDates.length!==expectedDays||dailyDates[0]!==coverageFrom||dailyDates[dailyDates.length-1]!==coverageTo)
    throw new Error('OZON_PERF_DAILY_DATE_COVERAGE_MISMATCH:'+dailyDates.length+':'+expectedDays);

  var periodMap={},periodKeys=[];
  inputPeriods.forEach(function(x,i){
    var from=String(x.from||''),to=String(x.to||''),id=String(x.id||'').trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||!id)
      throw new Error('OZON_PERF_PERIOD_KEY_INVALID:'+String(i+1));
    var key=from+'|'+to+'|'+cfg.key+'|'+id;
    if(periodMap[key])throw new Error('OZON_PERF_PERIOD_DUPLICATE:'+key);
    var views=sellmonitorGithubOzonPerfNumber_(x.views,'period.views'),clicks=sellmonitorGithubOzonPerfNumber_(x.clicks,'period.clicks');
    var spend=sellmonitorGithubOzonPerfNumber_(x.moneySpent,'period.moneySpent',true),toCart=sellmonitorGithubOzonPerfNumber_(x.toCart,'period.toCart');
    var orders=sellmonitorGithubOzonPerfNumber_(x.orders,'period.orders'),orderMoney=sellmonitorGithubOzonPerfNumber_(x.ordersMoney,'period.ordersMoney',true);
    var ctr=sellmonitorGithubOzonPerfNumber_(x.ctr,'period.ctr'),cpc=sellmonitorGithubOzonPerfNumber_(x.clickPrice,'period.clickPrice');
    var drr=sellmonitorGithubOzonPerfNumber_(x.drr,'period.drr'),budget=sellmonitorGithubOzonPerfNumber_(x.budget,'period.budget');
    var weekly=sellmonitorGithubOzonPerfNumber_(x.weeklyBudget,'period.weeklyBudget');
    var row=[cfg.key,from,to,cfg.name,id,String(x.title||''),String(x.status||''),String(x.placement||''),
      String(x.objectType||''),views,clicks,spend,toCart,orders,orderMoney,ctr,cpc,drr,
      clicks!==''&&Number(clicks)>0?Number(orders||0)/Number(clicks)*100:'',
      clicks!==''&&Number(clicks)>0?Number(toCart||0)/Number(clicks)*100:'',
      toCart!==''&&Number(toCart)>0?Number(orders||0)/Number(toCart)*100:'',
      budget,weekly,'Ozon Performance API / statistics/campaign/product/json',
      'Снимок кампании за период API; без SKU',key];
    periodMap[key]=row;periodKeys.push(key);
  });

  var ss=SpreadsheetApp.openById(cfg.id);
  sellmonitorGithubOzonCompactEmptyTrailingColumns_(ss,'01_Дни_артикулы',12,null);
  var dailySheet=ss.getSheetByName('04_Реклама_Дни'),periodSheet=ss.getSheetByName('05_Реклама_Периоды');
  if(!dailySheet||!periodSheet)throw new Error('OZON_PERF_TARGET_SHEETS_MISSING:'+cfg.name);
  var dailyHeader=['Кабинет ERP','Дата','Кабинет','ID кампании','Название кампании','offer_id','SKU Ozon','ID товара Ozon','Показы','Переходы','Расход, ₽','Заказы, шт.','Продажи, ₽','CTR','CPC, ₽','Цена заказа, ₽','ДРР','Источник рекламного кабинета','Статус полноты','Ключ записи'];
  var periodHeader=['Кабинет ERP','Начало периода','Конец периода','Кабинет','ID кампании','Название кампании','Статус','Место показа','Тип объекта','Показы','Клики','Расход, ₽','Добавления в корзину','Заказы, шт.','Заказы, ₽','CTR, %','CPC, ₽','ДРР, %','Конверсия клик→заказ, %','Конверсия клик→корзина, %','Конверсия корзина→заказ, %','Бюджет, ₽','Бюджет недели, ₽','Источник','Статус полноты','Ключ записи'];
  if(JSON.stringify(dailySheet.getRange(2,1,1,20).getDisplayValues()[0])!==JSON.stringify(dailyHeader))throw new Error('OZON_PERF_DAILY_HEADER_MISMATCH');
  if(JSON.stringify(periodSheet.getRange(2,1,1,26).getDisplayValues()[0])!==JSON.stringify(periodHeader))throw new Error('OZON_PERF_PERIOD_HEADER_MISMATCH');

  function rowsByKey_(sheet,width,keyCol,startRow) {
    var last=sheet.getLastRow(),map={},rows=[];
    if(last>=startRow)sheet.getRange(startRow,1,last-startRow+1,width).getValues().forEach(function(r,i){
      var key=String(r[keyCol-1]||'').trim();
      if(key){if(map[key])throw new Error('OZON_PERF_EXISTING_DUPLICATE:'+sheet.getName()+':'+key);map[key]={row:startRow+i,values:r};rows.push({row:startRow+i,values:r,key:key});}
    });
    return {map:map,rows:rows,last:last};
  }
  var oldDaily=rowsByKey_(dailySheet,20,20,3),oldPeriods=rowsByKey_(periodSheet,26,26,3);
  var dailyChanges=[],dailyAdds=[],periodChanges=[],periodAdds=[];
  dailyKeys.sort().forEach(function(k){var old=oldDaily.map[k],row=dailyMap[k];if(!old)dailyAdds.push(row);else if(JSON.stringify(old.values)!==JSON.stringify(row))dailyChanges.push({row:old.row,old:old.values,next:row});});
  periodKeys.sort().forEach(function(k){var old=oldPeriods.map[k],row=periodMap[k];if(!old)periodAdds.push(row);else if(JSON.stringify(old.values)!==JSON.stringify(row))periodChanges.push({row:old.row,old:old.values,next:row});});

  var helperSpecs=[
    {name:'06_Магазин_дни',kind:'day',firstMetricRow:8,lastMetricRow:17,note:'Заказы, отправления и позиции — Seller API; актуальное покрытие см. 00_РНП_магазин. Сумма заказов и отмены не предоставлены. Реклама — Ozon Performance API по кампаниям; покрытие '+coverageFrom+'–'+coverageTo+', без SKU/offer_id; пустое значение не считается нулём.'},
    {name:'07_Магазин_недели',kind:'week',firstMetricRow:8,lastMetricRow:17,note:'Заказы, отправления и позиции — Seller API; актуальное покрытие см. 00_РНП_магазин. Сумма заказов и отмены не предоставлены. Реклама — Ozon Performance API по кампаниям; покрытие '+coverageFrom+'–'+coverageTo+', без SKU/offer_id; текущая неделя неполная.'},
    {name:'08_Магазин_месяцы',kind:'month',firstMetricRow:8,lastMetricRow:17,note:'Заказы, отправления и позиции — Seller API; актуальное покрытие см. 00_РНП_магазин. Сумма заказов и отмены не предоставлены. Реклама — Ozon Performance API по кампаниям; покрытие '+coverageFrom+'–'+coverageTo+', без SKU/offer_id; текущий месяц неполный.'}
  ];
  function ozonPerfExpectedPeriods_(kind){
    var out=[];
    if(kind==='day'){
      for(var d=coverageFrom;d<=coverageTo;d=sellmonitorGithubOzonShiftDay_(d,1)){
        var p=d.split('-').map(Number);
        out.push({from:d,to:d,header:new Date(Date.UTC(p[0],p[1]-1,p[2],12,0,0))});
      }
      return out;
    }
    if(kind==='week'){
      var monday=sellmonitorGithubOzonWeekStart_(coverageFrom);
      while(monday<=coverageTo){
        var sunday=sellmonitorGithubOzonShiftDay_(monday,6),a=monday.split('-').map(Number),b=sunday.split('-').map(Number);
        var label=('0'+a[2]).slice(-2)+'.'+('0'+a[1]).slice(-2)+'–'+('0'+b[2]).slice(-2)+'.'+('0'+b[1]).slice(-2)+'.'+b[0];
        out.push({from:monday,to:sunday,header:label});
        monday=sellmonitorGithubOzonShiftDay_(monday,7);
      }
      return out;
    }
    var cursor=coverageFrom.slice(0,7)+'-01';
    var monthNames=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    while(cursor<=coverageTo){
      var end=sellmonitorGithubOzonMonthEnd_(cursor),parts=cursor.split('-').map(Number);
      out.push({from:cursor,to:end,header:monthNames[parts[1]-1]+' '+parts[0]});
      cursor=Utilities.formatDate(new Date(Date.UTC(parts[0],parts[1],1,12,0,0)),'UTC','yyyy-MM-dd');
    }
    return out;
  }
  function colLabel_(n){var name='';while(n>0){var r=(n-1)%26;name=String.fromCharCode(65+r)+name;n=Math.floor((n-1)/26);}return name;}
  var helperWrites=[],chartSheet=ss.getSheetByName('10_Графики_магазина');
  var helperArchive=[];
  helperSpecs.forEach(function(spec){
    var sh=ss.getSheetByName(spec.name);
    if(!sh)throw new Error('OZON_PERF_HELPER_MISSING:'+spec.name);
    var startCol=6,scanLastCol=sh.getLastColumn(),scanCount=Math.max(0,scanLastCol-startCol+1);
    var scannedHeaders=scanCount?sh.getRange(2,startCol,1,scanCount).getValues()[0]:[];
    var scannedShown=scanCount?sh.getRange(2,startCol,1,scanCount).getDisplayValues()[0]:[];
    var scannedRows=[];
    for(var r=spec.firstMetricRow;r<=spec.lastMetricRow;r++)scannedRows.push(scanCount?sh.getRange(r,startCol,1,scanCount).getValues()[0]:[]);
    var usedCount=0;
    for(var h=0;h<scannedHeaders.length;h++)if(String(scannedShown[h]||scannedHeaders[h]||'').trim()!=='')usedCount=h+1;
    for(var rr=0;rr<scannedRows.length;rr++)for(var cc=usedCount;cc<scannedRows[rr].length;cc++)
      if(scannedRows[rr][cc]!==''&&scannedRows[rr][cc]!==null)throw new Error('OZON_PERF_HELPER_ORPHAN_VALUE:'+spec.name+':'+colLabel_(startCol+cc));
    var oldHeaders=scannedHeaders.slice(0,usedCount),oldShown=scannedShown.slice(0,usedCount);
    var oldRows=scannedRows.map(function(row){return row.slice(0,usedCount);});
    var headers=oldHeaders.slice(),shown=oldShown.slice(),expected=ozonPerfExpectedPeriods_(spec.kind),axisChanged=false;
    expected.forEach(function(want){
      var found=-1,partial=-1;
      for(var c=0;c<headers.length;c++){
        var have=sellmonitorGithubOzonPerfParsePeriod_(spec.kind,headers[c],shown[c]);
        if(!have)continue;
        if(have.from===want.from&&have.to===want.to){found=c;break;}
        if(spec.kind==='week'&&have.from===want.from&&have.to<want.to)partial=c;
      }
      if(found>=0)return;
      if(partial>=0){
        headers[partial]=want.header;shown[partial]=String(want.header);
        if(want.header instanceof Date)shown[partial]=Utilities.formatDate(want.header,'UTC','dd.MM.yyyy');
        axisChanged=true;return;
      }
      headers.push(want.header);
      shown.push(want.header instanceof Date?Utilities.formatDate(want.header,'UTC','dd.MM.yyyy'):String(want.header));
      axisChanged=true;
    });
    var count=headers.length,oldCount=oldHeaders.length,newLastCol=startCol+count-1;
    if(newLastCol>sh.getMaxColumns())sh.insertColumnsAfter(sh.getMaxColumns(),newLastCol-sh.getMaxColumns());
    if(count>oldCount&&oldCount>0){
      var formatSource=sh.getRange(1,startCol+oldCount-1,18,1);
      formatSource.copyTo(sh.getRange(1,startCol+oldCount,18,count-oldCount),SpreadsheetApp.CopyPasteType.PASTE_FORMAT,false);
    }
    var newRows=[];
    for(var ri=0;ri<oldRows.length;ri++){
      var row=oldRows[ri].slice();
      while(row.length<count)row.push('');
      newRows.push(row);
    }
    if(axisChanged&&oldCount>0)helperArchive.push({sheet:spec.name,range:'F2:'+colLabel_(startCol+oldCount-1)+'2',values:oldHeaders});
    for(var col=0;col<count;col++){
      var period=sellmonitorGithubOzonPerfParsePeriod_(spec.kind,headers[col],shown[col]);
      if(!period||period.to<coverageFrom||period.from>coverageTo)continue;
      var sums={views:0,clicks:0,spend:0,orders:0,orderMoney:0,days:0,unknown:{}};
      Object.keys(dailyByDate).forEach(function(day){
        if(day>=period.from&&day<=period.to){
          var d=dailyByDate[day];
          ['views','clicks','spend','orders','orderMoney'].forEach(function(k){if(d.unknown[k])sums.unknown[k]=true;sums[k]+=d[k];});
          sums.days++;
        }
      });
      if(!sums.days)continue;
      var vals=[
        sums.unknown.views?'':sums.views,sums.unknown.clicks?'':sums.clicks,
        sums.unknown.spend?'':sums.spend,sums.unknown.orders?'':sums.orders,
        sums.unknown.orderMoney?'':sums.orderMoney,
        sums.unknown.views||sums.unknown.clicks?'':(sums.views>0?sums.clicks/sums.views:''),
        sums.unknown.spend||sums.unknown.clicks?'':(sums.clicks>0?sums.spend/sums.clicks:''),
        sums.unknown.spend||sums.unknown.orders?'':(sums.orders>0?sums.spend/sums.orders:''),
        sums.unknown.spend||sums.unknown.orderMoney?'':(sums.orderMoney>0?sums.spend/sums.orderMoney:''),
        sums.unknown.orders||sums.unknown.clicks?'':(sums.clicks>0?sums.orders/sums.clicks:'')
      ];
      for(var j=0;j<vals.length;j++)newRows[j][col]=vals[j];
    }
    var rowsChanged=axisChanged||newRows.some(function(row,i){return JSON.stringify(row)!==JSON.stringify(oldRows[i]||[]);});
    var percentMetricRows=[13,16,17];
    percentMetricRows.forEach(function(metricRow){
      if(!usedCount)return;
      var priorFormats=sh.getRange(metricRow,startCol,1,usedCount).getNumberFormats()[0];
      if(priorFormats.some(function(pattern){return pattern!=='0.00%';}))
        helperArchive.push({sheet:spec.name,range:'F'+metricRow+':'+colLabel_(startCol+usedCount-1)+metricRow,values:[priorFormats]});
    });
    var oldNote=sh.getRange('A1').getValue();
    if(rowsChanged){for(var j=0;j<oldRows.length;j++)if(oldRows[j].length)helperArchive.push({sheet:spec.name,range:'F'+(spec.firstMetricRow+j)+':'+colLabel_(startCol+oldCount-1)+(spec.firstMetricRow+j),values:oldRows[j]});}
    if(String(oldNote||'')!==spec.note)helperArchive.push({sheet:spec.name,range:'A1',values:[oldNote]});
    helperWrites.push({spec:spec,sh:sh,startCol:startCol,oldRows:oldRows,newRows:newRows,
      oldHeaders:oldHeaders,headers:headers,shown:shown,axisChanged:axisChanged,newLastCol:newLastCol,note:spec.note,rowsChanged:rowsChanged});
  });
  if(chartSheet){
    var oldChartNote=chartSheet.getRange('A2').getValue();
    var newChartNote='Заказы, отправления и штуки — Ozon Seller API; текущий день предварительный. Реклама — Ozon Performance API по кампаниям, без SKU; полные дневные данные до '+coverageTo+'. Атрибутированная сумма рекламных заказов не является начисленной выручкой. Прибыль, маржа, выкуп, остатки и органическая воронка не получены.';
    if(String(oldChartNote||'')!==newChartNote)helperArchive.push({sheet:'10_Графики_магазина',range:'A2',values:[oldChartNote]});
    helperWrites.push({spec:{name:'10_Графики_магазина',kind:'note'},sh:chartSheet,note:newChartNote});
  }
  var rnpSheet=ss.getSheetByName('00_РНП_магазин');
  if(!rnpSheet)throw new Error('OZON_PERF_RNP_NOTE_SHEET_MISSING:'+cfg.name);
  var oldRnpNote=String(rnpSheet.getRange('A2').getValue()||'');
  var rnpNoteMatch=oldRnpNote.match(/Реклама доступна[^.]*\./);
  var newAdNote='Реклама доступна только по кампаниям, без SKU/offer_id; дневные данные '+coverageFrom+'–'+coverageTo+'.';
  var newRnpNote=rnpNoteMatch?oldRnpNote.replace(rnpNoteMatch[0],newAdNote):
    (oldRnpNote?oldRnpNote+' '+newAdNote:newAdNote);
  if(oldRnpNote!==newRnpNote)helperArchive.push({sheet:'00_РНП_магазин',range:'A2',values:[oldRnpNote]});
  helperWrites.push({spec:{name:'00_РНП_магазин',kind:'rnpnote'},sh:rnpSheet,note:newRnpNote});
  var dailySheetTitle='Ozon Performance API / statistics/daily/json · кампании; доступные дни '+coverageFrom+'–'+coverageTo; 
  var oldDailyTitle=dailySheet.getRange('A1').getValue();
  if(String(oldDailyTitle||'')!==dailySheetTitle)helperArchive.push({sheet:'04_Реклама_Дни',range:'A1',values:[oldDailyTitle]});
  var periodSheetTitle='Ozon Performance API / statistics/campaign/product/json · периодные итоги кампаний; без SKU.';
  var oldPeriodTitle=periodSheet.getRange('A1').getValue();
  if(String(oldPeriodTitle||'')!==periodSheetTitle)helperArchive.push({sheet:'05_Реклама_Периоды',range:'A1',values:[oldPeriodTitle]});
  var archiveTab=ss.getSheetByName('Архив_Реклама_API_до_20261031');
  if(!archiveTab)archiveTab=ss.insertSheet('Архив_Реклама_API_до_20261031');
  if(archiveTab.getLastRow()===0)archiveTab.getRange(1,1,1,7).setValues([['Время архива','Лист','Диапазон/строка','Ключ','Содержимое до замены','Действие','Покрытие API']]);
  var archiveRows=[];
  dailyChanges.forEach(function(x){archiveRows.push([new Date(),'04_Реклама_Дни',String(x.row),'',JSON.stringify(x.old),'замена строки',coverageFrom+'..'+coverageTo]);});
  periodChanges.forEach(function(x){archiveRows.push([new Date(),'05_Реклама_Периоды',String(x.row),'',JSON.stringify(x.old),'замена строки',coverageFrom+'..'+coverageTo]);});
  helperArchive.forEach(function(x){archiveRows.push([new Date(),x.sheet,x.range,'',JSON.stringify(x.values),'замена показателей/статуса',coverageFrom+'..'+coverageTo]);});
  if(archiveRows.length){
    var archiveStart=archiveTab.getLastRow()+1;
    if(archiveTab.getMaxRows()<archiveStart+archiveRows.length-1)archiveTab.insertRowsAfter(archiveTab.getMaxRows(),archiveStart+archiveRows.length-1-archiveTab.getMaxRows());
    for(var off=0;off<archiveRows.length;off+=500){
      var part=archiveRows.slice(off,off+500),at=archiveStart+off;
      archiveTab.getRange(at,1,part.length,7).setValues(part);
      var check=archiveTab.getRange(at,1,part.length,7).getValues();
      if(check.length!==part.length||check.some(function(r,i){return String(r[4])!==String(part[i][4]);}))throw new Error('OZON_PERF_ARCHIVE_READBACK_FAILED:'+at);
    }
  }
  if(dailyChanges.length||periodChanges.length||helperArchive.length){
    SpreadsheetApp.flush();
    if(archiveRows.length===0)throw new Error('OZON_PERF_ARCHIVE_REQUIRED_BEFORE_WRITE');
  }

  dailyChanges.forEach(function(x){dailySheet.getRange(x.row,1,1,20).setValues([x.next]);});
  periodChanges.forEach(function(x){periodSheet.getRange(x.row,1,1,26).setValues([x.next]);});
  function appendRows_(sheet,last,rows,width){
    if(!rows.length)return 0;
    var start=Math.max(3,last+1);
    if(sheet.getMaxRows()<start+rows.length-1)sheet.insertRowsAfter(sheet.getMaxRows(),start+rows.length-1-sheet.getMaxRows());
    if(last>=3){sheet.getRange(last,1,1,width).copyTo(sheet.getRange(start,1,rows.length,width),SpreadsheetApp.CopyPasteType.PASTE_FORMAT,false);}
    sheet.getRange(start,1,rows.length,width).setValues(rows);
    return rows.length;
  }
  var dailyAdded=appendRows_(dailySheet,oldDaily.last,dailyAdds,20);
  var periodsAdded=appendRows_(periodSheet,oldPeriods.last,periodAdds,26);
  helperWrites.forEach(function(x){
    if(x.axisChanged)x.sh.getRange(2,x.startCol,1,x.headers.length).setValues([x.headers]);
    if(x.rowsChanged){
      x.newRows.forEach(function(row,i){x.sh.getRange(x.spec.firstMetricRow+i,x.startCol,1,row.length).setValues([row]);});
    }
    if(['day','week','month'].indexOf(x.spec.kind)>=0){
      [13,16,17].forEach(function(metricRow){x.sh.getRange(metricRow,x.startCol,1,x.headers.length).setNumberFormat('0.00%');});
    }
    if(x.note!==undefined)x.sh.getRange(x.spec.kind==='note'||x.spec.kind==='rnpnote'?'A2':'A1').setValue(x.note);
  });
  dailySheet.getRange('A1').setValue(dailySheetTitle);
  periodSheet.getRange('A1').setValue(periodSheetTitle);
  var chartRangeExpected=[],chartRangesUpdated=0;
  if(chartSheet){
    chartSheet.getCharts().forEach(function(chart,index){
      var chartId=chart.getChartId(),builder=chart.modify(),checks=[],changed=false;
      chart.getRanges().forEach(function(range){
        var target=helperWrites.filter(function(x){return x.spec.name===range.getSheet().getName()&&x.spec.kind!=='note'&&x.newLastCol>range.getLastColumn();})[0];
        if(!target)return;
        var extended=target.sh.getRange(range.getRow(),range.getColumn(),range.getNumRows(),target.newLastCol-range.getColumn()+1);
        builder.removeRange(range).addRange(extended);checks.push({sheet:target.spec.name,start:range.getColumn(),end:target.newLastCol});changed=true;
      });
      if(changed){chartSheet.updateChart(builder.build());chartRangesUpdated+=checks.length;chartRangeExpected.push({id:chartId,index:index,checks:checks});}
    });
  }
  SpreadsheetApp.flush();

  var dailyCheck=dailySheet.getLastRow()>=3?dailySheet.getRange(3,20,dailySheet.getLastRow()-2,1).getValues().map(function(r){return String(r[0]||'');}):[];
  var periodCheck=periodSheet.getLastRow()>=3?periodSheet.getRange(3,26,periodSheet.getLastRow()-2,1).getValues().map(function(r){return String(r[0]||'');}):[];
  var dailyOk=dailyKeys.every(function(k){return dailyCheck.indexOf(k)>=0;});
  var periodOk=periodKeys.every(function(k){return periodCheck.indexOf(k)>=0;});
  var percentFormatsOk=helperWrites.filter(function(x){return ['day','week','month'].indexOf(x.spec.kind)>=0;}).every(function(x){
    return [13,16,17].every(function(metricRow){
      var formats=x.sh.getRange(metricRow,x.startCol,1,x.headers.length).getNumberFormats()[0];
      return formats.length===x.headers.length&&formats.every(function(pattern){return pattern==='0.00%';});
    });
  });
  var aggregatesOk=helperWrites.every(function(x){
    if(!x.rowsChanged)return true;
    for(var i=0;i<x.newRows.length;i++){
      var rb=x.sh.getRange(x.spec.firstMetricRow+i,x.startCol,1,x.newRows[i].length).getValues()[0];
      if(JSON.stringify(rb)!==JSON.stringify(x.newRows[i]))return false;
    }
    return true;
  });
  var axesOk=helperWrites.every(function(x){
    if(!x.axisChanged)return true;
    var rb=x.sh.getRange(2,x.startCol,1,x.headers.length).getDisplayValues()[0];
    return rb.length===x.shown.length&&rb.every(function(v,i){return String(v||'')===String(x.shown[i]||'');});
  });
  var rnpNoteReadback=helperWrites.filter(function(x){return x.spec.kind==='rnpnote';})
    .every(function(x){return String(x.sh.getRange('A2').getValue()||'')===String(x.note||'');});
  var chartsAfter=chartSheet?chartSheet.getCharts():[];
  var chartRangesOk=chartRangeExpected.every(function(expected){
    var chart=chartsAfter.filter(function(c){return c.getChartId()===expected.id;})[0];
    if(!chart)return false;
    var ranges=chart.getRanges();
    return expected.checks.every(function(check){return ranges.some(function(r){return r.getSheet().getName()===check.sheet&&r.getColumn()===check.start&&r.getLastColumn()>=check.end;});});
  });
  if(!dailyOk||!periodOk||!aggregatesOk||!percentFormatsOk||!axesOk||!rnpNoteReadback||!chartRangesOk)throw new Error('OZON_PERF_READBACK_FAILED:'+cfg.name+':'+dailyOk+':'+periodOk+':'+aggregatesOk+':'+percentFormatsOk+':'+axesOk+':'+rnpNoteReadback+':'+chartRangesOk);
  var charts=chartsAfter.length;
  if(charts<1)throw new Error('OZON_PERF_CHARTS_MISSING:'+cfg.name);
  return {ok:true,action:'publish_ozon_performance_daily',store:cfg.name,coverage_from:coverageFrom,coverage_to:coverageTo,
    source_daily_rows:inputDaily.length,daily_added:dailyAdded,daily_changed:dailyChanges.length,daily_archived:dailyChanges.length,
    source_period_rows:inputPeriods.length,period_added:periodsAdded,period_changed:periodChanges.length,period_archived:periodChanges.length,
    archived_rows:archiveRows.length,archive_sheet:archiveTab.getName(),readback:true,daily_keys_readback:dailyKeys.length,
    period_keys_readback:periodKeys.length,helper_readback:aggregatesOk,percent_formats_readback:percentFormatsOk,axes_readback:axesOk,rnp_note_readback:rnpNoteReadback,chart_ranges_updated:chartRangesUpdated,chart_ranges_readback:chartRangesOk,charts:charts,
    daily_sha256:sellmonitorGithubOzonPerfDigest_(dailyKeys.map(function(k){return dailyMap[k];})),
    period_sha256:sellmonitorGithubOzonPerfDigest_(periodKeys.map(function(k){return periodMap[k];}))};
}

const SMC_OZON_SUMMARY = Object.freeze({
  sourceId: '1VQwf-QPeSjexrEculDjWt_hpuCKu7PLzLZhMFjP2VZM',
  sourceSheet: 'Ozon Заказы',
  timezone: 'Europe/Moscow',
  stores: {
    '1': {key:'dom', name:'ДОМ', id:'1g57et2zqlVfbs0_BoRobb5G-4Z2MTXZd028V7u4Kd-Q'},
    '2': {key:'hozyayka', name:'Хозяюшка', id:'1Rl-IVihrZ56wKwDsf76wspZ53a8ntN3hCVN1gd4Tguo'}
  }
});

function sellmonitorGithubOzonDateKey_(value) {
  var d = value instanceof Date ? value : new Date(String(value || ''));
  if (!isFinite(d.getTime())) return '';
  return Utilities.formatDate(d, SMC_OZON_SUMMARY.timezone, 'yyyy-MM-dd');
}

function sellmonitorGithubOzonShiftDay_(key, offset) {
  var p = String(key).split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1]-1, p[2]+offset));
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}

function sellmonitorGithubOzonWeekStart_(key) {
  var p = String(key).split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1]-1, p[2]));
  return sellmonitorGithubOzonShiftDay_(key, -((d.getUTCDay()+6)%7));
}

function sellmonitorGithubOzonMonthEnd_(key) {
  var p = String(key).split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1], 0)), 'UTC', 'yyyy-MM-dd');
}

function sellmonitorGithubOzonHash_(rows) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows), Utilities.Charset.UTF_8);
  return bytes.map(function(b) { var n = (b + 256) % 256; return ('0' + n.toString(16)).slice(-2); }).join('');
}

function sellmonitorGithubOzonColumnLabel_(column) {
  var n=Number(column),label='';
  if(!isFinite(n)||n<1)return 'A';
  n=Math.floor(n);
  while(n>0){var r=(n-1)%26;label=String.fromCharCode(65+r)+label;n=Math.floor((n-1)/26);}
  return label;
}

function sellmonitorGithubOzonWorkbookGridCells_(spreadsheet) {
  return spreadsheet.getSheets().reduce(function(total,sheet){
    return total+Number(sheet.getMaxRows())*Number(sheet.getMaxColumns());
  },0);
}

function sellmonitorGithubOzonCompactEmptyTrailingColumns_(spreadsheet, sheetName, keepColumns, audit, threshold) {
  threshold = Number(threshold || 19500000);
  keepColumns = Math.max(1, Math.floor(Number(keepColumns || 12)));
  var cellsBefore = sellmonitorGithubOzonWorkbookGridCells_(spreadsheet);
  var sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) throw new Error('OZON_GRID_COMPACT_SHEET_MISSING:' + String(sheetName));
  var oldColumns = Number(sheet.getMaxColumns()), rowCount = Number(sheet.getMaxRows());
  var detail = {
    spreadsheet_id: spreadsheet.getId(), sheet: sheetName, stage: 'compact_empty_trailing_columns',
    keep_columns: keepColumns, old_grid_rows: rowCount, old_grid_columns: oldColumns,
    cells_before: cellsBefore, threshold: threshold, scanned_cells: 0,
    removed_columns: 0, readback: false
  };
  if (cellsBefore < threshold || oldColumns <= keepColumns) {
    detail.skipped = true;
    detail.reason = cellsBefore < threshold ? 'below_compaction_threshold' : 'no_trailing_columns';
    detail.cells_after = cellsBefore;
    if (audit) audit.push(detail);
    console.log('OZON_GRID_COMPACTION=' + JSON.stringify(detail));
    return detail;
  }
  if (sheet.getLastColumn() > keepColumns) {
    throw new Error('OZON_GRID_COMPACT_LAST_COLUMN_IN_USE:' + sheetName + ':' + sheet.getLastColumn());
  }
  var removedWidth = oldColumns - keepColumns, chunkSize = 250, blankCells = 0;
  for (var startRow = 1; startRow <= rowCount; startRow += chunkSize) {
    var count = Math.min(chunkSize, rowCount - startRow + 1);
    var range = sheet.getRange(startRow, keepColumns + 1, count, removedWidth);
    var values = range.getValues(), formulas = range.getFormulas(), notes = range.getNotes();
    detail.scanned_cells += count * removedWidth;
    for (var r = 0; r < count; r++) {
      for (var c = 0; c < removedWidth; c++) {
        var value = values[r][c], formula = formulas[r][c], note = notes[r][c];
        if ((value !== '' && value !== null) || String(formula || '') !== '' || String(note || '') !== '') {
          throw new Error('OZON_GRID_COMPACT_NONEMPTY_TRAILING_CELL:' + sheetName + ':' +
            sellmonitorGithubOzonColumnLabel_(keepColumns + c + 1) + (startRow + r));
        }
        blankCells++;
      }
    }
  }
  var targetSheetId = sheet.getSheetId();
  var referencePattern = /(?:'01_Дни_артикулы'|01_Дни_артикулы)!\$?([A-Z]{1,3})(?:\$?\d+)?(?::\$?([A-Z]{1,3})(?:\$?\d+)?)?/g;
  function colNumber_(label) {
    var out = 0, text = String(label || '').toUpperCase();
    for (var i = 0; i < text.length; i++) out = out * 26 + text.charCodeAt(i) - 64;
    return out;
  }
  var formulaReferences = 0;
  spreadsheet.getSheets().forEach(function(other) {
    var name = String(other.getName() || '');
    if (other.getSheetId() === targetSheetId || /архив/i.test(name)) return;
    var lastRow = other.getLastRow(), lastColumn = other.getLastColumn();
    if (lastRow < 1 || lastColumn < 1) return;
    for (var r0 = 1; r0 <= lastRow; r0 += chunkSize) {
      var n = Math.min(chunkSize, lastRow - r0 + 1);
      var formulas = other.getRange(r0, 1, n, lastColumn).getFormulas();
      for (var rr = 0; rr < formulas.length; rr++) {
        for (var cc = 0; cc < formulas[rr].length; cc++) {
          var formula = String(formulas[rr][cc] || '');
          if (!formula || formula.indexOf('01_Дни_артикулы') < 0) continue;
          var matchCount = 0, match;
          referencePattern.lastIndex = 0;
          while ((match = referencePattern.exec(formula)) !== null) {
            matchCount++;
            if (colNumber_(match[1]) > keepColumns || (match[2] && colNumber_(match[2]) > keepColumns)) {
              throw new Error('OZON_GRID_COMPACT_FORMULA_REFERENCE:' + name + ':' +
                sellmonitorGithubOzonColumnLabel_(cc + 1) + (r0 + rr));
            }
          }
          if (!matchCount && /01_Дни_артикулы.*!/.test(formula)) {
            throw new Error('OZON_GRID_COMPACT_FORMULA_REFERENCE_UNPARSED:' + name + ':' +
              sellmonitorGithubOzonColumnLabel_(cc + 1) + (r0 + rr));
          }
          formulaReferences += matchCount;
        }
      }
    }
  });
  var chartReferences = 0;
  spreadsheet.getSheets().forEach(function(chartSheet) {
    chartSheet.getCharts().forEach(function(chart) {
      chart.getRanges().forEach(function(range) {
        if (range.getSheet().getSheetId() !== targetSheetId) return;
        chartReferences++;
        if (range.getLastColumn() > keepColumns) {
          throw new Error('OZON_GRID_COMPACT_CHART_REFERENCE:' + chartSheet.getName() + ':' +
            chart.getChartId() + ':' + range.getA1Notation());
        }
      });
    });
  });
  var namedRangeReferences = 0;
  spreadsheet.getNamedRanges().forEach(function(namedRange) {
    var range = namedRange.getRange();
    if (range.getSheet().getSheetId() !== targetSheetId) return;
    namedRangeReferences++;
    if (range.getLastColumn() > keepColumns) {
      throw new Error('OZON_GRID_COMPACT_NAMED_RANGE_REFERENCE:' + namedRange.getName() + ':' +
        range.getA1Notation());
    }
  });
  var filter = sheet.getFilter();
  if (filter) {
    var filterRange = filter.getRange();
    if (filterRange.getColumn() > keepColumns) {
      throw new Error('OZON_GRID_COMPACT_FILTER_REFERENCE:' + filterRange.getA1Notation());
    }
    for (var filterColumn = keepColumns + 1; filterColumn <= filterRange.getLastColumn(); filterColumn++) {
      if (filter.getColumnFilterCriteria(filterColumn)) {
        throw new Error('OZON_GRID_COMPACT_FILTER_CRITERIA:' + sheetName + ':' + filterColumn);
      }
    }
  }
  var retainedRange = sheet.getRange(1, 1, rowCount, keepColumns);
  var retainedBefore = sellmonitorGithubOzonHash_({
    values: retainedRange.getValues(), formulas: retainedRange.getFormulas(), notes: retainedRange.getNotes()
  });
  sheet.deleteColumns(keepColumns + 1, removedWidth);
  SpreadsheetApp.flush();
  var afterColumns = Number(sheet.getMaxColumns()), cellsAfter = sellmonitorGithubOzonWorkbookGridCells_(spreadsheet);
  var retainedAfterRange = sheet.getRange(1, 1, rowCount, keepColumns);
  var retainedAfter = sellmonitorGithubOzonHash_({
    values: retainedAfterRange.getValues(), formulas: retainedAfterRange.getFormulas(), notes: retainedAfterRange.getNotes()
  });
  detail.scanned_blank_cells = blankCells;
  detail.formula_references_checked = formulaReferences;
  detail.chart_references_checked = chartReferences;
  detail.named_range_references_checked = namedRangeReferences;
  detail.new_grid_rows = Number(sheet.getMaxRows());
  detail.new_grid_columns = afterColumns;
  detail.removed_columns = oldColumns - afterColumns;
  detail.cells_after = cellsAfter;
  detail.cells_saved = cellsBefore - cellsAfter;
  detail.retained_range = 'A1:' + sellmonitorGithubOzonColumnLabel_(keepColumns) + rowCount;
  detail.retained_sha256_before = retainedBefore;
  detail.retained_sha256_after = retainedAfter;
  detail.readback = afterColumns === keepColumns && retainedBefore === retainedAfter &&
    cellsAfter === cellsBefore - rowCount * removedWidth && cellsAfter <= 20000000;
  if (audit) audit.push(detail);
  console.log('OZON_GRID_COMPACTION=' + JSON.stringify(detail));
  if (!detail.readback) throw new Error('OZON_GRID_COMPACT_READBACK_FAILED:' + sheetName);
  return detail;
}

function sellmonitorGithubOzonEnsureRows_(sheet, lastRow, context, audit) {
  /* OZON_GRID_PREFLIGHT_V1 */
  context=context||{};
  var wanted=Math.ceil(Number(lastRow)),oldRows=Number(sheet.getMaxRows()),columns=Number(sheet.getMaxColumns());
  if(!isFinite(wanted)||wanted<1)throw new Error('OZON_GRID_TARGET_INVALID:'+sheet.getName()+':'+String(lastRow));
  var spreadsheet=sheet.getParent(),cellsBefore=sellmonitorGithubOzonWorkbookGridCells_(spreadsheet);
  var addedRows=Math.max(0,wanted-oldRows),cellsAfter=cellsBefore+addedRows*columns;
  var range=String(context.target_range||sheet.getName()+'!A'+Math.min(oldRows+1,wanted)+':'+sellmonitorGithubOzonColumnLabel_(columns)+wanted);
  var detail={
    spreadsheet_id:spreadsheet.getId(),sheet:sheet.getName(),stage:String(context.stage||'ensure_rows'),
    target_range:range,old_grid_rows:oldRows,old_grid_columns:columns,
    new_grid_rows:Math.max(oldRows,wanted),new_grid_columns:columns,inserted_rows:addedRows,
    cells_before:cellsBefore,cells_after:cellsAfter,cell_limit:20000000,
    within_existing_grid:oldRows>=wanted
  };
  if(audit)audit.push(detail);
  console.log('OZON_GRID_PREFLIGHT='+JSON.stringify(detail));
  if(cellsAfter>20000000)throw new Error('OZON_GRID_LIMIT_PREFLIGHT:'+JSON.stringify(detail));
  if(oldRows>=wanted)return detail;
  sheet.insertRowsAfter(oldRows,addedRows);
  detail.new_grid_rows=Number(sheet.getMaxRows());
  detail.cells_after=sellmonitorGithubOzonWorkbookGridCells_(spreadsheet);
  console.log('OZON_GRID_EXPANDED='+JSON.stringify(detail));
  if(detail.cells_after>20000000)throw new Error('OZON_GRID_LIMIT_POSTCHECK:'+JSON.stringify(detail));
  return detail;
}

function sellmonitorGithubOzonArchive_(archive, target, rangeA1, oldRows, sourceUpdated, archiveId, gridAudit, sourceRowOffsets) {
  if(!oldRows||!oldRows.length)return 0;
  if(sourceRowOffsets){
    if(!Array.isArray(sourceRowOffsets)||sourceRowOffsets.length!==oldRows.length)throw new Error('OZON_ARCHIVE_SOURCE_OFFSETS_SHAPE:'+target+':'+rangeA1);
    var priorOffset=0;
    sourceRowOffsets.forEach(function(offset){if(typeof offset!=='number'||Math.floor(offset)!==offset||offset<1||offset<=priorOffset)throw new Error('OZON_ARCHIVE_SOURCE_OFFSETS_INVALID:'+target+':'+rangeA1);priorOffset=offset;});
  }
  var operationKey='OZON_ARCHIVE_V2_'+sellmonitorGithubOzonHash_({target:String(target),range:String(rangeA1),rows:oldRows});
  if(sourceRowOffsets)operationKey='OZON_ARCHIVE_V2_'+sellmonitorGithubOzonHash_({target:String(target),range:String(rangeA1),rows:oldRows,source_row_offsets:sourceRowOffsets});
  var props=PropertiesService.getScriptProperties();
  var propertyKey='SM_OZON_ARCHIVE_STATE_V2_'+archive.getParent().getId();
  var stateMap={};
  try{stateMap=JSON.parse(props.getProperty(propertyKey)||'{}')||{};}catch(stateErr){throw new Error('OZON_ARCHIVE_STATE_INVALID:'+String(stateErr&&stateErr.message||stateErr));}
  function saveState(){
    var keys=Object.keys(stateMap);
    if(keys.length>520){
      var pending=keys.filter(function(k){return stateMap[k]&&stateMap[k].state==='PENDING';});
      var verified=keys.filter(function(k){return stateMap[k]&&stateMap[k].state==='VERIFIED';})
        .sort(function(a,b){return String(stateMap[a].updated_at||'').localeCompare(String(stateMap[b].updated_at||''));});
      var compact={};
      pending.concat(verified.slice(-500)).forEach(function(k){compact[k]=stateMap[k];});
      stateMap=compact;
    }
    props.setProperty(propertyKey,JSON.stringify(stateMap));
  }
  function makeChunks_(rows){
    var offsets=sourceRowOffsets||null;
    var chunks=[],cursor=0;
    function add_(part,startRow,partOffsets){
      var estimateObject={version:2,chunk_index:999999,total_chunks:999999,row_start:startRow,row_count:part.length,sha256:'0'.repeat(64),rows:part};
      if(partOffsets)estimateObject.source_row_offsets=partOffsets;
      var estimate=JSON.stringify(estimateObject);
      if(estimate.length>38000&&part.length>1){
        var split=Math.ceil(part.length/2);
        add_(part.slice(0,split),partOffsets?partOffsets[0]:startRow,partOffsets?partOffsets.slice(0,split):null);
        add_(part.slice(split),partOffsets?partOffsets[split]:startRow+split,partOffsets?partOffsets.slice(split):null);
        return;
      }
      if(estimate.length>38000)throw new Error('OZON_ARCHIVE_CELL_PAYLOAD_TOO_LARGE:'+target+':'+rangeA1+':row='+startRow+':chars='+estimate.length);
      chunks.push({rows:part,row_start:startRow,source_row_offsets:partOffsets||null});
    }
    for(cursor=0;cursor<rows.length;cursor+=100){
      var end=Math.min(rows.length,cursor+100),part=rows.slice(cursor,end),partOffsets=offsets?offsets.slice(cursor,end):null;
      add_(part,partOffsets?partOffsets[0]:cursor+1,partOffsets);
    }
    return chunks;
  }
  var chunks=makeChunks_(oldRows);
  function encodeChunk_(chunk,index){
    var saved={version:2,chunk_index:index+1,total_chunks:chunks.length,row_start:chunk.row_start,
      row_count:chunk.rows.length,sha256:sellmonitorGithubOzonHash_(chunk.rows),rows:chunk.rows};
    if(chunk.source_row_offsets)saved.source_row_offsets=chunk.source_row_offsets;
    return JSON.stringify(saved);
  }
  function chunkSignature_(chunk){
    return sellmonitorGithubOzonHash_({
      target:String(target),range:String(rangeA1),row_start:Number(chunk.row_start),
      row_count:chunk.rows.length,sha256:sellmonitorGithubOzonHash_(chunk.rows),
      source_row_offsets:chunk.source_row_offsets||null
    });
  }
  function archiveRowInfo_(row){
    if(!row||String(row[0]).indexOf('OZON_ARCHIVE_V2_')!==0
       ||String(row[2])!==String(target)||String(row[3])!==String(rangeA1))return null;
    try{
      var saved=JSON.parse(String(row[6]||''));
      if(saved.version!==2||!Array.isArray(saved.rows)
         ||Number(saved.row_start)!==Number(row[4])
         ||Number(saved.row_count)!==saved.rows.length
         ||String(saved.sha256)!==sellmonitorGithubOzonHash_(saved.rows))return null;
      var offsets=Object.prototype.hasOwnProperty.call(saved,'source_row_offsets')?saved.source_row_offsets:null;
      var signature=sellmonitorGithubOzonHash_({
        target:String(row[2]),range:String(row[3]),row_start:Number(row[4]),
        row_count:Number(saved.row_count),sha256:String(saved.sha256),source_row_offsets:offsets
      });
      return {signature:signature,target:String(row[2]),range:String(row[3]),saved:saved};
    }catch(parseErr){return null;}
  }
  function rowMatches_(row,chunk,index){
    if(!row||String(row[2])!==String(target)||String(row[3])!==String(rangeA1)
       ||Number(row[4])!==Number(chunk.row_start))return false;
    var info=archiveRowInfo_(row);
    return Boolean(info&&info.signature===chunkSignature_(chunk)
      &&Number(info.saved.row_count)===chunk.rows.length
      &&JSON.stringify(info.saved.rows)===JSON.stringify(chunk.rows)
      &&JSON.stringify(info.saved.source_row_offsets||null)===JSON.stringify(chunk.source_row_offsets||null));
  }
  function allRowsMatch(check){
    return check.length===chunks.length&&check.every(function(row,index){return rowMatches_(row,chunks[index],index);});
  }
  var entry=stateMap[operationKey],start,chunkRows=[],rowCache={};
  function blankArchiveRow_(row){
    return !row||row.every(function(value){return value===''||value===null||value===undefined;});
  }
  function readRowsAt_(rowNumbers){
    var wanted=[],seen={},result={};
    (rowNumbers||[]).forEach(function(value){
      var row=Number(value);
      if(isFinite(row)&&row>=2&&Math.floor(row)===row&&row<=archive.getMaxRows()&&!seen[row]){
        seen[row]=true;wanted.push(row);
      }
    });
    wanted.sort(function(a,b){return a-b;});
    for(var i=0;i<wanted.length;){
      var first=wanted[i],last=first,j=i+1;
      while(j<wanted.length&&wanted[j]===last+1){last=wanted[j];j++;}
      archive.getRange(first,1,last-first+1,7).getValues().forEach(function(row,offset){
        result[String(first+offset)]=row;
      });
      i=j;
    }
    return result;
  }
  function entryChunkRows_(savedEntry){
    if(!savedEntry)return [];
    if(Array.isArray(savedEntry.chunk_rows))return savedEntry.chunk_rows.map(function(value){return Number(value);});
    var legacyStart=Number(savedEntry.start),legacyCount=Number(savedEntry.chunks);
    if(!isFinite(legacyStart)||legacyStart<2||!isFinite(legacyCount)||legacyCount<1||legacyCount>20000)return [];
    var legacyRows=[];
    for(var legacyIndex=0;legacyIndex<legacyCount;legacyIndex++)legacyRows.push(legacyStart+legacyIndex);
    return legacyRows;
  }
  function nextAvailableArchiveRow_(){
    var maxRow=Math.max(1,archive.getLastRow());
    Object.keys(stateMap).forEach(function(key){
      var savedEntry=stateMap[key];
      if(!savedEntry||savedEntry.state!=='PENDING')return;
      entryChunkRows_(savedEntry).forEach(function(row){
        if(isFinite(row)&&row>=2&&Math.floor(row)===row)maxRow=Math.max(maxRow,row);
      });
    });
    return Math.max(2,maxRow+1);
  }
  var allStateEntryRecords=[];
  Object.keys(stateMap).forEach(function(key){
    var savedEntry=stateMap[key],refs=entryChunkRows_(savedEntry);
    if(refs.length)allStateEntryRecords.push({key:key,entry:savedEntry,refs:refs});
  });
  allStateEntryRecords.sort(function(a,b){
    return String(b.entry.updated_at||'').localeCompare(String(a.entry.updated_at||''));
  });
  var selectedStateKeys={};
  allStateEntryRecords.slice(0,180).forEach(function(rec){selectedStateKeys[rec.key]=true;});
  allStateEntryRecords.forEach(function(rec){
    if(rec.key===operationKey||rec.entry.state==='PENDING'
       ||(String(rec.entry.target||'')===String(target)&&String(rec.entry.range||'')===String(rangeA1)))
      selectedStateKeys[rec.key]=true;
  });
  var stateEntryRecords=allStateEntryRecords.filter(function(rec){return Boolean(selectedStateKeys[rec.key]);});
  var firstStateRows=readRowsAt_(stateEntryRecords.map(function(rec){return rec.refs[0];}));
  var candidateStateEntries=stateEntryRecords.filter(function(rec){
    if(rec.key===operationKey)return true;
    if(String(rec.entry.target||'')===String(target)&&String(rec.entry.range||'')===String(rangeA1))return true;
    if(rec.entry.state==='PENDING')return true;
    var first=firstStateRows[String(rec.refs[0])];
    return Boolean(first&&String(first[2])===String(target)&&String(first[3])===String(rangeA1));
  });
  var candidateRefNumbers=[];
  candidateStateEntries.forEach(function(rec){rec.refs.forEach(function(row){candidateRefNumbers.push(row);});});
  var candidateRowCache=readRowsAt_(candidateRefNumbers),reusableRowsBySignature={};
  candidateStateEntries.forEach(function(rec){
    rec.refs.forEach(function(rowNumber){
      var row=candidateRowCache[String(rowNumber)],info=archiveRowInfo_(row);
      if(!info)return;
      var list=reusableRowsBySignature[info.signature]||[];
      if(!list.some(function(item){return item.row===Number(rowNumber);}))
        list.push({row:Number(rowNumber),values:row,info:info});
      reusableRowsBySignature[info.signature]=list;
    });
  });
  Object.keys(reusableRowsBySignature).forEach(function(signature){
    reusableRowsBySignature[signature].sort(function(a,b){return a.row-b.row;});
  });
  function reusableRowForChunk_(chunk){
    var list=reusableRowsBySignature[chunkSignature_(chunk)]||[];
    for(var candidateIndex=0;candidateIndex<list.length;candidateIndex++){
      if(rowMatches_(list[candidateIndex].values,chunk,0))return list[candidateIndex].row;
    }
    return null;
  }
  function deduplicateKnownArchiveRows_(){
    var records=candidateStateEntries.slice();
    var liveEntry=stateMap[operationKey]||entry;
    var liveRefs=chunkRows.slice();
    records.push({key:operationKey,entry:liveEntry,refs:liveRefs});
    var allRefs=[],seenRefs={};
    records.forEach(function(rec){(rec.refs||[]).forEach(function(row){
      row=Number(row);
      if(isFinite(row)&&row>=2&&Math.floor(row)===row&&!seenRefs[row]){seenRefs[row]=true;allRefs.push(row);}
    });});
    var valuesByRow=readRowsAt_(allRefs),groups={};
    allRefs.forEach(function(rowNumber){
      var row=valuesByRow[String(rowNumber)],info=archiveRowInfo_(row);
      if(!info)return;
      var group=groups[info.signature]||[];
      var exact=JSON.stringify({rows:info.saved.rows,source_row_offsets:info.saved.source_row_offsets||null});
      var existing=group.find(function(item){return item.exact===exact;});
      if(!existing)group.push({exact:exact,rows:[Number(rowNumber)],info:info});
      else if(existing.rows.indexOf(Number(rowNumber))<0)existing.rows.push(Number(rowNumber));
      groups[info.signature]=group;
    });
    var rowToCanonical={},duplicateRows=[];
    Object.keys(groups).forEach(function(signature){
      groups[signature].forEach(function(group){
        group.rows.sort(function(a,b){return a-b;});
        var canonical=group.rows[0];
        group.rows.slice(1).forEach(function(duplicate){
          rowToCanonical[String(duplicate)]=canonical;
          duplicateRows.push(duplicate);
        });
      });
    });
    if(!duplicateRows.length){
      console.log('OZON_ARCHIVE_CROSS_OPERATION_DEDUP='+JSON.stringify({
        target:String(target),range:String(rangeA1),candidate_rows:allRefs.length,
        duplicate_rows_cleared:0,readback:true
      }));
      return 0;
    }
    Object.keys(stateMap).forEach(function(key){
      var savedEntry=stateMap[key],refs=entryChunkRows_(savedEntry);
      if(!refs.length)return;
      var changed=false;
      var remapped=refs.map(function(row){
        var canonical=rowToCanonical[String(row)];
        if(canonical!=null){changed=true;return canonical;}
        return row;
      });
      if(changed){
        savedEntry.chunk_rows=remapped;
        if(remapped.length)savedEntry.start=remapped[0];
      }
    });
    chunkRows=chunkRows.map(function(row){
      var canonical=rowToCanonical[String(row)];
      return canonical==null?row:canonical;
    });
    liveEntry=stateMap[operationKey]||liveEntry;
    if(liveEntry){
      liveEntry.chunk_rows=chunkRows.slice();
      liveEntry.target=String(target);liveEntry.range=String(rangeA1);
      liveEntry.start=chunkRows.length?chunkRows[0]:start;
    }
    saveState();
    var duplicateSet={};
    duplicateRows.forEach(function(row){duplicateSet[String(row)]=true;});
    Object.keys(stateMap).forEach(function(key){
      entryChunkRows_(stateMap[key]).forEach(function(row){
        if(duplicateSet[String(row)])throw new Error('OZON_ARCHIVE_DEDUP_STATE_REFERENCE_REMAINS:'+target+':'+rangeA1+':row='+row);
      });
    });
    var canonicalRefs=duplicateRows.map(function(row){return rowToCanonical[String(row)];}).concat(chunkRows);
    var canonicalCache=readRowsAt_(canonicalRefs),canonicalOk=chunks.every(function(chunk,index){
      return rowMatches_(canonicalCache[String(chunkRows[index])],chunk,index);
    });
    if(!canonicalOk)throw new Error('OZON_ARCHIVE_DEDUP_CANONICAL_READBACK_FAILED:'+target+':'+rangeA1);
    duplicateRows.sort(function(a,b){return a-b;});
    for(var clearStart=0;clearStart<duplicateRows.length;){
      var clearEnd=clearStart+1;
      while(clearEnd<duplicateRows.length&&duplicateRows[clearEnd]===duplicateRows[clearEnd-1]+1)clearEnd++;
      var firstRow=duplicateRows[clearStart],lastRow=duplicateRows[clearEnd-1];
      var expectedRows=archive.getRange(firstRow,1,lastRow-firstRow+1,7).getValues();
      var expectedOk=expectedRows.every(function(row,offset){
        var sourceInfo=archiveRowInfo_(row);
        var canonical=canonicalCache[String(rowToCanonical[String(firstRow+offset)])];
        var canonicalInfo=archiveRowInfo_(canonical);
        return Boolean(sourceInfo&&canonicalInfo&&sourceInfo.signature===canonicalInfo.signature
          &&JSON.stringify(sourceInfo.saved.rows)===JSON.stringify(canonicalInfo.saved.rows)
          &&JSON.stringify(sourceInfo.saved.source_row_offsets||null)===JSON.stringify(canonicalInfo.saved.source_row_offsets||null));
      });
      if(!expectedOk)throw new Error('OZON_ARCHIVE_DEDUP_SOURCE_CHANGED:'+target+':'+rangeA1+':rows='+firstRow+'-'+lastRow);
      archive.getRange(firstRow,1,lastRow-firstRow+1,7).clearContent();
      SpreadsheetApp.flush();
      var cleared=archive.getRange(firstRow,1,lastRow-firstRow+1,7).getValues().every(blankArchiveRow_);
      if(!cleared)throw new Error('OZON_ARCHIVE_DEDUP_CLEAR_READBACK_FAILED:'+target+':'+rangeA1+':rows='+firstRow+'-'+lastRow);
      clearStart=clearEnd;
    }
    console.log('OZON_ARCHIVE_CROSS_OPERATION_DEDUP='+JSON.stringify({
      target:String(target),range:String(rangeA1),candidate_rows:allRefs.length,
      duplicate_rows_cleared:duplicateRows.length,readback:true
    }));
    return duplicateRows.length;
  }
  if(entry){
    if(Number(entry.rows)!==oldRows.length||Number(entry.chunks)!==chunks.length)
      throw new Error('OZON_ARCHIVE_KEY_SHAPE_MISMATCH:'+target+':'+rangeA1);
    start=Number(entry.start);
    if(!isFinite(start)||start<2)throw new Error('OZON_ARCHIVE_KEY_START_INVALID:'+target+':'+rangeA1);
    if(Array.isArray(entry.chunk_rows)){
      if(entry.chunk_rows.length!==chunks.length)throw new Error('OZON_ARCHIVE_KEY_ROWS_SHAPE_MISMATCH:'+target+':'+rangeA1);
      chunkRows=entry.chunk_rows.map(function(value){
        var row=Number(value);
        if(!isFinite(row)||row<2||Math.floor(row)!==row)throw new Error('OZON_ARCHIVE_KEY_ROW_INVALID:'+target+':'+rangeA1);
        return row;
      });
      var uniqueOriginalRows={};
      chunkRows.forEach(function(row){if(uniqueOriginalRows[row])throw new Error('OZON_ARCHIVE_KEY_ROW_DUPLICATE:'+target+':'+rangeA1+':row='+row);uniqueOriginalRows[row]=true;});
    }else{
      for(var legacyIndex=0;legacyIndex<chunks.length;legacyIndex++)chunkRows[legacyIndex]=start+legacyIndex;
    }
  }else{
    start=nextAvailableArchiveRow_();
    for(var newIndex=0;newIndex<chunks.length;newIndex++)chunkRows[newIndex]=null;
  }
  var originalRowsCache=readRowsAt_(chunkRows),remappedChunks=0,staleReservationRows=[];
  chunks.forEach(function(chunk,index){
    var originalRow=chunkRows[index],reusableRow=reusableRowForChunk_(chunk);
    if(reusableRow!=null){
      if(Number(originalRow)!==reusableRow)remappedChunks++;
      chunkRows[index]=reusableRow;
      return;
    }
    if(originalRow==null||originalRow===undefined)return;
    var original=originalRowsCache[String(originalRow)];
    if(rowMatches_(original,chunk,index)||blankArchiveRow_(original))return;
    staleReservationRows.push(Number(originalRow));
    chunkRows[index]=null;
  });
  var uniqueAssignedRows={};
  chunkRows.forEach(function(row){
    if(row==null||row===undefined)return;
    if(uniqueAssignedRows[row])throw new Error('OZON_ARCHIVE_KEY_ROW_DUPLICATE:'+target+':'+rangeA1+':row='+row);
    uniqueAssignedRows[row]=true;
  });
  rowCache=readRowsAt_(chunkRows);
  var appendRow=nextAvailableArchiveRow_(),appendedChunks=0;
  for(var assignIndex=0;assignIndex<chunks.length;assignIndex++){
    if(chunkRows[assignIndex]===null||chunkRows[assignIndex]===undefined){
      chunkRows[assignIndex]=appendRow++;
      appendedChunks++;
    }
  }
  rowCache=readRowsAt_(chunkRows);
  var matchedChunks=chunks.filter(function(chunk,index){
    return rowMatches_(rowCache[String(chunkRows[index])],chunk,index);
  }).length;
  var assignedRows={},maxArchiveRow=0,minArchiveRow=Infinity;
  chunkRows.forEach(function(row){
    if(assignedRows[row])throw new Error('OZON_ARCHIVE_KEY_ROW_DUPLICATE:'+target+':'+rangeA1+':row='+row);
    assignedRows[row]=true;maxArchiveRow=Math.max(maxArchiveRow,row);minArchiveRow=Math.min(minArchiveRow,row);
  });
  if(entry){
    entry.chunk_rows=chunkRows;entry.start=chunkRows.length?chunkRows[0]:start;
    entry.target=String(target);entry.range=String(rangeA1);
    entry.state='PENDING';entry.updated_at=new Date().toISOString();
    stateMap[operationKey]=entry;
  }else{
    stateMap[operationKey]={start:chunkRows.length?chunkRows[0]:start,rows:oldRows.length,chunks:chunks.length,
      target:String(target),range:String(rangeA1),state:'PENDING',
      next_chunk:0,chunk_rows:chunkRows,updated_at:new Date().toISOString()};
    entry=stateMap[operationKey];
  }
  saveState();
  console.log('OZON_ARCHIVE_RESUME_MAPPING='+JSON.stringify({
    target:String(target),range:String(rangeA1),operation_key:operationKey,
    total_chunks:chunks.length,already_matched_chunks:matchedChunks,
    remapped_chunks:remappedChunks,stale_reservation_rows:staleReservationRows.length,
    appended_chunks:appendedChunks,first_archive_row:minArchiveRow,last_archive_row:maxArchiveRow
  }));
  var appendRange=archive.getName()+'!A'+minArchiveRow+':G'+maxArchiveRow+';snapshot='+target+'!'+rangeA1;
  sellmonitorGithubOzonEnsureRows_(archive,maxArchiveRow,{stage:'archive_append',target_range:appendRange},gridAudit);
  var stamp=new Date();
  stateMap[operationKey]=stateMap[operationKey]||{start:start,rows:oldRows.length,chunks:chunks.length,state:'PENDING',next_chunk:0,updated_at:new Date().toISOString()};
  stateMap[operationKey].state='PENDING';
  saveState();
  var partSize=25;
  rowCache=readRowsAt_(chunkRows);
  for(var partStart=0;partStart<chunks.length;partStart+=partSize){
    var partEnd=Math.min(chunks.length,partStart+partSize),pending=[];
    for(var chunkIndex=partStart;chunkIndex<partEnd;chunkIndex++){
      var mappedRow=chunkRows[chunkIndex],currentRow=rowCache[String(mappedRow)];
      if(rowMatches_(currentRow,chunks[chunkIndex],chunkIndex))continue;
      if(!blankArchiveRow_(currentRow))
        throw new Error('OZON_ARCHIVE_PENDING_CHUNK_CONFLICT:'+target+':'+rangeA1+':chunk='+(chunkIndex+1)+':row='+mappedRow);
      pending.push({index:chunkIndex,row:mappedRow,chunk:chunks[chunkIndex]});
    }
    pending.sort(function(a,b){return a.row-b.row;});
    for(var pendingStart=0;pendingStart<pending.length;){
      var pendingEnd=pendingStart+1;
      while(pendingEnd<pending.length&&pending[pendingEnd].row===pending[pendingEnd-1].row+1)pendingEnd++;
      var group=pending.slice(pendingStart,pendingEnd),writeStart=group[0].row,
        writeEnd=group[group.length-1].row;
      var payload=group.map(function(item){
        return [operationKey,stamp,target,rangeA1,item.chunk.row_start,sourceUpdated,encodeChunk_(item.chunk,item.index)];
      });
      var beforePart=sellmonitorGithubOzonWorkbookGridCells_(archive.getParent());
      archive.getRange(writeStart,1,payload.length,7).setValues(payload);
      SpreadsheetApp.flush();
      var check=archive.getRange(writeStart,1,payload.length,7).getValues();
      var partOk=check.length===payload.length&&check.every(function(row,offset){
        return rowMatches_(row,group[offset].chunk,group[offset].index);
      });
      var sourceRows=group.reduce(function(total,item){return total+item.chunk.rows.length;},0);
      var firstSourceRow=Math.min.apply(null,group.map(function(item){
        return item.chunk.source_row_offsets?item.chunk.source_row_offsets[0]:item.chunk.row_start;
      }));
      var lastSourceRow=Math.max.apply(null,group.map(function(item){
        var c=item.chunk;
        return c.source_row_offsets?c.source_row_offsets[c.source_row_offsets.length-1]:c.row_start+c.rows.length-1;
      }));
      var partDetail={
        spreadsheet_id:archive.getParent().getId(),sheet:archive.getName(),
        stage:'archive_part_readback',target_range:archive.getName()+'!A'+writeStart+':G'+writeEnd,
        snapshot:String(target)+'!'+String(rangeA1),source_rows:sourceRows,
        archive_rows:payload.length,first_source_row:firstSourceRow,last_source_row:lastSourceRow,
        chunk_indexes:group.map(function(item){return item.index+1;}),
        sha256:sellmonitorGithubOzonHash_(group.map(function(item){return item.chunk.rows;})),
        cells_before:beforePart,cells_after:sellmonitorGithubOzonWorkbookGridCells_(archive.getParent()),
        readback:partOk
      };
      if(gridAudit)gridAudit.push(partDetail);
      console.log('OZON_ARCHIVE_PART_VERIFIED='+JSON.stringify(partDetail));
      if(!partOk)throw new Error('OZON_ARCHIVE_READBACK_MISMATCH:'+target+':'+rangeA1+':'+partDetail.target_range);
      group.forEach(function(item){rowCache[String(item.row)]=check[item.row-writeStart];});
      var verifiedPrefix=0;
      while(verifiedPrefix<chunks.length&&rowMatches_(rowCache[String(chunkRows[verifiedPrefix])],chunks[verifiedPrefix],verifiedPrefix))verifiedPrefix++;
      entry.next_chunk=verifiedPrefix;entry.updated_at=new Date().toISOString();saveState();
      pendingStart=pendingEnd;
    }
    var prefix=0;
    while(prefix<chunks.length&&rowMatches_(rowCache[String(chunkRows[prefix])],chunks[prefix],prefix))prefix++;
    entry.next_chunk=prefix;entry.updated_at=new Date().toISOString();saveState();
  }
  rowCache=readRowsAt_(chunkRows);
  var finalReadback=chunks.every(function(chunk,index){return rowMatches_(rowCache[String(chunkRows[index])],chunk,index);});
  if(!finalReadback)throw new Error('OZON_ARCHIVE_FINAL_READBACK_MISMATCH:'+target+':'+rangeA1);
  stateMap[operationKey].state='VERIFIED';
  stateMap[operationKey].next_chunk=chunks.length;
  stateMap[operationKey].updated_at=new Date().toISOString();
  saveState();
  deduplicateKnownArchiveRows_();
  return oldRows.length;
}

function sellmonitorGithubOzonNormalizeRows_(rows, idColumnsAsText) {
  return (rows || []).map(function(row) {
    return row.map(function(value, column) {
      if (value instanceof Date) return Utilities.formatDate(value, SMC_OZON_SUMMARY.timezone, 'yyyy-MM-dd');
      if (idColumnsAsText && (column === 3 || column === 4) && typeof value === 'number') return String(value);
      return value === null ? '' : value;
    });
  });
}

function sellmonitorGithubOzonLastValueRow_(sheet, col) {
  var last=sheet.getLastRow();
  if(last<1)return 0;
  var values=sheet.getRange(1,col,last,1).getDisplayValues();
  for(var i=values.length-1;i>=0;i--)if(String(values[i][0]||'').trim()!=='')return i+1;
  return 0;
}

function sellmonitorGithubOzonRows_(sheet, row, col, width) {
  var last = sellmonitorGithubOzonLastValueRow_(sheet,col);
  if (last < row) return [];
  return sheet.getRange(row, col, last-row+1, width).getValues();
}

function sellmonitorGithubOzonAgg_(records, storeId, today) {
  var per = {day:{}, week:{}, month:{}}, products = [];
  function bucket(type, start, end, rec) {
    var k = type+'|'+start+'|'+end, x=per[type][k];
    if (!x) x=per[type][k]={type:type,start:start,end:end,orders:{},posts:{},offers:{},units:0,lines:0,days:{}};
    x.orders[rec.order]=1; x.posts[rec.posting]=1; x.offers[rec.offer+'|'+rec.sku]=1;
    x.units+=rec.qty; x.lines++; x.days[rec.day]=1;
  }
  var productMap={}, daySeen={}, sourceDays=[];
  records.forEach(function(r) {
    if (r.cabinet !== storeId) return;
    var week=sellmonitorGithubOzonWeekStart_(r.day), month=r.day.slice(0,7)+'-01';
    bucket('day',r.day,r.day,r);
    bucket('week',week,sellmonitorGithubOzonShiftDay_(week,6),r);
    bucket('month',month,sellmonitorGithubOzonMonthEnd_(month),r);
    sourceDays.push(r.day);
    ['day','week','month'].forEach(function(type) {
      var start=type==='day'?r.day:(type==='week'?week:month);
      var end=type==='day'?r.day:(type==='week'?sellmonitorGithubOzonShiftDay_(week,6):sellmonitorGithubOzonMonthEnd_(month));
      var k=type+'|'+start+'|'+end+'|'+r.offer+'|'+r.sku, p=productMap[k];
      if(!p)p=productMap[k]={type:type,start:start,end:end,offer:r.offer,sku:r.sku,title:r.title,orders:{},posts:{},units:0,lines:0};
      if(p.title!==r.title && r.title && p.title.indexOf(r.title)<0)p.title+=' / '+r.title;
      p.orders[r.order]=1;p.posts[r.posting]=1;p.units+=r.qty;p.lines++;
    });
  });
  sourceDays.sort();
  var minDay=sourceDays[0]||'', maxDay=sourceDays[sourceDays.length-1]||'';
  function status(x) {
    if (x.start < minDay) return 'Частичный период: источник начинается с '+minDay;
    if (x.end >= today) return 'Предварительно: период включает текущую дату';
    return 'Закрытая дата/период; строки выгрузки';
  }
  function values(x) {
    return [x.type==='day'?'День':x.type==='week'?'Неделя':'Месяц',x.start,x.end,
      Object.keys(x.orders).length,Object.keys(x.posts).length,x.units,
      Object.keys(x.offers).length,x.lines,Object.keys(x.days).length,status(x)];
  }
  var daily=Object.keys(per.day).map(function(k){return per.day[k];}).sort(function(a,b){return a.start.localeCompare(b.start);});
  var weekly=Object.keys(per.week).map(function(k){return per.week[k];}).sort(function(a,b){return a.start.localeCompare(b.start);});
  var monthly=Object.keys(per.month).map(function(k){return per.month[k];}).sort(function(a,b){return a.start.localeCompare(b.start);});
  var summary=[
    ['Дневные итоги','Начало','Конец','Заказы, уникальные','Отправления, уникальные','Штук','SKU/offer','Строк товаров','Дней с данными','Состояние'],
    ...daily.map(values),
    ['','','','','','','','','',''],
    ['Недельные итоги','Начало','Конец','Заказы, уникальные','Отправления, уникальные','Штук','SKU/offer','Строк товаров','Дней с данными','Состояние'],
    ...weekly.map(values),
    ['','','','','','','','','',''],
    ['Месячные итоги','Начало','Конец','Заказы, уникальные','Отправления, уникальные','Штук','SKU/offer','Строк товаров','Дней с данными','Состояние'],
    ...monthly.map(values),
    ['Контроль: заказ и отправление считаются по уникальным ключам; строки и штуки — по позициям. Отсутствие строки не считается нулём.','','','','','','','','','']
  ];
  var productItems=Object.keys(productMap).map(function(k){return productMap[k];})
    .sort(function(a,b){
      var rank={day:0,week:1,month:2};
      return rank[a.type]-rank[b.type]||a.start.localeCompare(b.start)||a.offer.localeCompare(b.offer)||a.sku.localeCompare(b.sku);
    });
  var periodBuckets={day:per.day,week:per.week,month:per.month}, products=[], currentGroup='';
  productItems.forEach(function(p){
    var groupKey=p.type+'|'+p.start+'|'+p.end, bucket=periodBuckets[p.type][p.type+'|'+p.start+'|'+p.end];
    if(groupKey!==currentGroup){
      currentGroup=groupKey;
      products.push(['ИТОГО МАГАЗИНА · '+(p.type==='day'?'ДЕНЬ':p.type==='week'?'НЕДЕЛЯ':'МЕСЯЦ'),p.start,p.end,'','','ИТОГО МАГАЗИНА',
        Object.keys(bucket.orders).length,Object.keys(bucket.posts).length,bucket.units,bucket.lines,
        p.start<minDay?'Частичный период: источник начинается с '+minDay:(p.end>=today?'Предварительно: период включает текущую дату':'Строки выгрузки'), 'Ozon Seller API — Ozon Заказы']);
    }
    products.push([p.type==='day'?'День':p.type==='week'?'Неделя':'Месяц',p.start,p.end,p.offer,p.sku,p.title,
      Object.keys(p.orders).length,Object.keys(p.posts).length,p.units,p.lines,
      p.start<minDay?'Частичный период: источник начинается с '+minDay:(p.end>=today?'Предварительно: период включает текущую дату':'Строки выгрузки'), 'Ozon Seller API — Ozon Заказы']);
  });
  var fullDays=daily.filter(function(x){return x.end<today;}).map(function(x){return [x.start,Object.keys(x.orders).length,Object.keys(x.posts).length,x.units];});
  return {summary:summary,products:products,fullDays:fullDays,minDay:minDay,maxDay:maxDay,sourceRows:records.filter(function(r){return r.cabinet===storeId;}).length};
}

function sellmonitorGithubOzonChangedRows_(oldRows,newRows,keyColumns,idColumnsAsText,sourceStartRow){
  var oldValues=sellmonitorGithubOzonNormalizeRows_(oldRows,idColumnsAsText);
  var newValues=sellmonitorGithubOzonNormalizeRows_(newRows,idColumnsAsText);
  var nextByKey=Object.create(null),rows=[],offsets=[];
  function emptyRow_(row){
    return !(row||[]).some(function(value){return value!==''&&value!=null;});
  }
  function key_(row){
    return keyColumns.map(function(column){return String(row[column]==null?'':row[column]);}).join('\u001f');
  }
  newValues.forEach(function(row,index){
    if(emptyRow_(row))return;
    var key=key_(row);
    if(!key.replace(/\u001f/g,''))throw new Error('OZON_ARCHIVE_DIFF_EMPTY_NEW_KEY:'+index);
    if(Object.prototype.hasOwnProperty.call(nextByKey,key))throw new Error('OZON_ARCHIVE_DIFF_DUPLICATE_NEW_KEY:'+key);
    nextByKey[key]=JSON.stringify(row);
  });
  oldValues.forEach(function(row,index){
    if(emptyRow_(row))return;
    var key=key_(row);
    if(!key.replace(/\u001f/g,''))throw new Error('OZON_ARCHIVE_DIFF_EMPTY_OLD_KEY:'+(index+1));
    if(Object.prototype.hasOwnProperty.call(nextByKey,key)&&nextByKey[key]===JSON.stringify(row))return;
    rows.push(oldRows[index]);
    offsets.push(Number(sourceStartRow)+index);
  });
  return {rows:rows,source_row_offsets:offsets};
}
function sellmonitorGithubWithOzonSummaryLock_(targetCabinet,action,callback){
  targetCabinet=String(targetCabinet||'').trim()||'all';
  var all=targetCabinet==='all',cfg=all?null:SMC_OZON_SUMMARY.stores[targetCabinet];
  var storeName=cfg?cfg.name:(all?'all':targetCabinet);
  if(!all&&!cfg)return {ok:false,action:action,target_cabinet:targetCabinet,error:'OZON_SUMMARY_TARGET_CABINET_INVALID',stores:[{store:storeName,ok:false,error:'OZON_SUMMARY_TARGET_CABINET_INVALID'}]};
  var leaseKey='SMC_OZON_SUMMARY_PUBLISH_LEASE_V2_'+(all?'ALL':targetCabinet);
  var conflictKeys=['SMC_OZON_SUMMARY_PUBLISH_LEASE_V1','SMC_OZON_SUMMARY_PUBLISH_LEASE_V2_ALL'];
  if(all){
    Object.keys(SMC_OZON_SUMMARY.stores).forEach(function(key){conflictKeys.push('SMC_OZON_SUMMARY_PUBLISH_LEASE_V2_'+key);});
  }else conflictKeys.push('SMC_OZON_SUMMARY_PUBLISH_LEASE_V2_'+targetCabinet);
  var props=PropertiesService.getScriptProperties(),token=Utilities.getUuid(),claimLock=LockService.getUserLock();
  function busy(error,retry){
    return {ok:false,action:action,target_cabinet:targetCabinet,error:error,retry_after_seconds:retry,
      stores:[{store:storeName,ok:false,error:error,retry_after_seconds:retry}]};
  }
  if(!claimLock.tryLock(5000))return busy('OZON_SUMMARY_WRITER_GATE_BUSY',10);
  var claimed=false;
  try{
    var now=Date.now();
    for(var i=0;i<conflictKeys.length;i++){
      var current=null;
      try{current=JSON.parse(props.getProperty(conflictKeys[i])||'null');}catch(ignored){}
      if(current&&Number(current.expiresAt)>now){
        var retry=Math.max(1,Math.ceil((Number(current.expiresAt)-now)/1000)+2);
        return busy('OZON_SUMMARY_WRITER_LOCK_BUSY',Math.min(1800,retry));
      }
    }
    props.setProperty(leaseKey,JSON.stringify({token:token,expiresAt:now+30*60*1000,target:targetCabinet}));
    claimed=true;
  }finally{claimLock.releaseLock();}
  try{return callback();}
  finally{
    if(claimed){
      var releaseLock=LockService.getUserLock();
      if(releaseLock.tryLock(5000)){
        try{
          var active=null;
          try{active=JSON.parse(props.getProperty(leaseKey)||'null');}catch(ignored){}
          if(active&&active.token===token)props.deleteProperty(leaseKey);
        }finally{releaseLock.releaseLock();}
      }
    }
  }
}

function sellmonitorGithubPublishOzonSummaryOrders_(payload) {
  var apiMode=!!(payload&&payload.source==='ozon_seller_api');
  var target=apiMode?String(payload.target_cabinet||'').trim():String(payload&&payload.target_cabinet||'all').trim()||'all';
  return sellmonitorGithubWithOzonSummaryLock_(target,'publish_ozon_summary_orders',function(){
    return sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(payload,target);
  });
}

function sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(payload,targetCabinet) {
  var apiMode=!!(payload&&payload.source==='ozon_seller_api');
  targetCabinet=String(targetCabinet||'all').trim();
  if(apiMode&&!SMC_OZON_SUMMARY.stores[targetCabinet])throw new Error('OZON_API_TARGET_CABINET_INVALID');
  var sourceFallback=false,sourceActivityVerified=false,apiPagesComplete=false,records=[],ignored=0;
  var sourceStatus='',sourceLastSuccess='',sourceUpdated='',coverageFrom='',coverageTo='';
  if(apiMode){
    if(payload.complete!==true)throw new Error('OZON_API_EXPORT_INCOMPLETE_PRESERVE');
    var completed=(payload.completed_accounts||[]).map(String).sort();
    if(JSON.stringify(completed)!==JSON.stringify([targetCabinet]))throw new Error('OZON_API_ACCOUNT_SCOPE_MISMATCH_PRESERVE');
    apiPagesComplete=true;
    sourceUpdated=String(payload.exported_at||'').trim();
    if(!sourceUpdated||!isFinite(new Date(sourceUpdated).getTime()))throw new Error('OZON_API_EXPORT_TIMESTAMP_INVALID');
    sourceLastSuccess=sourceUpdated;
    coverageFrom=String(payload.coverage_from||'').trim();
    coverageTo=String(payload.coverage_to||'').trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(coverageFrom)||!/^\d{4}-\d{2}-\d{2}$/.test(coverageTo)||coverageFrom>'2026-09-01'||coverageTo<coverageFrom)throw new Error('OZON_API_COVERAGE_WINDOW_INVALID');
    sourceStatus='🟢 Ozon Seller API · GitHub · FBO/FBS, все страницы получены';
    (payload.records||[]).forEach(function(r,index){
      var cabinet=String(r.cabinet||'').trim(),day=String(r.day||'').trim(),posting=String(r.posting||'').trim(),order=String(r.order||'').trim();
      var offer=String(r.offer||'').trim(),sku=String(r.sku||'').trim(),title=String(r.title||'').trim(),qty=Number(r.qty);
      if(!SMC_OZON_SUMMARY.stores[cabinet]||(apiMode&&cabinet!==targetCabinet)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<coverageFrom||day>coverageTo||!posting||!order||!offer||!sku||!isFinite(qty)||qty<=0)throw new Error('OZON_API_INVALID_RECORD:'+String(index+1));
      records.push({cabinet:cabinet,day:day,posting:posting,order:order,offer:offer,sku:sku,title:title,qty:qty});
    });
    if(!records.length)throw new Error('OZON_API_EMPTY_EXPORT_PRESERVE');
  } else {
  var source=SpreadsheetApp.openById(SMC_OZON_SUMMARY.sourceId);
  var sourceSheet=source.getSheetByName(SMC_OZON_SUMMARY.sourceSheet);
  if(!sourceSheet)throw new Error('OZON_SOURCE_TAB_MISSING');
  var last=sourceSheet.getLastRow();
  if(last<2)throw new Error('OZON_SOURCE_EMPTY_PRESERVE');
  var automation=source.getSheetByName('Автоматизация');
  if(!automation)throw new Error('OZON_SOURCE_HEALTH_TAB_MISSING');
  var automationRows=automation.getRange(1,1,Math.max(1,automation.getLastRow()),4).getDisplayValues();
  var ozonHealth=null;
  for(var ai=0;ai<automationRows.length;ai++){
    if(String(automationRows[ai][0]||'').trim().toLowerCase()==='ozon заказы'){ozonHealth=automationRows[ai];break;}
  }
  var sourceLastSuccess=ozonHealth?String(ozonHealth[1]||'').trim():'';
  var sourceStatus=ozonHealth?String(ozonHealth[3]||'').trim():'СТРОКА СТАТУСА НЕ НАЙДЕНА';
  var sourceFallback=false, sourceActivityVerified=false;
  if(!ozonHealth||!sourceLastSuccess||!/работает/i.test(sourceStatus)){
    return {ok:false,action:'publish_ozon_summary_orders',source_id:SMC_OZON_SUMMARY.sourceId,
      source_status:sourceStatus,source_last_success:sourceLastSuccess||null,
      reason:'OZON_SOURCE_EXPORT_NOT_VERIFIED; summary workbooks preserved'};
  }
  var sourceUpdated=sourceLastSuccess;
  var raw=sourceSheet.getRange(1,1,last,19).getValues();
  var expected=['Кабинет','Номер отправления','Номер заказа','Принят в обработку','SKU','Артикул','Товар','Кол-во'];
  var indexes=[0,2,4,7,15,16,17,18];
  indexes.forEach(function(ix,i){if(String(raw[0][ix]||'').trim()!==expected[i])throw new Error('OZON_SOURCE_HEADER_MISMATCH:'+expected[i]+':'+String(raw[0][ix]||''));});
  var seen={}, records=[], ignored=0;
  for(var ri=1;ri<raw.length;ri++){
    var row=raw[ri];
    if(row.every(function(v){return v===null||v==='';}))continue;
    var cabinet=String(row[0]||'').trim();
    if(!SMC_OZON_SUMMARY.stores[cabinet]){ignored++;continue;}
    var day=sellmonitorGithubOzonDateKey_(row[7]),posting=String(row[2]||'').trim(),order=String(row[4]||'').trim();
    var offer=String(row[16]||'').trim(),sku=String(row[15]||'').trim(),title=String(row[17]||'').trim(),qty=Number(row[18]);
    if(!day||!posting||!order||!offer||!sku||!isFinite(qty)||qty<0)throw new Error('OZON_SOURCE_INVALID_ROW:'+String(ri+1));
    var lineKey=cabinet+'|'+posting+'|'+sku;
    if(seen[lineKey])throw new Error('OZON_SOURCE_DUPLICATE_POSTING_SKU:'+String(ri+1));
    seen[lineKey]=1;
    records.push({cabinet:cabinet,day:day,posting:posting,order:order,offer:offer,sku:sku,title:title,qty:qty});
  }
  if(!records.length)throw new Error('OZON_SOURCE_NO_VALID_ROWS_PRESERVE');

  }
  var today=Utilities.formatDate(new Date(),String(SMC_OZON_SUMMARY.timezone),'yyyy-MM-dd'), results=[];
  var targetCabinets=apiMode?[targetCabinet]:Object.keys(SMC_OZON_SUMMARY.stores);
  targetCabinets.forEach(function(cabinet){
    var cfg=SMC_OZON_SUMMARY.stores[cabinet];
    var ss=null,sourceKey='',ozonGridAudit=[],ozonGridCellsBefore=null,ozonFailureStage='open_target',ozonFailureRange='unknown';
    try {
    ss=SpreadsheetApp.openById(cfg.id);
    ozonFailureStage='grid_compaction';ozonFailureRange='01_Дни_артикулы!M:AN';
    sellmonitorGithubOzonCompactEmptyTrailingColumns_(ss,'01_Дни_артикулы',12,ozonGridAudit);
    ozonGridCellsBefore=sellmonitorGithubOzonWorkbookGridCells_(ss);
    ozonFailureStage='validate_target';ozonFailureRange='11_API_Заказы!A4:J4;12_API_Заказы_SKU!A4:L4';
    var daily=ss.getSheetByName('11_API_Заказы'),skuSheet=ss.getSheetByName('12_API_Заказы_SKU');var sheetTimezone=String(ss.getSpreadsheetTimeZone()||'Etc/GMT'),businessTimezone=String(SMC_OZON_SUMMARY.timezone);
    if(!daily||!skuSheet)throw new Error('OZON_TARGET_TAB_MISSING:'+cfg.name);
    var storeRecords=records.filter(function(r){return r.cabinet===cabinet;});
    if(!storeRecords.length){results.push({store:cfg.name,ok:true,skipped:true,reason:'empty_source_preserved'});return;}
    var agg=sellmonitorGithubOzonAgg_(records,cabinet,today);
    if(sourceActivityVerified){
      agg.summary.forEach(function(row){
        if(['День','Неделя','Месяц'].indexOf(String(row[0]||''))<0)return;
        row[9]=(String(row[9]||'').indexOf('Частичный период:')===0?String(row[9])+'; ':'')+'Предварительно: heartbeat API красный, полнота выгрузки не подтверждена';
      });
      agg.products.forEach(function(row){
        if(!row[0])return;
        row[10]=(String(row[10]||'').indexOf('Частичный период:')===0?String(row[10])+'; ':'')+'Предварительно: heartbeat API красный, полнота выгрузки не подтверждена';
      });
    }
    var dailyHeader=['Дневные итоги','Начало','Конец','Заказы, уникальные','Отправления, уникальные','Штук','SKU/offer','Строки товаров','Дней с данными','Состояние'];
    var skuHeader=['Тип периода','Начало','Конец','offer_id','SKU','Наименование','Заказы, уникальные','Отправления, уникальные','Штук','Строк товаров','Состояние периода','Источник'];
    if(JSON.stringify(daily.getRange(4,1,1,10).getDisplayValues()[0])!==JSON.stringify(dailyHeader))throw new Error('OZON_TARGET_DAILY_HEADER_MISMATCH:'+cfg.name);
    if(JSON.stringify(skuSheet.getRange(4,1,1,12).getDisplayValues()[0])!==JSON.stringify(skuHeader))throw new Error('OZON_TARGET_SKU_HEADER_MISMATCH:'+cfg.name);
    var dailyRows=agg.summary.slice(1), dailyStart=5;
    var oldDaily=sellmonitorGithubOzonRows_(daily,dailyStart,1,10), oldSku=sellmonitorGithubOzonRows_(skuSheet,5,1,12), oldHelper=sellmonitorGithubOzonRows_(daily,2,12,4);
    var oldStamp=daily.getRange(2,1).getValue(), newStamp=apiMode
      ?'Источник: Ozon Seller API через GitHub; полная выгрузка всех страниц за '+coverageFrom+'–'+coverageTo+'; обновлено '+sourceUpdated.slice(0,10)+'; текущий день предварительный; дата — «Принят в обработку» (UTC+3); заказ = кабинет + номер заказа, отправление = кабинет + posting number.'
      :(sourceActivityVerified
        ?'Источник: Ozon Заказы; последняя запись в выгрузке: '+sourceUpdated+'; heartbeat API красный, полнота выгрузки не подтверждена — показатели предварительные; дата — «Принят в обработку» (UTC+3); заказ = кабинет + номер заказа, отправление = кабинет + posting number.'
        :'Источник: Ozon Заказы; последняя подтверждённая выгрузка '+sourceUpdated+(sourceFallback?'; API heartbeat красный, используются только строки, совпавшие с последним проверенным снимком':'')+'; дата — «Принят в обработку» (UTC+3); заказ = кабинет + номер заказа, отправление = кабинет + posting number.');
    var helper=[['Полные дни — данные графика','Заказы','Отправления','Штук']].concat(agg.fullDays);
    function hasTypedOzonPeriodDates_(rows){
      var periodRows=(rows||[]).filter(function(row){return ['День','Неделя','Месяц'].indexOf(String(row[0]||''))>=0||String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')===0;});
      return periodRows.length>0&&periodRows.every(function(row){if(!(row[1] instanceof Date&&row[2] instanceof Date))return false;return Utilities.formatDate(row[1],sheetTimezone,'yyyy-MM-dd')===Utilities.formatDate(row[1],businessTimezone,'yyyy-MM-dd')&&Utilities.formatDate(row[2],sheetTimezone,'yyyy-MM-dd')===Utilities.formatDate(row[2],businessTimezone,'yyyy-MM-dd');});
    }
    function toTypedOzonPeriodDates_(rows,columns){
      return (rows||[]).map(function(row){var copy=row.slice();columns.forEach(function(column){if(/^\d{4}-\d{2}-\d{2}$/.test(String(copy[column]||''))){var parts=String(copy[column]).split('-').map(Number);copy[column]=new Date(Date.UTC(parts[0],parts[1]-1,parts[2],12,0,0));}});return copy;});
    }
    var dailyDatesTyped=hasTypedOzonPeriodDates_(oldDaily),skuDatesTyped=hasTypedOzonPeriodDates_(oldSku);
    var helperDatesTyped=oldHelper.length>0&&oldHelper.every(function(row){return row[0] instanceof Date&&Utilities.formatDate(row[0],sheetTimezone,'yyyy-MM-dd')===Utilities.formatDate(row[0],businessTimezone,'yyyy-MM-dd');});
    var dailyRowsForWrite=toTypedOzonPeriodDates_(dailyRows,[1,2]);
    var skuRowsForWrite=toTypedOzonPeriodDates_(agg.products,[1,2]);
    var helperRowsForWrite=toTypedOzonPeriodDates_(helper.slice(1),[0]);
    var sameDaily=dailyDatesTyped&&JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldDaily))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(dailyRows)), sameSku=skuDatesTyped&&JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldSku,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(agg.products,true)), sameHelper=helperDatesTyped&&JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldHelper))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(helper.slice(1))), sameStamp=String(oldStamp||'')===newStamp;
    if(sourceFallback&&!sourceActivityVerified){
      var oldSkuWithoutTotals=oldSku.filter(function(row){return String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')!==0;});
      var fallbackSame=JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldDaily))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(dailyRows))&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldSkuWithoutTotals,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(agg.products.filter(function(row){return String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')!==0;}),true))&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldHelper))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(helper.slice(1)));
      if(!fallbackSame||fallbackExpected[cabinet].sha!==sellmonitorGithubOzonHash_({summary:oldDaily,products:oldSku,helper:[['Полные дни — данные графика','Заказы','Отправления','Штук']].concat(oldHelper)}))
        throw new Error('OZON_VERIFIED_SNAPSHOT_FALLBACK_CONTENT_MISMATCH:'+cfg.name);
    }
    var archive=ss.getSheetByName('13_API_Заказы_Архив');
    if(!archive){archive=ss.insertSheet('13_API_Заказы_Архив');archive.getRange(1,1,1,7).setValues([['Архив ID','Время','Лист','Диапазон','Строка в диапазоне','Последний успешный экспорт источника','Старое значение JSON']]);}
    else if(archive.getLastRow()===0)archive.getRange(1,1,1,7).setValues([['Архив ID','Время','Лист','Диапазон','Строка в диапазоне','Время источника','Старое значение JSON']]);
    var sourceVersionRows=storeRecords.slice().sort(function(a,b){
      var left=[a.day,a.posting,a.sku,a.offer].join('\u001f'),right=[b.day,b.posting,b.sku,b.offer].join('\u001f');
      return left<right?-1:(left>right?1:0);
    });
    var sourceCanonicalRows=storeRecords.map(function(r){return [String(r.cabinet||''),String(r.day||''),String(r.posting||''),String(r.order||''),String(r.offer||''),String(r.sku||''),String(r.title||''),String(r.qty)];});
    sourceCanonicalRows.sort(function(a,b){for(var ci=0;ci<6;ci++){if(a[ci]<b[ci])return -1;if(a[ci]>b[ci])return 1;}return 0;});
    var calculatedDigest=sellmonitorGithubOzonHash_(sourceCanonicalRows);
    if(apiMode){
      var providedDigest=String(payload.source_data_sha256||'').trim();
      var providedKey=String(payload.source_key||'').trim();
      var expectedKey='ozon-orders-v2|cabinet='+cabinet+'|period='+coverageFrom+'..'+coverageTo+'|sha256='+providedDigest;
      if(!/^[a-f0-9]{64}$/.test(providedDigest)||providedDigest!==calculatedDigest||providedKey!==expectedKey)
        throw new Error('OZON_SOURCE_KEY_INVALID:'+cfg.name);
      sourceKey=providedKey;
    }else{
      sourceKey='ozon-orders-v1|cabinet='+cabinet+'|'+agg.minDay+'..'+agg.maxDay+'|'+sellmonitorGithubOzonHash_(sourceVersionRows);
    }
    var archiveId=sourceKey, archived=0;
    var summarySheet=ss.getSheetByName('00_РНП_магазин');
    if(!summarySheet)throw new Error('OZON_SUMMARY_RNP_TAB_MISSING:'+cfg.name);
    var oldSummaryNote=String(summarySheet.getRange('A2').getValue()||'');
    var adSheet=ss.getSheetByName('04_Реклама_Дни'),adMin='',adMax='';
    if(adSheet&&adSheet.getLastRow()>=3){
      adSheet.getRange(3,1,adSheet.getLastRow()-2,2).getValues().forEach(function(row){
        if(String(row[0]||'')!==(cabinet==='1'?'DOM':'HOZYAIKA'))return;
        var adDay=sellmonitorGithubOzonDateKey_(row[1]);if(!adDay)return;
        if(!adMin||adDay<adMin)adMin=adDay;if(!adMax||adDay>adMax)adMax=adDay;
      });
    }
    var dailyPeriodCount=agg.summary.filter(function(row){return String(row[0]||'')==='День';}).length;
    var lastFullDay=agg.fullDays.length?String(agg.fullDays[agg.fullDays.length-1][0]||''):'';
    var completenessVerified=apiMode&&apiPagesComplete;
    var fullDayNote=(completenessVerified||sourceActivityVerified)&&lastFullDay?'Последняя закрытая дата с данными — '+lastFullDay+'.':
      ((completenessVerified||sourceActivityVerified)?'Нет подтверждённой полной даты с данными.':'Проверка полноты выгрузки не подтверждена; данные предварительные.');
    var currentDayNote=agg.maxDay===today?today+' — текущая неполная дата, предварительно.':
      (agg.maxDay<today?'За '+today+' строк в выгрузке нет; это не считается нулём.':'');
    var adCoverageNote=adMin&&adMax?'Реклама доступна только по кампаниям, без SKU/offer_id; покрытие строк дневного источника '+adMin+'–'+adMax+'.':
      'Рекламных строк в целевой книге нет; отсутствие не заменено нулями.';
    var newSummaryNote='Источник заказов: '+(apiMode?'Ozon Seller API через GitHub; все страницы FBO/FBS получены':'Ozon Заказы; сохранён последний подтверждённый снимок')+
      '; период '+agg.minDay+'–'+agg.maxDay+'; обновлено '+sourceUpdated+'; '+agg.sourceRows+' строк источника, '+dailyPeriodCount+
      ' дневных периодов, '+agg.products.length+' строк по артикулам. '+fullDayNote+' '+currentDayNote+
      ' Дата заказа — «Принят в обработку» (UTC+3); заказ = кабинет + номер заказа, отправление = кабинет + posting number. '+
      adCoverageNote+' Финансы, остатки и товарная воронка не передаются подключёнными источниками.';
    var sameSummaryNote=oldSummaryNote===newSummaryNote;
    var graphSheet=ss.getSheetByName('10_Графики_магазина');
    if(!graphSheet)throw new Error('OZON_SUMMARY_CHART_SHEET_MISSING:'+cfg.name);
    var oldGraphNote=String(graphSheet.getRange('A2').getValue()||'');
    var newGraphNote='Заказы, отправления и штуки — Ozon Seller API; период '+agg.minDay+'–'+agg.maxDay+'. '+fullDayNote+' '+currentDayNote+' '+adCoverageNote+' Атрибутированная сумма рекламных заказов не является начисленной выручкой. Финансы, маржа, выкуп, остатки и органическая воронка не получены.';
    var sameGraphNote=oldGraphNote===newGraphNote;
    var lastFullDayLabel=lastFullDay?Utilities.formatDate(new Date(lastFullDay+'T12:00:00Z'),'UTC','dd.MM.yyyy'):'';
    var firstDayLabel=agg.minDay?Utilities.formatDate(new Date(agg.minDay+'T12:00:00Z'),'UTC','dd.MM.yyyy'):'';
    var dailyOrderChartTitle='Дни · '+cfg.name+' · Seller API: уникальные заказы · '+firstDayLabel+'–'+lastFullDayLabel+'; только полные дни';
    var dailyOrderChartMatches=0,dailyOrderChartUpdated=false;
    ozonFailureStage='archive_snapshot';ozonFailureRange='13_API_Заказы_Архив!A:G';
    if(!sameGraphNote)archived+=sellmonitorGithubOzonArchive_(archive,'10_Графики_магазина','A2',[[oldGraphNote]],sourceUpdated,archiveId,ozonGridAudit);
    if(!sameStamp) archived+=sellmonitorGithubOzonArchive_(archive,'11_API_Заказы','A2',[[oldStamp]],sourceUpdated,archiveId,ozonGridAudit);
    if(!sameSummaryNote) archived+=sellmonitorGithubOzonArchive_(archive,'00_РНП_магазин','A2:A2',[[oldSummaryNote]],sourceUpdated,archiveId,ozonGridAudit);
    if(!sameDaily){
      var dailyArchiveDiff=sellmonitorGithubOzonChangedRows_(oldDaily,dailyRows,[0,1,2,6],false,dailyStart);
      if(dailyArchiveDiff.rows.length)archived+=sellmonitorGithubOzonArchive_(archive,'11_API_Заказы','A5:J'+(4+oldDaily.length),dailyArchiveDiff.rows,sourceUpdated,archiveId,ozonGridAudit,dailyArchiveDiff.source_row_offsets);
    }
    if(!sameSku){
      var skuArchiveDiff=sellmonitorGithubOzonChangedRows_(oldSku,agg.products,[0,1,2,3,4],true,5);
      if(skuArchiveDiff.rows.length)archived+=sellmonitorGithubOzonArchive_(archive,'12_API_Заказы_SKU','A5:L'+(4+oldSku.length),skuArchiveDiff.rows,sourceUpdated,archiveId,ozonGridAudit,skuArchiveDiff.source_row_offsets);
    }
    if(!sameHelper) archived+=sellmonitorGithubOzonArchive_(archive,'11_API_Заказы','L1:O'+(1+oldHelper.length),oldHelper,sourceUpdated,archiveId,ozonGridAudit);
    var written=0;
    if(sourceActivityVerified){
      var activity=sourceActivityByCabinet[cabinet];
      if(Number(activity.rows)!==Number(agg.sourceRows)||String(activity.maxDay)!==String(agg.maxDay))throw new Error('OZON_SOURCE_ACTIVITY_READBACK_MISMATCH:'+cfg.name);
    }
    ozonFailureStage='source_stamp_write';ozonFailureRange='11_API_Заказы!A2';
    if(!sameStamp)daily.getRange(2,1,1,1).setValue(newStamp);
    ozonFailureStage='summary_note_write';ozonFailureRange='00_РНП_магазин!A2';
    if(!sameSummaryNote)summarySheet.getRange('A2').setValue(newSummaryNote);
    ozonFailureStage='graph_note_write';ozonFailureRange='10_Графики_магазина!A2';
    if(!sameGraphNote)graphSheet.getRange('A2').setValue(newGraphNote);
    ozonFailureStage='daily_write';ozonFailureRange='11_API_Заказы!A5:J'+(4+Math.max(oldDaily.length,dailyRows.length));
    if(!sameDaily){
      var need=dailyStart+dailyRows.length-1;sellmonitorGithubOzonEnsureRows_(daily,need,{stage:'daily_write',target_range:'11_API_Заказы!A'+dailyStart+':J'+need},ozonGridAudit);
      var clear=Math.max(oldDaily.length,dailyRows.length);
      if(clear)daily.getRange(dailyStart,1,clear,10).clearContent();
      if(dailyRows.length)daily.getRange(dailyStart,1,dailyRowsForWrite.length,10).setValues(dailyRowsForWrite);
      written+=dailyRows.length;
    }
    ozonFailureStage='sku_write';ozonFailureRange='12_API_Заказы_SKU!A5:L'+(4+Math.max(oldSku.length,agg.products.length));
    if(!sameSku){
      var skuRows=agg.products,skuStart=5,skuNeed=skuStart+skuRows.length-1;sellmonitorGithubOzonEnsureRows_(skuSheet,skuNeed,{stage:'sku_write',target_range:'12_API_Заказы_SKU!A'+skuStart+':L'+skuNeed},ozonGridAudit);
      var skuClear=Math.max(oldSku.length,skuRows.length);
      if(skuClear)skuSheet.getRange(skuStart,1,skuClear,12).clearContent();
      if(skuRows.length)skuSheet.getRange(skuStart,1,skuRowsForWrite.length,12).setValues(skuRowsForWrite);
      written+=skuRows.length;
    }
    ozonFailureStage='chart_helper_write';ozonFailureRange='11_API_Заказы!L1:O'+(1+Math.max(oldHelper.length,helper.length-1));
    if(!sameHelper){
      var helpNeed=1+helper.length;sellmonitorGithubOzonEnsureRows_(daily,helpNeed,{stage:'chart_helper_write',target_range:'11_API_Заказы!L1:O'+helpNeed},ozonGridAudit);
      var helpClear=Math.max(oldHelper.length,helper.length-1);
      if(helpClear)daily.getRange(2,12,helpClear,4).clearContent();
      daily.getRange(1,12,1,4).setValues([helper[0]]);
      if(helperRowsForWrite.length)daily.getRange(2,12,helperRowsForWrite.length,4).setValues(helperRowsForWrite);
    }

    /* OZON_STORE_ORDER_HELPERS_V1 */
    var ozonStoreHelperChecks=[];
    if(apiMode&&apiPagesComplete){
      /* OZON_OPEN_PERIOD_INCLUDES_PROVISIONAL_TODAY_V1 */
      var helperData={day:{},week:{},month:{}},helperLastFull=lastFullDay||'',helperLastAvailable=agg.maxDay||'';
      function addObservedOrderPeriod_(kind,start,end,values){
        var key=start+'|'+end,slot=helperData[kind][key]||(helperData[kind][key]=[0,0,0]);
        for(var metric=0;metric<3;metric++)slot[metric]+=Number(values[metric])||0;
      }
      agg.summary.forEach(function(r){
        if(String(r[0]||'')!=='День'||!r[1])return;
        var day=String(r[1]);
        if(day>today)return;
        var dayValues=[Number(r[3])||0,Number(r[4])||0,Number(r[5])||0];
        addObservedOrderPeriod_('day',day,day,dayValues);
        var weekStart=sellmonitorGithubOzonWeekStart_(day);
        addObservedOrderPeriod_('week',weekStart,sellmonitorGithubOzonShiftDay_(weekStart,6),dayValues);
        var monthStart=day.slice(0,7)+'-01';
        addObservedOrderPeriod_('month',monthStart,sellmonitorGithubOzonMonthEnd_(monthStart),dayValues);
      });
      var helperAdCoverage=adMin&&adMax?adMin+'–'+adMax:'нет подтверждённых строк';
      var helperNote=newOrderFreshnessNote+' Закрытая дата с данными — '+(helperLastFull||'не подтверждена')+'. В текущей неполной неделе и месяце учтены фактические строки до '+(helperLastAvailable||'нет строк источника')+'; текущий день остаётся предварительным и не считается завершённым.';
      var helperSpecsForOrders=[
        {name:'06_Магазин_дни',kind:'day'},
        {name:'07_Магазин_недели',kind:'week'},
        {name:'08_Магазин_месяцы',kind:'month'}
      ];
      function helperColumnLabelForOrders_(n){var out='';while(n>0){var rem=(n-1)%26;out=String.fromCharCode(65+rem)+out;n=Math.floor((n-1)/26);}return out;}
      helperSpecsForOrders.forEach(function(spec){
        var sh=ss.getSheetByName(spec.name);
        if(!sh)throw new Error('OZON_STORE_ORDER_HELPER_MISSING:'+cfg.name+':'+spec.name);
        var lastCol=Math.max(5,sh.getLastColumn()),periodCount=Math.max(0,lastCol-5);
        var headers=periodCount?sh.getRange(2,6,1,periodCount).getValues()[0]:[];
        var shown=periodCount?sh.getRange(2,6,1,periodCount).getDisplayValues()[0]:[];
        var oldLabels=sh.getRange(3,1,5,1).getValues();
        var oldNotes=sh.getRange(3,3,5,2).getValues();
        var oldSeries=periodCount?sh.getRange(3,6,5,periodCount).getValues():[];
        var newLabels=[
          ['Заказы Ozon Seller API · уникальные'],
          ['Отправления Ozon Seller API · уникальные'],
          ['Позиции заказов Ozon Seller API · шт'],
          ['Сумма заказов · нет источника'],
          ['Отмены заказов · нет источника']
        ];
        var commonCoverage='Ozon Seller API; строки всех страниц; покрытие '+coverageFrom+'–'+coverageTo+'; последняя полная дата '+(helperLastFull||'не подтверждена');
        var newNotes=[
          [commonCoverage,'Закрытые даты агрегируются по полному ответу API; строки текущего дня, если они уже получены, включаются в открытые неделю и месяц предварительно.'],
          [commonCoverage,'Уникальный ключ отправления — кабинет + posting number; текущая неполная дата имеет предварительный статус.'],
          [commonCoverage,'Штуки суммируются по строкам заказа; текущий день включается только по фактическим строкам API и не считается завершённым.']
          ['Нет надёжного источника суммы заказов в выгрузке Ozon Seller API.','Пусто = неизвестно, не ноль; рекламная выручка не подставляется.'],
          ['Нет надёжного источника отмен в этой выгрузке.','Пусто = неизвестно, не ноль.']
        ];
        var newSeries=Array.from({length:5},function(){return Array(periodCount).fill('');});
        for(var c=0;c<periodCount;c++){
          var period=sellmonitorGithubOzonPerfParsePeriod_(spec.kind,headers[c],shown[c]);
          if(!period||period.from>coverageTo||period.to<coverageFrom||!helperLastAvailable||period.from>helperLastAvailable)continue;
          var key=period.from+'|'+period.to,values=helperData[spec.kind][key]||[0,0,0];
          newSeries[0][c]=values[0];
          newSeries[1][c]=values[1];
          newSeries[2][c]=values[2];
        }
        var oldNote=String(sh.getRange('A1').getValue()||'');
        var seriesChanged=JSON.stringify(oldSeries)!==JSON.stringify(newSeries);
        var labelsChanged=JSON.stringify(oldLabels)!==JSON.stringify(newLabels);
        var notesChanged=JSON.stringify(oldNotes)!==JSON.stringify(newNotes);
        var noteChanged=oldNote!==helperNote;
        if(seriesChanged&&periodCount)archived+=sellmonitorGithubOzonArchive_(archive,spec.name,'F3:'+helperColumnLabelForOrders_(lastCol)+'7',oldSeries,sourceUpdated,archiveId,ozonGridAudit);
        if(labelsChanged)archived+=sellmonitorGithubOzonArchive_(archive,spec.name,'A3:A7',oldLabels,sourceUpdated,archiveId,ozonGridAudit);
        if(notesChanged)archived+=sellmonitorGithubOzonArchive_(archive,spec.name,'C3:D7',oldNotes,sourceUpdated,archiveId,ozonGridAudit);
        if(noteChanged)archived+=sellmonitorGithubOzonArchive_(archive,spec.name,'A1',[[oldNote]],sourceUpdated,archiveId,ozonGridAudit);
        if(labelsChanged)sh.getRange(3,1,5,1).setValues(newLabels);
        if(notesChanged)sh.getRange(3,3,5,2).setValues(newNotes);
        if(seriesChanged&&periodCount)sh.getRange(3,6,5,periodCount).setValues(newSeries);
        if(noteChanged)sh.getRange('A1').setValue(helperNote);
        var checkLabels=sh.getRange(3,1,5,1).getValues();
        var checkNotes=sh.getRange(3,3,5,2).getValues();
        var checkSeries=periodCount?sh.getRange(3,6,5,periodCount).getValues():[];
        var checkNote=String(sh.getRange('A1').getValue()||'');
        if(JSON.stringify(checkLabels)!==JSON.stringify(newLabels)||JSON.stringify(checkNotes)!==JSON.stringify(newNotes)||JSON.stringify(checkSeries)!==JSON.stringify(newSeries)||checkNote!==helperNote)
          throw new Error('OZON_STORE_ORDER_HELPER_READBACK_MISMATCH:'+cfg.name+':'+spec.name);
        ozonStoreHelperChecks.push({sheet:spec.name,periods:periodCount,coverage_from:coverageFrom,coverage_to:helperLastAvailable,sha256:sellmonitorGithubOzonHash_({labels:checkLabels,notes:checkNotes,series:checkSeries,note:checkNote}),readback:true});
      });
    }
    var newDaily=sellmonitorGithubOzonRows_(daily,dailyStart,1,10),newSku=sellmonitorGithubOzonRows_(skuSheet,5,1,12),newHelper=sellmonitorGithubOzonRows_(daily,1,12,4);
    if(JSON.stringify(sellmonitorGithubOzonNormalizeRows_(newDaily))!==JSON.stringify(sellmonitorGithubOzonNormalizeRows_(dailyRows)))throw new Error('OZON_DAILY_READBACK_MISMATCH:'+cfg.name);
    if(String(summarySheet.getRange('A2').getValue()||'')!==newSummaryNote)throw new Error('OZON_SUMMARY_NOTE_READBACK_MISMATCH:'+cfg.name);
    var readSkuNorm=sellmonitorGithubOzonNormalizeRows_(newSku,true), expectedSkuNorm=sellmonitorGithubOzonNormalizeRows_(agg.products,true);
    if(JSON.stringify(readSkuNorm)!==JSON.stringify(expectedSkuNorm)){
      var mismatch={row:-1,col:-1,actualType:'missing',expectedType:'missing'};
      for(var sri=0;sri<Math.max(readSkuNorm.length,expectedSkuNorm.length)&&mismatch.row<0;sri++){
        var ar=readSkuNorm[sri]||[],er=expectedSkuNorm[sri]||[];
        for(var sci=0;sci<Math.max(ar.length,er.length);sci++){
          if(JSON.stringify(ar[sci])!==JSON.stringify(er[sci])){
            mismatch={row:sri+5,col:sci+1,actualType:typeof ar[sci],expectedType:typeof er[sci]};
            break;
          }
        }
      }
      throw new Error('OZON_SKU_READBACK_MISMATCH:'+cfg.name+':row='+mismatch.row+':col='+mismatch.col+':actualType='+mismatch.actualType+':expectedType='+mismatch.expectedType);
    }
    if(JSON.stringify(sellmonitorGithubOzonNormalizeRows_(newHelper))!==JSON.stringify(sellmonitorGithubOzonNormalizeRows_(helper)))throw new Error('OZON_CHART_READBACK_MISMATCH:'+cfg.name);
    skuSheet.setFrozenRows(4);
    skuSheet.setHiddenGridlines(true);
    skuSheet.getRange(4,1,1,12).setBackground('#17365D').setFontColor('#FFFFFF').setFontWeight('bold').setWrap(true);
    skuSheet.getRange(5,2,Math.max(1,newSku.length),2).setNumberFormat('dd.mm.yyyy');
    if(newDaily.length)daily.getRange(dailyStart,2,newDaily.length,2).setNumberFormat('dd.mm.yyyy');
    if(newHelper.length>1)daily.getRange(2,12,newHelper.length-1,1).setNumberFormat('dd.mm.yyyy');
    skuSheet.getRange(5,7,Math.max(1,newSku.length),2).setNumberFormat('#,##0');
    skuSheet.getRange(5,9,Math.max(1,newSku.length),2).setNumberFormat('#,##0.###');
    var groupRanges=[];
    newSku.forEach(function(row,index){if(String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')===0)groupRanges.push('A'+(index+5)+':L'+(index+5));});
    if(groupRanges.length)skuSheet.getRangeList(groupRanges).setBackground('#D9EAF7').setFontColor('#17365D').setFontWeight('bold');
    if(!skuSheet.getFilter())skuSheet.getRange(4,1,Math.max(1,newSku.length+1),12).createFilter();
    if(lastFullDay){
      graphSheet.getCharts().forEach(function(ch){
        var oldTitle=String(ch.getOptions().get('title')||'');
        if(oldTitle.indexOf('Дни · '+cfg.name+' · Seller API: уникальные заказы ·')!==0)return;
        dailyOrderChartMatches++;
        if(oldTitle===dailyOrderChartTitle)return;
        archived+=sellmonitorGithubOzonArchive_(archive,'10_Графики_магазина','chart:'+ch.getChartId()+':title',[[oldTitle]],sourceUpdated,archiveId,ozonGridAudit);
        graphSheet.updateChart(ch.modify().setOption('title',dailyOrderChartTitle).build());
        dailyOrderChartUpdated=true;
      });
    }
    SpreadsheetApp.flush();
    var graphNoteReadback=String(graphSheet.getRange('A2').getValue()||'')===newGraphNote;
    var dailyOrderChartReadback=!lastFullDay||graphSheet.getCharts().some(function(ch){
      return String(ch.getOptions().get('title')||'')===dailyOrderChartTitle;
    });
    if(!graphNoteReadback||!dailyOrderChartReadback||(lastFullDay&&dailyOrderChartMatches!==1))throw new Error('OZON_GRAPH_FRESHNESS_READBACK_FAILED:'+cfg.name+':'+graphNoteReadback+':'+dailyOrderChartReadback+':'+dailyOrderChartMatches);
    ozonFailureStage='charts_update';ozonFailureRange='11_API_Заказы chart ranges';
    var charts=daily.getCharts();
    if(charts.length){var range=daily.getRange(1,12,helper.length,4);charts.forEach(function(ch){daily.updateChart(ch.modify().clearRanges().addRange(range).build());});}
    var articleTargets=[
      {name:'01_Дни_артикулы',kind:'day',label:'Дни'},
      {name:'02_Недели_артикулы',kind:'week',label:'Недели'},
      {name:'03_Месяцы_артикулы',kind:'month',label:'Месяцы'}
    ];
    var articleViews=[];
    ozonFailureStage='article_view_write';ozonFailureRange='article views 01/02/03';
    articleTargets.forEach(function(target){
      var view=ss.getSheetByName(target.name);
      if(!view)throw new Error('OZON_ARTICLE_TAB_MISSING:'+target.name);
      var totalLabel='ИТОГО МАГАЗИНА · '+(target.kind==='day'?'ДЕНЬ':target.kind==='week'?'НЕДЕЛЯ':'МЕСЯЦ');
      var viewRows=agg.products.filter(function(row){return String(row[0]||'')===(target.kind==='day'?'День':target.kind==='week'?'Неделя':'Месяц')||String(row[0]||'')===totalLabel;});
      if(!viewRows.length)throw new Error('OZON_ARTICLE_PERIOD_EMPTY:'+target.kind+':'+cfg.name);
      var viewTitle=['Заказы Ozon по артикулам · '+target.label+' · '+cfg.name];
      var viewDescription=['Источник: Ozon Seller API через GitHub; все страницы FBO/FBS; строка итога магазина стоит перед товарами каждого периода.'];
      var viewCoverage=['Покрытие '+agg.minDay+' — '+agg.maxDay+'; текущий и неполный период отмечен в «Состояние периода». Финансы и реклама на уровне артикула не предоставляются этим источником.'];
      var viewHeader=skuHeader;
      var oldLast=Math.max(1,view.getLastRow()),oldWidth=Math.max(12,view.getLastColumn());
      var oldViewValues=view.getRange(1,1,oldLast,oldWidth).getValues(),oldViewFormulas=view.getRange(1,1,oldLast,oldWidth).getFormulas();
      var oldView=oldViewValues.map(function(row,rowIndex){return row.map(function(value,columnIndex){return {value:value,formula:oldViewFormulas[rowIndex][columnIndex]};});});
      var oldBody=oldLast>4?view.getRange(5,1,oldLast-4,12).getValues():[];
      var oldHeader=view.getRange(4,1,1,12).getDisplayValues()[0];
      var oldMeta=view.getRange(1,1,3,1).getDisplayValues().map(function(r){return String(r[0]||'');});
      var datesTyped=oldBody.every(function(row){return row[1] instanceof Date&&row[2] instanceof Date;});
      var storedViewRows=viewRows.map(function(row){var copy=row.slice();[1,2].forEach(function(column){var parts=String(copy[column]||'').split('-').map(Number);copy[column]=new Date(Date.UTC(parts[0],parts[1]-1,parts[2],12,0,0));});return copy;});
      var sameView=datesTyped&&JSON.stringify(oldHeader)===JSON.stringify(viewHeader)&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows,true))&&
        oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];
      if(!sameView){
        var viewArchiveId=archiveId;
        var archiveColNumber=oldWidth,archiveColName='';while(archiveColNumber>0){var archiveRemainder=(archiveColNumber-1)%26;archiveColName=String.fromCharCode(65+archiveRemainder)+archiveColName;archiveColNumber=Math.floor((archiveColNumber-1)/26);}
        var viewNeed=4+viewRows.length,archiveViewRows=[],archiveViewOffsets=[];
        for(var archiveRowIndex=0;archiveRowIndex<oldLast;archiveRowIndex++){
          var archiveOldRow=oldView[archiveRowIndex],archiveNextValues=[];
          for(var archiveColumnIndex=0;archiveColumnIndex<oldWidth;archiveColumnIndex++)archiveNextValues.push('');
          if(archiveRowIndex===0)archiveNextValues[0]=viewTitle[0];
          else if(archiveRowIndex===1)archiveNextValues[0]=viewDescription[0];
          else if(archiveRowIndex===2)archiveNextValues[0]=viewCoverage[0];
          else if(archiveRowIndex===3)viewHeader.forEach(function(value,columnIndex){if(columnIndex<oldWidth)archiveNextValues[columnIndex]=value;});
          else if(archiveRowIndex>=4&&archiveRowIndex<viewNeed)storedViewRows[archiveRowIndex-4].forEach(function(value,columnIndex){if(columnIndex<oldWidth)archiveNextValues[columnIndex]=value;});
          var archiveNextRow=archiveNextValues.map(function(value){return {value:value,formula:''};});
          var archiveHadOld=archiveOldRow.some(function(cell){return cell&&(String(cell.formula||'')!==''||(cell.value!==''&&cell.value!==null&&cell.value!==undefined));});
          if(archiveHadOld&&JSON.stringify(archiveOldRow)!==JSON.stringify(archiveNextRow)){
            archiveViewRows.push(archiveOldRow);archiveViewOffsets.push(archiveRowIndex+1);
          }
        }
        if(archiveViewRows.length){
          var offsetRanges=[],offsetStart=null,offsetEnd=null;
          archiveViewOffsets.forEach(function(offset){
            if(offsetStart===null){offsetStart=offset;offsetEnd=offset;return;}
            if(offset===offsetEnd+1){offsetEnd=offset;return;}
            offsetRanges.push(offsetStart===offsetEnd?String(offsetStart):String(offsetStart)+'-'+String(offsetEnd));
            offsetStart=offset;offsetEnd=offset;
          });
          if(offsetStart!==null)offsetRanges.push(offsetStart===offsetEnd?String(offsetStart):String(offsetStart)+'-'+String(offsetEnd));
          var archiveRange='A1:'+archiveColName+oldLast+';changed_rows='+offsetRanges.join(',');
          archived+=sellmonitorGithubOzonArchive_(archive,target.name,archiveRange,archiveViewRows,sourceUpdated,viewArchiveId,ozonGridAudit,archiveViewOffsets);
        }
        sellmonitorGithubOzonEnsureRows_(view,viewNeed,{stage:'article_view_write',target_range:target.name+'!A1:L'+viewNeed},ozonGridAudit);
        if(view.getFilter())view.getFilter().remove();
        view.getRange(1,1,Math.max(oldLast,viewNeed),oldWidth).clearContent();
        view.getRange(1,1,3,1).setValues([[viewTitle[0]],[viewDescription[0]],[viewCoverage[0]]]);
        view.getRange(4,1,1,12).setValues([viewHeader]);
        view.getRange(5,1,storedViewRows.length,12).setValues(storedViewRows);
        view.setFrozenRows(4);
        view.setHiddenGridlines(true);
        view.getRange(4,1,1,12).setBackground('#17365D').setFontColor('#FFFFFF').setFontWeight('bold').setWrap(true);
        view.getRange(5,2,viewRows.length,2).setNumberFormat('dd.mm.yyyy');
        view.getRange(5,7,viewRows.length,2).setNumberFormat('#,##0');
        view.getRange(5,9,viewRows.length,2).setNumberFormat('#,##0.###');
        var viewGroupRanges=[];
        viewRows.forEach(function(row,index){if(String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')===0)viewGroupRanges.push('A'+(index+5)+':L'+(index+5));});
        if(viewGroupRanges.length)view.getRangeList(viewGroupRanges).setBackground('#D9EAF7').setFontColor('#17365D').setFontWeight('bold');
        view.getRange(4,1,viewRows.length+1,12).createFilter();
      }
      for(var metaRow=1;metaRow<=3;metaRow++){
        var metaRange=view.getRange(metaRow,1,1,12),metaMerges=metaRange.getMergedRanges();
        var exactMerge=metaMerges.some(function(m){return m.getRow()===metaRow&&m.getColumn()===1&&m.getNumRows()===1&&m.getNumColumns()===12;});
        if(!exactMerge){
          if(metaMerges.length)throw new Error('OZON_ARTICLE_META_MERGE_CONFLICT:'+cfg.name+':'+target.name+':'+metaRow);
          var extraMetaValues=view.getRange(metaRow,2,1,11).getValues()[0];
          if(extraMetaValues.some(function(v){return v!==''&&v!==null;}))throw new Error('OZON_ARTICLE_META_MERGE_WOULD_OVERWRITE:'+cfg.name+':'+target.name+':'+metaRow);
          metaRange.merge();
        }
      }
      view.setColumnWidth(1,175);view.setColumnWidth(2,112);view.setColumnWidth(3,112);view.setColumnWidth(4,150);
      view.setColumnWidth(5,115);view.setColumnWidth(6,330);view.setColumnWidth(7,132);view.setColumnWidth(8,148);
      view.setColumnWidth(9,86);view.setColumnWidth(10,104);view.setColumnWidth(11,285);view.setColumnWidth(12,215);
      view.setRowHeight(1,32);view.setRowHeight(2,38);view.setRowHeight(3,34);view.setRowHeight(4,44);
      view.getRange(1,1,1,12).setBackground('#D9EAF7').setFontColor('#17365D').setFontWeight('bold').setFontSize(14).setVerticalAlignment('middle');
      view.getRange(2,1,1,12).setBackground('#EEF3F8').setFontColor('#44546A').setFontSize(9).setWrap(true).setVerticalAlignment('middle');
      view.getRange(3,1,1,12).setBackground('#FFF2CC').setFontColor('#7F6000').setFontSize(9).setWrap(true).setVerticalAlignment('middle');
      var checkedView=sellmonitorGithubOzonRows_(view,5,1,12);
      if(JSON.stringify(sellmonitorGithubOzonNormalizeRows_(checkedView,true))!==JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows,true)))throw new Error('OZON_ARTICLE_READBACK_MISMATCH:'+cfg.name+':'+target.name);
      articleViews.push({sheet:target.name,rows:checkedView.length,sha256:sellmonitorGithubOzonHash_(checkedView),readback:true});
    });
    var log=ss.getSheetByName('14_API_Заказы_Журнал');
    if(!log){log=ss.insertSheet('14_API_Заказы_Журнал');log.getRange(1,1,1,12).setValues([['Время запуска','Магазин','Источник','Последний успешный экспорт','Строк источника','Период с','Период по','Строк сводки','Строк SKU','Строк в архиве','SHA-256 сводки','Проверка']]);}
    else if(log.getLastRow()===0)log.getRange(1,1,1,12).setValues([['Время','Магазин','Источник','Время изменения источника','Строк источника','Период с','Период по','Строк сводки','Строк SKU','Строк в архиве','SHA-256 сводки','Проверка']]);
    var finalHash=sellmonitorGithubOzonHash_({source_key:sourceKey,summary:newDaily,products:newSku,helper:newHelper,store_helpers:ozonStoreHelperChecks,articleViews:articleViews,summary_note:newSummaryNote,graph_note:newGraphNote,daily_order_chart_title:lastFullDay?dailyOrderChartTitle:''});
    var articleLog=articleViews.map(function(x){return x.sheet+'='+x.rows+' строк; SHA-256='+x.sha256;}).join('; ');
    logStatus+='; стабильный ключ='+sourceKey;
    var logStatus=(apiMode?'OK: FBO/FBS API; все страницы периода получены; запись перечитана':'OK: запись и чтение сводки совпали; пустые дни не заменены нулями')+'; листы дней/недель/месяцев перечитаны: '+articleLog+(ozonStoreHelperChecks.length?'; магазинские 06/07/08 readback: '+ozonStoreHelperChecks.map(function(x){return x.sheet+'='+x.periods+' периодов; SHA-256='+x.sha256;}).join(', '):'');
    var logRow=[new Date(),cfg.name,apiMode?'Ozon Seller API через GitHub':SMC_OZON_SUMMARY.sourceSheet,sourceUpdated,agg.sourceRows,agg.minDay,agg.maxDay,newDaily.length,newSku.length,archived,finalHash,logStatus];
    var logAt=log.getLastRow()+1;sellmonitorGithubOzonEnsureRows_(log,logAt,{stage:'journal_write',target_range:'14_API_Заказы_Журнал!A'+logAt+':L'+logAt},ozonGridAudit);log.getRange(logAt,1,1,12).setValues([logRow]);
    var logRead=log.getRange(logAt,1,1,12).getValues()[0];
    if(String(logRead[10])!==finalHash||String(logRead[11])!==logRow[11])throw new Error('OZON_LOG_READBACK_MISMATCH:'+cfg.name);
    results.push({store:cfg.name,ok:true,source_rows:agg.sourceRows,source_min:agg.minDay,source_max:agg.maxDay,daily_rows:newDaily.length,sku_rows:newSku.length,article_views:articleViews,store_helpers:ozonStoreHelperChecks,archived_rows:archived,source_last_success:sourceUpdated,source_key:sourceKey,sha256:finalHash,readback:true,grid_cells_before:ozonGridCellsBefore,grid_cells_after:sellmonitorGithubOzonWorkbookGridCells_(ss),grid_audit:ozonGridAudit,graph_note_readback:graphNoteReadback,daily_order_chart_title:dailyOrderChartTitle,daily_order_chart_updated:dailyOrderChartUpdated,daily_order_chart_readback:dailyOrderChartReadback,charts:charts.length});
    } catch(err) {
      var failureGridCellsAfter=null;try{if(ss)failureGridCellsAfter=sellmonitorGithubOzonWorkbookGridCells_(ss);}catch(gridErr){}
      results.push({store:cfg.name,ok:false,error:String(err && err.message || err),failure_stage:ozonFailureStage,target_range:ozonFailureRange,source_key:sourceKey||null,source_updated:sourceUpdated,grid_cells_before:ozonGridCellsBefore,grid_cells_after:failureGridCellsAfter,grid_audit:ozonGridAudit});
    }
  });
  var expectedStores=apiMode?1:Object.keys(SMC_OZON_SUMMARY.stores).length;
  return {ok:results.length===expectedStores&&results.every(function(x){return x.ok===true;}),action:'publish_ozon_summary_orders',target_cabinet:targetCabinet,source_id:SMC_OZON_SUMMARY.sourceId,source_rows:records.length,ignored_rows:ignored,source_updated:sourceUpdated,source_status:sourceStatus,source_fallback_used:sourceFallback,source_activity_verified:sourceActivityVerified,api_pages_complete:apiPagesComplete,stores:results};
}


var SMC_WB_INNER_SUMMARY_V1 = Object.freeze({
  registryId:'1E7HSGJgamzKZkdNdDNyp0f1iI2mLhhbpfi04-sOytBs',
  registrySheet:'Части',
  stores:{
    air_wb:{name:'AIR',id:'1-j79hqo5cKfz72SVqWzgFTV4eJeaNH2W5RsPr1P4rNg'},
    hozyayushka_wb:{name:'Хозяюшка',id:'1H_UpoQa0ZsY3hnnS6R4cM2xXiqezFRYa0ZDLhVYfZbQ'},
    sanych_wb:{name:'Саныч',id:'1kdeQ-N80Ul0WvekuPxM1QS8FRz0I3g5eOpsgcK0g9Ls'}
  },
  tabs:{day:'90_SM_Факт_Дни',week:'91_SM_Факт_Недели',month:'92_SM_Факт_Месяцы',archive:'93_SM_Факт_Архив',log:'94_SM_Факт_Журнал'},
  chunk:2000
});

function sellmonitorGithubWbInnerDateKey_(v,tz){
  if(v instanceof Date&&!isNaN(v.getTime()))return Utilities.formatDate(v,tz,'yyyy-MM-dd');
  if(typeof v==='number'&&isFinite(v))return Utilities.formatDate(new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000),tz,'yyyy-MM-dd');
  var s=String(v==null?'':v).trim();
  var m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m)return m[1]+'-'+m[2]+'-'+m[3];
  var d=new Date(s);
  return isNaN(d.getTime())?'':Utilities.formatDate(d,tz,'yyyy-MM-dd');
}

function sellmonitorGithubWbInnerAddDays_(key,n){
  var p=key.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0],p[1]-1,p[2]+n)),'UTC','yyyy-MM-dd');
}

function sellmonitorGithubWbInnerWeekStart_(key){
  var p=key.split('-').map(Number),d=new Date(Date.UTC(p[0],p[1]-1,p[2]));
  return sellmonitorGithubWbInnerAddDays_(key,-((d.getUTCDay()+6)%7));
}

function sellmonitorGithubWbInnerMonthStart_(key){return key.substring(0,7)+'-01';}

function sellmonitorGithubWbInnerRowKey_(grain,period,storeId,nmId){
  return grain+'|'+period+'|'+storeId+'|'+String(nmId||'');
}

function sellmonitorGithubWbInnerBuildRows_(sourceRows,headers,storeId,tz,onlyGrain){
  var grainFilter=onlyGrain===true?'day':(['day','week','month'].indexOf(String(onlyGrain||''))>=0?String(onlyGrain):'');
  var metricHeaders=headers.slice(8,38), items={};
  var sourceMin='',sourceMax='',factualDays={},partialDays={},sourceRowsCount=0;
  var idIx=headers.indexOf('nmId'), articleIx=headers.indexOf('seller_article'), dayIx=headers.indexOf('period_from');
  var trustIx=headers.indexOf('trust_status'), sourceIx=headers.indexOf('source'), loadedIx=headers.indexOf('loaded_at');
  var recordIx=headers.indexOf('record_key'),groupIx=headers.indexOf('product_group'),subgroupIx=headers.indexOf('product_subgroup');
  if(idIx<0||articleIx<0||dayIx<0||trustIx<0||sourceIx<0||loadedIx<0||recordIx<0||groupIx<0||subgroupIx<0)throw new Error('WB_INNER_FACTS_SCHEMA_MISMATCH');
  sourceRows.forEach(function(r){
    var day=sellmonitorGithubWbInnerDateKey_(r[dayIx],tz),nm=String(r[idIx]||'').trim(),shop=String(r[0]||'').trim();
    if(!day||!nm||shop!==storeId)return;
    var trust=String(r[trustIx]||'').trim(), recordKey=String(r[recordIx]||'').trim();
    if(!recordKey)throw new Error('WB_INNER_RECORD_KEY_MISSING');
    if(!items[recordKey]){
      var m=r.slice(8,38).map(function(v){return v===''||v==null?'':(typeof v==='number'?v:(isFinite(Number(v))?Number(v):''));});
      items[recordKey]={day:day,nm:nm,article:String(r[articleIx]||''),productGroup:String(r[groupIx]||''),productSubgroup:String(r[subgroupIx]||''),metrics:m,trust:trust,source:String(r[sourceIx]||''),loaded:r[loadedIx]||'',recordKey:recordKey};
      sourceRowsCount++;
      if(!sourceMin||day<sourceMin)sourceMin=day;
      if(!sourceMax||day>sourceMax)sourceMax=day;
      if(/FACTUAL/.test(trust))factualDays[day]=true;else if(/PARTIAL|PRELIM/.test(trust))partialDays[day]=true;
    }
  });
  // A day with any partial source row is not counted as exact.
  Object.keys(partialDays).forEach(function(day){delete factualDays[day];});
  var dayRows=[],weekGroups={},monthGroups={};
  Object.keys(items).forEach(function(k){
    var x=items[k],periodEnd=sellmonitorGithubWbInnerAddDays_(x.day,0);
    if(grainFilter!=='week'&&grainFilter!=='month')dayRows.push(['ДЕНЬ',x.day,periodEnd,1,1,storeId,x.nm,x.article,x.productGroup,x.productSubgroup].concat(x.metrics,[x.trust,x.source,x.loaded,sellmonitorGithubWbInnerRowKey_('D',x.day,storeId,x.nm)]));
    if(grainFilter==='day')return;
    var ws=sellmonitorGithubWbInnerWeekStart_(x.day),ms=sellmonitorGithubWbInnerMonthStart_(x.day),wk=ws+'|'+x.nm,mk=ms+'|'+x.nm;
    if(grainFilter!=='month'){
      if(!weekGroups[wk])weekGroups[wk]={grain:'НЕДЕЛЯ',start:ws,end:sellmonitorGithubWbInnerAddDays_(ws,6),store:storeId,nm:x.nm,article:x.article,group:x.productGroup,subgroup:x.productSubgroup,items:[],dates:{}};
      weekGroups[wk].items.push(x);weekGroups[wk].dates[x.day]=1;
    }
    if(grainFilter!=='week'){
      if(!monthGroups[mk])monthGroups[mk]={grain:'МЕСЯЦ',start:ms,end:Utilities.formatDate(new Date(Date.UTC(Number(ms.slice(0,4)),Number(ms.slice(5,7)),0)),'UTC','yyyy-MM-dd'),store:storeId,nm:x.nm,article:x.article,group:x.productGroup,subgroup:x.productSubgroup,items:[],dates:{}};
      monthGroups[mk].items.push(x);monthGroups[mk].dates[x.day]=1;
    }
  });
  function rollup_(g,grain){
    var days=Object.keys(g.dates).length, expected=(new Date(Date.UTC(Number(g.start.slice(0,4)),Number(g.start.slice(5,7))-1,Number(g.start.slice(8,10)))).getTime());
    var expectedDays=grain==='НЕДЕЛЯ'?7:(new Date(Date.UTC(Number(g.start.slice(0,4)),Number(g.start.slice(5,7)),0)).getUTCDate());
    var sums=new Array(metricHeaders.length).fill(0),seen=new Array(metricHeaders.length).fill(0),last=g.items.slice().sort(function(a,b){return a.day<b.day?-1:1;}).pop(),anyPartial=false,allExact=true,source='',loaded='',metricCoverageIncomplete=false;
    var ix={};metricHeaders.forEach(function(h,i){ix[h]=i;});
    var requiredNames=['orders_qty','orders_revenue_rub','net_sales_qty','returns_qty','returns_revenue_rub','revenue_rub','customer_revenue_rub','marketplace_discount_rub','prime_cost_rub','commission_rub','logistic_rub','delivery_logistic_rub','return_logistic_rub','storage_rub','ad_rub','fines_rub','paid_acceptance_rub','deduction_rub','tax_rub','expenses_total_rub','profit_rub','payout_rub'];
    var requiredIndexes={};
    requiredNames.forEach(function(h){var idx=metricHeaders.indexOf(h);if(idx<0)metricCoverageIncomplete=true;else requiredIndexes[idx]=true;});
    var salesIx=ix.net_sales_qty,returnsIx=ix.returns_qty;
    g.items.forEach(function(it){
      if(/PARTIAL|PRELIM/.test(it.trust))anyPartial=true;
      if(!/FACTUAL/.test(it.trust))allExact=false;
      if(it.source)source=it.source;
      if(it.loaded&&(!loaded||String(it.loaded)>String(loaded)))loaded=it.loaded;
      var exactRow=/FACTUAL/.test(String(it.trust||''));
      var salesValue=salesIx==null?'':it.metrics[salesIx],returnsValue=returnsIx==null?'':it.metrics[returnsIx];
      var noSales=salesValue!==''&&salesValue!=null&&isFinite(Number(salesValue))&&Number(salesValue)===0;
      var noReturns=returnsValue!==''&&returnsValue!=null&&isFinite(Number(returnsValue))&&Number(returnsValue)===0;
      it.metrics.forEach(function(v,i){
        var header=metricHeaders[i];
        // Sellmonitor leaves sale revenue and SPP blank on exact no-sale/no-return days.
        // Treat only those structurally empty exact-day fields as zero; partial rows stay unknown.
        if((v===''||v==null)&&exactRow){
          if(noSales&&noReturns&&(header==='revenue_rub'||header==='customer_revenue_rub'||header==='marketplace_discount_rub'))v=0;
          else if(noReturns&&header==='returns_revenue_rub')v=0;
        }
        if(requiredIndexes[i]&&(v===''||v==null||typeof v==='boolean'||!isFinite(Number(v))))metricCoverageIncomplete=true;
        if(v!==''&&v!=null&&typeof v!=='boolean'&&isFinite(Number(v))){sums[i]+=Number(v);seen[i]++;}
      });
    });
    var vals=metricHeaders.map(function(h,i){return seen[i]===g.items.length?sums[i]:'';});
    var profit=ix.profit_rub!=null?vals[ix.profit_rub]:'',revenue=ix.revenue_rub!=null?vals[ix.revenue_rub]:'',expenses=ix.expenses_total_rub!=null?vals[ix.expenses_total_rub]:'',sales=ix.net_sales_qty!=null?vals[ix.net_sales_qty]:'';
    if(ix.margin!=null)vals[ix.margin]=typeof profit==='number'&&typeof revenue==='number'&&revenue!==0?profit/revenue:'';
    if(ix.roi!=null)vals[ix.roi]=typeof profit==='number'&&typeof expenses==='number'&&expenses!==0?profit/expenses:'';
    if(ix.buyout!=null)vals[ix.buyout]='';
    if(ix.avg_profit_per_unit_rub!=null)vals[ix.avg_profit_per_unit_rub]=typeof profit==='number'&&typeof sales==='number'&&sales!==0?profit/sales:'';
    if(ix.stock_qty_snapshot!=null)vals[ix.stock_qty_snapshot]=last?last.metrics[ix.stock_qty_snapshot]:'';
    if(ix.stock_prime_cost_snapshot_rub!=null)vals[ix.stock_prime_cost_snapshot_rub]=last?last.metrics[ix.stock_prime_cost_snapshot_rub]:'';
    var status=anyPartial?'PRELIMINARY':(allExact&&days===expectedDays&&!metricCoverageIncomplete?'FACTUAL_COMPLETE':'PARTIAL_COVERAGE');
    return [grain,g.start,g.end,days,expectedDays,g.store,g.nm,g.article,g.group,g.subgroup].concat(vals,[status,source,loaded,sellmonitorGithubWbInnerRowKey_(grain==='НЕДЕЛЯ'?'W':'M',g.start,g.store,g.nm)]);
  }
  var weekRows=(grainFilter==='day'||grainFilter==='month')?[]:Object.keys(weekGroups).map(function(k){return rollup_(weekGroups[k],'НЕДЕЛЯ');});
  var monthRows=(grainFilter==='day'||grainFilter==='week')?[]:Object.keys(monthGroups).map(function(k){return rollup_(monthGroups[k],'МЕСЯЦ');});
  dayRows.sort(function(a,b){return String(a[1])===String(b[1])?String(a[6]).localeCompare(String(b[6])):String(a[1]).localeCompare(String(b[1]));});
  weekRows.sort(function(a,b){return String(a[1])===String(b[1])?String(a[6]).localeCompare(String(b[6])):String(a[1]).localeCompare(String(b[1]));});
  monthRows.sort(function(a,b){return String(a[1])===String(b[1])?String(a[6]).localeCompare(String(b[6])):String(a[1]).localeCompare(String(b[1]));});
  return {day:dayRows,week:weekRows,month:monthRows,metricHeaders:metricHeaders,sourceRows:sourceRowsCount,min:sourceMin,max:sourceMax,factualDays:Object.keys(factualDays).length,partialDays:Object.keys(partialDays).length};
}

function sellmonitorGithubWbInnerEnsureSheet_(ss,name,headers){
  var sh=ss.getSheetByName(name);
  if(!sh)sh=ss.insertSheet(name);
  if(sh.getLastRow()===0)sh.getRange(1,1,1,headers.length).setValues([headers]);
  else{
    var existing=sh.getRange(1,1,1,headers.length).getDisplayValues()[0],firstMismatch=-1;
    for(var i=0;i<headers.length;i++){
      if(String(existing[i]||'')!==String(headers[i])){
        firstMismatch=i;break;
      }
    }
    if(firstMismatch>=0){
      // Safe additive migration: repair only missing trailing headers when all
      // prior headers match and the affected trailing columns contain no data.
      if(firstMismatch===0||existing.slice(0,firstMismatch).some(function(v,i){return String(v||'')!==String(headers[i]);}))
        throw new Error('WB_INNER_TARGET_SCHEMA_MISMATCH:'+name);
      if(existing.slice(firstMismatch).some(function(v){return String(v||'')!=='';}))
        throw new Error('WB_INNER_TARGET_SCHEMA_MISMATCH:'+name);
      var dataRows=Math.max(0,sh.getLastRow()-1),trailingWidth=headers.length-firstMismatch;
      if(dataRows){
        var trailingData=sh.getRange(2,firstMismatch+1,dataRows,trailingWidth).getDisplayValues();
        if(trailingData.some(function(row){return row.some(function(v){return String(v||'')!=='';});}))
          throw new Error('WB_INNER_TARGET_SCHEMA_MISMATCH:'+name);
      }
      sh.getRange(1,firstMismatch+1,1,trailingWidth).setValues([headers.slice(firstMismatch)]);
    }
  }
  sh.setFrozenRows(1);
  sh.getRange(1,1,1,headers.length).setFontWeight('bold').setBackground('#234f6e').setFontColor('#ffffff');
  return sh;
}

function sellmonitorGithubWbInnerUpsert_(ss,sh,headers,rows,storeName){
  var keyCol=headers.length,last=sh.getLastRow(),old=last>1?sh.getRange(2,1,last-1,keyCol).getValues():[],map={},duplicates=0;
  old.forEach(function(r,i){var k=String(r[keyCol-1]||'');if(!k)return;if(map[k])duplicates++;map[k]=i+2;});
  if(duplicates)throw new Error('WB_INNER_TARGET_DUPLICATE_KEYS:'+sh.getName()+':'+duplicates);
  var archive=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.archive,['Время архива','Лист','record_key','Старая строка JSON']);
  var newRows=[],changedRows=[],archiveRows=[],archived=0,skippedIncomplete=0,verifiedRows=[];
  rows.forEach(function(r){
    var key=String(r[keyCol-1]||''),at=map[key];
    if(!at){newRows.push(r);verifiedRows.push(r);return;}
    var prior=old[at-2],priorStatus=String(prior[keyCol-4]||''),nextStatus=String(r[keyCol-4]||'');
    if(/^FACTUAL/.test(priorStatus)&&!/^FACTUAL/.test(nextStatus)){skippedIncomplete++;verifiedRows.push(prior);return;}
    var sameData=prior.slice(0,keyCol-2).concat(prior.slice(keyCol-1)).join('\u001f')===r.slice(0,keyCol-2).concat(r.slice(keyCol-1)).join('\u001f');
    if(!sameData){archiveRows.push([new Date(),sh.getName(),key,JSON.stringify(prior)]);changedRows.push({row:at,values:r});verifiedRows.push(r);}
    else verifiedRows.push(prior);
  });
  if(archiveRows.length){var ar=archive.getLastRow()+1;if(ar+archiveRows.length-1>archive.getMaxRows())archive.insertRowsAfter(archive.getMaxRows(),Math.max(100,ar+archiveRows.length-1-archive.getMaxRows()));archive.getRange(ar,1,archiveRows.length,4).setValues(archiveRows);archived=archiveRows.length;}
  changedRows.sort(function(a,b){return a.row-b.row;});
  var i=0;
  while(i<changedRows.length){var j=i+1;while(j<changedRows.length&&changedRows[j].row===changedRows[j-1].row+1)j++;sh.getRange(changedRows[i].row,1,j-i,keyCol).setValues(changedRows.slice(i,j).map(function(x){return x.values;}));i=j;}
  if(newRows.length){
    var atNew=sh.getLastRow()+1;
    for(var n=0;n<newRows.length;n+=SMC_WB_INNER_SUMMARY_V1.chunk){
      var part=newRows.slice(n,n+SMC_WB_INNER_SUMMARY_V1.chunk),need=atNew+part.length-1;
      if(need>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),Math.max(100,need-sh.getMaxRows()));
      sh.getRange(atNew,1,part.length,keyCol).setValues(part);atNew+=part.length;
    }
  }
  SpreadsheetApp.flush();
  var finalLast=sh.getLastRow(),final=finalLast>1?sh.getRange(2,1,finalLast-1,keyCol).getValues():[],seen={},finalMap={},min='',max='';
  final.forEach(function(r){var k=String(r[keyCol-1]||'');if(!k)throw new Error('WB_INNER_TARGET_EMPTY_KEY:'+sh.getName());if(seen[k])throw new Error('WB_INNER_READBACK_DUPLICATE:'+sh.getName());seen[k]=true;finalMap[k]=r;var d=String(r[1]||'');if(!min||d<min)min=d;if(!max||d>max)max=d;});
  var verified=0;
  verifiedRows.forEach(function(r){var k=String(r[keyCol-1]||''),rb=finalMap[k];if(!rb)throw new Error('WB_INNER_READBACK_MISSING:'+sh.getName()+':'+k);if(rb.join('|')!==r.join('|'))throw new Error('WB_INNER_READBACK_MISMATCH:'+sh.getName()+':'+k);verified++;});
  if(final.length!==Object.keys(finalMap).length)throw new Error('WB_INNER_READBACK_COUNT_MISMATCH:'+sh.getName());
  if(final.length>1){
    var fmts=new Array(keyCol).fill('');fmts[1]='dd.mm.yyyy';fmts[2]='dd.mm.yyyy';
    headers.forEach(function(h,i){if(/_rub$/.test(String(h)))fmts[i]='#,##0.00';else if(/^(margin|roi|buyout)$/.test(String(h)))fmts[i]='0.0%';else if(/(_qty|_count)$/.test(String(h)))fmts[i]='#,##0.##';});
    var fmtStart=-1,fmtCurrent='';for(var fi=0;fi<=fmts.length;fi++){var fmt=fi<fmts.length?fmts[fi]:'';if(fmt!==fmtCurrent){if(fmtCurrent)sh.getRange(2,fmtStart+1,final.length,fi-fmtStart).setNumberFormat(fmtCurrent);fmtCurrent=fmt;fmtStart=fi;}}
    if(!sh.getFilter())sh.getRange(1,1,finalLast,keyCol).createFilter();
  }
  var digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(final),Utilities.Charset.UTF_8).map(function(b){var v=(b<0?b+256:b).toString(16);return v.length===1?'0'+v:v;}).join('');
  return {sheet:sh.getName(),rows:final.length,new_rows:newRows.length,changed_rows:changedRows.length,archived_rows:archived,skipped_incomplete_rows:skippedIncomplete,min:min,max:max,verified:verified,sha256:digest};
}

function sellmonitorGithubPublishWbInnerPeriods_(onlyStore,requestedPhase){
  var targetStore=String(onlyStore||'all').trim()||'all';
  var storeKeys=Object.keys(SMC_WB_INNER_SUMMARY_V1.stores);
  if(targetStore!=='all'&&storeKeys.indexOf(targetStore)<0)throw new Error('WB_INNER_UNKNOWN_STORE:'+targetStore);
  var all=targetStore==='all',leaseKey='SMC_WB_INNER_PUBLISH_LEASE_V2_'+(all?'ALL':targetStore);
  var conflictKeys=['SMC_WB_INNER_PUBLISH_LEASE_V1','SMC_WB_INNER_PUBLISH_LEASE_V2_ALL'];
  if(all)storeKeys.forEach(function(shop){conflictKeys.push('SMC_WB_INNER_PUBLISH_LEASE_V2_'+shop);});
  else conflictKeys.push('SMC_WB_INNER_PUBLISH_LEASE_V2_'+targetStore);
  var leaseProps=PropertiesService.getScriptProperties(),leaseToken=Utilities.getUuid(),claimLock=LockService.getUserLock();
  function busy(error,retry){
    return {ok:false,action:'publish_wb_inner_periods',phase:String(requestedPhase||'all'),stores:[{store:targetStore,ok:false,error:error,retry_after_seconds:retry}]};
  }
  if(!claimLock.tryLock(5000))return busy('WB_INNER_PUBLISH_GATE_BUSY',10);
  var claimed=false;
  try{
    var now=Date.now();
    for(var i=0;i<conflictKeys.length;i++){
      var active=null;
      try{active=JSON.parse(leaseProps.getProperty(conflictKeys[i])||'null');}catch(ignored){}
      if(active&&Number(active.expiresAt)>now){
        var retry=Math.max(1,Math.ceil((Number(active.expiresAt)-now)/1000)+2);
        return busy('WB_INNER_PUBLISH_LOCK_BUSY',Math.min(600,retry));
      }
    }
    leaseProps.setProperty(leaseKey,JSON.stringify({token:leaseToken,expiresAt:now+10*60*1000,target:targetStore}));
    claimed=true;
  }finally{claimLock.releaseLock();}
  try{return sellmonitorGithubPublishWbInnerPeriodsUnlocked_(all?null:targetStore,requestedPhase);}
  finally{
    if(claimed){
      var releaseLock=LockService.getUserLock();
      if(releaseLock.tryLock(5000)){
        try{
          var current=null;
          try{current=JSON.parse(leaseProps.getProperty(leaseKey)||'null');}catch(ignored){}
          if(current&&current.token===leaseToken)leaseProps.deleteProperty(leaseKey);
        }finally{releaseLock.releaseLock();}
      }
    }
  }
}
function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(onlyStore,requestedPhase){
  var phase=String(requestedPhase||'all').trim()||'all';
  var dayMonthMatch=phase.match(/^rnp_day_(\d{4}_\d{2})$/);
  var dayRangeMatch=phase.match(/^rnp_day_(\d{4})_(\d{2})_(\d{2})_(\d{2})$/);
  if(['all','summary','rnp_day','rnp_week','rnp_month','dashboard'].indexOf(phase)<0&&!dayMonthMatch&&!dayRangeMatch)throw new Error('WB_INNER_UNKNOWN_PHASE:'+phase);
  var dayMonthPrefix=dayMonthMatch?dayMonthMatch[1].replace('_','-'):'';
  var dayRangeStart=dayRangeMatch?dayRangeMatch[1]+'-'+dayRangeMatch[2]+'-'+dayRangeMatch[3]:'';
  var dayRangeEnd=dayRangeMatch?dayRangeMatch[1]+'-'+dayRangeMatch[2]+'-'+dayRangeMatch[4]:'';
  var reg=SpreadsheetApp.openById(SMC_WB_INNER_SUMMARY_V1.registryId).getSheetByName(SMC_WB_INNER_SUMMARY_V1.registrySheet);
  if(!reg)throw new Error('WB_INNER_REGISTRY_MISSING');
  var regLast=reg.getLastRow(),registry=regLast>1?reg.getRange(2,1,regLast-1,27).getValues():[];
  var parts={},partHeaders=['part_id','platform','shop_id','dataset','layer','period_start','period_end','part_number','schema_version','file_id','file_url','source_endpoint','source_kind','run_id','fetched_at','row_count','distinct_key_count','min_date','max_date','checksum','status','qc_status','error','supersedes_part_id','source_spreadsheet_id','source_sheet','folder_id'];
  registry.forEach(function(r){
    if(String(r[1]||'')!=='WB'||String(r[3]||'')!=='inner_finance'||!/inner_daily_rows$/.test(String(r[4]||''))||String(r[20]||'')!=='OK'||!/PASS/.test(String(r[21]||''))||!r[9])return;
    var shop=String(r[2]||''),period=sellmonitorGithubWbInnerDateKey_(r[5],Session.getScriptTimeZone()),k=shop+'|'+period,stamp=r[14] instanceof Date?r[14].getTime():Date.parse(String(r[14]||'')),old=parts[k];
    if(!old||stamp>(old.stamp||0))parts[k]={shop:shop,fileId:String(r[9]),period:period,stamp:isFinite(stamp)?stamp:0,partId:String(r[0]),expectedRows:Number(r[15]),expectedDistinct:Number(r[16]),checksum:String(r[19]||'')};
  });
  var results=[];
  var storeKeys=Object.keys(SMC_WB_INNER_SUMMARY_V1.stores);
  if(onlyStore&&storeKeys.indexOf(onlyStore)<0)throw new Error('WB_INNER_UNKNOWN_STORE:'+onlyStore);
  storeKeys.filter(function(shop){return !onlyStore||shop===onlyStore;}).forEach(function(shop){
    var cfg=SMC_WB_INNER_SUMMARY_V1.stores[shop];
    // Legacy matrix writer starts at day column O; Light uses N and separate observed layers.
    if(shop==='air_wb'){results.push({store:cfg.name,ok:false,error:'AIR_LEGACY_MATRIX_FROZEN_USE_LIGHT_PUBLISHER',phase:phase});return;}
    try{
      if(phase==='dashboard'){
        var dashboardSs=SpreadsheetApp.openById(cfg.id);
        var dashboardOnly=sellmonitorGithubWbBuildDashboard_(dashboardSs,cfg.name);
        results.push({store:cfg.name,ok:dashboardOnly&&dashboardOnly.ok===true,dashboard:dashboardOnly,phase:phase});
        return;
      }
      var chosen=Object.keys(parts).map(function(k){return parts[k];}).filter(function(p){
        if(p.shop!==shop)return false;
        var period=String(p.period||'');
        if(dayMonthMatch)return period.indexOf(dayMonthPrefix)===0;
        if(dayRangeMatch){var rangeMonth=dayRangeStart.slice(0,7);return (period>=dayRangeStart&&period<=dayRangeEnd)||(rangeMonth===dayRangeEnd.slice(0,7)&&period===rangeMonth+'-01');}
        return true;
      }).sort(function(a,b){return a.period<b.period?-1:1;});
      if(!chosen.length&&(dayMonthMatch||dayRangeMatch)){
        results.push({store:cfg.name,ok:true,phase:phase,source_parts:0,source_rows:0,no_source_data:true,rnp:{ok:true,readback:true,no_source_data:true,matrices:[{sheet:'01_Дни',rows:0,verified:0,sha256:'',no_source_data:true}]}});
        return;
      }
      if(!chosen.length)throw new Error('WB_INNER_NO_TRUSTED_PARTS:'+shop);
      var headers=null,allRows=[],sourceIds=[],sourceChecks=[];
      chosen.forEach(function(p){
        var part=SpreadsheetApp.openById(p.fileId),facts=part.getSheetByName('facts');
        if(!facts)throw new Error('WB_INNER_FACTS_TAB_MISSING:'+p.fileId);
        var last=facts.getLastRow();if(last<2)throw new Error('WB_INNER_SOURCE_FACTS_EMPTY_PART:'+p.partId);
        var h=facts.getRange(1,1,1,46).getValues()[0].map(String);
        if(headers&&JSON.stringify(headers)!==JSON.stringify(h))throw new Error('WB_INNER_SOURCE_SCHEMA_VARIANCE');
        headers=h;
        var partRows=0,partKeys={};
        for(var start=2;start<=last;start+=SMC_WB_INNER_SUMMARY_V1.chunk){
          var n=Math.min(SMC_WB_INNER_SUMMARY_V1.chunk,last-start+1);
          facts.getRange(start,1,n,46).getValues().forEach(function(r){if(r.some(function(v){return v!==''&&v!=null;})){allRows.push(r);partRows++;var rk=String(r[45]||'');if(!rk)throw new Error('WB_INNER_PART_KEY_MISSING:'+p.partId);if(partKeys[rk])throw new Error('WB_INNER_PART_DUPLICATE_KEY:'+p.partId+':'+rk);partKeys[rk]=1;}});
        }
        if(partRows!==p.expectedRows||Object.keys(partKeys).length!==p.expectedDistinct)throw new Error('WB_INNER_PART_COUNT_MISMATCH:'+p.partId+':expected='+p.expectedRows+'/'+p.expectedDistinct+':actual='+partRows+'/'+Object.keys(partKeys).length);
        sourceIds.push(p.fileId);sourceChecks.push({part_id:p.partId,rows:partRows,distinct:Object.keys(partKeys).length,checksum:p.checksum});
      });
      if(!headers||!allRows.length)throw new Error('WB_INNER_SOURCE_FACTS_EMPTY:'+shop);
      var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),!!(dayMonthMatch||dayRangeMatch));
      var metricHeaders=built.metricHeaders,head=['Период','Начало','Конец','Дней с данными','Ожидаемо дней','Магазин ID','nmId','Артикул продавца','Группа','Подгруппа'].concat(metricHeaders,['Статус источника','Источник','Загружено','Ключ']);
      var ss=SpreadsheetApp.openById(cfg.id);
      var day=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.day,head);
      var week=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.week,head);
      var month=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.month,head);
      var res={
        store:cfg.name,ok:true,phase:phase,source_parts:sourceIds.length,source_ids:sourceIds,source_checks:sourceChecks,
        source_rows:built.sourceRows,source_min:built.min,source_max:built.max,
        factual_days:built.factualDays,partial_days:built.partialDays
      };
      if(phase==='all'||phase==='summary'){
        res.day=sellmonitorGithubWbInnerUpsert_(ss,day,head,built.day,cfg.name);
        res.week=sellmonitorGithubWbInnerUpsert_(ss,week,head,built.week,cfg.name);
        res.month=sellmonitorGithubWbInnerUpsert_(ss,month,head,built.month,cfg.name);
      }
      if(phase==='all'||phase.indexOf('rnp_')===0){
        var onlyGrain=phase==='all'?'':((dayMonthMatch||dayRangeMatch)?'day':phase.slice(4));
        res.rnp=sellmonitorGithubWbInnerSyncRnpMatrices_(ss,built,cfg.name,shop,onlyGrain,dayMonthPrefix,dayRangeStart,dayRangeEnd);
      }
      if(phase==='all'||phase==='dashboard'){
        var periodChanges=phase==='all'?(res.day.new_rows+res.day.changed_rows+res.week.new_rows+res.week.changed_rows+res.month.new_rows+res.month.changed_rows):0;
        var dashboardView=ss.getSheetByName('00_Динамика'),dashboardHasCharts=!!(dashboardView&&dashboardView.getCharts().length);
        res.dashboard=(shop==='sanych_wb'&&periodChanges===0&&dashboardHasCharts)?{ok:true,skipped:true,reason:'WB_INNER_NO_PERIOD_CHANGES'}:sellmonitorGithubWbBuildDashboard_(ss,cfg.name);
      }else res.dashboard={ok:true,skipped:true,reason:'PHASE_'+phase};
      if(phase==='all'||phase==='summary'){
        var log=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.log,['Время запуска','Магазин','Источник частей','Строк фактов','Период с','Период по','Дней точных','Дней предварительных','Строк день/неделя/месяц','Новых','Изменённых','Архивировано','SHA-256']);
        var counts=[res.day.rows,res.week.rows,res.month.rows],newCount=res.day.new_rows+res.week.new_rows+res.month.new_rows,changeCount=res.day.changed_rows+res.week.changed_rows+res.month.changed_rows,archCount=res.day.archived_rows+res.week.archived_rows+res.month.archived_rows;
        var logRow=[new Date(),cfg.name,sourceIds.join(','),built.sourceRows,built.min,built.max,built.factualDays,built.partialDays,counts.join('/'),newCount,changeCount,archCount,[res.day.sha256,res.week.sha256,res.month.sha256].join('/')];
        var at=log.getLastRow()+1;if(at>log.getMaxRows())log.insertRowsAfter(log.getMaxRows(),100);
        log.getRange(at,1,1,13).setValues([logRow]);
        var check=log.getRange(at,1,1,13).getValues()[0];
        if(String(check[12])!==String(logRow[12]))throw new Error('WB_INNER_STORE_LOG_READBACK_FAILED:'+cfg.name);
        SpreadsheetApp.flush();
      }
      results.push(res);
    }catch(e){results.push({store:cfg.name,ok:false,error:String(e&&e.message||e)});}
  });
  var expectedCount=onlyStore?1:3;
  var ok=results.length===expectedCount&&results.every(function(x){return x.ok===true;});
  return {ok:ok,action:'publish_wb_inner_periods',phase:phase,stores:results};
}



function sellmonitorGithubWbInnerSyncRnpMatrices_(ss,built,storeName,storeId,onlyGrain,onlyPeriodPrefix,onlyPeriodStart,onlyPeriodEnd){
  var specs=[
    {name:'01_Дни',grain:'day',rows:built.day,min:'2026-09-01',format:'dd.mm.yyyy',startCol:15,baseCols:14,source:'Источник_дни'},
    {name:'02_Недели',grain:'week',rows:built.week,min:'2026-08-31',format:'dd.mm.yyyy',startCol:14,baseCols:13,source:'Источник_недели'},
    {name:'03_Месяцы',grain:'month',rows:built.month,min:'2026-09-01',format:'mmm yyyy',startCol:14,baseCols:13,source:'Источник_месяцы'}
  ];
  if(onlyGrain)specs=specs.filter(function(spec){return spec.grain===onlyGrain;});
  if(onlyGrain&&!specs.length)throw new Error('WB_RNP_UNKNOWN_GRAIN:'+onlyGrain);
  var metricIx={};built.metricHeaders.forEach(function(h,i){metricIx[String(h)]=10+i;});
  function key(v){
    if(v instanceof Date&&!isNaN(v.getTime()))return Utilities.formatDate(v,ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');
    if(typeof v==='number'&&isFinite(v))return Utilities.formatDate(new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000),ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');
    var s=String(v==null?'':v).trim(),m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if(m)return m[1]+'-'+m[2]+'-'+m[3];
    m=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    return m?m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2):'';
  }
  function date_(s){var p=s.split('-').map(Number);return new Date(p[0],p[1]-1,p[2],12,0,0);}
  function cellKey(v){if(v===''||v==null)return '';if(v instanceof Date&&!isNaN(v.getTime()))return Utilities.formatDate(v,ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');if(typeof v==='number'&&isFinite(v))return Utilities.formatDate(new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000),ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');return String(v);}
  var archiveName='Архив_RNP_матрицы_до_обновления_20261031';
  var archive=ss.getSheetByName(archiveName);
  if(!archive){archive=ss.insertSheet(archiveName);archive.getRange(1,1,1,7).setValues([['Архивировано','Магазин','Лист','Период','Начальная строка','Старые значения JSON','Причина']]);archive.setFrozenRows(1);archive.setTabColor('#7F6000');}
  var queuedArchiveRecords=[],archiveSignatures=null;
  function archivePeriodKey_(v){
    if(v instanceof Date&&!isNaN(v.getTime()))return Utilities.formatDate(v,ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');
    if(typeof v==='number'&&isFinite(v)&&v>20000)return Utilities.formatDate(new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000),ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');
    return String(v==null?'':v).trim();
  }
  function archiveSignature_(row){return row.map(function(v,index){return index===2?archivePeriodKey_(v):String(v==null?'':v);}).join(String.fromCharCode(31));}
  function archiveRecordSignature_(row){return archiveSignature_([row[1],row[2],row[3],row[4],row[5],row[6]]);}
  function loadArchiveSignatures_(){
    if(archiveSignatures)return;
    archiveSignatures=Object.create(null);
    var last=archive.getLastRow();
    if(last>1)archive.getRange(2,2,last-1,6).getValues().forEach(function(r){archiveSignatures[archiveSignature_(r)]=true;});
  }
  function archiveWrite_(records){
    if(!records.length)return 0;
    loadArchiveSignatures_();
    var pending=[],local=Object.create(null);
    records.forEach(function(r){var sig=archiveRecordSignature_(r);if(!archiveSignatures[sig]&&!local[sig]){pending.push(r);local[sig]=true;}});
    for(var off=0;off<pending.length;off+=200){
      var part=pending.slice(off,off+200),at=archive.getLastRow()+1,need=at+part.length-1;
      if(need>archive.getMaxRows())archive.insertRowsAfter(archive.getMaxRows(),Math.max(100,need-archive.getMaxRows()));
      archive.getRange(at,4,part.length,1).setNumberFormat('@');
      archive.getRange(at,1,part.length,7).setValues(part);
      SpreadsheetApp.flush();
      var rb=archive.getRange(at,1,part.length,7).getValues();
      for(var j=0;j<part.length;j++){
        if(String(rb[j][5])!==String(part[j][5])||String(rb[j][1])!==String(part[j][1])||String(rb[j][2])!==String(part[j][2])||archivePeriodKey_(rb[j][3])!==archivePeriodKey_(part[j][3])||String(rb[j][4])!==String(part[j][4])||String(rb[j][6])!==String(part[j][6]))throw new Error('WB_RNP_ARCHIVE_READBACK_FAILED:'+part[j][2]+':'+part[j][3]+':'+part[j][4]);
        archiveSignatures[archiveRecordSignature_(part[j])]=true;
      }
    }
    return pending.length;
  }
  function archiveSnapshot(sh,col,period,reason,last,provided,deferArchive){
    var records=[],v=provided||sh.getRange(1,col,last,1).getValues().map(function(r){return r[0];});
    var maxCellChars=40000,segment=[],segmentStart=1;
    function flushSegment_(){
      if(!segment.length)return;
      var encoded=JSON.stringify(segment);
      if(encoded.length>maxCellChars)throw new Error('WB_RNP_ARCHIVE_SINGLE_CELL_TOO_LARGE:'+sh.getName()+':'+period+':'+segmentStart);
      records.push([new Date(),storeName,sh.getName(),period,segmentStart,encoded,reason]);
      segmentStart+=segment.length;segment=[];
    }
    for(var vi=0;vi<v.length;vi++){
      var candidate=segment.concat([v[vi]]),encodedCandidate=JSON.stringify(candidate);
      if(encodedCandidate.length>maxCellChars&&segment.length){flushSegment_();candidate=[v[vi]];encodedCandidate=JSON.stringify(candidate);}
      if(encodedCandidate.length>maxCellChars)throw new Error('WB_RNP_ARCHIVE_SINGLE_VALUE_TOO_LARGE:'+sh.getName()+':'+period+':'+(vi+1));
      segment=candidate;
    }
    flushSegment_();
    if(deferArchive){
      loadArchiveSignatures_();
      var queued=Object.create(null);
      queuedArchiveRecords.forEach(function(r){queued[archiveRecordSignature_(r)]=true;});
      var added=0;
      records.forEach(function(r){var sig=archiveRecordSignature_(r);if(!archiveSignatures[sig]&&!queued[sig]){queuedArchiveRecords.push(r);queued[sig]=true;added++;}});
      return added;
    }
    return archiveWrite_(records);
  }

  function restoreBase_(spec,sh){
    var oldFormula=sh.getRange(1,1).getFormula();
    if(sh.getRange(1,1).getNote()==='WB_RNP_BASE_V1')return {rows:0,columns:spec.baseCols,shiftedDayAxis:false,alreadyRestored:true};
    if(!oldFormula&&String(sh.getRange(2,1).getDisplayValue()||'')==='Уровень'){
      var haveRows=sh.getLastRow(),baseLastRow=2;
      if(haveRows>2){
        var metricCells=sh.getRange(3,9,haveRows-2,1).getDisplayValues();
        for(var mi=metricCells.length-1;mi>=0;mi--)if(String(metricCells[mi][0]||'').trim()){baseLastRow=mi+3;break;}
      }
      if(baseLastRow>3){
        var midRow=Math.floor((3+baseLastRow)/2);
        var headCheck=sh.getRange(3,1,1,Math.min(spec.baseCols,13)).getValues()[0];
        var midCheck=sh.getRange(midRow,1,1,Math.min(spec.baseCols,13)).getValues()[0];
        var tailCheck=sh.getRange(baseLastRow,1,1,Math.min(spec.baseCols,13)).getValues()[0];
        if(String(headCheck[0]||'')==='МАГАЗИН'&&String(headCheck[8]||'').trim()&&String(midCheck[8]||'').trim()&&String(tailCheck[8]||'').trim()){
          sh.getRange(1,1).setNote('WB_RNP_BASE_V1');
          if(sh.getRange(1,1).getNote()!=='WB_RNP_BASE_V1')throw new Error('WB_RNP_BASE_MARKER_READBACK_FAILED:'+spec.name);
          return {rows:baseLastRow,columns:spec.baseCols,shiftedDayAxis:false,alreadyRestored:true,validatedExisting:true};
        }
      }
    }
    var src=ss.getSheetByName(spec.source),externalMode=false;
    if(!src&&storeId==='sanych_wb'){
      var rawSource=SpreadsheetApp.openById('1-aBDZ7c5xfmVwwiNmUi9-DyfIANXmfiM5-Ti2_zg4zI');
      src=rawSource.getSheetByName(spec.name);externalMode=true;
    }
    if(!src)throw new Error('WB_RNP_BASE_SOURCE_MISSING:'+spec.source);
    var n=src.getLastRow();
    if(!n||n>10000)throw new Error('WB_RNP_BASE_ROW_COUNT_INVALID:'+spec.source+':'+n);
    var sourceWidth=externalMode?spec.baseCols:(spec.grain==='day'?12:spec.baseCols);
    var left=src.getRange(1,1,n,sourceWidth).getValues();
    var base=left;
    if(spec.grain==='day'&&!externalMode){
      var snap=ss.getSheetByName('Матрица_15_16');
      if(!snap||snap.getLastRow()<n)throw new Error('WB_RNP_DAY_SNAPSHOT_SOURCE_MISSING');
      var pair=snap.getRange(1,1,n,2).getValues();
      base=left.map(function(r,i){return r.concat(pair[i]);});
    }
    if(base[0].length!==spec.baseCols)throw new Error('WB_RNP_BASE_WIDTH_INVALID:'+spec.name);
    var oldN1=spec.grain==='day'?sh.getRange(1,14).getDisplayValue():'';
    var oldN2=spec.grain==='day'?sh.getRange(2,14).getValue():'';
    var n1Status=/^(🟡 ПРЕДВ\.|🟢 ФАКТ|🟠 НЕПОЛНЫЙ)$/.test(String(oldN1||'').trim());
    var nHeader=spec.grain==='day'?key(oldN2):'';
    var currentLast=Math.min(Math.max(sh.getLastRow(),n),sh.getMaxRows());
    var archiveCols=Math.max(spec.baseCols,spec.startCol-1);
    var existing=sh.getRange(1,1,currentLast,archiveCols).getValues();
    var formulas=sh.getRange(1,1,Math.min(currentLast,n),archiveCols).getFormulas();
    for(var cc=0;cc<archiveCols;cc++){
      var colVals=existing.map(function(r){return r[cc];});
      var has=colVals.some(function(v){return v!==''&&v!=null;});
      if(cc<formulas[0].length)for(var fr=0;fr<formulas.length&&!has;fr++)if(formulas[fr][cc])has=true;
      if(has)archiveSnapshot(sh,cc+1,'BASE_'+(cc+1),'Восстановление основы после ошибки развёртывания',currentLast,colVals);
    }
    if(oldFormula){
      var ar=archive.getLastRow()+1;
      if(ar>archive.getMaxRows())archive.insertRowsAfter(archive.getMaxRows(),100);
      var record=[new Date(),storeName,sh.getName(),'BASE_FORMULA_A1',1,JSON.stringify({formula:oldFormula,value:sh.getRange(1,1).getDisplayValue()}),'Сохранение формулы перед восстановлением основы'];
      archive.getRange(ar,1,1,7).setValues([record]);
      if(String(archive.getRange(ar,6).getValue())!==record[5])throw new Error('WB_RNP_FORMULA_ARCHIVE_READBACK_FAILED:'+spec.name);
    }
    var oHeader=spec.grain==='day'?key(sh.getRange(2,15).getValue()):'';
    if(spec.grain==='day'&&n1Status&&nHeader&&nHeader!==oHeader){
      archiveSnapshot(sh,14,nHeader,'Перемещение оси дат из неверной колонки N в O',currentLast,existing.map(function(r){return r[13];}));
      sh.insertColumnBefore(15);
      sh.getRange(1,14,sh.getMaxRows(),1).copyTo(sh.getRange(1,15,sh.getMaxRows(),1),SpreadsheetApp.CopyPasteType.PASTE_NORMAL,false);
      SpreadsheetApp.flush();
    }
    if(spec.baseCols>=11)sh.getRange(1,11).clearDataValidations();
    for(var off=0;off<n;off+=2500){
      var count=Math.min(2500,n-off),block=base.slice(off,off+count),writeRange=sh.getRange(off+1,1,count,spec.baseCols);
      writeRange.setValues(block);
      var chunkReadback=writeRange.getValues();
      for(var cr=0;cr<count;cr++)for(var cc2=0;cc2<spec.baseCols;cc2++)if(String(chunkReadback[cr][cc2]||'')!==String(block[cr][cc2]||''))throw new Error('WB_RNP_BASE_CHUNK_READBACK_MISMATCH:'+spec.name+':'+(off+cr+1)+':'+(cc2+1));
    }
    SpreadsheetApp.flush();
    var verify=sh.getRange(1,1,n,spec.baseCols).getValues();
    if(verify.length!==n||verify[0].length!==spec.baseCols)throw new Error('WB_RNP_BASE_READBACK_SIZE:'+spec.name);
    var sampleRows=[0,Math.floor(n/2),n-1];
    sampleRows.forEach(function(i){for(var j=0;j<spec.baseCols;j++)if(String(verify[i][j]||'')!==String(base[i][j]||''))throw new Error('WB_RNP_BASE_READBACK_MISMATCH:'+spec.name+':'+(i+1)+':'+(j+1));});
    sh.getRange(1,1).setNote('WB_RNP_BASE_V1');
    if(sh.getRange(1,1).getNote()!=='WB_RNP_BASE_V1')throw new Error('WB_RNP_BASE_MARKER_READBACK_FAILED:'+spec.name);
    return {rows:n,columns:spec.baseCols,shiftedDayAxis:spec.grain==='day'&&n1Status&&!!nHeader};
  }
  function val(r,code){
    if(!r)return '';
    function g(n){var i=metricIx[n];if(i==null)return null;var v=r[i];return v===''||v==null||typeof v==='boolean'||!isFinite(Number(v))?null:Number(v);}
    function ratio(a,b){var x=g(a),y=g(b);return x==null||y==null||y===0?'':x/y;}
    var direct={
      fin_Profit:'profit_rub',fin_margin:'margin',fin_roi:'roi',
      pcs_ordersCount:'orders_qty',pcs_ordersSumRub:'orders_revenue_rub',
      fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',
      newfin_sales_qnt:'net_sales_qty',newfin_retail_price_withdisc:'revenue_rub',
      newfin_return_qnt:'returns_qty',newfin_retail_price_withdisc_return:'returns_revenue_rub',
      expAdCosts:'ad_rub',fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',
      fin_comis:'commission_rub',fin_logistics:'logistic_rub',
      storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',
      newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',
      newfin_deductions:'deduction_rub',newfin_delivery_sum:'delivery_logistic_rub',
      newfin_delivery_return_sum:'return_logistic_rub'
    };
    if(direct[code]){var x=g(direct[code]);return x==null?'':x;}
    if(code==='reductOrdToSale')return ratio('orders_qty','net_sales_qty');
    if(code==='fin_avgBillSPP')return ratio('customer_revenue_rub','net_sales_qty');
    if(code==='fin_avgBillnoSPP')return ratio('revenue_rub','net_sales_qty');
    if(code==='fin_SPP_Rate')return ratio('marketplace_discount_rub','revenue_rub');
    if(code==='drr_orders')return ratio('ad_rub','orders_revenue_rub');
    if(code==='fin_DRR')return ratio('ad_rub','revenue_rub');
    if(code==='expCostsByUnit')return ratio('expenses_total_rub','net_sales_qty');
    if(code==='ext_purchase_unit')return ratio('prime_cost_rub','net_sales_qty');
    if(code==='fin_logisticsByUnit')return ratio('logistic_rub','net_sales_qty');
    if(code==='fin_storagesByUnit')return ratio('storage_rub','net_sales_qty');
    if(code==='cr_sale_order')return ratio('paid_order_qty','orders_qty');
    return null;
  }
  var supportedCache=Object.create(null);
  function supported(code){var k=String(code||'');if(!Object.prototype.hasOwnProperty.call(supportedCache,k))supportedCache[k]=val({length:built.metricHeaders.length+10},k)!==null;return supportedCache[k];}
  function aggregate(list,code){
    if(!list||!list.length)return null;
    var directFields={
      fin_Profit:'profit_rub',pcs_ordersCount:'orders_qty',pcs_ordersSumRub:'orders_revenue_rub',
      fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',newfin_sales_qnt:'net_sales_qty',
      newfin_retail_price_withdisc:'revenue_rub',newfin_return_qnt:'returns_qty',
      newfin_retail_price_withdisc_return:'returns_revenue_rub',expAdCosts:'ad_rub',
      fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',fin_comis:'commission_rub',
      fin_logistics:'logistic_rub',storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',
      newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',newfin_deductions:'deduction_rub',
      newfin_delivery_sum:'delivery_logistic_rub',newfin_delivery_return_sum:'return_logistic_rub'
    };
    function sumField(field){var total=0,count=0;for(var i=0;i<list.length;i++){var q=metricIx[field],v=q==null?null:list[i][q];if(v===''||v==null||typeof v==='boolean'||!isFinite(Number(v)))continue;total+=Number(v);count++;}return count?total:null;}
    if(directFields[code])return sumField(directFields[code]);
    var n='',d='';
    if(code==='fin_margin'){n='profit_rub';d='revenue_rub';}
    else if(code==='fin_roi'){n='profit_rub';d='expenses_total_rub';}
    else if(code==='reductOrdToSale'){n='orders_qty';d='net_sales_qty';}
    else if(code==='fin_avgBillSPP'){n='customer_revenue_rub';d='net_sales_qty';}
    else if(code==='fin_avgBillnoSPP'){n='revenue_rub';d='net_sales_qty';}
    else if(code==='fin_SPP_Rate'){n='marketplace_discount_rub';d='revenue_rub';}
    else if(code==='drr_orders'){n='ad_rub';d='orders_revenue_rub';}
    else if(code==='fin_DRR'){n='ad_rub';d='revenue_rub';}
    else if(code==='expCostsByUnit'){n='expenses_total_rub';d='net_sales_qty';}
    else if(code==='ext_purchase_unit'){n='prime_cost_rub';d='net_sales_qty';}
    else if(code==='fin_logisticsByUnit'){n='logistic_rub';d='net_sales_qty';}
    else if(code==='fin_storagesByUnit'){n='storage_rub';d='net_sales_qty';}
    else if(code==='cr_sale_order'){n='paid_order_qty';d='orders_qty';}
    else return null;
    var a=sumField(n),b=sumField(d);return a==null||b==null||b===0?'':a/b;
  }
  function rnpValue(list,code){
    if(!list||!list.length)return '';
    if(list.length===1)return val(list[0],code);
    var x=aggregate(list,code);return x==null?'':x;
  }
  var exactMax='';
  built.day.forEach(function(r){var dayKey=String(r[1]||'');if(onlyPeriodStart&&(dayKey<onlyPeriodStart||dayKey>onlyPeriodEnd))return;if(onlyPeriodPrefix&&dayKey.indexOf(onlyPeriodPrefix)!==0)return;if(String(r[10+built.metricHeaders.length]||'')==='FACTUAL_INNER_ANALYTICS'&&dayKey>exactMax)exactMax=dayKey;});
  var stats=[];
  specs.forEach(function(spec){
    var sh=ss.getSheetByName(spec.name);if(!sh)throw new Error('WB_RNP_MATRIX_MISSING:'+spec.name);
    var periodMap={},periodStatus={};
    var baseStatus=restoreBase_(spec,sh);
    spec.rows.forEach(function(r){
      var period=String(r[1]||''),nm=String(r[6]||''),status=String(r[10+built.metricHeaders.length]||'');
      if(period<spec.min||(spec.grain==='day'&&onlyPeriodPrefix&&period.indexOf(onlyPeriodPrefix)!==0)||(spec.grain==='day'&&onlyPeriodStart&&(period<onlyPeriodStart||period>onlyPeriodEnd)))return;
      var g=periodMap[period]||(periodMap[period]={}),arr=g[nm]||(g[nm]=[]);
      arr.push(r);
      var ss0=periodStatus[period]||(periodStatus[period]={partial:false,preliminary:false,partialCoverage:false,exact:0,other:0});
      if(/PRELIMINARY/.test(status)){ss0.partial=true;ss0.preliminary=true;}else if(/PARTIAL_COVERAGE/.test(status)){ss0.partial=true;ss0.partialCoverage=true;}else if(/FACTUAL/.test(status))ss0.exact++;else ss0.other++;
    });
    var targets=Object.keys(periodMap).sort();
    var startCol=spec.startCol,lastCol=Math.max(startCol-1,sh.getLastColumn()),heads=lastCol>=startCol?sh.getRange(2,startCol,1,lastCol-startCol+1).getValues()[0]:[];
    var axisHeaderRestored=0;
    if(spec.name==='01_Дни'&&storeId==='sanych_wb'){
      var oldAxisSheet=ss.getSheetByName('Архив_01_Дни_до_сверки_25.10.2026');
      if(!oldAxisSheet)throw new Error('WB_RNP_SANYCH_AXIS_ARCHIVE_MISSING');
      var oldAxisLast=Math.min(oldAxisSheet.getLastColumn(),startCol+heads.length-1);
      if(oldAxisLast>=startCol){
        var oldAxisHeaders=oldAxisSheet.getRange(2,startCol,1,oldAxisLast-startCol+1).getValues()[0];
        var restorePairs=[];
        for(var ahi=0;ahi<oldAxisHeaders.length;ahi++){
          if(!key(heads[ahi])&&key(oldAxisHeaders[ahi]))restorePairs.push({offset:ahi,value:oldAxisHeaders[ahi]});
        }
        for(var api=0;api<restorePairs.length;){
          var runStart=restorePairs[api].offset,runValues=[restorePairs[api].value],next=api+1;
          while(next<restorePairs.length&&restorePairs[next].offset===restorePairs[next-1].offset+1){
            runValues.push(restorePairs[next].value);next++;
          }
          var restoreCol=startCol+runStart,oldHeaderValues=sh.getRange(2,restoreCol,1,runValues.length).getValues()[0];
          var archiveRecord=[new Date(),storeName,sh.getName(),'AXIS_HEADER_RESTORE_'+restoreCol+'_'+runValues.length,2,
            JSON.stringify({old:oldHeaderValues,restored:runValues}),'Восстановление пустых заголовков дат из архива той же книги'];
          archiveWrite_([archiveRecord]);
          var restoreRange=sh.getRange(2,restoreCol,1,runValues.length);
          restoreRange.setValues([runValues]);
          SpreadsheetApp.flush();
          var restoredReadback=restoreRange.getValues()[0];
          for(var arbi=0;arbi<runValues.length;arbi++){
            if(key(restoredReadback[arbi])!==key(runValues[arbi]))throw new Error('WB_RNP_SANYCH_AXIS_HEADER_READBACK_FAILED:'+restoreCol+':'+(arbi+1));
            heads[runStart+arbi]=restoredReadback[arbi];
          }
          axisHeaderRestored+=runValues.length;api=next;
        }
      }
    }
    var positions={};
    for(var ci=0;ci<heads.length;ci++){
      var k=key(heads[ci]);if(!k)continue;
      if(periodMap[k]){
        if(!positions[k])positions[k]=[];
        positions[k].push(startCol+ci);
      }
    }
    var dupDates=Object.keys(positions).filter(function(k){return positions[k].length>1;}).sort();
    dupDates.forEach(function(k){
      var cols=positions[k],keep=cols[0];
      for(var di=cols.length-1;di>=1;di--){
        var drop=cols[di],last=sh.getLastRow();
        archiveSnapshot(sh,drop,k,'Удаление повторного столбца даты',last,b);
        var a=sh.getRange(1,keep,last,1).getValues().map(function(r){return r[0];});
        var b=sh.getRange(1,drop,last,1).getValues().map(function(r){return r[0];});
        var changed=false;for(var rr=0;rr<last;rr++)if((a[rr]===''||a[rr]==null)&&(b[rr]!==''&&b[rr]!=null)){a[rr]=b[rr];changed=true;}
        if(changed)sh.getRange(1,keep,last,1).setValues(a.map(function(v){return [v];}));
        sh.deleteColumn(drop);
      }
      SpreadsheetApp.flush();
    });
    function refreshHeads(){
      lastCol=Math.max(13,sh.getLastColumn());
      heads=lastCol>=startCol?sh.getRange(2,startCol,1,lastCol-startCol+1).getValues()[0]:[];
      positions={};
      for(var ci=0;ci<heads.length;ci++){var k=key(heads[ci]);if(k&&periodMap[k]){if(!positions[k])positions[k]=[];positions[k].push(startCol+ci);}}
    }
    refreshHeads();
    var axisRebuilt=false,axisArchiveRows=0;
    if(['day','week','month'].indexOf(spec.grain)>=0){
      var metadataLast=sh.getLastRow();
    var metadataTopValues=heads.length?sh.getRange(1,startCol,1,heads.length).getDisplayValues()[0]:[];
    for(var hm=0;hm<heads.length;hm++){
      var metadataColumn=startCol+hm,metadataHeader=heads[hm],metadataText=String(metadataHeader==null?'':metadataHeader).trim();
      var metadataTop=String(metadataTopValues[hm]||'').trim();
      var isPresetHelper=metadataText==='__Показывать_по_пресету';
      var isEmptyStatus=metadataText===''&&metadataTop==='⚪ Н/Д';
      if(!isPresetHelper&&!isEmptyStatus)continue;
      var metadataRange=sh.getRange(1,metadataColumn,metadataLast,1);
      var metadataValues=metadataRange.getValues().map(function(r){return r[0];});
      var metadataFormulas=metadataRange.getFormulas().map(function(r){return r[0];});
      var metadataSafe=true;
      for(var mi=0;mi<metadataValues.length;mi++){
        var metadataValue=metadataValues[mi],metadataFormula=String(metadataFormulas[mi]||'');
        var metadataBlank=metadataValue===''||metadataValue===null;
        var expectedStatus=mi===0&&metadataTop==='⚪ Н/Д'&&String(metadataValue)==='⚪ Н/Д';
        var expectedPreset=isPresetHelper&&mi===1&&String(metadataValue)==='__Показывать_по_пресету';
        if(metadataFormula||(!(expectedStatus||expectedPreset)&&!metadataBlank))metadataSafe=false;
      }
      if(!metadataSafe)throw new Error('WB_RNP_AXIS_METADATA_COLUMN_NOT_EMPTY:'+spec.name+':'+metadataColumn+':'+metadataText);
      var metadataKey=isPresetHelper?'__Показывать_по_пресету':'__Пустой_статус_оси';
      var metadataReason='Служебный столбец не является периодом; значение сохранено перед сортировкой оси периодов';
      axisArchiveRows+=archiveSnapshot(sh,metadataColumn,metadataKey,metadataReason,metadataLast,metadataValues);
      metadataRange.clearContent();SpreadsheetApp.flush();
      if(!metadataRange.isBlank())throw new Error('WB_RNP_AXIS_METADATA_CLEAR_READBACK_FAILED:'+spec.name+':'+metadataColumn);
      heads[hm]='';
    }
    var actualAxis=[],existingColumns={};
      for(var ac=0;ac<heads.length;ac++){
        var rawHead=heads[ac],headKey=key(rawHead);
        if(headKey){actualAxis.push({period:headKey,col:startCol+ac});if(!existingColumns[headKey])existingColumns[headKey]=[];existingColumns[headKey].push(startCol+ac);}
        else if(rawHead!==''&&rawHead!=null)throw new Error('WB_RNP_AXIS_UNPARSEABLE_HEADER:'+spec.name+':'+(startCol+ac)+':'+String(rawHead));
      }
      var compactNeeded=false,axisAscending=false;
      for(var ax=0;ax<actualAxis.length;ax++){
        var outOfOrder=ax>0&&(axisAscending?actualAxis[ax-1].period>actualAxis[ax].period:actualAxis[ax-1].period<actualAxis[ax].period);
        if(outOfOrder||actualAxis[ax].col!==startCol+ax)compactNeeded=true;
      }
      Object.keys(existingColumns).forEach(function(period){if(existingColumns[period].length>1)throw new Error('WB_RNP_AXIS_DUPLICATE_HEADER:'+spec.name+':'+period);});
      if(compactNeeded){
        var currentLast=sh.getLastRow(),blankStart=-1;
        for(var bc=0;bc<=heads.length;bc++){
          var blankAxisColumn=bc===heads.length?false:!key(heads[bc]);
          if(blankAxisColumn){if(blankStart<0)blankStart=bc;}
          else if(blankStart>=0){
            if(!sh.getRange(1,startCol+blankStart,currentLast,bc-blankStart).isBlank())throw new Error('WB_RNP_AXIS_UNMAPPED_COLUMN_NOT_BLANK:'+spec.name+':'+(startCol+blankStart)+':'+(startCol+bc-1));
            blankStart=-1;
          }
        }
        var periodCols=actualAxis.map(function(x){return x.col;}).sort(function(a,b){return a-b;});
        if(periodCols.length&&periodCols[0]>startCol&&periodCols[periodCols.length-1]-periodCols[0]+1===periodCols.length){
          sh.moveColumns(sh.getRange(1,periodCols[0],sh.getMaxRows(),periodCols.length),startCol);
          SpreadsheetApp.flush();
        }
        var axisSet=Object.create(null);
        targets.forEach(function(period){axisSet[period]=true;});
        Object.keys(existingColumns).forEach(function(period){axisSet[period]=true;});
        var orderedAxis=Object.keys(axisSet).sort();
        orderedAxis.reverse();
        var currentEndCol=Math.max(startCol-1,sh.getLastColumn());
        var currentKeys=currentEndCol>=startCol?sh.getRange(2,startCol,1,currentEndCol-startCol+1).getValues()[0].map(key):[];
        for(var oi=0;oi<orderedAxis.length;oi++){
          var wantedPeriod=orderedAxis[oi],found=-1;
          for(var oj=oi;oj<currentKeys.length;oj++)if(currentKeys[oj]===wantedPeriod){found=oj;break;}
          if(found>=0){
            if(found!==oi){
              sh.moveColumns(sh.getRange(1,startCol+found,sh.getMaxRows(),1),startCol+oi);
              var movedKey=currentKeys.splice(found,1)[0];currentKeys.splice(oi,0,movedKey);
            }
          }else{
            sh.insertColumnBefore(startCol+oi);
            currentKeys.splice(oi,0,wantedPeriod);
            var insertedCol=startCol+oi,formatSource=insertedCol>startCol?insertedCol-1:insertedCol+1;
            if(formatSource>0&&formatSource<=sh.getMaxColumns())sh.getRange(1,formatSource,sh.getMaxRows(),1).copyFormatToRange(sh.getSheetId(),insertedCol,insertedCol,1,sh.getMaxRows());
            sh.getRange(2,insertedCol).setValue(date_(wantedPeriod));
            sh.getRange(2,insertedCol).setNumberFormat(spec.format);
          }
        }
        var axisHeaderRange=orderedAxis.length?sh.getRange(2,startCol,1,orderedAxis.length):null;
        var axisHeaderReadback=axisHeaderRange?axisHeaderRange.getValues()[0].map(key):[];
        if(JSON.stringify(axisHeaderReadback)!==JSON.stringify(orderedAxis))throw new Error('WB_RNP_AXIS_HEADER_READBACK_FAILED_BEFORE_FORMAT:'+spec.name+':'+JSON.stringify({expected:orderedAxis,actual:axisHeaderReadback}));
        if(axisHeaderRange)axisHeaderRange.setNumberFormat(spec.format);
        SpreadsheetApp.flush();
        var axisHeaderVerify=axisHeaderRange?axisHeaderRange.getValues()[0].map(key):[];
        if(JSON.stringify(axisHeaderVerify)!==JSON.stringify(orderedAxis))throw new Error('WB_RNP_AXIS_HEADER_READBACK_FAILED:'+spec.name+':'+JSON.stringify({expected:orderedAxis,actual:axisHeaderVerify}));
        axisRebuilt=true;
        refreshHeads();
      }
    }
    var existedBefore=Object.create(null);
    Object.keys(existingColumns).forEach(function(k){existedBefore[k]=true;});
    var missingByAnchor={};
    targets.forEach(function(period){
      if(positions[period]&&positions[period].length)return;
      var insertAt=lastCol+1;
      for(var ci=0;ci<heads.length;ci++){var old=key(heads[ci]);if(old&&old>period){insertAt=startCol+ci;break;}}
      if(!missingByAnchor[insertAt])missingByAnchor[insertAt]=[];
      missingByAnchor[insertAt].push(period);
    });
    Object.keys(missingByAnchor).map(Number).sort(function(a,b){return b-a;}).forEach(function(insertAt){
      var added=missingByAnchor[insertAt].sort(),count=added.length;
      if(insertAt<=lastCol)sh.insertColumnsBefore(insertAt,count);else sh.insertColumnsAfter(Math.max(startCol-1,lastCol),count);
      var styleSource=insertAt>startCol?insertAt-1:(lastCol>=startCol?insertAt+count:0);
      var newHeaders=sh.getRange(2,insertAt,1,count);
      newHeaders.setValues([added.map(function(period){return date_(period);})]);
      newHeaders.setNumberFormat(spec.format);
      SpreadsheetApp.flush();
      if(styleSource)sh.getRange(1,styleSource,sh.getMaxRows(),1).copyFormatToRange(sh.getSheetId(),insertAt,insertAt+count-1,1,sh.getMaxRows());
      newHeaders.setNumberFormat(spec.format);
      SpreadsheetApp.flush();
      refreshHeads();
    });
    var rowCount=Math.max(0,sh.getLastRow()-2),meta=rowCount?sh.getRange(3,1,rowCount,13).getValues():[];
    var matrixLast=sh.getLastRow(),targetCols=[];
    targets.forEach(function(p){var ps=positions[p]||[];if(ps.length)targetCols.push(ps[0]);});
    var matrixStartCol=targetCols.length?Math.min.apply(null,targetCols):startCol;
    var matrixEndCol=targetCols.length?Math.max.apply(null,targetCols):startCol-1;
    var currentMatrix=matrixEndCol>=matrixStartCol?sh.getRange(1,matrixStartCol,matrixLast,matrixEndCol-matrixStartCol+1).getValues():[];
    var updates=[],written=0,archives=axisArchiveRows,periodCount=0;
    var storeSummaryWrites=[],storeSummaryRows=0;
    while(storeSummaryRows<meta.length&&String(meta[storeSummaryRows][0]||'')==='МАГАЗИН')storeSummaryRows++;
    if(!storeSummaryRows)throw new Error('WB_RNP_STORE_SUMMARY_BLOCK_MISSING:'+spec.name);
    targets.sort().forEach(function(period){
      var col=(positions[period]||[])[0];if(!col)throw new Error('WB_RNP_DATE_AXIS_MISSING:'+spec.name+':'+period);
      var last=matrixLast,current=currentMatrix.map(function(r){return r[col-matrixStartCol];}),next=current.slice();
      var pstat=periodStatus[period]||{partial:false,preliminary:false,partialCoverage:false,exact:0,other:0};
      next[0]=pstat.preliminary?(pstat.exact?'🟡 ЧАСТИЧНО':'🟡 ПРЕДВ.'):pstat.partialCoverage?(pstat.exact?'🟡 ЧАСТИЧНО':'🟠 НЕПОЛНЫЙ'):(pstat.other?'🟠 НЕПОЛНЫЙ':'🟢 ФАКТ');
      next[1]=date_(period);
      var productMap=periodMap[period],productKeys=Object.keys(productMap).filter(function(n){return n!=='';});
      var all=productKeys.map(function(n){return productMap[n][0];});
      var storeValueCache=Object.create(null),productValueCache=Object.create(null);
      for(var ri=0;ri<meta.length;ri++){
        var level=String(meta[ri][0]||''),nm=String(meta[ri][5]||''),code=String(meta[ri][8]||'');
        if(!supported(code))continue;
        var v='';
        if(level==='МАГАЗИН'){
          if(!Object.prototype.hasOwnProperty.call(storeValueCache,code))storeValueCache[code]=rnpValue(all,code);
          v=storeValueCache[code];
        }else if(nm&&productMap[nm]){
          var productCacheKey=nm+'::'+code;
          if(!Object.prototype.hasOwnProperty.call(productValueCache,productCacheKey))productValueCache[productCacheKey]=rnpValue(productMap[nm],code);
          v=productValueCache[productCacheKey];
        }
        next[ri+2]=v;
        if(v!==''&&v!=null)written++;
      }
      var changed=false;for(var q=0;q<last;q++)if(cellKey(current[q])!==cellKey(next[q])){changed=true;break;}
      var storeSummaryChanged=false;
      for(var sRow=0;sRow<storeSummaryRows;sRow++)if(cellKey(current[sRow+2])!==cellKey(next[sRow+2])){storeSummaryChanged=true;break;}
      if(storeSummaryChanged&&!changed)archives+=archiveSnapshot(sh,col,period,'Архив строки магазина перед обязательной публикацией фактов',last,current,true);
      storeSummaryWrites.push({col:col,period:period,values:next.slice(0,storeSummaryRows+2)});
      if(changed){if(existedBefore[period]){var overwriteFormulas=sh.getRange(1,col,last,1).getFormulas();if(overwriteFormulas.some(function(row){return String(row[0]||'')!=='';}))throw new Error('WB_RNP_AXIS_FORMULA_PRESENT:'+spec.name+':'+period);archives+=archiveSnapshot(sh,col,period,'Значения заменены проверенными фактами Sellmonitor Inner',last,current,true);}updates.push({col:col,values:next});periodCount++;}
    });
    if(queuedArchiveRecords.length){archiveWrite_(queuedArchiveRecords);queuedArchiveRecords=[];}
    updates.sort(function(a,b){return a.col-b.col;});
    var ui=0,rowChunk=2500;
    while(ui<updates.length){
      var uj=ui+1;while(uj<updates.length&&updates[uj].col===updates[uj-1].col+1)uj++;
      var block=updates.slice(ui,uj),last=sh.getLastRow();
      for(var rowStart=0;rowStart<last;rowStart+=rowChunk){
        var rowCount=Math.min(rowChunk,last-rowStart),matrix=[];
        for(var rr=rowStart;rr<rowStart+rowCount;rr++){var line=[];for(var bj=0;bj<block.length;bj++)line.push(block[bj].values[rr]);matrix.push(line);}
        sh.getRange(rowStart+1,block[0].col,rowCount,block.length).setValues(matrix);
        var rb=sh.getRange(rowStart+1,block[0].col,rowCount,block.length).getValues();
        for(var rr=0;rr<rowCount;rr++)for(var bj=0;bj<block.length;bj++)if(cellKey(rb[rr][bj])!==cellKey(block[bj].values[rowStart+rr]))throw new Error('WB_RNP_MATRIX_READBACK_MISMATCH:'+spec.name+':'+block[bj].col+':'+(rowStart+rr+1));
      }
      ui=uj;
    }
    var storeSummaryReadbackCells=0;
    storeSummaryWrites.forEach(function(item){
      var target=sh.getRange(1,item.col,item.values.length,1);
      target.setValues(item.values.map(function(v){return [v];}));
    });
    SpreadsheetApp.flush();
    storeSummaryWrites.forEach(function(item){
      var rb=sh.getRange(1,item.col,item.values.length,1).getValues();
      for(var vr=0;vr<item.values.length;vr++){
        if(cellKey(rb[vr][0])!==cellKey(item.values[vr]))throw new Error('WB_RNP_STORE_SUMMARY_READBACK_MISMATCH:'+spec.name+':'+item.period+':'+(vr+1));
        storeSummaryReadbackCells++;
      }
    });
    if(spec.name==='01_Дни'&&exactMax){
      var oldExactValue=sh.getRange('H1').getValue(),oldExactKey=key(oldExactValue),newExact=Utilities.formatDate(date_(exactMax),ss.getSpreadsheetTimeZone(),'dd.MM.yyyy');
      if(!oldExactKey||exactMax>oldExactKey){
        var at=archive.getLastRow()+1;if(at>archive.getMaxRows())archive.insertRowsAfter(archive.getMaxRows(),100);
        archive.getRange(at,1,1,7).setValues([[new Date(),storeName,sh.getName(),exactMax,1,JSON.stringify([oldExactValue]),'Обновление метки последнего точного факта без отката даты']]);
        var check=archive.getRange(at,1,1,7).getValues()[0];if(String(check[5])!==JSON.stringify([oldExactValue]))throw new Error('WB_RNP_METADATA_ARCHIVE_READBACK_FAILED');
        sh.getRange('H1').setValue(newExact);
        if(String(sh.getRange('H1').getDisplayValue())!==newExact)throw new Error('WB_RNP_METADATA_READBACK_FAILED');
      }
    }
    var readbackPeriods=targets.map(function(period){var cols=positions[period]||[];return cols.length===1?key(sh.getRange(2,cols[0]).getValue()):'';});
    var coverageVerified=readbackPeriods.length===targets.length&&readbackPeriods.every(function(period,index){return !!period&&period===targets[index]&&(positions[targets[index]]||[]).length===1;});
    if(!coverageVerified)throw new Error('WB_RNP_PERIOD_COVERAGE_READBACK_FAILED:'+spec.name+':'+JSON.stringify({source:targets,readback:readbackPeriods}));
    stats.push({sheet:spec.name,target_periods:targets.length,source_periods:targets,readback_periods:readbackPeriods,coverage_verified:coverageVerified,axis_rebuilt:axisRebuilt,axis_archive_segments:axisArchiveRows,axis_headers_restored:axisHeaderRestored,updated_columns:updates.length,store_summary_columns:storeSummaryWrites.length,store_summary_rows_verified:storeSummaryReadbackCells,store_summary_readback:true,archived_segments:archives,written_values:written,duplicates_removed:dupDates.length,min:targets[0]||'',max:targets.length?targets[targets.length-1]:''});
  });
  archive.hideSheet();
  var chartTab=ss.getSheetByName('05_Графики_РНП'),charts=chartTab?chartTab.getCharts():[];
  var rangeCount=charts.reduce(function(n,ch){return n+ch.getRanges().length;},0);
  if(charts.length&&rangeCount<charts.length)throw new Error('WB_RNP_CHART_RANGE_READBACK_FAILED');
  SpreadsheetApp.flush();
  return {ok:true,store:storeName,last_exact:exactMax,matrices:stats,archive:archiveName,archive_rows:archive.getLastRow()-1,rnp_charts:charts.length,base:specs.map(function(x){return {sheet:x.name,start_col:x.startCol,base_cols:x.baseCols};}),chart_ranges:rangeCount,readback:true};
}


function sellmonitorGithubWbBuildDashboard_(ss,storeName){
  var specs=[{grain:'day',tab:SMC_WB_INNER_SUMMARY_V1.tabs.day,label:'Дни'},
    {grain:'week',tab:SMC_WB_INNER_SUMMARY_V1.tabs.week,label:'Недели'},
    {grain:'month',tab:SMC_WB_INNER_SUMMARY_V1.tabs.month,label:'Месяцы'}];
  var data=ss.getSheetByName('__Динамика_данные');if(!data)data=ss.insertSheet('__Динамика_данные');
  var archive=ss.getSheetByName('Архив_Динамика_данные');
  if(!archive){archive=ss.insertSheet('Архив_Динамика_данные');archive.getRange(1,1,1,4).setValues([['Архивировано','Магазин','Период','Старые строки JSON']]);}
  var starts=[1,8,15],tables=[],latest={},chartsMade=0;
  function add(target,value){if(value===''||value==null||typeof value==='boolean'||!isFinite(Number(value)))target.unknown=true;else target.sum+=Number(value);}
  specs.forEach(function(spec,si){
    var src=ss.getSheetByName(spec.tab);if(!src)throw new Error('WB_DASHBOARD_FACT_TAB_MISSING:'+spec.tab);
    var count=Math.max(0,src.getLastRow()-1),groups={};
    if(count){
      var base=src.getRange(2,1,count,5).getValues(),metrics=src.getRange(2,11,count,31).getValues();
      for(var i=0;i<count;i++){
        var m=metrics[i],days=Number(base[i][3]),expected=Number(base[i][4]);
        if(['FACTUAL_INNER_ANALYTICS','FACTUAL_COMPLETE'].indexOf(String(m[30]||''))<0||!base[i][1]||!base[i][2]||
          (isFinite(expected)&&expected>0&&days<expected))continue;
        var start=sellmonitorGithubWbInnerDateKey_(base[i][1],ss.getSpreadsheetTimeZone());
        var end=sellmonitorGithubWbInnerDateKey_(base[i][2],ss.getSpreadsheetTimeZone());
        if(!start||!end||(spec.grain==='day'&&start!==end))continue;
        var key=start+'|'+end,g=groups[key];
        if(!g)g=groups[key]={start:start,end:end,orders:{sum:0,unknown:false},revenue:{sum:0,unknown:false},profit:{sum:0,unknown:false},ads:{sum:0,unknown:false}};
        add(g.orders,m[0]);add(g.revenue,m[6]);add(g.ads,m[15]);add(g.profit,m[22]);
      }
    }
    var periods=Object.keys(groups).map(function(k){return groups[k];}).sort(function(a,b){return a.start.localeCompare(b.start);});
    var rows=[['Период','Заказы, шт','Выручка, ₽','Прибыль, ₽','Реклама, ₽','Маржа, %']];
    periods.forEach(function(g){
      var revenue=g.revenue.unknown?null:g.revenue.sum,profit=g.profit.unknown?null:g.profit.sum;
      rows.push([new Date(g.start+'T12:00:00+03:00'),g.orders.unknown?null:g.orders.sum,revenue,profit,
        g.ads.unknown?null:g.ads.sum,revenue==null||profit==null||revenue===0?null:profit/revenue]);
    });
    var col=starts[si],oldLast=Math.max(1,data.getLastRow()),old=data.getRange(1,col,oldLast,6).getValues().filter(function(r){return r.some(function(v){return v!==''&&v!=null;});});
    function norm(a){return a.map(function(r){return r.map(function(v){if(v==null||v==='')return '';if(v instanceof Date)return Utilities.formatDate(v,ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');if(typeof v==='number')return Math.round(v*1000000)/1000000;return v;});});}
    var changed=JSON.stringify(norm(old))!==JSON.stringify(norm(rows));
    if(changed&&old.length>1){
      var save=old.slice(1).map(function(r){return [new Date(),storeName,spec.label,JSON.stringify(norm([r])[0])];});
      var at=archive.getLastRow()+1;if(archive.getMaxRows()<at+save.length-1)archive.insertRowsAfter(archive.getMaxRows(),at+save.length-1-archive.getMaxRows());
      archive.getRange(at,1,save.length,4).setValues(save);SpreadsheetApp.flush();
      if(archive.getRange(at,4,save.length,1).getValues().some(function(r,i){return String(r[0])!==save[i][3];}))throw new Error('WB_DASHBOARD_ARCHIVE_READBACK_FAILED:'+spec.grain);
    }
    if(changed){
      if(data.getMaxRows()<rows.length)data.insertRowsAfter(data.getMaxRows(),rows.length-data.getMaxRows());
      data.getRange(1,col,Math.max(1,old.length,rows.length),6).clearContent();
      data.getRange(1,col,rows.length,6).setValues(rows);
      data.getRange(1,col,1,6).setBackground('#17365D').setFontColor('#FFFFFF').setFontWeight('bold');
      if(rows.length>1){data.getRange(2,col+1,rows.length-1,1).setNumberFormat('#,##0');data.getRange(2,col+2,rows.length-1,3).setNumberFormat('#,##0.00');data.getRange(2,col+5,rows.length-1,1).setNumberFormat('0.0%');}
      SpreadsheetApp.flush();
    }
    if(JSON.stringify(norm(data.getRange(1,col,rows.length,6).getValues()))!==JSON.stringify(norm(rows)))throw new Error('WB_DASHBOARD_DATA_READBACK_FAILED:'+spec.grain);
    latest[spec.grain]=periods.length?periods[periods.length-1].end:'';
    tables.push({grain:spec.grain,label:spec.label,col:col,rows:rows,periods:periods.length});
  });
  data.hideSheet();
  var view=ss.getSheetByName('00_Динамика');if(!view)view=ss.insertSheet('00_Динамика',0);else view.showSheet();
  var rnpCharts=ss.getSheetByName('05_Графики_РНП');
  if(String(storeName).toLowerCase().indexOf('сан')>=0&&rnpCharts&&rnpCharts.getCharts().length>=9){
    view.setHiddenGridlines(true);view.setFrozenRows(2);view.setTabColor('#17365D');
    view.getRange('A1').setValue('Саныч · динамика по дням, неделям и месяцам').setBackground('#17365D').setFontColor('#FFFFFF').setFontFamily('Arial').setFontSize(16).setFontWeight('bold');
    view.getRange('A2').setValue('Графики и разрезы РНП находятся на листе 05_Графики_РНП. Витрина данных обновлена: дни '+latest.day+'; недели '+latest.week+'; месяцы '+latest.month+'.').setFontColor('#44546A').setWrap(true);
    SpreadsheetApp.flush();
    return {ok:true,chart_count:rnpCharts.getCharts().length,dashboard_sheet:'05_Графики_РНП',dashboard_skipped:true,reason:'SANYCH_DEDICATED_RNP_CHARTS',exact_periods:{day:tables[0].periods,week:tables[1].periods,month:tables[2].periods},latest_exact:latest,archived_rows:archive.getLastRow()-1};
  }
  view.getCharts().forEach(function(ch){view.removeChart(ch);});
  view.getRange(1,1,2,21).clearContent();view.setHiddenGridlines(true);view.setFrozenRows(2);view.setTabColor('#17365D');
  view.getRange('A1').setValue(storeName+' · Динамика по точным фактам').setBackground('#17365D').setFontColor('#FFFFFF').setFontFamily('Arial').setFontSize(16).setFontWeight('bold');
  view.getRange('A2').setValue('Sellmonitor Inner · только FACTUAL_INNER_ANALYTICS и полностью закрытые периоды; неполные и неизвестные значения пропущены.').setFontColor('#44546A').setWrap(true);
  view.setColumnWidths(1,21,110);
  tables.forEach(function(t,ti){
    if(t.rows.length<2)return;
    var baseRow=4+ti*20,domain=data.getRange(1,t.col,t.rows.length,1);
    function addChart(title,ranges,rowOff,colOff,vTitle){
      var b=view.newChart().setChartType(Charts.ChartType.LINE);ranges.forEach(function(r){b.addRange(r);});
      b.setNumHeaders(1).setPosition(baseRow+rowOff,1+colOff,0,0)
        .setOption('title',t.label+' · '+title).setOption('hAxis',{title:'Период',format:'dd.MM.yy'})
        .setOption('vAxis',{title:vTitle}).setOption('legend',{position:'bottom'})
        .setOption('interpolateNulls',false).setOption('width',620).setOption('height',320)
        .setOption('backgroundColor','#FFFFFF');view.insertChart(b.build());chartsMade++;
    }
    var orders=data.getRange(1,t.col+1,t.rows.length,1),margin=data.getRange(1,t.col+5,t.rows.length,1);
    if(t.rows.slice(1).some(function(r){return r[1]!=null;}))addChart('Заказы',[domain,orders],0,0,'Штук');
    var moneyRanges=[],moneyNames=[];
    [[2,'Выручка'],[3,'Прибыль'],[4,'Реклама']].forEach(function(x){if(t.rows.slice(1).some(function(r){return r[x[0]]!=null;})){moneyRanges.push(data.getRange(1,t.col+x[0],t.rows.length,1));moneyNames.push(x[1]);}});
    if(moneyRanges.length)addChart(moneyNames.join(' и '),[domain].concat(moneyRanges),0,7,'Рубли');
    if(t.rows.slice(1).some(function(r){return r[5]!=null;}))addChart('Маржа',[domain,margin],0,14,'Доля');
  });
  SpreadsheetApp.flush();
  if(view.getCharts().length!==chartsMade)throw new Error('WB_DASHBOARD_CHART_READBACK_MISMATCH:'+view.getCharts().length+':'+chartsMade);
  return {ok:true,chart_count:chartsMade,exact_periods:{day:tables[0].periods,week:tables[1].periods,month:tables[2].periods},latest_exact:latest,archived_rows:archive.getLastRow()-1};
}

function sellmonitorGithubResumeOzonExport_() {
  var triggers = ScriptApp.getProjectTriggers();
  var existingContinuation = triggers.some(function(trigger) {
    return trigger.getHandlerFunction() === 'exportDOM_continue';
  });
  if (existingContinuation) {
    return {ok:true,continued_existing_export:true,continuation_pending:true,reason:'existing_continuation_trigger'};
  }
  var existingStart = triggers.some(function(trigger) {
    return trigger.getHandlerFunction() === 'domExportOzonOrders';
  });
  if (existingStart) {
    return {ok:true,continued_existing_export:true,continuation_pending:true,reason:'existing_export_trigger'};
  }
  if (typeof domExportOzonOrders !== 'function') {
    throw new Error('OZON_EXPORT_WRAPPER_MISSING');
  }
  ScriptApp.newTrigger('domExportOzonOrders').timeBased().after(60 * 1000).create();
  return {ok:true,started_fresh_export:true,continuation_pending:true,reason:'scheduled_existing_ozon_export_wrapper'};
}

/** Narrow Sheets API bridge for the scheduled UDS/Ozon sync. */
function sellmonitorGithubUdsSheetBridge_(body) {
  var spreadsheetId = '1SGzwWBZITqTEECvDSWaAa-MdcqQk47Dm2VefpS9bDkc';
  var operation = String(body && body.operation || '').trim();
  var allowed = [
    'UDS — СВОДКА', 'UDS — КАТАЛОГ (88)', 'UDS — Контроль цен',
    'OZON — ФАКТ SKU 19.10', 'ЮНИТКА', 'UDS ЮНИТКА',
    'UDS — API LIVE', 'OZON — API LIVE', 'OZON — ЗАКАЗЫ 30д', 'OZON — ПРОДАЖИ 30д',
    'UDS — Юнитка без Ozon'
  ];
  var live = ['UDS — API LIVE', 'OZON — API LIVE', 'OZON — ЗАКАЗЫ 30д', 'OZON — ПРОДАЖИ 30д'];

  function rangeTitle(a1) {
    var value = String(a1 || '').trim();
    var match = value.match(/^'((?:[^']|'')+)'!/);
    if (!match) throw new Error('UDS_BRIDGE_RANGE_MUST_NAME_A_TAB');
    return match[1].replace(/''/g, "'");
  }
  function assertRange(a1) {
    var title = rangeTitle(a1);
    if (allowed.indexOf(title) < 0) throw new Error('UDS_BRIDGE_TAB_NOT_ALLOWED');
  }
  function metadata() {
    return Sheets.Spreadsheets.get(spreadsheetId, {
      fields: 'spreadsheetId,properties(title),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)))'
    });
  }

  if (operation === 'metadata') return metadata();
  if (operation === 'read') {
    var range = String(body.range || '').trim();
    assertRange(range);
    return Sheets.Spreadsheets.Values.get(spreadsheetId, range, {
      majorDimension: 'ROWS',
      valueRenderOption: 'UNFORMATTED_VALUE'
    });
  }
  if (operation === 'write_values') {
    var data = body.data;
    if (!Array.isArray(data) || data.length > 12000) throw new Error('UDS_BRIDGE_WRITE_VALUES_LIMIT');
    data.forEach(function(item) {
      if (!item || !item.range || !Array.isArray(item.values)) throw new Error('UDS_BRIDGE_WRITE_VALUES_INVALID');
      assertRange(item.range);
    });
    return Sheets.Spreadsheets.Values.batchUpdate({valueInputOption:'RAW', data:data}, spreadsheetId);
  }
  if (operation === 'batch_update') {
    var requests = body.requests;
    if (!Array.isArray(requests) || requests.length > 500) throw new Error('UDS_BRIDGE_BATCH_UPDATE_LIMIT');
    var props = metadata().sheets || [];
    var titleById = {};
    props.forEach(function(sheet) {
      var p = sheet.properties || {};
      titleById[String(p.sheetId)] = p.title;
    });
    requests.forEach(function(request) {
      if (request.addSheet) {
        var title = String(((request.addSheet || {}).properties || {}).title || '');
        if (live.indexOf(title) < 0) throw new Error('UDS_BRIDGE_ADD_SHEET_NOT_ALLOWED');
      } else if (request.updateSheetProperties) {
        var properties = request.updateSheetProperties.properties || {};
        var title = titleById[String(properties.sheetId)];
        if (allowed.indexOf(title) < 0) throw new Error('UDS_BRIDGE_SHEET_UPDATE_NOT_ALLOWED');
      } else if (request.repeatCell) {
        var title = titleById[String(((request.repeatCell || {}).range || {}).sheetId)];
        if (live.indexOf(title) < 0) throw new Error('UDS_BRIDGE_FORMAT_RANGE_NOT_ALLOWED');
      } else {
        throw new Error('UDS_BRIDGE_REQUEST_TYPE_NOT_ALLOWED');
      }
    });
    return Sheets.Spreadsheets.batchUpdate({requests:requests}, spreadsheetId);
  }
  throw new Error('UDS_BRIDGE_OPERATION_NOT_ALLOWED');
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(body.action || 'tick');

    sellmonitorGithubWebAuth_(body.token || body.key, action);
    if (action === 'hz_order_feed_private') return sellmonitorGithubWebJson_(hzOrderFeedPrivate_(body));
    if(action==='fbs_status_poll_candidates')return sellmonitorGithubWebJson_(fbsPollCandidates_(body));
    if(action==='fbs_status_poll_apply')return sellmonitorGithubWebJson_(fbsPollApply_(body));
    if(['fbs_status_watchdog_probe','fbs_status_watchdog_status','fbs_status_watchdog_install','fbs_status_capacity_probe'].includes(action))return sellmonitorGithubWebJson_(fbsWdDispatch_(action,body));
    if(action==='publish_ozon_receipt_cohort_aggregate'){if(body.mode!=='PROBE')throw Error('OZON_RC_PROBE_ONLY_RELEASE');return sellmonitorGithubWebJson_(ozRcPublish_(body));}
    if(action==='publish_ozon_sku_accrual'){if(body.mode!=='PROBE')throw Error('OZON_SKU_PROBE_ONLY_RELEASE');return sellmonitorGithubWebJson_(ozSkuAccrualProbe_(body));}
    // Authenticated Ozon ads route: only compact Light workbooks, no archive mutations.
    if (action === 'publish_ozon_performance_daily' || action === 'publish_ozon_performance_sku_daily') {
      return sellmonitorGithubWebJson_(ozPerfLightPublish_(body, action === 'publish_ozon_performance_sku_daily', action));
    }
    // Existing authenticated source payload; cabinet-specific Light destinations only.
    if (['1','2'].includes(String(body.target_cabinet||'')) && (action === 'publish_ozon_api_orders' || action === 'publish_ozon_api_finance')) {
      body.mode='COMPACT_LIVE';
      return sellmonitorGithubWebJson_(ozLightPublish_(body,action==='publish_ozon_api_orders'?'orders':'finance',action));
    }
    if(action==='publish_ozon_light_orders'||action==='publish_ozon_light_finance'){
      body.mode='DRY_RUN';
      return sellmonitorGithubWebJson_(ozLightPublish_(body,action==='publish_ozon_light_orders'?'orders':'finance',action));
    }

    if (action === 'seed_wb_tokens') {
      var seeded = sellmonitorGithubSeedWbTokens_(body);
      return sellmonitorGithubWebJson_({
        ok: seeded && seeded.ok === true,
        action: action,
        result: seeded
      });
    }

    if (action === 'uds_sheet_bridge') {
      var udsSheetResult = sellmonitorGithubUdsSheetBridge_(body);
      return sellmonitorGithubWebJson_({ok:true,action:action,result:udsSheetResult});
    }

    if (action === 'bridge_ping') {
      return sellmonitorGithubWebJson_({ok:true,action:action,version:SMC_GH.VERSION,checkedAt:new Date().toISOString()});
    }

    if (action === 'fbs_formula_diagnostic') {
      var formulaDiagnostic = sellmonitorGithubFbsFormulaDiagnosticV1_(body);
      return sellmonitorGithubWebJson_({ok:formulaDiagnostic.ok===true,action:action,result:formulaDiagnostic});
    }

    if (action === 'fbs_formula_repair') {
      var formulaRepair = sellmonitorGithubFbsFormulaRepairV1_(body);
      return sellmonitorGithubWebJson_({ok:formulaRepair.ok===true,action:action,result:formulaRepair});
    }

    if (action === 'fbs_atomic_canary_admin') {
      var admin=fbsLegacyAtomicAdminV1_(body);
      return sellmonitorGithubWebJson_({ok:admin.ok===true,action:action,result:admin});
    }

    if (action === 'fbs_ingest_batch') {
      var fbsResult = sellmonitorGithubFbsIngestBatchV1_(body);
      return sellmonitorGithubWebJson_({ok:fbsResult.ok===true,action:action,result:fbsResult});
    }

    if (action === 'fbs_status_read') {
      var fbsStatusRead = sellmonitorGithubFbsStatusReadV1_(body);
      return sellmonitorGithubWebJson_({ok:fbsStatusRead.ok===true,action:action,result:fbsStatusRead});
    }

    if (action === 'fbs_supply_sync') {
      var supplyClient = String(body.client || '').trim().toUpperCase();
      var supplyResult = wbFbsSupplySyncAllStores_(supplyClient);
      return sellmonitorGithubWebJson_({ok:supplyResult.ok===true,action:action,result:supplyResult});
    }

    if (action === 'fbs_stage_snapshot') {
      return sellmonitorGithubWebJson_({
        ok:true,
        action:action,
        result:{
          checkedAt:new Date().toISOString(),
          fbs_ingest_stages:sellmonitorGithubFbsStageSnapshot_(),
          fbs_supply_stage:sellmonitorGithubFbsSupplyStageSnapshot_()
        }
      });
    }

    if (action === 'fbs_runtime_diagnostic') {
      var runtimeDiagnostic = sellmonitorGithubFbsRuntimeDiagnosticV1_();
      return sellmonitorGithubWebJson_({ok:runtimeDiagnostic.ok,action:action,result:runtimeDiagnostic});
    }

    if (action === 'fbs_technical_log_read') {
      var logRead = sellmonitorGithubFbsTechnicalLogReadV1_(body);
      return sellmonitorGithubWebJson_({ok:logRead.ok===true,action:action,result:logRead});
    }

    if (action === 'fbs_targets_health') {
      return sellmonitorGithubWebJson_({ok:true,action:action,result:sellmonitorGithubFbsTargetHealthV1_()});
    }

    if (action === 'fbs_supply_stage') {
      return sellmonitorGithubWebJson_({
        ok: true,
        action: action,
        result: {
          version: SMC_GH.VERSION,
          runtime: 'GITHUB_ACTIONS',
          fbs_supply_stage: sellmonitorGithubFbsSupplyStageSnapshot_()
        }
      });
    }

    // Authenticated, exact own Light orders timestamp only; no native writes or trigger changes.
    if (action === 'ozon_light_orders_freshness_probe') return sellmonitorGithubWebJson_(ozLightOrdersFreshnessProbe_(body));
    // Dry-only native plan; the atomic pilot writer is intentionally not exposed.
    if (action === 'ozon_light_orders_atomic_plan') return sellmonitorGithubWebJson_(ozLightOrdersAtomicDry_(body));

    if (action === 'health') {
      return sellmonitorGithubWebJson_({
        ok: true,
        action: action,
        result: sellmonitorGithubHealth()
      });
    }

    if (action === 'inner_finance_tick') {
      var requestedStoreId = String(body.store_id || '').trim();
      var financeTick = sellmonitorGithubInnerFinanceTick(requestedStoreId || undefined);
      return sellmonitorGithubWebJson_({
        ok:financeTick && financeTick.ok === true,
        action:action,
        tick:financeTick
      });
    }

    if (action === 'publish_dashboard') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishDashboard_(body.dashboard || {}));
    }

    if (action === 'publish_search_positions') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishRuntimeSearch_(body.cabinet || '', body.snapshot || {}));
    }

    if (action === 'wb_campaign_settings_v3_candidate_probe') {
      return sellmonitorGithubWebJson_(sellmonitorGithubWbCampaignCandidateProbe_(body));
    }

    if (action === 'publish_campaign_settings') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishCampaignSettings_(body));
    }

    if (action === 'publish_ad_clusters') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishAdClusters_(body));
    }

    if (action === 'resume_ozon_export') {
      var continuationResult = sellmonitorGithubResumeOzonExport_();
      return sellmonitorGithubWebJson_({
        ok:continuationResult.ok === true,
        action:action,
        called:true,
        result:{continuation_result:continuationResult}
      });
    }


    if (action === 'publish_ozon_api_orders') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishOzonSummaryOrders_(body));
    }

    if (action === 'publish_ozon_summary_orders') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishOzonSummaryOrders_());
    }

    if (action === 'publish_wb_inner_periods') {
      var requestedStore = String(body.store || '').trim();
      var requestedPhase = String(body.phase || 'all').trim();
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbInnerPeriods_(requestedStore || null, requestedPhase));
    }

    if (action === 'publish_wb_content_roster') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbContentRoster_(body));
    }

    if (action === 'wb_current_watchdog_probe') return sellmonitorGithubWebJson_(wbCurrentWatchdogAdmin_(body,'PROBE'));
    if (action === 'wb_current_watchdog_install') return sellmonitorGithubWebJson_(wbCurrentWatchdogAdmin_(body,'INSTALL'));
    if (action === 'wb_current_watchdog_status') return sellmonitorGithubWebJson_(wbCurrentWatchdogAdmin_(body,'STATUS'));
    if (action === 'wb_current_watchdog_batch_plan_probe') return sellmonitorGithubWebJson_(wbCurrentWatchdogAdmin_(body,'BATCH_PLAN_PROBE'));
    if (action === 'wb_current_roster_read_probe') return sellmonitorGithubWebJson_(wbCurrentRosterCompare_(body));
    if (action === 'wb_mature_cohort_private_probe') return sellmonitorGithubWebJson_(sellmonitorGithubWbMatureCohortPrivateProbe_(body));

    if (action === 'publish_wb_current_ops') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbCurrentOps_(body));
    }

    if (action === 'publish_wb_traffic') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbTraffic_(body));
    }

    if (action === 'publish_wb_penalties_snapshot') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbPenaltySnapshot_(body));
    }

    if (action === 'publish_wb_finance') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPublishWbFinance_(body));
    }

    if (action === 'all' || action === 'portfolio_snapshot') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPortfolioSnapshot_('fast'));
    }

    if (action === 'all_full' || action === 'portfolio_snapshot_full') {
      return sellmonitorGithubWebJson_(sellmonitorGithubPortfolioSnapshot_('full'));
    }

    if (action === 'platform_ready') {
      return sellmonitorGithubWebJson_({
        ok: true,
        action: action,
        result: sellmonitorGithubPlatformReady()
      });
    }

    if (action === 'tick') {
      var trigger = sellmonitorGithubEnsureTrigger_();
      var ready = sellmonitorGithubPlatformReady();
      var tick = sellmonitorGithubTick();
      return sellmonitorGithubWebJson_({
        ok: Boolean(tick && tick.ok),
        action: action,
        trigger: trigger,
        platform: ready,
        tick: tick
      });
    }

    throw new Error('UNKNOWN_ACTION: ' + action);
  } catch (err) {
    return sellmonitorGithubWebJson_({
      ok: false,
      error: String(err && (err.stack || err.message) ? (err.stack || err.message) : err)
    });
  }
}


/** Return one explicitly approved formula cell for private diagnosis via encrypted GitHub output. */
function sellmonitorGithubFbsFormulaDiagnosticV1_(body) {
  var client=String(body&&body.client||'').trim().toUpperCase();
  if(client!=='SANYCH')throw new Error('FBS_FORMULA_DIAGNOSTIC_CLIENT_NOT_ALLOWED');
  var ss=SpreadsheetApp.openById('1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM');
  var sheet=ss.getSheetByName('🧠 Центр решений');
  if(!sheet)throw new Error('FBS_FORMULA_DIAGNOSTIC_SHEET_NOT_FOUND');
  var cell=sheet.getRange('AH1');
  var filters={};
  ['D3','H3','AE2','AF2','AG2'].forEach(function(a1){
    var filterCell=sheet.getRange(a1);
    filters[a1]={formula:String(filterCell.getFormula()||''),displayValue:String(filterCell.getDisplayValue()||'')};
  });
  return {ok:true,client:client,sheet:'🧠 Центр решений',range:'AH1',
    formula:String(cell.getFormula()||''),displayValue:String(cell.getDisplayValue()||''),filters:filters};
}

function sellmonitorGithubFbsFormulaRepairV1_(body) {
  var client=String(body&&body.client||'').trim().toUpperCase();
  if(client!=='SANYCH')throw new Error('FBS_FORMULA_REPAIR_CLIENT_NOT_ALLOWED');
  var ss=SpreadsheetApp.openById('1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM');
  var sheet=ss.getSheetByName('🧠 Центр решений');
  if(!sheet)throw new Error('FBS_FORMULA_REPAIR_SHEET_NOT_FOUND');
  var cell=sheet.getRange('AH1');
  var before=String(cell.getFormula()||'');
  var marker="'📦 FBS Заказы'!B2:L27045";
  var alreadyFixed=before.indexOf("=IFNA(QUERY('📦 FBS Заказы'!B2:L;")===0;
  var after=before;
  if(!alreadyFixed){
    if(before.indexOf('=QUERY(')!==0||before.charAt(before.length-1)!==')'||before.indexOf(marker)<0)
      throw new Error('FBS_FORMULA_REPAIR_UNEXPECTED_SOURCE');
    var expanded=before.replace(marker,"'📦 FBS Заказы'!B2:L");
    after='=IFNA('+expanded.slice(1)+';"Нет данных по выбранным фильтрам")';
    cell.setFormula(after);
    SpreadsheetApp.flush();
  }
  var readback=String(cell.getFormula()||'');
  var display=String(cell.getDisplayValue()||'');
  if(readback!==after)throw new Error('FBS_FORMULA_REPAIR_READBACK_MISMATCH');
  if(/^#/.test(display))throw new Error('FBS_FORMULA_REPAIR_FORMULA_ERROR');
  var noMatches=display==='Нет данных по выбранным фильтрам';
  return {ok:true,client:client,sheet:'🧠 Центр решений',range:'AH1',
    changed:!alreadyFixed,formula:readback,displayValue:display,
    queryHasData:!noMatches,checkedAt:new Date().toISOString()};
}

/** Lightweight read-only AIR/FBS grid probe using one metadata request per book. */
function sellmonitorGithubFbsRuntimeDiagnosticV1_() {
  var targets=[
    {client:'SANYCH',id:'1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM'},
    {client:'AIR',id:'1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM'},
    {client:'HOZYAYUSHKA',id:'1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk'}
  ];
  var results=[];
  targets.forEach(function(t){
    try{
      var metadata=Sheets.Spreadsheets.get(t.id,{
        fields:'properties(title),sheets(properties(sheetId,title,index,hidden,gridProperties(rowCount,columnCount)))'
      });
      var tabs=(metadata.sheets||[]).map(function(item){
        var p=item.properties||{},grid=p.gridProperties||{};
        return {sheetId:Number(p.sheetId||0),name:String(p.title||''),
          index:Number(p.index||0),lastRow:null,lastColumn:null,
          maxRows:Number(grid.rowCount||0),maxColumns:Number(grid.columnCount||0),
          hidden:p.hidden===true};
      });
      var orderMeta=null,logMeta=null;
      tabs.forEach(function(tab){
        if(tab.name==='📦 FBS Заказы')orderMeta=tab;
        if(tab.name==='🛠 Технический лог')logMeta=tab;
      });
      var ss=SpreadsheetApp.openById(t.id);
      var orderSheet=ss.getSheetByName('📦 FBS Заказы');
      var logSheet=ss.getSheetByName('🛠 Технический лог');
      var rows=orderMeta?orderMeta.maxRows:0,columns=orderMeta?orderMeta.maxColumns:0;
      results.push({client:t.client,spreadsheetId:t.id,spreadsheetName:String(metadata.properties&&metadata.properties.title||''),
        spreadsheetUrl:'https://docs.google.com/spreadsheets/d/'+t.id+'/edit',
        accessible:true,ordersTabExists:!!orderMeta,
        ordersLastRow:orderSheet?Number(orderSheet.getLastRow()):0,
        ordersMaxRows:rows,ordersMaxColumns:columns,ordersGridCells:rows*columns,
        technicalLogTabExists:!!logMeta,
        technicalLogLastRow:logSheet?Number(logSheet.getLastRow()):0,
        technicalLogMaxRows:logMeta?logMeta.maxRows:0,
        tabCount:tabs.length,tabs:tabs});
    }catch(e){
      results.push({client:t.client,spreadsheetId:t.id,accessible:false,
        errorType:String(e&&e.name||'Error'),error:String(e&&e.message||e).slice(0,240)});
    }
  });
  var stages=sellmonitorGithubFbsStageSnapshot_();
  return {ok:results.every(function(x){return x.accessible;}),checkedAt:new Date().toISOString(),
    results:results,fbs_ingest_stages:stages};
}

/** Read-only, bounded AIR technical-log inspection for GitHub production diagnosis. */

function sellmonitorGithubFbsTechnicalLogReadV1_(body) {
  var client=String(body&&body.client||'').trim().toUpperCase();
  if(client!=='AIR')throw new Error('FBS_TECH_LOG_CLIENT_NOT_ALLOWED');
  var spreadsheetId='1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM';
  var sheetTitle='🛠 Технический лог';
  var metadata=Sheets.Spreadsheets.get(spreadsheetId,{fields:'sheets(properties(title))'});
  var sheets=metadata.sheets||[];
  if(!sheets.some(function(item){return item.properties&&item.properties.title===sheetTitle;}))
    throw new Error('FBS_TECH_LOG_TAB_NOT_FOUND');
  // Read backwards in 500-row windows. A1:E5019 on AIR can stall for over
  // a minute; only the newest 100 log rows are needed for diagnosis.
  var allRows=[],last=0,windowStart=0;
  for(var windowEnd=5019;windowEnd>=1;windowEnd-=500){
    windowStart=Math.max(1,windowEnd-499);
    var response=Sheets.Spreadsheets.Values.get(spreadsheetId,
      "'🛠 Технический лог'!A"+windowStart+":E"+windowEnd,{
        majorDimension:'ROWS',valueRenderOption:'FORMATTED_VALUE'
      });
    allRows=response.values||[];
    if(allRows.length){
      last=windowStart+allRows.length-1;
      break;
    }
  }
  var start=Math.max(windowStart,last-99);
  var values=allRows.slice(Math.max(0,allRows.length-100));
  start=last-values.length+1;
  var matches=[];
  for(var i=0;i<values.length;i++){
    var original=values[i].map(function(value){return String(value||'');});
    var joined=original.join(' | ');
    if(!/(?:AIR|FBS|fast.?check|BUS|timeout|timed.?out|error|fail|quota|limit|lock|ошиб|тайм.?аут|лимит)/i.test(joined))continue;
    var safe=original.map(function(value){
      return value
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi,'Bearer [redacted]')
        .replace(/(token|secret|api[_-]?key)(\s*[:=]\s*)[^\s,;|]+/gi,'$1=[redacted]')
        .replace(/[A-Za-z0-9_-]{40,}/g,'[opaque]')
        .replace(/\b[0-9]{7,}\b/g,'[id]')
        .slice(0,220);
    });
    matches.push({row:start+i,cells:safe});
  }
  return {ok:true,client:client,lastRow:last,scannedRows:values.length,
    truncated:start>1,matchCount:matches.length,matches:matches.slice(-100)};
}

/** Read-only health check over real order IDs and the maximum order timestamp. */
function sellmonitorGithubFbsTargetHealthV1_() {
  var targets=[
    {client:'SANYCH',id:'1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM'},
    {client:'AIR',id:'1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM'},
    {client:'HOZYAYUSHKA',id:'1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk'}
  ];
  var results=[];
  targets.forEach(function(t) {
    try {
      var ss=SpreadsheetApp.openById(t.id);
      var orders=ss.getSheetByName('📦 FBS Заказы');
      if(!orders)throw new Error('ORDERS_TAB_MISSING');
      var last=orders.getLastRow();
      var head=orders.getRange('A1:F1').getDisplayValues()[0];
      if(String(head[0]||'').indexOf('ID')<0)throw new Error('ORDERS_SCHEMA_MISMATCH');
      var idCount=0,latestRow=0,latestMs=-Infinity;
      if(last>1){
        var rows=orders.getRange(2,1,last-1,2).getValues();
        for(var r=0;r<rows.length;r++){
          var id=String((rows[r]||[])[0]||'').trim();
          if(!/^\d{6,20}$/.test(id))continue;
          idCount++;
          var rawDate=rows[r][1],stamp=NaN;
          if(rawDate instanceof Date)stamp=rawDate.getTime();
          else if(typeof rawDate==='number')stamp=(rawDate-25569)*86400000;
          else if(rawDate)stamp=new Date(rawDate).getTime();
          if(isFinite(stamp)&&stamp>latestMs){latestMs=stamp;latestRow=r+2;}
        }
      }
      var latest=latestRow?orders.getRange(latestRow,1,1,6).getDisplayValues()[0]:[];
      results.push({client:t.client,accessible:true,ordersRows:idCount,lastRow:last,
        maxRows:Number(orders.getMaxRows()),latestOrderDate:String(latest[1]||''),
        hasLatestOrderId:!!latest[0],columns:Number(orders.getMaxColumns()),
        analyticsExists:!!ss.getSheetByName('📈 Аналитика')});
    }catch(e){
      results.push({client:t.client,accessible:false,reason:'SPREADSHEET_ACCESS_OR_SCHEMA_ERROR',
        errorType:String(e&&e.name||'Error')});
    }
  });
  return {ok:results.every(function(x){return x.accessible;}),checkedAt:new Date().toISOString(),results:results,fbs_ingest_stages:sellmonitorGithubFbsStageSnapshot_()};
}

/** Read only the requested current order states so GitHub can avoid rewriting unchanged rows. */
function sellmonitorGithubFbsStatusReadV1_(body) {
  var startedAt=Date.now();
  var stores={
    SANYCH:'1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM',
    SANYCH_ALTERNATE:'1_rMW6w4a7ZKhsWAyVo4B4Hn2x1cXwJWVW7K4JAHpjI8',
    AIR:'1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM',
    HOZYAYUSHKA:'1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk'
  };
  var client=String(body&&body.client||'').trim().toUpperCase();
  var spreadsheetId=stores[client];
  if(!spreadsheetId)throw new Error('FBS_CLIENT_NOT_ALLOWED');
  var requested=body&&body.orderIds;
  if(!Array.isArray(requested)||requested.length>1000)throw new Error('FBS_STATUS_READ_BATCH_INVALID');
  var ids=[],seen=Object.create(null);
  requested.forEach(function(value){
    var id=String(value==null?'':value).trim();
    if(!/^[0-9]{6,20}$/.test(id))throw new Error('FBS_ID_INVALID');
    if(seen[id])throw new Error('FBS_DUPLICATE_WITHIN_BATCH');
    seen[id]=true;ids.push(id);
  });
  // Keep the status-read path on the same Advanced Sheets API used by ingest.
  // SpreadsheetApp.openById/getLastRow/getRange can stall for minutes on these books.
  var metadata=Sheets.Spreadsheets.get(spreadsheetId,{
    fields:'sheets(properties(title,gridProperties(rowCount)))'
  });
  var sheetTitle='📦 FBS Заказы';
  var sheetInfo=(metadata.sheets||[]).map(function(sheet){return sheet.properties||{};})
    .filter(function(properties){return String(properties.title||'')===sheetTitle;})[0];
  if(!sheetInfo)throw new Error('FBS_ORDER_SHEET_NOT_FOUND');
  var gridRows=Number((sheetInfo.gridProperties||{}).rowCount||0);
  if(gridRows<1||gridRows>10000000)throw new Error('FBS_GRID_ROW_COUNT_UNEXPECTED');
  function quoteSheet_(value){return "'"+String(value).replace(/'/g,"''")+"'";}
  function columnLetter_(column){
    var value='',n=Number(column);
    while(n>0){var rem=(n-1)%26;value=String.fromCharCode(65+rem)+value;n=Math.floor((n-1)/26);}
    return value;
  }
  function readValues_(a1){
    var response=Sheets.Spreadsheets.Values.get(spreadsheetId,a1,{valueRenderOption:'FORMATTED_VALUE'});
    return response&&Array.isArray(response.values)?response.values:[];
  }
  function readColumn_(startRow,rowCount){
    if(rowCount<=0)return [];
    return readValues_(quoteSheet_(sheetTitle)+'!A'+startRow+':A'+(startRow+rowCount-1));
  }
  function readDisplayGrid_(startRow,startColumn,rowCount,columnCount){
    if(rowCount<=0)return [];
    var a1=quoteSheet_(sheetTitle)+'!'+columnLetter_(startColumn)+startRow+':'+
      columnLetter_(startColumn+columnCount-1)+(startRow+rowCount-1);
    var values=readValues_(a1),out=[];
    for(var row=0;row<rowCount;row++){
      var source=values[row]||[],normalized=[];
      for(var column=0;column<columnCount;column++)
        normalized.push(String(source[column]==null?'':source[column]));
      out.push(normalized);
    }
    return out;
  }
  var head=readDisplayGrid_(1,1,1,7)[0]||[];
  if(String(head[0]||'')!=='ID заказа'||String(head[4]||'')!=='Статус продавца'||String(head[5]||'')!=='Статус WB')
    throw new Error('FBS_COLUMN_SCHEMA_MISMATCH');

  function indexMark(stage){console.log('FBS_STATUS_INDEX_'+client+'_'+stage);}
  var idIndex=sellmonitorGithubFbsLoadIdIndex_(
    spreadsheetId,sheetTitle,client,gridRows,readColumn_,indexMark,false
  );
  var sheetLastRow=Number(idIndex.lastRow||1);
  var requestedIds=Object.create(null),rowMap=Object.create(null),states=Object.create(null);
  var rowsRead=0;
  ids.forEach(function(id){
    requestedIds[id]=true;
    var row=Number(idIndex.map[id]||0);
    if(row>=2&&row<=sheetLastRow)rowMap[id]=row;
  });
  function readRequestedRows_(){
    states=Object.create(null);
    var items=Object.keys(rowMap).map(function(id){return {id:id,row:Number(rowMap[id])};})
      .sort(function(a,b){return a.row-b.row;});
    var groups=[];
    items.forEach(function(item){
      var group=groups.length?groups[groups.length-1]:null;
      if(!group||item.row-group.end>25||item.row-group.start+1>250){
        group={start:item.row,end:item.row,items:[item]};groups.push(group);
      }else{group.end=item.row;group.items.push(item);}
    });
    var stale=false;
    rowsRead=0;
    groups.forEach(function(group){
      rowsRead+=group.end-group.start+1;
      var values=readDisplayGrid_(group.start,1,group.end-group.start+1,6);
      group.items.forEach(function(item){
        var row=values[item.row-group.start]||[];
        if(String(row[0]||'').trim()!==item.id){stale=true;return;}
        states[item.id]={supplierStatus:String(row[4]||''),wbStatus:String(row[5]||'')};
      });
    });
    return stale;
  }
  var staleIndex=readRequestedRows_();
  if(staleIndex){
    indexMark('STALE_REBUILD_START');
    idIndex=sellmonitorGithubFbsLoadIdIndex_(
      spreadsheetId,sheetTitle,client,gridRows,readColumn_,indexMark,true
    );
    sheetLastRow=Number(idIndex.lastRow||1);
    rowMap=Object.create(null);
    ids.forEach(function(id){
      var row=Number(idIndex.map[id]||0);
      if(row>=2&&row<=sheetLastRow)rowMap[id]=row;
    });
    if(readRequestedRows_())throw new Error('FBS_STATUS_INDEX_STALE_AFTER_REBUILD');
  }
  console.log('FBS_STATUS_READ_INDEX client='+client+' requested='+ids.length+
    ' matched='+Object.keys(states).length+' indexed_rows='+Object.keys(idIndex.map).length+
    ' sheet_rows='+sheetLastRow+' cache_last_row='+idIndex.lastRow+
    ' elapsed_ms='+(Date.now()-startedAt));

  var alternateRowMap={},alternateSheetLastRow=0;
  if(client==='SANYCH'){
    var alternate=sellmonitorGithubFbsStatusReadV1_({client:'SANYCH_ALTERNATE',orderIds:ids});
    var alternateStates=alternate.statuses||{};
    alternateRowMap=alternate.rowMap||{};
    alternateSheetLastRow=Number(alternate.sheetLastRow||0);
    ids.forEach(function(id){
      var mainState=states[id],alternateState=alternateStates[id];
      if(!mainState||!alternateState||
         mainState.supplierStatus!==alternateState.supplierStatus||
         mainState.wbStatus!==alternateState.wbStatus)delete states[id];
    });
  }
  console.log('FBS_STATUS_READ_DONE client='+client+' requested='+ids.length+
    ' found='+Object.keys(states).length+' rows_read='+rowsRead+
    ' total_ms='+(Date.now()-startedAt));
  return {ok:true,client:client,requested:ids.length,found:Object.keys(states).length,
    statuses:states,rowMap:rowMap,sheetLastRow:sheetLastRow,
    alternateRowMap:alternateRowMap,alternateSheetLastRow:alternateSheetLastRow,atomicCanaryPermit:client==='SANYCH'&&body.atomicCanaryEligibility?fbsLegacyAtomicCanaryPermitV1_(body):null};
}

function sellmonitorGithubFbsStageSnapshot_() {
  var props = PropertiesService.getScriptProperties(), out = {};
  ['SANYCH','AIR','HOZYAYUSHKA'].forEach(function(client) {
    try { var raw = props.getProperty('GITHUB_FBS_STAGE_' + client); if (raw) out[client] = JSON.parse(raw); } catch (e) {}
  });
  return out;
}

/** Safe bounded FBS upsert; authenticated at the doPost entry point. No external service. */
function sellmonitorGithubFbsIngestBatchV1_(body) {
  // Different stores may recover concurrently. UserLock protects only the short
  // lease claim; long-running Sellmonitor and finance ticks use ScriptLock.
  var client = String(body && body.client || '').trim().toUpperCase();
  if (['SANYCH','AIR','HOZYAYUSHKA'].indexOf(client) < 0) {
    throw new Error('FBS_CLIENT_NOT_ALLOWED');
  }
  var props = PropertiesService.getScriptProperties();
  var traceId = Utilities.getUuid(), startedAt = Date.now();
  var stageKey = 'GITHUB_FBS_STAGE_' + client;
  function mark(stage) {
    try {
      var previous = null;
      try { previous = JSON.parse(props.getProperty(stageKey) || 'null'); } catch (ignored) {}
      var lastCoreStage = previous && previous.lastCoreStage || '';
      if (stage === 'CORE_START') lastCoreStage = '';
      else if (!/^(CORE_ERROR|CORE_DONE|LEASE_RELEASE_START|LEASE_RELEASED)$/.test(stage))
        lastCoreStage = stage;
      props.setProperty(stageKey, JSON.stringify({
        client:client,trace:traceId,stage:stage,lastCoreStage:lastCoreStage,
        previousStage:previous && previous.stage || '',
        elapsedMs:Date.now()-startedAt,at:new Date().toISOString()
      }));
    } catch (e) {}
  }
  mark('LEASE_CLAIM_START');
  var leaseKey = 'GITHUB_FBS_INGEST_LEASE_' + client;
  var leaseToken = Utilities.getUuid();
  var leaseMs = 7 * 60 * 1000;
  var lock = LockService.getUserLock();
  if (!lock.tryLock(10000)) throw new Error('GITHUB_FBS_LOCK_BUSY');
  try {
    var current = null;
    try { current = JSON.parse(props.getProperty(leaseKey) || 'null'); } catch (e) {}
    if (current && Number(current.expiresAt) > Date.now()) {
      throw new Error('GITHUB_FBS_LOCK_BUSY');
    }
    props.setProperty(leaseKey, JSON.stringify({
      token: leaseToken, expiresAt: Date.now() + leaseMs
    }));
    mark('LEASE_CLAIMED');
  } finally {
    lock.releaseLock();
  }

  var atomicCanaryContext=null;
  try {
    mark('CORE_START');
    atomicCanaryContext=fbsLegacyAtomicCanaryClaimV1_(body,props,leaseToken);
    var result = sellmonitorGithubFbsIngestBatchV1Core_(body, mark, atomicCanaryContext);
    if(atomicCanaryContext)fbsLegacyAtomicCanaryStateV1_(atomicCanaryContext,'CANONICAL_VERIFIED',result);
    if(client==='SANYCH'){
      mark('ALTERNATE_COPY_INGEST_START');
      var alternateBody={};
      Object.keys(body||{}).forEach(function(key){alternateBody[key]=body[key];});
      alternateBody.client='SANYCH_ALTERNATE';delete alternateBody.atomicCanary;
      var alternateResult=sellmonitorGithubFbsIngestBatchV1Core_(alternateBody,function(stage){mark('ALTERNATE_'+stage);});
      result.alternateCopy={
        client:'SANYCH_ALTERNATE',received:alternateResult.received,
        inserted:alternateResult.inserted,existing:alternateResult.existing,
        changed:alternateResult.changed,events:alternateResult.events
      };
      mark('ALTERNATE_COPY_INGEST_DONE');
    }
    if(atomicCanaryContext)fbsLegacyAtomicCanaryStateV1_(atomicCanaryContext,'DONE',result);
    mark('CORE_DONE');
    return result;
  } catch (e) {
    if(atomicCanaryContext){try{fbsLegacyAtomicCanaryStateV1_(atomicCanaryContext,'HALT',null);}catch(ignored){}}
    // Any canary failure is deterministic to the caller: no legacy fallback or
    // generic network retry of an un-reconciled atomic mutation.
    mark('CORE_ERROR');
    throw e;
  } finally {
    mark('LEASE_RELEASE_START');
    if (lock.tryLock(10000)) {
      try {
        var active = null;
        try { active = JSON.parse(props.getProperty(leaseKey) || 'null'); } catch (e) {}
        if (active && active.token === leaseToken) props.deleteProperty(leaseKey);
        mark('LEASE_RELEASED');
      } finally {
        lock.releaseLock();
      }
    }
  }
}

function sellmonitorGithubFbsSaveIdIndex_(cache, prefix, client, lastRow, index) {
  var json=JSON.stringify(index),chunkSize=60000,parts=[];
  for(var i=0;i<json.length;i+=chunkSize)parts.push(json.slice(i,i+chunkSize));
  for(var p=0;p<parts.length;p++)cache.put(prefix+'part_'+p,parts[p],21600);
  cache.put(prefix+'meta',JSON.stringify({client:client,lastRow:lastRow,parts:parts.length}),21600);
}

function sellmonitorGithubFbsLoadIdIndex_(spreadsheetId,sheetTitle,client,gridRows,readColumn,mark,forceRebuild) {
  var cache=CacheService.getScriptCache(),prefix='SMC_FBS_ID_INDEX_V3_'+client+'_',index=null,indexLast=0;
  if(typeof readColumn!=='function')throw new Error('FBS_ID_INDEX_READER_MISSING');
  if(!forceRebuild){
    try{
      var meta=JSON.parse(cache.get(prefix+'meta')||'null');
      if(meta&&meta.client===client&&Number(meta.parts)>0&&Number(meta.parts)<200&&
         Number(meta.lastRow)>=1&&Number(meta.lastRow)<=gridRows){
        var chunks=[];
        for(var i=0;i<meta.parts;i++){
          var part=cache.get(prefix+'part_'+i);
          if(part===null){chunks=[];break;}
          chunks.push(part);
        }
        if(chunks.length===meta.parts){index=JSON.parse(chunks.join(''));indexLast=Number(meta.lastRow);}
      }
    }catch(ignoreIndexCache){index=null;}
  }
  var rebuilt=false;
  function add_(values,startRow,target){
    values.forEach(function(row,offset){
      var id=String((row||[])[0]||'');
      if(/^[0-9]{6,20}$/.test(id)&&!Object.prototype.hasOwnProperty.call(target,id))
        target[id]=startRow+offset;
    });
  }
  if(!index||indexLast<1||indexLast>gridRows){
    mark('ID_INDEX_BUILD_START');
    index=Object.create(null);
    var values=gridRows>1?readColumn(2,gridRows-1):[];
    if(values.length>Math.max(0,gridRows-1))throw new Error('FBS_ID_INDEX_READ_ROW_COUNT_INVALID');
    add_(values,2,index);
    indexLast=values.length?values.length+1:1;
    rebuilt=true;
    mark('ID_INDEX_BUILD_DONE_'+Object.keys(index).length+'_LAST_ROW_'+indexLast);
  }else if(indexLast<gridRows){
    mark('ID_INDEX_TAIL_READ_START');
    var tail=readColumn(indexLast+1,gridRows-indexLast);
    if(tail.length>gridRows-indexLast)throw new Error('FBS_ID_INDEX_TAIL_ROW_COUNT_INVALID');
    add_(tail,indexLast+1,index);
    if(tail.length){indexLast+=tail.length;rebuilt=true;}
    mark('ID_INDEX_TAIL_READ_DONE_'+tail.length+'_LAST_ROW_'+indexLast);
  }
  if(rebuilt)sellmonitorGithubFbsSaveIdIndex_(cache,prefix,client,indexLast,index);
  return {map:index,lastRow:indexLast,cache:cache,prefix:prefix,client:client};
}

// BEGIN FBS_LEGACY_ATOMIC_CANARY_DORMANT_V1
// Explicit private one-shot grant and ordinary authenticated scheduled source
// are BOTH required. No setter/installer is exposed; absent flag uses legacy.
function fbsLegacyAtomicPlannerV1_(){
// Pure planner only. No GAS dispatcher, workflow, credentials, connector,
// default target, property or mutation. Native shadow dry proof is separate.
const SELLER={new:'Новый',confirm:'На сборке',complete:'Передан в доставку',cancel:'Отменён продавцом'};
const WB={waiting:'WB ожидает заказ',sorted:'Отсортирован WB',sold:'Продан',canceled:'Отменён WB',canceled_by_client:'Отказ покупателя',declined_by_client:'Отмена покупателем в первый час',ready_for_pickup:'Готов к получению',defect:'Брак',canceled_by_missed_call:'Отмена из-за недозвона'};
const TERMINAL=new Set(['sold','canceled','canceled_by_client','declined_by_client','defect','canceled_by_missed_call']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k),num=x=>typeof x==='number'&&Number.isFinite(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,c)=>{if(!ok)throw Error('FBS_LEGACY_ATOMIC_'+c);};
const same=(a,b)=>num(a)&&num(b)?Math.abs(a-b)<1e-8:String(a??'')===String(b??'');
const human=(s,w)=>SELLER[s]+' / '+WB[w];
const value=x=>({userEnteredValue:num(x)?{numberValue:x}:typeof x==='boolean'?{boolValue:x}:{stringValue:String(x??'')}});
const cells=(sheet,row,col,rows)=>({updateCells:{start:{sheetId:sheet,rowIndex:row-1,columnIndex:col-1},rows:rows.map(r=>({values:r.map(value)})),fields:'userEnteredValue'}});
const idOk=x=>/^\d{6,20}$/.test(String(x));
function eventKey(row){return JSON.stringify([Math.round(Number(row[0])*86400000),String(row[1]),row[4],row[5],row[6],row[7],row[9],row[11]]);}
function description(h,src){return src==='WB_STATUS_API_OBSERVED'?h+' · наблюдение API, не точная дата события':h;}
function build(input){
  need(input&&input.mode==='DRY_ONLY'&&['SANYCH','AIR','HOZYAYUSHKA'].includes(input.client),'SCOPE');
  const g=input.grid;
  need(g&&[g.allocated,g.orderSheet,g.historySheet,g.orderRows,g.orderCols,g.orderLast,g.historyRows,g.historyCols,g.historyLast,g.cellLimit,g.reserve].every(int)
    &&g.orderSheet!==g.historySheet&&g.orderCols>=45&&g.historyCols>=12&&g.orderLast>=1&&g.historyLast>=1
    &&g.orderLast<=g.orderRows&&g.historyLast<=g.historyRows&&g.orderTailExact===true&&g.historyTailExact===true
    &&g.idIndexUnique===true,'GRID');
  need(Array.isArray(input.observations)&&input.observations.length<=50&&Array.isArray(input.native),'BATCH');
  const native=new Map(),rows=new Set(),seen=new Set(),events=[],updates=[],inserts=[],unchanged=[],replay=[],requests=[],expected=[];
  for(const n of input.native){need(n&&idOk(n.id)&&int(n.row)&&n.row>=2&&n.row<=g.orderLast&&!native.has(String(n.id))&&!rows.has(n.row)&&num(n.created)&&num(n.w)&&num(n.v),'NATIVE_STATE');native.set(String(n.id),n);rows.add(n.row);}
  const prior=new Map();
  for(const e of input.priorEvents||[]){const k=eventKey(e);need(!prior.has(k),'HISTORY_DUP');prior.set(k,e);}
  for(const o of input.observations){
    const id=String(o.id||''),s=String(o.seller||''),w=String(o.wb||'');
    need(idOk(id)&&!seen.has(id)&&own(SELLER,s)&&own(WB,w)&&num(o.created)&&num(o.observed)&&o.observed>=o.created,'OBSERVATION');seen.add(id);
    const n=native.get(id),h=human(s,w),src=String(o.source||'');
    need(['GITHUB_WB_FBS','WB_STATUS_API_OBSERVED'].includes(src),'SOURCE');
    if(n){
      need(same(n.created,o.created)&&(!o.article||same(n.article,o.article)),'NATIVE_ID_DATE');
      if(TERMINAL.has(n.wb)&&!TERMINAL.has(w))throw Error('FBS_LEGACY_ATOMIC_TERMINAL_REGRESSION');
      const changed=n.seller!==s||n.wb!==w;
      if(o.observed<n.w-1e-8)throw Error('FBS_LEGACY_ATOMIC_STALE');
      if(same(o.observed,n.w)){
        need(!changed,'SAME_TIMESTAMP_CONFLICT');
        if(o.expectedPrior){
          const e=[o.observed,id,String(n.article||''),o.created,o.expectedPrior.seller,s,o.expectedPrior.wb,w,'','СМЕНА СТАТУСА',description(h,src),src];
          need(prior.has(eventKey(e))&&e.every((v,i)=>same(v,prior.get(eventKey(e))[i])),'REPLAY_EVENT_MISSING');
        }
        replay.push(id);continue;
      }
      if(!changed){unchanged.push(id);continue;}
      if(o.expectedPrior)need(o.expectedPrior.seller===n.seller&&o.expectedPrior.wb===n.wb,'PRIOR_STATE');
      const event=[o.observed,id,String(n.article||''),o.created,n.seller,s,n.wb,w,'','СМЕНА СТАТУСА',description(h,src),src];
      need(!prior.has(eventKey(event)),'PREEXISTING_EVENT_WITH_OLD_STATE');
      updates.push({row:n.row,id,seller:s,wb:w,human:h,stamp:o.observed});events.push(event);
      expected.push({row:n.row,id,seller:s,wb:w,human:h,v:o.observed,w:o.observed,before:{id,seller:n.seller,wb:n.wb,human:n.human,v:n.v,w:n.w}});
      continue;
    }
    need(src==='GITHUB_WB_FBS'&&o.absentProven===true&&Array.isArray(o.insertRow)&&o.insertRow.length===45,'INSERT_PROOF');
    const r=o.insertRow.slice();
    need(String(r[0])===id&&same(r[1],o.created)&&r[4]===s&&r[5]===w&&r[6]===h&&same(r[21],o.observed)&&same(r[22],o.observed)&&r[32]==='GITHUB_WB_FBS','INSERT_SCHEMA');
    const row=g.orderLast+inserts.length+1,age=Math.max(0,Math.floor((o.observed-o.created)*1440));
    const event=[o.observed,id,String(r[7]||''),o.created,'',s,'',w,age+' мин','СНИМОК СТАТУСА','Статус WB подтверждён при импорте из GitHub',src];
    need(!prior.has(eventKey(event)),'INSERT_EVENT_PREEXISTS');
    inserts.push(r);events.push(event);expected.push({row,id,seller:s,wb:w,human:h,v:o.observed,w:o.observed,insertRow:r,before:{absent:true}});
  }
  const orderGrowth=Math.max(0,g.orderLast+inserts.length-g.orderRows),historyGrowth=Math.max(0,g.historyLast+events.length-g.historyRows);
  const added=orderGrowth*g.orderCols+historyGrowth*g.historyCols;
  need(added===0||g.allocated+added+g.reserve<=g.cellLimit,'CAPACITY');
  if(orderGrowth)requests.push({appendDimension:{sheetId:g.orderSheet,dimension:'ROWS',length:orderGrowth}});
  if(historyGrowth)requests.push({appendDimension:{sheetId:g.historySheet,dimension:'ROWS',length:historyGrowth}});
  // Contiguous state segments; no non-target manual columns.
  updates.sort((a,b)=>a.row-b.row);let segments=[];
  for(const p of updates){const a=segments[segments.length-1];if(a&&a[a.length-1].row+1===p.row)a.push(p);else segments.push([p]);}
  for(const a of segments){requests.push(cells(g.orderSheet,a[0].row,5,a.map(x=>[x.seller,x.wb,x.human])));requests.push(cells(g.orderSheet,a[0].row,22,a.map(x=>[x.stamp,x.stamp])));}
  if(inserts.length)requests.push(cells(g.orderSheet,g.orderLast+1,1,inserts));
  if(events.length)requests.push(cells(g.historySheet,g.historyLast+1,1,events));
  const keys=events.map(eventKey);need(new Set(keys).size===keys.length,'EVENT_DUP');
  need(requests.length<=2*input.observations.length+4,'REQUEST_BOUND');
  return {mode:'DRY_ONLY',client:input.client,requests,expected,events,historyStart:g.historyLast+1,historyEnd:g.historyLast+events.length,
    stats:{observed:seen.size,changed:updates.length,inserted:inserts.length,unchanged:unchanged.length,replay:replay.length,events:events.length,
      segments:segments.length,subrequests:requests.length,nativeBatchCalls:requests.length?1:0,addedCells:added,projected:g.allocated+added}};
}
function verify(plan,actual){
  need(plan&&plan.mode==='DRY_ONLY'&&actual&&Array.isArray(actual.state)&&Array.isArray(actual.history),'READBACK_SCOPE');
  const rows=new Map(actual.state.map(x=>[x.row,x]));need(rows.size===actual.state.length,'READBACK_DUP_ROW');
  for(const e of plan.expected){const r=rows.get(e.row);need(r&&String(r.id)===e.id&&r.seller===e.seller&&r.wb===e.wb&&r.human===e.human&&same(r.v,e.v)&&same(r.w,e.w),'READBACK_STATE');
    if(e.insertRow)need(Array.isArray(r.insertRow)&&e.insertRow.every((x,i)=>same(x,r.insertRow[i])),'READBACK_INSERT');}
  const index=new Map();for(const e of actual.history){const k=eventKey(e),a=index.get(k)||[];a.push(e);index.set(k,a);}
  for(const e of plan.events){const a=index.get(eventKey(e))||[];need(a.length===1&&e.every((v,i)=>same(v,a[0][i])),'READBACK_HISTORY');}
  return {ok:true,state:plan.expected.length,history:plan.events.length};
}
// Ambiguous transport result: only exact native readback may identify whether
// the atomic batch committed. A caller must hold the same verified writer lease
// and re-read exact target ranges/tails before any separately approved retry.
function classifyAmbiguous(plan,actual){
  if(!plan.requests.length)return 'NO_WRITE_REQUIRED';
  if(!actual||actual.sameLease!==true||actual.nativeSnapshotStable!==true)return 'AMBIGUOUS_HALT';
  try{verify(plan,actual);return 'COMMITTED_VERIFIED';}catch(e){}
  if(!Array.isArray(actual.state)||!Array.isArray(actual.history))return 'AMBIGUOUS_HALT';
  const rows=new Map(actual.state.map(r=>[r.row,r]));if(rows.size!==actual.state.length)return 'AMBIGUOUS_HALT';
  const keys=new Set(actual.history.map(eventKey));
  if(plan.events.some(e=>keys.has(eventKey(e))))return 'AMBIGUOUS_HALT';
  for(const e of plan.expected){
    const r=rows.get(e.row),b=e.before;
    if(b.absent){if(!r||r.blankVerified!==true||r.id)return 'AMBIGUOUS_HALT';continue;}
    if(!r||String(r.id)!==b.id||r.seller!==b.seller||r.wb!==b.wb||!same(r.human,b.human)||!same(r.v,b.v)||!same(r.w,b.w))return 'AMBIGUOUS_HALT';
  }
  return 'NOT_COMMITTED_VERIFIED';
}
// No blind timeout retry: caller must reconcile actual state AND history first.
// Start conservatively, increase only following measured successful isolated
// readback; provider response time is not inferred from dry plan.
function nextBatchSize(previous,measurements){
  need(Number.isInteger(previous)&&previous>=5&&previous<=50&&Array.isArray(measurements),'BATCH_TELEMETRY');
  if(measurements.some(x=>!x||x.ok!==true||!Number.isFinite(x.elapsedMs)||x.elapsedMs>=180000))return Math.max(5,Math.floor(previous/2));
  if(measurements.length<3)return previous;
  const recent=measurements.slice(-3);if(recent.every(x=>x.elapsedMs<=60000))return Math.min(50,previous+5);
  return previous;
}
return {build,verify,classifyAmbiguous,nextBatchSize,eventKey};

}
const FBS_LEGACY_ATOMIC_CANARY_PROP_V1='FBS_LEGACY_ATOMIC_CANARY_V1';

function fbsLegacyAtomicCanaryPermitV1_(body){
  var e=body.atomicCanaryEligibility;
  if(body.client!=='SANYCH'||!e||e.schema!=='FBS_LEGACY_ATOMIC_CANARY_V1'||e.event!=='schedule'||!/^[0-9]+$/.test(String(e.runId||'')))return null;
  var c;try{c=JSON.parse(PropertiesService.getScriptProperties().getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'null');}catch(e){return null;}
  if(!c||c.schema!==e.schema||c.client!=='SANYCH'||c.book!==FBS_STATUS_POLL_BOOKS.SANYCH||c.state!=='ARMED'||Number(c.expiresAt)<=Date.now()||!/^[A-Za-z0-9_-]{24,100}$/.test(String(c.grant||'')))return null;
  // Private response inside the already authenticated existing status read.
  // Never log, expose in admin response, or request a new secret.
  return {schema:e.schema,event:'schedule',runId:String(e.runId),batchIndex:0,grant:c.grant};
}
function fbsLegacyAtomicDigestV1_(values){
  var text=JSON.stringify(values),bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text,Utilities.Charset.UTF_8);
  return bytes.map(x=>('0'+((x+256)%256).toString(16)).slice(-2)).join('');
}
function fbsLegacyAtomicNormalizeV1_(r,width,dateColumns){
  return Array.from({length:width},(_,i)=>{var v=r[i];if(v===undefined||v===null)return '';
    if(typeof v==='number'&&dateColumns.indexOf(i)>=0)return Math.round(v*86400000);
    return v;});
}
function fbsLegacyAtomicCanaryJournalV1_(ctx,plan,g){
  var props=PropertiesService.getScriptProperties(),c=JSON.parse(props.getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'null');
  if(!c||c.state!=='RUNNING'||c.grant!==ctx.grant||String(c.runId)!==ctx.runId)throw Error('FBS_ATOMIC_CANARY_JOURNAL_SCOPE');
  var journal={orderRows:g.cap.orderRows,historyRows:g.cap.historyRows,historyStart:plan.historyStart,historyEnd:plan.historyEnd,
    inserted:plan.stats.inserted,events:plan.stats.events,rows:plan.expected.map(e=>({row:e.row,id:e.id,seller:e.seller,wb:e.wb,human:e.human,v:e.v,w:e.w,before:e.before,
      insertHash:e.insertRow?fbsLegacyAtomicDigestV1_(fbsLegacyAtomicNormalizeV1_(e.insertRow,45,[1,17,21,22])):''})),
    historyHashes:plan.events.map(e=>fbsLegacyAtomicDigestV1_(fbsLegacyAtomicNormalizeV1_(e,12,[0,3])))};
  // Owner-private script property only; no order IDs or digest in responses/logs.
  c.journal=journal;var raw=JSON.stringify(c);
  if(Utilities.newBlob(raw).getBytes().length>7500)throw Error('FBS_ATOMIC_CANARY_JOURNAL_SIZE');
  props.setProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1,raw);
}
function fbsLegacyAtomicReconcileV1_(c,cap,id){
  var j=c&&c.journal;if(!j||!Array.isArray(j.rows)||!Array.isArray(j.historyHashes)||j.rows.length>10||j.historyHashes.length!==j.events||j.events<1)return 'NO_PLAN_RETAINED';
  function same(a,b){return typeof a==='number'&&typeof b==='number'?Math.abs(a-b)<1e-8:String(a??'')===String(b??'');}
  var post=cap.orderRows===j.orderRows+j.inserted&&cap.historyRows===j.historyRows+j.events;
  var pre=cap.orderRows===j.orderRows&&cap.historyRows===j.historyRows;
  if(!post&&!pre)return 'AMBIGUOUS_HALT';
  var existing=j.rows.filter(r=>post||!r.before.absent),rs=existing.flatMap(r=>["'📦 FBS Заказы'!A"+r.row+":"+(post&&r.insertHash?"AS":"H")+r.row,"'📦 FBS Заказы'!V"+r.row+":W"+r.row]);
  if(post)rs.push("'🕘 История статусов'!A"+j.historyStart+":L"+j.historyEnd);
  var v=rs.length?Sheets.Spreadsheets.Values.batchGet(id,{ranges:rs,valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'}).valueRanges||[]:[];
  if(v.length!==rs.length)return 'AMBIGUOUS_HALT';
  var ok=existing.every((e,i)=>{var row=(v[i*2].values||[])[0]||[],t=(v[i*2+1].values||[])[0]||[],x=post?e:e.before;
    return String(row[0])===e.id&&row[4]===x.seller&&row[5]===x.wb&&same(row[6],x.human)&&same(t[0],x.v)&&same(t[1],x.w)&&(!post||!e.insertHash||fbsLegacyAtomicDigestV1_(fbsLegacyAtomicNormalizeV1_(row,45,[1,17,21,22]))===e.insertHash);});
  if(!ok)return 'AMBIGUOUS_HALT';
  if(pre)return 'NOT_COMMITTED_VERIFIED';
  var hashes=(v[v.length-1].values||[]).map(e=>fbsLegacyAtomicDigestV1_(fbsLegacyAtomicNormalizeV1_(e,12,[0,3])));
  if(JSON.stringify(hashes)!==JSON.stringify(j.historyHashes))return 'AMBIGUOUS_HALT';
  return c.alternateVerified===true?'CANONICAL_AND_ALTERNATE_VERIFIED':'CANONICAL_COMMITTED_ALTERNATE_UNVERIFIED';
}
function fbsLegacyAtomicAdminV1_(b){
  if(!b||b.client!=='SANYCH'||!['PROBE','ARM','RECONCILE_PROBE','DEARM'].includes(b.mode))throw Error('FBS_ATOMIC_ADMIN_SCOPE');
  var props=PropertiesService.getScriptProperties(),id=FBS_STATUS_POLL_BOOKS.SANYCH,c=null;
  try{c=JSON.parse(props.getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'null');}catch(e){throw Error('FBS_ATOMIC_ADMIN_CONFIG');}
  if(c&&(c.schema!=='FBS_LEGACY_ATOMIC_CANARY_V1'||c.client!=='SANYCH'||c.book!==id))throw Error('FBS_ATOMIC_ADMIN_SCOPE');
  var cfg=fbsWdConfig_('SANYCH'),lock=LockService.getUserLock();
  function active(){return !!(fbsWdActive_(props,'GITHUB_FBS_INGEST_LEASE_SANYCH')||fbsWdActive_(props,fbsWdKey_(cfg,'RUN_LEASE')));}
  var cap=fbsCapacityRead_('SANYCH',id),status=fbsWdStatus_(cfg);
  var result={ok:true,client:'SANYCH',mode:b.mode,canonical_scope_verified:true,soft_cap:FBS_CAPACITY_CELL_LIMIT_V1,headroom:Math.max(0,FBS_CAPACITY_CELL_LIMIT_V1-cap.allocated),
    timer_count:status.trigger_count,timer_enabled:status.enabled,active_writer:active(),permit_delivery:'EXISTING_AUTHENTICATED_STATUS_READ',state:c?c.state:'ABSENT',source_requests:0,native_writes:0,property_writes:0};
  if(b.mode==='PROBE')return result;
  if(result.active_writer||status.trigger_count!==1||!status.enabled)throw Error('FBS_ATOMIC_ADMIN_BUSY');
  if(!lock.tryLock(10000))throw Error('FBS_ATOMIC_ADMIN_BUSY');
  try{
    if(active())throw Error('FBS_ATOMIC_ADMIN_BUSY');
    var latest=JSON.parse(props.getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'null');
    if(JSON.stringify(latest)!==JSON.stringify(c))throw Error('FBS_ATOMIC_ADMIN_STATE_CHANGED');
    if(b.mode==='ARM'){
      // Only a later reviewed authenticated call may arm; no workflow in this
      // branch invokes ARM. Private grant generated by existing owner worker.
      if(b.confirm!=='ARM_NEXT_SCHEDULED_SANYCH_ATOMIC_CANARY_V1'||typeof b.approvalEpoch!=='string'||!/^[a-f0-9]{40,64}$/.test(b.approvalEpoch)||
        !Number.isInteger(b.expiresMinutes)||b.expiresMinutes<5||b.expiresMinutes>45||(c&&!['DONE','CANCELLED'].includes(c.state)))throw Error('FBS_ATOMIC_ADMIN_ARM_SCOPE');
      var grant=Utilities.getUuid().replace(/-/g,''),next={schema:'FBS_LEGACY_ATOMIC_CANARY_V1',client:'SANYCH',book:id,grant:grant,state:'ARMED',approvalEpoch:b.approvalEpoch,expiresAt:Date.now()+b.expiresMinutes*60000};
      props.setProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1,JSON.stringify(next));result.state='ARMED';result.property_writes=1;return result;
    }
    var classification=c&&c.state==='ARMED'?'UNCLAIMED_PERMIT':fbsLegacyAtomicReconcileV1_(c,cap,id);result.classification=classification;
    if(b.mode==='RECONCILE_PROBE')return result;
    if(b.confirm!=='DEARM_SANYCH_ATOMIC_CANARY_V1'||!c||b.approvalEpoch!==c.approvalEpoch||!['UNCLAIMED_PERMIT','NOT_COMMITTED_VERIFIED','CANONICAL_AND_ALTERNATE_VERIFIED'].includes(classification))throw Error('FBS_ATOMIC_ADMIN_DEARM_UNRESOLVED');
    c.state=classification==='CANONICAL_AND_ALTERNATE_VERIFIED'?'DONE':'CANCELLED';c.grant='';delete c.journal;
    props.setProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1,JSON.stringify(c));result.state=c.state;result.property_writes=1;return result;
  }finally{lock.releaseLock();}
}

function fbsLegacyAtomicCanaryClaimV1_(body,props,leaseToken){
  if(!body)return null;
  var c,raw=props.getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'';try{c=JSON.parse(raw||'null');}catch(e){if(body.client==='SANYCH')throw Error('FBS_ATOMIC_CANARY_PRIVATE_CONFIG');}
  if(body.atomicCanary===undefined){if(body.client==='SANYCH'&&c&&['RUNNING','CANONICAL_VERIFIED','HALT'].includes(c.state))throw Error('FBS_ATOMIC_CANARY_RECONCILIATION_REQUIRED');return null;}
  var b=body.atomicCanary;
  if(body.client!=='SANYCH'||!b||b.schema!=='FBS_LEGACY_ATOMIC_CANARY_V1'||b.event!=='schedule'||b.batchIndex!==0||!/^[0-9]+$/.test(String(b.runId||''))||
    !/^[A-Za-z0-9_-]{24,100}$/.test(String(b.grant||''))||!Array.isArray(body.orders)||body.orders.length<1||body.orders.length>10||
    !c||c.schema!==b.schema||c.client!=='SANYCH'||c.book!==FBS_STATUS_POLL_BOOKS.SANYCH||c.grant!==b.grant)throw Error('FBS_ATOMIC_CANARY_SCOPE');
  if(c.state==='DONE'){
    if(String(c.runId)===String(b.runId))throw Error('FBS_ATOMIC_CANARY_REPLAY_BLOCKED');
    return null; // Later ordinary scheduled runs remain legacy.
  }
  if(c.state!=='ARMED'||!Number.isFinite(Number(c.expiresAt))||Number(c.expiresAt)<=Date.now()||Number(c.expiresAt)>Date.now()+86400000)throw Error('FBS_ATOMIC_CANARY_NOT_ARMED');
  var lease;try{lease=JSON.parse(props.getProperty('GITHUB_FBS_INGEST_LEASE_SANYCH')||'null');}catch(e){}
  if(!lease||lease.token!==leaseToken||Number(lease.expiresAt)<=Date.now())throw Error('FBS_ATOMIC_CANARY_LEASE');
  c.state='RUNNING';c.runId=String(b.runId);c.claimedAt=Date.now();
  props.setProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1,JSON.stringify(c));
  return {grant:b.grant,runId:String(b.runId),leaseToken:leaseToken,startedAt:Date.now()};
}
function fbsLegacyAtomicCanaryStateV1_(ctx,state,metrics){
  if(!ctx)return;
  var p=PropertiesService.getScriptProperties(),c=JSON.parse(p.getProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1)||'null');
  if(!c||c.grant!==ctx.grant||String(c.runId)!==ctx.runId||!['RUNNING','CANONICAL_VERIFIED'].includes(c.state))throw Error('FBS_ATOMIC_CANARY_STATE');
  c.state=state;c.checkedAt=Date.now();if(state==='CANONICAL_VERIFIED')c.canonicalVerified=true;if(state==='DONE')c.alternateVerified=true;
  if(metrics)c.metrics={changed:Number(metrics.changed||0),inserted:Number(metrics.inserted||0),events:Number(metrics.events||0),elapsedMs:Date.now()-ctx.startedAt};
  p.setProperty(FBS_LEGACY_ATOMIC_CANARY_PROP_V1,JSON.stringify(c));
}
function fbsLegacyAtomicCanaryApplyV1_(ctx,id,parsed,byId,last,insert,legacyEvents,serial,n,mark){
  if(!ctx||id!==FBS_STATUS_POLL_BOOKS.SANYCH)throw Error('FBS_ATOMIC_CANARY_SCOPE');
  var props=PropertiesService.getScriptProperties(),planner=fbsLegacyAtomicPlannerV1_();
  function leaseProof(){
    var lease=JSON.parse(props.getProperty('GITHUB_FBS_INGEST_LEASE_SANYCH')||'null');
    if(!lease||lease.token!==ctx.leaseToken||Number(lease.expiresAt)<Date.now()+60000||Date.now()-ctx.startedAt>=180000)throw Error('FBS_ATOMIC_CANARY_LEASE_OR_BUDGET');
  }
  function meta(){
    var m=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,properties(timeZone),sheets(properties(sheetId,title,gridProperties))'}),cap=fbsCapacityFromMeta_('SANYCH',id,m);
    var a=m.sheets.map(x=>x.properties),o=a.find(x=>x.title==='📦 FBS Заказы'),h=a.find(x=>x.title==='🕘 История статусов');
    return {cap,o,h};
  }
  function ranges(a){return Sheets.Spreadsheets.Values.batchGet(id,{ranges:a,valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'}).valueRanges||[];}
  function same(a,b){return typeof a==='number'&&typeof b==='number'?Math.abs(a-b)<1e-8:String(a??'')===String(b??'');}
  leaseProof();var g=meta();
  // First actual canary only supports fully occupied exact final grid rows.
  // Never guess a blank tail or overwrite protected/native formulas.
  if(last!==g.cap.orderRows)throw Error('FBS_ATOMIC_CANARY_ORDER_TAIL');
  var idx=ranges(["'📦 FBS Заказы'!A2:A"+g.cap.orderRows,"'🕘 История статусов'!A"+g.cap.historyRows+":L"+g.cap.historyRows]);
  if(idx.length!==2)throw Error('FBS_ATOMIC_CANARY_INDEX');
  var ids=new Map(),rows=idx[0].values||[],historyTail=(idx[1].values||[])[0]||[];
  rows.forEach((v,i)=>{var key=String((v||[])[0]||'');if(!/^\d{6,20}$/.test(key))return;if(ids.has(key))throw Error('FBS_ATOMIC_CANARY_DUP_ID');ids.set(key,i+2);});
  if(!/^\d{6,20}$/.test(String((rows[g.cap.orderRows-2]||[])[0]||''))||!/^\d{6,20}$/.test(String(historyTail[1]||'')))throw Error('FBS_ATOMIC_CANARY_TAIL');
  var existing=parsed.filter(r=>ids.has(r.id));
  var a=existing.flatMap(r=>{var row=ids.get(r.id);if(Number(byId[r.id])!==row)throw Error('FBS_ATOMIC_CANARY_ROW_HINT');return ["'📦 FBS Заказы'!A"+row+":H"+row,"'📦 FBS Заказы'!V"+row+":W"+row];});
  var got=a.length?ranges(a):[];if(got.length!==a.length)throw Error('FBS_ATOMIC_CANARY_STATE_READ');
  var native=existing.map((r,i)=>{var x=(got[2*i].values||[])[0]||[],t=(got[2*i+1].values||[])[0]||[];
    if(String(x[0])!==r.id)throw Error('FBS_ATOMIC_CANARY_ID_READ');
    return {id:r.id,row:ids.get(r.id),created:x[1],seller:x[4],wb:x[5],human:x[6],article:x[7],v:t[0],w:t[1]};});
  var newRows=new Map(insert.map(r=>[String(r[0]),r.map(serial)]));
  var observed=serial(n),obs=parsed.map(r=>({id:r.id,created:serial(r.created),seller:r.seller,wb:r.wb,article:String(r.source.article||''),observed:observed,
    source:'GITHUB_WB_FBS',absentProven:!ids.has(r.id),insertRow:newRows.get(r.id)}));
  var plan=planner.build({mode:'DRY_ONLY',client:'SANYCH',grid:{allocated:g.cap.allocated,orderSheet:g.o.sheetId,historySheet:g.h.sheetId,orderRows:g.cap.orderRows,orderCols:g.cap.orderCols,
    orderLast:g.cap.orderRows,historyRows:g.cap.historyRows,historyCols:g.cap.historyCols,historyLast:g.cap.historyRows,cellLimit:FBS_CAPACITY_CELL_LIMIT_V1,reserve:0,
    orderTailExact:true,historyTailExact:true,idIndexUnique:true},native:native,observations:obs,priorEvents:[]});
  // Exact legacy semantic parity, not a second source or a reconstructed event.
  var expected=legacyEvents.map(r=>r.map(serial)),eventMap=new Map(expected.map(r=>[planner.eventKey(r),r]));
  if(plan.stats.events!==expected.length||plan.stats.events<1||plan.stats.inserted!==insert.length||eventMap.size!==expected.length||
    !plan.events.every(r=>{var x=eventMap.get(planner.eventKey(r));return x&&r.every((v,i)=>same(v,x[i]));}))throw Error('FBS_ATOMIC_CANARY_LEGACY_PARITY');
  function liveBefore(){
    leaseProof();var q=meta();if(q.cap.allocated!==g.cap.allocated||q.cap.orderRows!==g.cap.orderRows||q.cap.historyRows!==g.cap.historyRows)throw Error('FBS_ATOMIC_CANARY_GRID_CHANGED');
    var r=ranges(a.concat(["'🕘 История статусов'!A"+g.cap.historyRows+":L"+g.cap.historyRows,"'📦 FBS Заказы'!A"+g.cap.orderRows+":A"+g.cap.orderRows]));
    if(r.length!==a.length+2||JSON.stringify(r.slice(0,a.length).map(x=>x.values||[]))!==JSON.stringify(got.map(x=>x.values||[]))||
      JSON.stringify((r[a.length].values||[])[0]||[])!==JSON.stringify(historyTail)||String(((r[a.length+1].values||[])[0]||[])[0])!==String((rows[g.cap.orderRows-2]||[])[0]))throw Error('FBS_ATOMIC_CANARY_STATE_CHANGED');
  }
  function readAfter(){
    leaseProof();var q=meta(),state=[],history=[];
    if(q.cap.orderRows===g.cap.orderRows+plan.stats.inserted&&q.cap.historyRows===g.cap.historyRows+plan.stats.events){
      var rr=plan.expected.flatMap(e=>["'📦 FBS Заказы'!A"+e.row+":"+(e.insertRow?"AS":"H")+e.row,"'📦 FBS Заказы'!V"+e.row+":W"+e.row]);
      var v=ranges(rr.concat(["'🕘 История статусов'!A"+plan.historyStart+":L"+plan.historyEnd]));if(v.length!==rr.length+1)throw Error('FBS_ATOMIC_CANARY_READBACK_SCOPE');
      state=plan.expected.map((e,i)=>{var row=(v[i*2].values||[])[0]||[],t=(v[i*2+1].values||[])[0]||[];return {row:e.row,id:String(row[0]),seller:row[4],wb:row[5],human:row[6],v:t[0],w:t[1],insertRow:e.insertRow?row:null};});
      history=v[v.length-1].values||[];
      planner.verify(plan,{state,history});
      return true;
    }
    // Never replay or take legacy fallback after any uncertain transport.
    throw Error('FBS_ATOMIC_CANARY_NATIVE_UNCERTAIN');
  }
  liveBefore();fbsLegacyAtomicCanaryJournalV1_(ctx,plan,g);leaseProof();mark('ATOMIC_CANARY_WRITE_START');
  var writeError=false;try{Sheets.Spreadsheets.batchUpdate({requests:plan.requests},id);}catch(e){writeError=true;}
  try{readAfter();}catch(e){throw Error(writeError?'FBS_ATOMIC_CANARY_AMBIGUOUS_HALT':'FBS_ATOMIC_CANARY_READBACK_HALT');}
  mark('ATOMIC_CANARY_READBACK_PASS');
  return {ok:true,client:'SANYCH',received:parsed.length,inserted:plan.stats.inserted,existing:parsed.length-plan.stats.inserted,changed:plan.stats.changed,
    unchanged:plan.stats.unchanged,events:plan.stats.events,latestWorkbookOrderRows:last-1+plan.stats.inserted,checkedAt:n.toISOString(),
    atomic_canary:true,atomic_native_batches:1,atomic_subrequests:plan.stats.subrequests,state_readback:true,history_readback:true};
}
// END FBS_LEGACY_ATOMIC_CANARY_DORMANT_V1

function sellmonitorGithubFbsIngestBatchV1Core_(body, mark, atomicCanaryContext) {
  mark = typeof mark === 'function' ? mark : function() {};
  var stores={
    SANYCH:'1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM',
    SANYCH_ALTERNATE:'1_rMW6w4a7ZKhsWAyVo4B4Hn2x1cXwJWVW7K4JAHpjI8',
    AIR:'1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM',
    HOZYAYUSHKA:'1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk'
  };
  var client=String(body.client||'');
  var spreadsheetId=stores[client];
  if(!spreadsheetId)throw new Error('FBS_CLIENT_NOT_ALLOWED');
  var batch=body.orders;
  if(!Array.isArray(batch)||batch.length<1||batch.length>1000)throw new Error('FBS_BATCH_SIZE_INVALID');
  function str(x,limit) {
    var s=String(x==null?'':x).slice(0,limit||300);
    if(/^[=+@]/.test(s))s="'"+s;
    return s;
  }
  function rub(x) {
    var v=Number(x);
    return isFinite(v)&&v>=0&&v<1000000000 ? Math.round(v)/100 : 0;
  }
  function human(a,b){
    var sa={new:'Новый',confirm:'На сборке',complete:'Передан в доставку',cancel:'Отменён продавцом'};
    var wb={waiting:'WB ожидает заказ',sorted:'Отсортирован WB',sold:'Продан',
      canceled:'Отменён WB',canceled_by_client:'Отказ покупателя',
      declined_by_client:'Отмена покупателем в первый час',ready_for_pickup:'Готов к получению',
      defect:'Брак',canceled_by_missed_call:'Отмена из-за недозвона'};
    return [a?(sa[a]||a):'',b?(wb[b]||b):''].filter(Boolean).join(' / ')||'Статус не получен';
  }
  var fbsStarted=Date.now(); console.log('FBS_STAGE_BEGIN client='+client+' orders='+batch.length);
  var parsed=[],dedupe={};
  batch.forEach(function(v){
    if(!v||typeof v!=='object')throw new Error('FBS_ROW_INVALID');
    var id=str(v.id,32);
    if(!/^\d{6,20}$/.test(id))throw new Error('FBS_ID_INVALID');
    if(dedupe[id])throw new Error('FBS_DUPLICATE_WITHIN_BATCH');
    dedupe[id]=true;
    var created=new Date(String(v.createdAt||''));
    if(isNaN(created.getTime()))throw new Error('FBS_DATE_INVALID');
    var ageDays=(Date.now()-created.getTime())/86400000;
    if(ageDays>120||ageDays< -1)throw new Error('FBS_DATE_OUTSIDE_RECOVERY_WINDOW');
    var seller=str(v.supplierStatus,90),wb=str(v.wbStatus,90);
    if(!seller||!wb)throw new Error('FBS_MISSING_CONFIRMED_STATUS');
    parsed.push({id:id,created:created,seller:seller,wb:wb,source:v});
  });
  // GitHub recovery workflow serializes all calls to this endpoint. Do not
  // share the adapter-wide UserLock with the independent finance sync.

    console.log('FBS_STAGE_PARSE ms='+(Date.now()-fbsStarted)+' client='+client+' orders='+parsed.length);
    var authToken=ScriptApp.getOAuthToken();
    var apiBase='https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(spreadsheetId);
    var orderSheet="'📦 FBS Заказы'";
    // Use the enabled Advanced Sheets service so FBS ingestion does not spend
    // the Apps Script account's daily UrlFetch quota on Sheets API calls.
    function fetchSheetApi(url,options){
      var opt=options||{},method=String(opt.method||'get').toLowerCase();
      var path=String(url).slice(apiBase.length),query=path.indexOf('?')>=0?path.slice(path.indexOf('?')+1):'';
      if(path.indexOf('?')>=0)path=path.slice(0,path.indexOf('?'));
      function decode_(value){return decodeURIComponent(String(value||'').replace(/\+/g,'%20'));}
      function queryValues_(name){
        var out=[],parts=query?query.split('&'):[];
        parts.forEach(function(part){
          var eq=part.indexOf('='),key=decode_(eq<0?part:part.slice(0,eq));
          if(key===name)out.push(decode_(eq<0?'':part.slice(eq+1)));
        });
        return out;
      }
      function queryValue_(name){var values=queryValues_(name);return values.length?values[0]:'';}
      function response_(code,payload){
        var body=JSON.stringify(payload||{});
        return {getResponseCode:function(){return code;},getContentText:function(){return body;}};
      }
      try{
        var result={},range='',resource={},args={};
        if(method==='get'&&path===''||method==='get'&&path.charAt(0)==='?'){
          args.fields=queryValue_('fields');
          result=Sheets.Spreadsheets.get(spreadsheetId,args);
        }else if(method==='post'&&path==='/values:batchUpdate'){
          resource=JSON.parse(opt.payload||'{}');
          result=Sheets.Spreadsheets.Values.batchUpdate(resource,spreadsheetId);
        }else if(method==='get'&&path.indexOf('/values:batchGet')===0){
          args.ranges=queryValues_('ranges');
          args.majorDimension=queryValue_('majorDimension')||'ROWS';
          args.valueRenderOption=queryValue_('valueRenderOption')||'FORMATTED_VALUE';
          result=Sheets.Spreadsheets.Values.batchGet(spreadsheetId,args);
        }else if(method==='post'&&path.indexOf('/values/')===0&&path.indexOf(':append')>0){
          range=decode_(path.slice('/values/'.length,path.indexOf(':append')));
          resource=JSON.parse(opt.payload||'{}');
          args.valueInputOption=queryValue_('valueInputOption')||'RAW';
          args.insertDataOption=queryValue_('insertDataOption')||'INSERT_ROWS';
          result=Sheets.Spreadsheets.Values.append(resource,spreadsheetId,range,args);
        }else if(method==='post'&&path===':batchUpdate'){
          resource=JSON.parse(opt.payload||'{}');
          result=Sheets.Spreadsheets.batchUpdate(resource,spreadsheetId);
        }else if(method==='post'&&path.indexOf('/values/')===0){
          range=decode_(path.slice('/values/'.length));
          resource=JSON.parse(opt.payload||'{}');
          args.valueInputOption=queryValue_('valueInputOption')||'RAW';
          args.includeValuesInResponse=String(queryValue_('includeValuesInResponse')).toLowerCase()==='true';
          args.responseValueRenderOption=queryValue_('responseValueRenderOption')||'UNFORMATTED_VALUE';
          result=Sheets.Spreadsheets.Values.update(resource,spreadsheetId,range,args);
        }else if(method==='get'&&path.indexOf('/values/')===0){
          range=decode_(path.slice('/values/'.length));
          args.valueRenderOption=queryValue_('valueRenderOption')||'FORMATTED_VALUE';
          result=Sheets.Spreadsheets.Values.get(spreadsheetId,range,args);
        }else{
          throw new Error('FBS_SHEETS_ADVANCED_ROUTE_UNSUPPORTED');
        }
        return response_(200,result);
      }catch(apiError){
        var message=String(apiError&&apiError.message||apiError||'Sheets API error');
        var codeMatch=message.match(/(?:returned code|HTTP|status(?: code)?)\s*[:=]?\s*(\d{3})/i);
        var code=codeMatch?Number(codeMatch[1]):500;
        var status=code===403?'PERMISSION_DENIED':code===404?'NOT_FOUND':
          code===429?'RESOURCE_EXHAUSTED':code>=500?'INTERNAL':'UNKNOWN';
        console.log('FBS_SHEETS_ADVANCED_ERROR code='+code+' type='+
          String(apiError&&apiError.name||'Error')+' message='+message.slice(0,240));
        return response_(code,{error:{code:code,status:status,message:message}});
      }
    }
    function sheetApiFailure(response){
      try {
        var body=JSON.parse(response.getContentText()).error||{};
        var reasons=(body.errors||[]).map(function(e){return e.reason;}).filter(Boolean);
        var msg=String(body.message||'').toLowerCase(), category='';
        if(/insufficient.*scope|authentication scope|scope.*insufficient/.test(msg)) category='OAUTH_SCOPE';
        else if(/service.*disabled|not enabled|accessnotconfigured/.test(msg)) category='SHEETS_API_DISABLED';
        else if(/does not have permission|permission denied|not authorized/.test(msg)) category='SHEET_ACCESS_PERMISSION';
        else if(/not found/.test(msg)) category='SHEET_OR_RANGE_NOT_FOUND';
        return [body.status,body.code,category].concat(reasons).filter(Boolean).join(':')||'NO_ERROR_DETAIL';
      } catch(e) { return 'NO_ERROR_DETAIL'; }
    }
    function asSheetValue(value){
      if(value instanceof Date)return value.getTime()/86400000+25569;
      return value==null?'':value;
    }
    var sheetTimeZone='Etc/GMT';
    var fbsLocalSerial_ = function(value){
      if(value instanceof Date){
        var local=Utilities.formatDate(value,sheetTimeZone,'yyyy-MM-dd HH:mm:ss').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
        if(!local)throw new Error('FBS_LOCAL_TIME_FORMAT_FAILED');
        return Date.UTC(Number(local[1]),Number(local[2])-1,Number(local[3]),Number(local[4]),Number(local[5]),Number(local[6]))/86400000+25569;
      }
      return value==null?'':value;
    };
    function sheetRows(rows){return rows.map(function(row){return row.map(fbsLocalSerial_);});}
    mark('SHEET_READ_START');
    // Use the already-authorized Sheets REST API throughout this write path.
    // SpreadsheetApp.openById/getRange can stall for minutes on large production books.
    mark('SPREADSHEET_METADATA_START');
    var metadataResponse=fetchSheetApi(apiBase+
      '?fields='+encodeURIComponent('properties(timeZone),sheets(properties(sheetId,title,gridProperties(rowCount)))'),
      {method:'get'});
    var metadataCode=metadataResponse.getResponseCode();
    if(metadataCode<200||metadataCode>=300)
      throw new Error('FBS_SPREADSHEET_METADATA_HTTP_'+metadataCode+':'+sheetApiFailure(metadataResponse));
    var metadataPayload;
    try{metadataPayload=JSON.parse(metadataResponse.getContentText()||'{}');}
    catch(metadataParseError){throw new Error('FBS_SPREADSHEET_METADATA_INVALID_JSON');}
    var orderSheetInfo=(metadataPayload.sheets||[]).map(function(sheet){return sheet.properties||{};})
      .filter(function(properties){return String(properties.title||'')==='📦 FBS Заказы';})[0];
    if(!orderSheetInfo)throw new Error('FBS_ORDER_SHEET_NOT_FOUND');
    var orderSheetId=Number(orderSheetInfo.sheetId);
    var gridRows=Number((orderSheetInfo.gridProperties||{}).rowCount||0);
    if(!orderSheetId||gridRows<1||gridRows>10000000)throw new Error('FBS_GRID_ROW_COUNT_UNEXPECTED');
    sheetTimeZone=String((metadataPayload.properties||{}).timeZone||'Etc/GMT');
    function columnLetter_(column){
      var value='',n=Number(column);
      while(n>0){var rem=(n-1)%26;value=String.fromCharCode(65+rem)+value;n=Math.floor((n-1)/26);}
      return value;
    }
    function readDisplayGrid_(startRow,startColumn,rowCount,columnCount){
      if(rowCount<=0)return [];
      // Keep large production-book reads below UrlFetch time and response limits.
      // The full ID column is inspected during each bounded ingest call, so one
      // request for tens of thousands of rows can stall before any write begins.
      var chunkRows=500;
      if(rowCount>chunkRows){
        var combined=[];
        for(var offset=0;offset<rowCount;offset+=chunkRows){
          var size=Math.min(chunkRows,rowCount-offset);
          var chunkStart=startRow+offset;
          mark('SHEETS_API_ID_READ_CHUNK_START_'+chunkStart+'_ROWS_'+size);
          var part=readDisplayGrid_(chunkStart,startColumn,size,columnCount);
          for(var partRow=0;partRow<part.length;partRow++)combined.push(part[partRow]);
          mark('SHEETS_API_ID_READ_CHUNK_DONE_'+chunkStart+'_ROWS_'+size);
        }
        return combined;
      }
      var a1=orderSheet+'!'+columnLetter_(startColumn)+startRow+':'+
        columnLetter_(startColumn+columnCount-1)+(startRow+rowCount-1);
      var readUrl=apiBase+'/values/'+encodeURIComponent(a1)+
        '?valueRenderOption=FORMATTED_VALUE';
      var response=null,code=0,readError='';
      for(var readAttempt=1;readAttempt<=3;readAttempt++){
        try{
          response=fetchSheetApi(readUrl,{method:'get'});
          code=response.getResponseCode();
          if(code>=200&&code<300)break;
          readError='HTTP_'+code+':'+sheetApiFailure(response);
          if(code!==429&&code<500)
            throw new Error('FBS_SHEET_RANGE_READ_HTTP_'+readError);
        }catch(readRequestError){
          var readMessage=String(readRequestError&&readRequestError.message||readRequestError);
          if(readMessage.indexOf('FBS_SHEET_RANGE_READ_HTTP_')===0)throw readRequestError;
          readError=/timeout|timed out/i.test(readMessage)?'TIMEOUT':readMessage.slice(0,180);
          response=null;
        }
        if(readAttempt<3)Utilities.sleep([500,1500][readAttempt-1]);
      }
      if(!response||code<200||code>=300)
        throw new Error('FBS_SHEET_RANGE_READ_RETRY_EXHAUSTED_'+
          String(readError||('HTTP_'+code)).replace(/[^A-Z0-9_:.-]/gi,'_'));
      var payload;
      try{payload=JSON.parse(response.getContentText()||'{}');}
      catch(parseError){throw new Error('FBS_SHEET_RANGE_READ_INVALID_JSON');}
      var values=payload.values||[],out=[];
      for(var row=0;row<rowCount;row++){
        var source=values[row]||[],normalized=[];
        for(var column=0;column<columnCount;column++)
          normalized.push(String(source[column]==null?'':source[column]));
        out.push(normalized);
      }
      return out;
    }
    mark('SPREADSHEET_METADATA_DONE_'+gridRows);
    mark('SHEET_LOOKUP_DONE');
    mark('TIMEZONE_READ_DONE');
    // Resolve the last numeric order row and only requested IDs without
    // transferring the entire order-ID column through UrlFetch.
    mark('LAST_ROW_READ_START');
    // The preceding status-read returned row hints for these exact IDs and the
    // sheet's used-row boundary. Reuse them instead of rescanning the full ID
    // column inside every write batch.
    var rowHintField=client==='SANYCH_ALTERNATE'?'_fbsAltRowHint':'_fbsRowHint';
    var lastRowField=client==='SANYCH_ALTERNATE'?'_fbsAltSheetLastRow':'_fbsSheetLastRow';
    var sheetLastRow=0;
    parsed.forEach(function(item){
      var hintedLast=Number(item.source[lastRowField]||0);
      if(!isFinite(hintedLast)||hintedLast<1||hintedLast>gridRows)
        throw new Error('FBS_STATUS_READ_LAST_ROW_HINT_INVALID');
      if(sheetLastRow&&sheetLastRow!==hintedLast)
        throw new Error('FBS_STATUS_READ_LAST_ROW_HINT_MISMATCH');
      sheetLastRow=hintedLast;
    });
    if(!sheetLastRow)throw new Error('FBS_STATUS_READ_LAST_ROW_HINT_MISSING');
    var last=sheetLastRow;
    mark('LAST_ROW_READ_DONE_'+last+'_STATUS_READ_HINT');
    function findRequestedOrderRows_(){
      var rowMap=Object.create(null);
      parsed.forEach(function(item){
        var row=Number(item.source[rowHintField]||0);
        if(!isFinite(row)||row<0||row>last)
          throw new Error('FBS_STATUS_READ_ROW_HINT_INVALID');
        if(row>=2)rowMap[item.id]=row;
      });
      mark('ID_ROW_HINTS_DONE_'+Object.keys(rowMap).length);
      return rowMap;
    }
    // AIR's authenticated status-read preflight already validates this exact header.
    // The value below was unused, and this repeated Sheets API read stalls for minutes.
    var schemaPreflightValid=client==='AIR' && parsed.length>0 && parsed.every(function(item){
      return item.source._fbsSchemaValidated===true;
    });
    if(schemaPreflightValid){
      mark('HEADER_READ_SKIPPED_STATUS_PREFLIGHT');
    }else{
      mark('HEADER_READ_START');
      readDisplayGrid_(1,1,1,7);
      mark('HEADER_READ_DONE');
    }
    mark('SHEET_READ_DONE_SHEETS_API');
    var orderSheetNative={
      getLastRow:function(){return last;},
      getMaxRows:function(){return gridRows;},
      getRange:function(row,column,numRows,numColumns){
        return {getDisplayValues:function(){return readDisplayGrid_(row,column,numRows,numColumns);}};
      },
      insertRowsAfter:function(afterPosition,howMany){
        if(Number(afterPosition)!==gridRows||Number(howMany)<1)
          throw new Error('FBS_GRID_APPEND_POSITION_INVALID');
        var response=fetchSheetApi(apiBase+':batchUpdate',{
          method:'post',contentType:'application/json',
          payload:JSON.stringify({requests:[{appendDimension:{
            sheetId:orderSheetId,dimension:'ROWS',length:Number(howMany)
          }}]})
        });
        var code=response.getResponseCode();
        if(code<200||code>=300)
          throw new Error('FBS_GRID_EXTEND_HTTP_'+code+':'+sheetApiFailure(response));
        gridRows+=Number(howMany);
        return this;
      }
    };
    mark('ID_INDEX_LOOKUP_START');
    var byId=findRequestedOrderRows_();
    var idByRow={};
    Object.keys(byId).forEach(function(id){idByRow[byId[id]]=id;});
    var stateByRow={},syncTimesByRow={};
    function readExistingStates_(){
      var rows=[];
      parsed.forEach(function(r){var row=byId[r.id];if(row)rows.push({id:r.id,row:Number(row)});});
      if(!rows.length){mark('STATE_READ_DONE_NATIVE_BLOCK_0_ROWS');return false;}
      rows.sort(function(a,b){return a.row-b.row;});
      var stale=false,groups=[];
      rows.forEach(function(item){
        var group=groups.length?groups[groups.length-1]:null;
        if(!group||item.row-group.end>25||item.row-group.start+1>250){
          group={start:item.row,end:item.row,items:[item]};groups.push(group);
        }else{group.end=item.row;group.items.push(item);}
      });
      mark('STATE_READ_START_SHEETS_API_SPARSE_'+rows.length+'_IDS_'+groups.length+'_RANGES');
      for(var offset=0;offset<groups.length;offset+=50){
        var part=groups.slice(offset,offset+50);
        var query=part.map(function(group){
          return 'ranges='+encodeURIComponent(orderSheet+'!A'+group.start+':G'+group.end);
        }).join('&');
        var response=fetchSheetApi(apiBase+'/values:batchGet?'+query+
          '&majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE',{method:'get'});
        var code=response.getResponseCode();
        if(code<200||code>=300)throw new Error('FBS_STATE_BATCH_READ_HTTP_'+code+':'+sheetApiFailure(response));
        var payload;
        try{payload=JSON.parse(response.getContentText()||'{}');}
        catch(parseError){throw new Error('FBS_STATE_BATCH_READ_INVALID_JSON');}
        var valueRanges=payload.valueRanges||[];
        if(valueRanges.length!==part.length)throw new Error('FBS_STATE_BATCH_READ_RANGE_COUNT_MISMATCH');
        part.forEach(function(group,groupIndex){
          var values=(valueRanges[groupIndex]||{}).values||[];
          group.items.forEach(function(item){
            var rowValues=values[item.row-group.start]||[];
            if(String(rowValues[0]||'')!==item.id){stale=true;return;}
            stateByRow[item.row]=[rowValues[4]||'',rowValues[5]||'',rowValues[6]||''];
          });
        });
        console.log('FBS_STAGE_STATE_READ_SPARSE_BATCH ranges='+part.length+
          ' elapsed_ms='+(Date.now()-fbsStarted));
      }
      mark('STATE_READ_DONE_SHEETS_API_SPARSE_'+rows.length+'_IDS_'+groups.length+'_RANGES');
      return stale||rows.some(function(item){return !Object.prototype.hasOwnProperty.call(stateByRow,item.row);});
    }
    if(readExistingStates_()){
      mark('ID_INDEX_STALE_REBUILD');
      byId=findRequestedOrderRows_();idByRow={};stateByRow={};
      Object.keys(byId).forEach(function(id){idByRow[byId[id]]=id;});
      if(readExistingStates_())throw new Error('FBS_ID_INDEX_STALE_AFTER_REBUILD');
    }
    console.log('FBS_STAGE_ID_INDEX ms='+(Date.now()-fbsStarted)+' entries='+Object.keys(byId).length);
    var n=new Date(),insert=[],patch=[],events=[],already=0,updated=0,confirmed=0;
    parsed.forEach(function(r){
      var o=r.source,id=r.id,rowNumber=byId[id];
      if(rowNumber) {
        already++;
        var old=stateByRow[rowNumber]||[],os=str(old[0],90),ow=str(old[1],90);
        if(os!==r.seller||ow!==r.wb){
          old[0]=r.seller;old[1]=r.wb;old[2]=human(r.seller,r.wb);stateByRow[rowNumber]=old;
          syncTimesByRow[rowNumber]=[n,n];patch.push(rowNumber);updated++;
          events.push([n,id,str(o.article,300),r.created,os,r.seller,ow,r.wb,'',
            'СМЕНА СТАТУСА',human(r.seller,r.wb),'GITHUB_WB_FBS']);
        } else confirmed++;
        return;
      }
      var row=Array(45).fill('');
      var age=Math.max(0,Math.floor((n.getTime()-r.created.getTime())/60000));
      row[0]=id;row[1]=r.created;row[2]=age;row[3]=age+' мин';
      row[4]=r.seller;row[5]=r.wb;row[6]=human(r.seller,r.wb);
      row[7]=str(o.article,300);row[8]=str(o.nmId,50);row[9]=rub(o.priceKopecks);
      row[10]=str(o.supplyId,90);row[11]=str(o.warehouseId,50);row[12]=str(o.officeId,50);
      row[13]=str(o.deliveryType,40);row[14]=str(o.cargoType,40);
      row[15]=str(o.orderUid,150);row[16]=str(o.rid,150);row[17]=n;row[21]=n;row[22]=n;
      row[26]=['confirm','complete'].indexOf(r.seller)!==-1?'ДА':'НЕТ';
      row[27]='НЕТ';row[31]='НЕТ';row[32]='GITHUB_WB_FBS';
      row[34]=str(o.comment,500);row[36]=str(o.barcode,100);row[37]=str(o.chrtId,100);
      row[43]='❔ Не проверено';
      insert.push(row);byId[id]=last+insert.length;idByRow[last+insert.length]=id;
      events.push([n,id,str(o.article,300),r.created,'',r.seller,'',r.wb,age+' мин',
        'СНИМОК СТАТУСА','Статус WB подтверждён при импорте из GitHub','GITHUB_WB_FBS']);
    });
    // Legacy writes state before history; prove combined grid growth before
    // the first mutation. A full history ledger must never cause a silent loss
    // of status events after an otherwise successful state write.
    fbsCapacityRequire_(client,spreadsheetId,insert.length,events.length,true);
    if(atomicCanaryContext)return fbsLegacyAtomicCanaryApplyV1_(atomicCanaryContext,spreadsheetId,parsed,byId,last,insert,events,fbsLocalSerial_,n,mark);
    if(patch.length&&last>1){
      patch.sort(function(a,b){return a-b;});
      var segments=[],segmentStart=patch[0],segmentEnd=patch[0];
      for(var pi=1;pi<patch.length;pi++){
        if(patch[pi]===segmentEnd+1){segmentEnd=patch[pi];continue;}
        segments.push([segmentStart,segmentEnd]);segmentStart=segmentEnd=patch[pi];
      }
      segments.push([segmentStart,segmentEnd]);
      var patchData=[],verifyFilters=[];
      segments.forEach(function(seg){
        var startRow=seg[0],endRow=seg[1],offset=startRow-2,count=endRow-startRow+1;
        patchData.push({range:"'📦 FBS Заказы'!E"+startRow+":G"+endRow,
          majorDimension:'ROWS',values:Array.from({length:count},function(_,i){return (stateByRow[startRow+i]||[]).slice(0,3).map(asSheetValue);})});
        patchData.push({range:"'📦 FBS Заказы'!V"+startRow+":W"+endRow,
          majorDimension:'ROWS',values:Array.from({length:count},function(_,i){return (syncTimesByRow[startRow+i]||[]).map(fbsLocalSerial_);})});
        verifyFilters.push({a1Range:"'📦 FBS Заказы'!A"+startRow+":G"+endRow});
        verifyFilters.push({a1Range:"'📦 FBS Заказы'!V"+startRow+":W"+endRow});
      });
      mark('STATE_WRITE_START'); var writeResponse=fetchSheetApi(apiBase+'/values:batchUpdate',{
        method:'post',contentType:'application/json',
        headers:{Authorization:'Bearer '+authToken},muteHttpExceptions:true,
        payload:JSON.stringify({valueInputOption:'RAW',data:patchData,
          includeValuesInResponse:client==='AIR',
          responseValueRenderOption:'UNFORMATTED_VALUE',
          responseDateTimeRenderOption:'SERIAL_NUMBER'})
      });
      var writeCode=writeResponse.getResponseCode(); console.log('FBS_STAGE_STATE_WRITE ms='+(Date.now()-fbsStarted)+' http='+writeCode+' segments='+segments.length); mark('STATE_WRITE_DONE_'+writeCode);
      if(writeCode<200||writeCode>=300){
        var writeDiagnostic='UNKNOWN';
        try { var writeError=JSON.parse(writeResponse.getContentText()||'{}').error||{}; writeDiagnostic=String(writeError.status||writeError.message||'UNKNOWN').slice(0,180); } catch(writeParseError) {}
        throw new Error('FBS_PATCH_BATCH_HTTP_'+writeCode+':'+writeDiagnostic);
      }
      if(client==='AIR'){
        // AIR's large production workbook can stall for minutes on a second readback.
        // Verify every returned cell from the same atomic Sheets write response instead.
        mark('STATE_VERIFY_WRITE_RESPONSE_START');
        var writePayload;
        try{writePayload=JSON.parse(writeResponse.getContentText()||'{}');}
        catch(writePayloadError){throw new Error('FBS_PATCH_WRITE_RESPONSE_INVALID_JSON');}
        var writeResults=writePayload.responses||[];
        if(writeResults.length!==patchData.length)
          throw new Error('FBS_PATCH_WRITE_RESPONSE_RANGE_COUNT_MISMATCH');
        for(var writeIndex=0;writeIndex<patchData.length;writeIndex++){
          var updatedData=writeResults[writeIndex]&&writeResults[writeIndex].updatedData;
          if(!updatedData||!Array.isArray(updatedData.values))
            throw new Error('FBS_PATCH_WRITE_RESPONSE_VALUES_MISSING');
          var expectedRows=patchData[writeIndex].values||[];
          var actualRows=updatedData.values||[];
          for(var expectedRowIndex=0;expectedRowIndex<expectedRows.length;expectedRowIndex++){
            var expectedCells=expectedRows[expectedRowIndex]||[];
            var actualCells=actualRows[expectedRowIndex]||[];
            for(var expectedColumnIndex=0;expectedColumnIndex<expectedCells.length;expectedColumnIndex++){
              var expectedCell=expectedCells[expectedColumnIndex];
              var actualCell=actualCells[expectedColumnIndex];
              if(typeof expectedCell==='number'){
                var actualNumber=typeof actualCell==='number'?actualCell:Number(actualCell);
                if(!isFinite(actualNumber)||Math.abs(actualNumber-expectedCell)>0.00000001)
                  throw new Error('FBS_PATCH_WRITE_RESPONSE_VERIFY_FAILED');
              }else if(String(actualCell==null?'':actualCell)!==String(expectedCell==null?'':expectedCell)){
                throw new Error('FBS_PATCH_WRITE_RESPONSE_VERIFY_FAILED');
              }
            }
          }
        }
        mark('STATE_VERIFY_WRITE_RESPONSE_DONE');
      }else{
        mark('STATE_VERIFY_START_BOUNDED');
  
        Utilities.sleep(500);
        // Read verification ranges in bounded Sheets API batches. A large sparse
        // byDataFilter POST timed out while verifying many changed order rows.
        var verifyByA1={},verifySpecs=[];
        segments.forEach(function(seg){
          var stateA1=orderSheet+'!A'+seg[0]+':G'+seg[1];
          var timesA1=orderSheet+'!V'+seg[0]+':W'+seg[1];
          verifyByA1[stateA1]={segment:seg,kind:'state'};
          verifyByA1[timesA1]={segment:seg,kind:'times'};
          verifySpecs.push({a1:stateA1,segment:seg,kind:'state'});
          verifySpecs.push({a1:timesA1,segment:seg,kind:'times'});
        });
        mark('STATE_VERIFY_START_BATCHED_'+segments.length+'_SEGMENTS_'+verifySpecs.length+'_RANGES');
        var verifiedA1={};
        for(var verifyOffset=0;verifyOffset<verifySpecs.length;verifyOffset+=5){
          var verifyPart=verifySpecs.slice(verifyOffset,verifyOffset+5);
          var verifyQuery=verifyPart.map(function(spec){
            return 'ranges='+encodeURIComponent(spec.a1);
          }).join('&');
          var verifyResponse,verifyCode,verifyAttempt=0;
          for(;verifyAttempt<3;verifyAttempt++){
            verifyResponse=fetchSheetApi(apiBase+'/values:batchGet?'+verifyQuery+
              '&majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE',{method:'get'});
            verifyCode=verifyResponse.getResponseCode();
            if(verifyCode>=200&&verifyCode<300)break;
            if([429,500,502,503,504].indexOf(verifyCode)<0||verifyAttempt>=2)break;
            mark('STATE_VERIFY_RETRY_'+(verifyAttempt+1)+'_HTTP_'+verifyCode);
            Utilities.sleep(500*(verifyAttempt+1));
          }
          if(verifyCode<200||verifyCode>=300)
            throw new Error('FBS_PATCH_READBACK_HTTP_'+verifyCode+':'+sheetApiFailure(verifyResponse));
          var verifyPayload;
          try{verifyPayload=JSON.parse(verifyResponse.getContentText()||'{}');}
          catch(verifyParseError){throw new Error('FBS_PATCH_READBACK_INVALID_JSON');}
          var verifyRanges=verifyPayload.valueRanges||[];
          if(verifyRanges.length!==verifyPart.length)
            throw new Error('FBS_PATCH_READBACK_RANGE_COUNT_MISMATCH');
          verifyPart.forEach(function(requested,partIndex){
            var a1=requested.a1,spec=verifyByA1[a1];
            if(!spec)throw new Error('FBS_PATCH_READBACK_RANGE_MAPPING_INVALID');
            if(verifiedA1[a1])throw new Error('FBS_PATCH_READBACK_RANGE_DUPLICATE');
            verifiedA1[a1]=true;
            var values=(verifyRanges[partIndex]||{}).values||[];
            var seg=spec.segment;
            for(var rowNumber=seg[0];rowNumber<=seg[1];rowNumber++){
              var rowOffset=rowNumber-seg[0],rowValues=values[rowOffset]||[];
              var expectedState=stateByRow[rowNumber]||[],expectedTimes=syncTimesByRow[rowNumber]||[];
              if(spec.kind==='state'){
                if(String(rowValues[0]||'')!==String(idByRow[rowNumber]||'')||
                   String(rowValues[4]||'')!==String(expectedState[0]||'')||
                   String(rowValues[5]||'')!==String(expectedState[1]||'')||
                   String(rowValues[6]||'')!==String(expectedState[2]||''))
                  throw new Error('FBS_PATCH_READBACK_FAILED');
              }else{
                for(var t=0;t<2;t++){
                  var expectedDisplay=expectedTimes[t] instanceof Date?
                    Utilities.formatDate(expectedTimes[t],sheetTimeZone,'dd.MM.yyyy HH:mm:ss'):String(expectedTimes[t]||'');
                  var actualDisplay=String(rowValues[t]||'');
                  if(!expectedDisplay||actualDisplay!==expectedDisplay)
                    throw new Error('FBS_PATCH_TIME_READBACK_FAILED:row='+rowNumber+':column='+(22+t)+':expected='+expectedDisplay+':actual='+actualDisplay);
                }
              }
            }
          });
          console.log('FBS_STAGE_STATE_VERIFY_BATCH='+Math.floor(verifyOffset/50+1)+' ranges='+verifyPart.length+' elapsed_ms='+(Date.now()-fbsStarted));
        }
        if(Object.keys(verifiedA1).length!==verifySpecs.length)
          throw new Error('FBS_PATCH_READBACK_RANGE_MISSING');
        mark('STATE_VERIFY_DONE_BOUNDED');
      }
    }
    console.log('FBS_STAGE_PATCH ms='+(Date.now()-fbsStarted)+' changed='+updated+' events='+events.length);
    if(insert.length){
      mark('INSERT_START');
      var insertStart=last+1,insertEnd=last+insert.length;
      var currentGridRows=orderSheetNative.getMaxRows();
      if(insertEnd>currentGridRows){
        mark('GRID_EXTEND_START_'+currentGridRows+'_TO_'+insertEnd);
        orderSheetNative.insertRowsAfter(currentGridRows,insertEnd-currentGridRows);

        mark('GRID_EXTEND_DONE_'+orderSheetNative.getMaxRows());
      }
      var insertRange=orderSheet+'!A'+insertStart+':AS'+insertEnd;
      var insertRequestBody=JSON.stringify({valueInputOption:'RAW',includeValuesInResponse:true,
        responseValueRenderOption:'UNFORMATTED_VALUE',data:[{
          range:insertRange,majorDimension:'ROWS',values:sheetRows(insert)
        }]});
      var insertResponse=null,insertCode=0,insertWriteError='';
      // A timeout may occur after Sheets has committed the fixed-range write.
      // Retrying this exact RAW range is idempotent and avoids losing the batch.
      for(var insertWriteAttempt=0;insertWriteAttempt<3;insertWriteAttempt++){
        mark('INSERT_WRITE_ATTEMPT_'+(insertWriteAttempt+1));
        try{
          insertResponse=fetchSheetApi(apiBase+'/values:batchUpdate',{
            method:'post',contentType:'application/json',payload:insertRequestBody
          });
          insertCode=insertResponse.getResponseCode();
          if(insertCode>=200&&insertCode<300)break;
          if(insertCode!==429&&insertCode<500)break;
          insertWriteError='HTTP_'+insertCode;
        }catch(insertWriteException){
          insertWriteError=/timeout|timed out/i.test(String(insertWriteException))?'TIMEOUT':'EXCEPTION';
          if(insertWriteError!=='TIMEOUT'||insertWriteAttempt>=2)throw new Error('FBS_INSERT_WRITE_'+insertWriteError);
        }
        if(insertWriteAttempt<2)Utilities.sleep([1000,3000][insertWriteAttempt]);
      }
      if(!insertResponse)throw new Error('FBS_INSERT_WRITE_'+(insertWriteError||'NO_RESPONSE'));
      mark('INSERT_RESPONSE_'+insertCode);
      if(insertCode<200||insertCode>=300)throw new Error('FBS_INSERT_HTTP_'+insertCode+':'+sheetApiFailure(insertResponse));
      // The Sheets API write response can include persisted values, avoiding
      // a second read request that may time out under API load. Fall back to a
      // bounded readback only if the response omits or mismatches those values.

      var insertIds=[],insertReadbackMatched=false,insertReadbackAttempts=0,insertReadbackApiError='';
      try{
        var insertWritePayload=JSON.parse(insertResponse.getContentText()||'{}');
        var insertWriteRows=((((insertWritePayload.responses)||[])[0]||{}).updatedData||{}).values||[];
        insertIds=insertWriteRows.map(function(v){return String((v||[])[0]||'');});
        insertReadbackMatched=insertIds.length===insert.length;
        if(insertReadbackMatched){
          for(var writeVerifyIndex=0;writeVerifyIndex<insert.length;writeVerifyIndex++){
            if(insertIds[writeVerifyIndex]!==String(insert[writeVerifyIndex][0])){
              insertReadbackMatched=false;break;
            }
          }
        }
      }catch(insertWriteParseError){insertReadbackMatched=false;}
      if(!insertReadbackMatched)for(var insertAttempt=0;insertAttempt<4;insertAttempt++){
        insertReadbackAttempts=insertAttempt+1;
        try{
          var insertVerifyResponse=fetchSheetApi(apiBase+'/values/'+
            encodeURIComponent(orderSheet+'!A'+insertStart+':A'+insertEnd)+
            '?valueRenderOption=FORMATTED_VALUE',{method:'get'});
          var insertVerifyCode=insertVerifyResponse.getResponseCode();
          if(insertVerifyCode<200||insertVerifyCode>=300){
            if(insertVerifyCode!==429&&insertVerifyCode<500)
              throw new Error('FBS_INSERT_READBACK_HTTP_'+insertVerifyCode+':'+sheetApiFailure(insertVerifyResponse));
            insertReadbackApiError='API_HTTP_'+insertVerifyCode;
          }else{
            var insertVerifyPayload;
            try{insertVerifyPayload=JSON.parse(insertVerifyResponse.getContentText()||'{}');}
            catch(insertVerifyParseError){throw new Error('FBS_INSERT_READBACK_INVALID_JSON');}
            insertIds=((insertVerifyPayload.values)||[]).map(function(v){return String((v||[])[0]||'');});
            insertReadbackMatched=insertIds.length===insert.length;
            if(insertReadbackMatched){
              for(var verifyInsertIndex=0;verifyInsertIndex<insert.length;verifyInsertIndex++){
                if(insertIds[verifyInsertIndex]!==String(insert[verifyInsertIndex][0])){
                  insertReadbackMatched=false;break;
                }
              }
            }
            if(insertReadbackMatched)break;
            insertReadbackApiError='';
          }
        }catch(insertReadbackError){
          if(String(insertReadbackError).indexOf('FBS_INSERT_READBACK_HTTP_')===0||
             String(insertReadbackError).indexOf('FBS_INSERT_READBACK_INVALID_JSON')===0)throw insertReadbackError;
          insertReadbackApiError=/timeout|timed out/i.test(String(insertReadbackError))?'API_TIMEOUT':'API_EXCEPTION';
        }
        if(insertAttempt<3)Utilities.sleep([500,1500,3000][insertAttempt]);
      }
      mark('INSERT_READBACK_ATTEMPTS_'+insertReadbackAttempts+'_MATCH_'+insertReadbackMatched+
        (insertReadbackApiError?'_ERROR_'+insertReadbackApiError:''));
      if(!insertReadbackMatched&&insertReadbackApiError==='API_TIMEOUT')
        throw new Error('FBS_INSERT_READBACK_API_TIMEOUT');
      if(insertIds.length!==insert.length)throw new Error('FBS_INSERT_READBACK_COUNT_MISMATCH');
      for(var ii=0;ii<insert.length;ii++){
        if(insertIds[ii]!==String(insert[ii][0]))throw new Error('FBS_INSERT_READBACK_FAILED');
        byId[insertIds[ii]]=insertStart+ii;
        idByRow[insertStart+ii]=insertIds[ii];
      }
      mark('TARGETED_ID_MAP_APPEND_DONE_'+insert.length);
    }
    if(events.length){
      mark('HISTORY_WRITE_START');
      var historyResponse=fetchSheetApi(apiBase+'/values/'+encodeURIComponent("'🕘 История статусов'!A:L")+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{
        method:'post',contentType:'application/json',
        payload:JSON.stringify({majorDimension:'ROWS',values:sheetRows(events)})
      });
      var historyCode=historyResponse.getResponseCode(); mark('HISTORY_WRITE_DONE_'+historyCode);
      if(historyCode<200||historyCode>=300)throw new Error('FBS_HISTORY_WRITE_HTTP_'+historyCode);
    }
    console.log('FBS_STAGE_DONE ms='+(Date.now()-fbsStarted)+' inserted='+insert.length+' changed='+updated);
    return {ok:true,client:client,received:parsed.length,inserted:insert.length,
      existing:already,changed:updated,unchanged:confirmed,events:events.length,
      latestWorkbookOrderRows:last-1+insert.length,checkedAt:n.toISOString()};
}
// Version capacity cleanup trigger 2026-12-14


/** Ozon Light independent store-specific publisher; both cabinets independently scoped. */
var SMC_OZON_LIGHT_V1=Object.freeze({'1':{name:'ДОМ',id:'13hpXsVJjuTsjx7aseCHBgcgmglI1UWdhTT0j6Ce-pIc'},'2':{name:'Хозяюшка',id:'1ccLKvHf6mqdwFQVAGPjfash7QNAA3cszW-oHKw2eWTc'}});
function ozLightParse_(b,kind){
  var c=String(b.target_cabinet||''),cfg=SMC_OZON_LIGHT_V1[c];
  if(!cfg||b.complete!==true||JSON.stringify((b.completed_accounts||[]).map(String))!==JSON.stringify([c]))throw Error('OZON_LIGHT_SCOPE');
  var valid=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x,from=String(b.coverage_from||''),to=String(b.coverage_to||''),ts=String(b.exported_at||'');
  if(!valid(from)||!valid(to)||from>to||!isFinite(Date.parse(ts)))throw Error('OZON_LIGHT_WINDOW');
  var today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
  if(to>today)throw Error('OZON_LIGHT_FUTURE');
  var num=v=>{if(v===null||v===''||!isFinite(Number(v)))throw Error('OZON_LIGHT_NUMBER');return Number(v);};
  var canonical=[],tables=[],orderVersion=2;
  if(kind==='orders'){
    // v2 remains an accepted quantity-only payload. v3 authenticates the price
    // columns in the same source digest; it cannot downgrade to v2 semantics.
    orderVersion=b.order_schema_version===undefined?2:b.order_schema_version;
    if(orderVersion!==2&&orderVersion!==3)throw Error('OZON_LIGHT_ORDER_VERSION');
    if(b.source!=='ozon_seller_api'||!Array.isArray(b.records)||!b.records.length)throw Error('OZON_LIGHT_EMPTY');
    var seen=new Set(),products=new Map(),days=new Map(),fields=['cabinet','day','posting','order','offer','sku','title','qty'];
    if(orderVersion===3)fields.push('currency','order_amount_minor','priced_qty');
    b.records.forEach(r=>{
      var x=fields.map(k=>String(r[k]==null?'':r[k])),d=x[1],q=num(x[7]);
      if(x[0]!==c||!valid(d)||d<from||d>to||!x[2]||!x[3]||!x[4]||!x[5]||!Number.isInteger(q)||q<=0||x.slice(2,7).some(z=>z.startsWith('=')))throw Error('OZON_LIGHT_RECORD');
      var key=JSON.stringify(x.slice(0,6));if(seen.has(key))throw Error('OZON_LIGHT_DUPLICATE');seen.add(key);canonical.push(x);
      var priced=0,minor=null;
      if(!Number.isSafeInteger(q))throw Error('OZON_LIGHT_QTY_RANGE');
      if(orderVersion===3){
        if(!Object.prototype.hasOwnProperty.call(r,'currency')||!Object.prototype.hasOwnProperty.call(r,'order_amount_minor')||!Object.prototype.hasOwnProperty.call(r,'priced_qty'))throw Error('OZON_LIGHT_PRICE_FIELDS');
        if(!/^\d+$/.test(x[10])||!Number.isSafeInteger(Number(x[10]))||Number(x[10])>q)throw Error('OZON_LIGHT_PRICE_QTY');
        priced=Number(x[10]);
        if(priced===q){
          if(x[8]!=='RUB'||!/^\d+$/.test(x[9])||!Number.isSafeInteger(Number(x[9])))throw Error('OZON_LIGHT_PRICE_VALUE');
          minor=Number(x[9]);
        }else if(x[8]!==''||x[9]!=='')throw Error('OZON_LIGHT_PRICE_PARTIAL');
      }
      function add(map,k,p){var v=map.get(k)||{day:d,sku:p?x[5]:'',offer:p?x[4]:'',title:p?x[6]:'',offers:new Set(),orders:new Set(),posts:new Set(),skuSet:new Set(),qty:0,lines:0,priced:0,minor:0,pricedLines:0};
        if(p){v.offers.add(x[4]);if(v.offers.size>1){v.offer='';v.title='Ozon SKU '+v.sku+' · несколько артикулов';}}v.orders.add(x[3]);v.posts.add(x[2]);v.skuSet.add(x[5]);v.qty+=q;v.lines++;
        v.priced+=priced;if(minor!==null){v.minor+=minor;v.pricedLines++;}if(!Number.isSafeInteger(v.qty)||!Number.isSafeInteger(v.minor))throw Error('OZON_LIGHT_AMOUNT_RANGE');map.set(k,v);}
      add(products,d+'|'+x[5],true);add(days,d,false);
    });
    canonical.sort((x,y)=>{for(var i=0;i<6;i++)if(x[i]!==y[i])return x[i]<y[i]?-1:1;return 0;});
    var priceHead=['Сумма заказов, ₽ (полное покрытие)','Единиц с подтверждённой ценой','Строк с полной ценой','Покрытие суммы','Срез цены UTC'];
    var priceTail=x=>orderVersion===2?['','','','LEGACY_V2','']:[x.priced===x.qty&&x.pricedLines===x.lines?x.minor/100:'',x.priced,x.pricedLines,x.priced===x.qty&&x.pricedLines===x.lines?'COMPLETE_RUB':'PARTIAL_RUB',ts];
    var sk=Array.from(products.values()).sort((a,b)=>(a.day+'|'+a.sku).localeCompare(b.day+'|'+b.sku)).map(x=>[x.day,x.sku,x.offer,x.title,x.orders.size,x.posts.size,x.qty,x.lines,(x.day===today?'CURRENT':'CLOSED')+(x.offers.size>1?' · OFFER_VARIANTS':''),Array.from(x.offers).sort().join(' | '),ts,...priceTail(x)]);
    var ds=Array.from(days.values()).sort((a,b)=>a.day.localeCompare(b.day)).map(x=>[x.day,x.orders.size,x.posts.size,x.qty,x.skuSet.size,x.lines,x.day===today?'CURRENT':'CLOSED',ts,...priceTail(x)]);
    tables=[['API_Заказы_SKU',['Дата','SKU','Артикул','Товар','Заказы','Отправления','Штук','Строки','Статус','Артикулы API','Срез UTC',...priceHead],sk,2,8,10],['API_Заказы_магазин',['Дата','Заказы','Отправления','Штук','SKU','Строки','Статус','Срез UTC',...priceHead],ds,1,6,7]];
  }else if(kind==='finance'){
    if(b.source!=='ozon_seller_api_accrual'||!Array.isArray(b.daily)||!b.daily.length)throw Error('OZON_LIGHT_EMPTY_FINANCE');
    var fields=['cabinet','day','rows','total','item','posting','non_item','other','unknown_categories'],seen=new Set();
    var ar=b.daily.map(r=>{var x=fields.map(k=>String(r[k]==null?'':r[k])),d=x[1];
      if(x[0]!==c||!valid(d)||d<from||d>to||seen.has(d))throw Error('OZON_LIGHT_FINANCE_SCOPE');
      seen.add(d);canonical.push(x);var n=x.slice(2).map(num);
      if(Math.abs(n[1]-n.slice(2,6).reduce((a,b)=>a+b,0))>.011||!Number.isInteger(n[0])||n[0]<0)throw Error('OZON_LIGHT_FINANCE_SUM');
      return[d,n[1],n[2],n[3],n[4],n[5],n[0],n[6],d===today?'CURRENT':'CLOSED',ts];
    });
    if(ar.length!==Math.round((Date.parse(to)-Date.parse(from))/86400000)+1)throw Error('OZON_LIGHT_FINANCE_GAP');
    canonical.sort((a,b)=>a[1].localeCompare(b[1]));ar.sort((a,b)=>a[0].localeCompare(b[0]));
    tables=[['API_Начисления',['Дата','Начислено (не прибыль)','ITEM','POSTING','NON_ITEM','OTHER','Строки','Прочие категории','Статус','Срез UTC'],ar,1,8]];
  }else throw Error('OZON_LIGHT_KIND');
  var digest=sellmonitorGithubSha256Hex_(JSON.stringify(canonical)),source=(kind==='orders'?'ozon-orders-v'+orderVersion:'ozon-finance-v2')+'|cabinet='+c+'|period='+from+'..'+to+'|sha256='+digest;
  if(String(b.source_key||'')!==source||(kind==='orders'&&String(b.source_data_sha256||'')!==digest))throw Error('OZON_LIGHT_DIGEST');
  return{cfg,c,kind,from,to,ts,tables,digest,n:canonical.length,source,orderVersion};
}
function ozLightProject_(ss,p,opts){
  if(ss.getId()!==p.cfg.id)throw Error('OZP_TARGET');
  const boundary='2026-12-23',today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
  const header=['Период','Уровень','SKU','Артикул продавца','Категория','Товар','Покрытие','Сумма заказов, ₽','Заказано, шт.','Заказы уник.','Выручка, ₽','Выкупы, шт.','Возвраты, шт.','Себестоимость, ₽','Комиссия, ₽','Логистика, ₽','Налог, ₽','Расходы SKU, ₽','Прибыль SKU до общих, ₽','Реклама магазина, ₽ (~)','Прочие неразнесённые, ₽ (~)','Прибыль магазина, ₽ (~)','Маржа магазина','К выплате SKU, ₽','На складе (снимок)','В доставке (снимок)','Статус','Начисления Ozon ₽ (не прибыль)','Отправления, шт.'];
  const eq=(a,b)=>String(a)===String(b)||(typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<1e-7);
  const k=(d,l,s)=>[d,l,s||''].join('|'),key=r=>k(String(r[0]),String(r[1]),String(r[2]));
  const mark=(old,tag)=>(opts&&opts.planOnly===true?String(old||'').replace(/\s*\|\s*\[API_AUTO\][^|]*/g,'').trimEnd():String(old||'').replace(/\s*\|\s*\[API_AUTO\].*$/,''))+' | [API_AUTO] '+tag;
  function table(name){
    const sh=ss.getSheetByName(name);if(!sh||JSON.stringify(sh.getRange(3,1,1,29).getValues()[0])!==JSON.stringify(header))throw Error('OZP_SCHEMA '+name);
    let n=Math.max(0,sh.getLastRow()-3),rows=n?sh.getRange(4,1,n,29).getValues():[],fm=n?sh.getRange(4,1,n,29).getFormulas():[],ix=new Map(),orig=[];
    rows.forEach((r,i)=>{orig.push(r.slice());if(!r[0]&&!r[1])return;if(!['SKU','МАГАЗИН'].includes(r[1])||!r[0]||(r[1]==='SKU'&&!r[2]))throw Error('OZP_BAD_KEY '+name);if(ix.has(key(r)))throw Error('OZP_DUP '+name);ix.set(key(r),i);});return {sh,rows,fm,orig,ix};
  }
  const day=table('Дни'),week=table('Недели'),month=table('Месяцы'),cat=new Map();day.rows.forEach(r=>{if(r[1]==='SKU'&&r[4])cat.set(String(r[2]),r[4]);});
  function up(t,d,l,s,offer,title){
    let kk=k(d,l,s),i=t.ix.get(kk);if(i===undefined){i=t.rows.length;let r=Array(29).fill('');r[0]=d;r[1]=l;r[2]=s||'';r[3]=offer||'';r[4]=cat.get(String(s))||'';r[5]=title||p.cfg.name;t.rows.push(r);t.fm.push(Array(29).fill(''));t.ix.set(kk,i);}
    let r=t.rows[i];if(l==='SKU'&&offer&&r[3]&&String(r[3])!==String(offer)&&!String(r[26]).includes('Артикул API отличается'))r[26]=String(r[26]||'')+' | Артикул API отличается, SKU совпадает; исходное название сохранено';return r;
  }
  const touched=new Set(),stamp=p.ts;
  // Money coverage persists separately from the API_AUTO tag; the finance
  // publisher may replace API_AUTO later without forgetting price provenance.
  const rubTag=(status,label)=>{let v=String(status||'').replace(/\s*\|\s*\[ORDER_RUB\][^|]*/g,'');let tag=' | [ORDER_RUB] '+label;
    // The existing writer's whitespace can oscillate on replay; canonicalize
    // only the new atomic plan so the same source stamp has an invariant witness.
    if(opts&&opts.planOnly===true){let m=v.match(/\s*\|\s*\[API_AUTO\]/);return m?v.slice(0,m.index).trimEnd()+tag+' | '+v.slice(m.index).replace(/^\s*\|\s*/,''):v.trimEnd()+tag;}
    let at=v.indexOf(' | [API_AUTO]');return at<0?v+tag:v.slice(0,at)+tag+v.slice(at);};
  function rubDay(r,amount,priced,total,state){
    if(p.orderVersion!==3){
      if(String(r[26]).includes('[ORDER_RUB] COMPLETE '))r[26]=rubTag(r[26],'STALE_PREVIOUS · v2 количества без проверки цены; прежняя сумма сохранена');
      return;
    }
    const complete=state==='COMPLETE_RUB'&&typeof amount==='number'&&Number.isFinite(amount)&&priced===total;
    if(complete)r[7]=amount;
    r[26]=rubTag(r[26],(complete?'COMPLETE':'PARTIAL')+' '+priced+'/'+total+' единиц; '+stamp+(complete?'':' · прежняя сумма сохранена, не подтверждена новым срезом'));
  }
  if(p.kind==='orders'){
    let sku=p.tables.find(t=>t[0]==='API_Заказы_SKU')[2],stores=p.tables.find(t=>t[0]==='API_Заказы_магазин')[2];let incoming=new Set(sku.map(r=>k(r[0],'SKU',r[1])).concat(stores.map(r=>k(r[0],'МАГАЗИН',''))));
    day.rows.forEach(r=>{let d=String(r[0]);if(d>=boundary&&d>=p.from&&d<=p.to&&Number(r[8])>0&&!incoming.has(key(r)))throw Error('OZP_ABSENT_RECONCILE '+d+' '+r[2]);});
    sku.forEach(x=>{if(x[0]<boundary)return;let r=up(day,x[0],'SKU',String(x[1]),x[2],x[3]);r[6]='1/1 API';r[8]=x[6];r[9]=x[4];r[28]=x[5];r[26]=mark(r[26],(x[0]===today?'Текущий':'Закрытый')+' · количества '+stamp+'; ₽ заказов и прибыль раздельно'+(String(x[8]).includes('OFFER_VARIANTS')?'; несколько артикулов API на одном SKU, уникальные заказы без дублей':''));rubDay(r,x[11],x[12],x[6],x[14]);touched.add(x[0]);});
    stores.forEach(x=>{if(x[0]<boundary)return;let r=up(day,x[0],'МАГАЗИН','','',p.cfg.name);r[6]=x[4];r[8]=x[3];r[9]=x[1];r[28]=x[2];r[26]=mark(r[26],(x[0]===today?'Текущий':'Закрытый')+' · количества '+stamp+'; ₽ заказов и прибыль раздельно');rubDay(r,x[8],x[9],x[3],x[11]);touched.add(x[0]);});
  }else p.tables.find(t=>t[0]==='API_Начисления')[2].forEach(x=>{if(x[0]<boundary)return;let r=up(day,x[0],'МАГАЗИН','','',p.cfg.name);r[27]=x[1];r[26]=mark(r[26],(x[0]===today?'Текущий':'Закрытый')+' · начисления '+stamp+' (не прибыль); количества отдельно');touched.add(x[0]);});
  function range(d,weekly){let a=new Date(d+'T00:00:00Z');if(weekly)a.setUTCDate(a.getUTCDate()-((a.getUTCDay()+6)%7));else a.setUTCDate(1);let b=new Date(a);if(weekly)b.setUTCDate(b.getUTCDate()+6);else{b.setUTCMonth(b.getUTCMonth()+1);b.setUTCDate(0);}return [a.toISOString().slice(0,10),b.toISOString().slice(0,10)];}
  function roll(t,weekly){
    let periods=new Map();touched.forEach(d=>{if(d>=today)return;let q=range(d,weekly);periods.set(q.join(' — '),q);});
    periods.forEach(([from,to],period)=>{
      const m=new Map();day.rows.forEach(r=>{let d=String(r[0]);if(d<from||d>to||d>=today)return;let id=r[1]+'|'+r[2],v=m.get(id)||{r,cols:{7:[],8:[],9:[],27:[],28:[]},dates:new Set(),moneyDates:new Set()};
        if(typeof r[8]==='number')v.dates.add(d);[8,9,27,28].forEach(c=>{if(typeof r[c]==='number')v.cols[c].push(r[c]);});
        if(typeof r[7]==='number'&&(d<boundary||String(r[26]).includes('[ORDER_RUB] COMPLETE '))){v.cols[7].push(r[7]);v.moneyDates.add(d);}m.set(id,v);});
      m.forEach(v=>{let s=v.r,r=up(t,period,s[1],String(s[2]),s[3],s[5]);
        if(p.kind==='orders'){[8,9,28].forEach(c=>{if(v.cols[c].length)r[c]=v.cols[c].reduce((a,b)=>a+b,0);});let len=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;r[6]=v.dates.size+'/'+len+' количества';
          if(p.orderVersion===3&&v.cols[7].length){let minor=v.cols[7].reduce((a,b)=>a+Math.round(b*100),0);if(!Number.isSafeInteger(minor))throw Error('OZP_AMOUNT_RANGE');r[7]=minor/100;}
        }
        else if(s[1]==='МАГАЗИН'&&v.cols[27].length)r[27]=Math.round(v.cols[27].reduce((a,b)=>a+b,0)*100)/100;
        r[26]=mark(r[26],'закрытые дни; '+(p.kind==='orders'?'количества, уник. заказы '+v.cols[9].length+' наблюд. дней':'начисления')+' пересчитаны '+stamp+'; рубли и SM финансы отдельного покрытия');
        if(p.kind==='orders'&&p.orderVersion===3)r[26]=rubTag(r[26],(v.moneyDates.size===v.dates.size&&v.dates.size>0?'COMPLETE_OBSERVED':'PARTIAL')+' '+v.moneyDates.size+'/'+v.dates.size+' наблюдаемых дат с подтверждённой суммой; из '+(Math.round((Date.parse(to)-Date.parse(from))/86400000)+1)+' дней периода'+(v.cols[7].length?'':' · прежняя сумма сохранена'));
      });
    });
  }
  roll(week,true);roll(month,false);
  const blocks=[];[day,week,month].forEach(t=>{
    const allowed=new Set([6,8,9,26,27,28]);if(p.kind==='orders'&&p.orderVersion===3)allowed.add(7);
    t.rows.forEach((r,i)=>{if(i>=t.orig.length){if(/^[=]/.test(String(r[3]))||/^[=]/.test(String(r[5])))throw Error('OZP_FORMULA_INJECTION');return;}r.forEach((v,c)=>{if(!eq(t.orig[i][c],v)&&(!allowed.has(c)||t.fm[i][c]))throw Error('OZP_PROTECTED '+t.sh.getName()+' '+(i+4)+':'+(c+1));});});
    const a=t.orig.length,b=t.rows.length;
    if(b>a)blocks.push({t,row:a+4,col:1,values:t.rows.slice(a)});
    allowed.forEach(c=>{let start=-1,vals=[];function end(){if(start!==-1)blocks.push({t,row:start+4,col:c+1,values:vals});start=-1;vals=[];}for(let i=0;i<a;i++){if(!eq(t.orig[i][c],t.rows[i][c])){if(start===-1)start=i;vals.push([t.rows[i][c]]);}else end();}end();});
  });
  // Atomic orders route uses this pure plan before *any* native writes.
  // Existing publishers omit opts and retain the original behavior.
  if(opts&&opts.planOnly===true)return {ok:true,closed_days:[...touched].filter(x=>x<today),current_day:touched.has(today),blocks:blocks,planned:[day,week,month].map(t=>({name:t.sh.getName(),rows:t.rows,originalRows:t.orig.length})),verified:false};
  [day,week,month].forEach(t=>{let n=t.rows.length+3;if(n>t.sh.getMaxRows())t.sh.insertRowsAfter(t.sh.getMaxRows(),n-t.sh.getMaxRows());});
  blocks.forEach(x=>{
    // Sheets auto-parses ISO dates and numeric SKU in a newly appended row unless identity fields are text.
    if(x.col===1&&x.values[0].length===29)x.t.sh.getRange(x.row,1,x.values.length,6).setNumberFormat('@');
    x.t.sh.getRange(x.row,x.col,x.values.length,x.values[0].length).setValues(x.values);
  });SpreadsheetApp.flush();
  blocks.forEach(x=>{let actual=x.t.sh.getRange(x.row,x.col,x.values.length,x.values[0].length).getValues();if(!actual.every((r,i)=>r.every((v,j)=>eq(v,x.values[i][j]))))throw Error('OZP_READBACK '+x.t.sh.getName());});
  return {ok:true,closed_days:[...touched].filter(x=>x<today),current_day:touched.has(today),blocks:blocks.length,verified:true};
}
function ozLightPublish_(b,kind,action){
  var p=ozLightParse_(b,kind),ss=SpreadsheetApp.openById(p.cfg.id);
  if(ss.getId()!==p.cfg.id)throw Error('OZON_LIGHT_TARGET');
  if(b.mode==='DRY_RUN')return{ok:true,action,mode:'DRY_RUN',store:p.cfg.name,target_id:p.cfg.id,source_rows:p.n,readback:false,sha256:p.digest};
  if(b.mode!=='COMPACT_LIVE'||!['1','2'].includes(p.c))throw Error('OZON_LIGHT_MODE_REQUIRED');
  return sellmonitorGithubWithOzonSummaryLock_(p.c,action,function(){
    var readback=0;
    p.tables.forEach(t=>{
      var[name,head,incoming,keyWidth,statusCol,stampCol]=t,sh=ss.getSheetByName(name);
      if(!sh)sh=ss.insertSheet(name);
      var pricedTable=Number.isInteger(stampCol),tsCol=pricedTable?stampCol:head.length-1;
      var key=r=>JSON.stringify(r.slice(0,keyWidth).map(String)),map=new Map();
      var pad=r=>Array.from({length:head.length},(_,i)=>r[i]===undefined?'':r[i]);
      if(sh.getLastRow()>0){
        var width=Math.min(head.length,sh.getMaxColumns()),actualHead=pad(sh.getRange(1,1,1,width).getValues()[0]);
        var existingFull=JSON.stringify(actualHead)===JSON.stringify(head);
        var legacyHead=pricedTable&&JSON.stringify(actualHead.slice(0,tsCol+1))===JSON.stringify(head.slice(0,tsCol+1))&&actualHead.slice(tsCol+1).every(x=>x==='');
        if(!existingFull&&!legacyHead)throw Error('OZON_LIGHT_SCHEMA');
        if(sh.getLastRow()>1)sh.getRange(2,1,sh.getLastRow()-1,width).getValues().forEach(rr=>{
          var r=pad(rr),k=key(r);if(map.has(k))throw Error('OZON_LIGHT_EXISTING_DUPLICATE');
          if(legacyHead&&r.slice(tsCol+1).some(x=>x!==''))throw Error('OZON_LIGHT_SCHEMA_TAIL_OCCUPIED');
          map.set(k,r);
        });
      }
      var incomingKeys=new Set(incoming.map(key));
      map.forEach((r,k)=>{if(String(r[0])>=p.from&&String(r[0])<=p.to){if(Date.parse(r[tsCol])>Date.parse(p.ts))throw Error('OZON_LIGHT_STALE');if(!incomingKeys.has(k)){
        r[statusCol]='ABSENT_IN_COMPLETE_EXPORT';r[tsCol]=p.ts;
        if(pricedTable&&p.orderVersion===3){r[tsCol+4]='ABSENT_PRICE';r[tsCol+5]=p.ts;}
      }}});
      incoming.forEach(r=>{var k=key(r),old=map.get(k);
        // Keep earlier verified amounts on quantity-only legacy input. Mark
        // old price coverage stale rather than claim that v2 revalidated it.
        if(pricedTable&&p.orderVersion===2&&old&&old.slice(tsCol+1).some(x=>x!=='')){
          r=r.slice(0,tsCol+1).concat(old.slice(tsCol+1));r[tsCol+4]='LEGACY_V2_STALE';
        }
        map.set(k,r);
      });
      var out=[head,...Array.from(map.values()).sort((a,b)=>key(a).localeCompare(key(b)))];
      if(out.length>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),out.length-sh.getMaxRows());
      if(head.length>sh.getMaxColumns())sh.insertColumnsAfter(sh.getMaxColumns(),head.length-sh.getMaxColumns());
      sh.getRange(1,1,out.length,head.length).setNumberFormat('@').setValues(out);SpreadsheetApp.flush();
      var actual=sh.getRange(1,1,out.length,head.length).getValues();
      if(JSON.stringify(actual.map(r=>r.map(String)))!==JSON.stringify(out.map(r=>r.map(String))))throw Error('OZON_LIGHT_READBACK');
      readback+=out.length-1;
    });
    var projection=ozLightProject_(ss,p);
    if(!projection||projection.verified!==true)throw Error('OZP_NOT_VERIFIED');
    var item={store:p.cfg.name,target_id:p.cfg.id,ok:true,readback:true,sha256:p.digest,source_key:p.source,source_rows:p.n,source_min:p.from,source_max:p.to,daily_rows:p.tables[p.tables.length-1][2].length,sku_rows:kind==='orders'?p.tables[0][2].length:0,days:kind==='finance'?p.tables[0][2].length:0,accrual_rows:kind==='finance'?p.tables[0][2].reduce((s,r)=>s+r[6],0):0,archived_rows:0,daily_sha256:p.digest,readback_rows:readback,projection:projection};
    return{ok:true,action,source_fallback_used:false,stores:[item]};
  });
}

// BEGIN OZON_LIGHT_PERFORMANCE_V1
function ozPerfLightPlan_(b,sku){
  var c=({DOM:'1',HOZYAIKA:'2'})[String(b.store||'')],cfg=SMC_OZON_LIGHT_V1[c];
  if(!cfg||b.source!=='ozon_performance_api')throw Error('OZPL_SCOPE');
  var today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd'), stamp=String(b.exported_at||'');
  var valid=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
  if(!isFinite(Date.parse(stamp)))throw Error('OZPL_TIMESTAMP');
  var safe=x=>{var t=String(x??'');if(/^=/.test(t))throw Error('OZPL_FORMULA');return t;};
  var id=x=>{var t=safe(x).trim();if(!/^\d+$/.test(t))throw Error('OZPL_ID');return t;};
  var num=(x,neg)=>{if(typeof x==='boolean')throw Error('OZPL_NUMBER');return sellmonitorGithubOzonPerfNumber_(x,'light_metric',neg===true);};
  var metrics=x=>[num(x.views),num(x.clicks),num(x.moneySpent,true),num(x.orders),num(x.ordersMoney,true),num(x.toCart)];
  var mh=['Показы','Клики','Расход ₽','Рекламные заказы','Рекламные заказы ₽','Корзины'];
  var ratios=m=>[m[0]>0&&m[1]!==''?m[1]/m[0]:'',m[1]>0&&m[2]!==''?m[2]/m[1]:'',m[4]>0&&m[2]!==''?m[2]/m[4]:''];
  var rh=['CTR доля','CPC ₽','ДРР доля'];
  var sum=rows=>mh.map((_,i)=>rows.length&&rows.every(r=>typeof r[i]==='number')?rows.reduce((s,r)=>s+r[i],0):'');
  var spec=(name,head,rows,keyWidth,textWidth)=>({name,head,rows,keyWidth,textWidth});
  var checked=(rows,width)=>{var set=new Set();rows.forEach(r=>{var key=JSON.stringify(r.slice(0,width));if(set.has(key))throw Error('OZPL_DUPLICATE');set.add(key);});return rows;};
  var period=(day,mode)=>{var a=new Date(day+'T00:00:00Z');if(mode==='W')a.setUTCDate(a.getUTCDate()-((a.getUTCDay()+6)%7));else if(mode==='M')a.setUTCDate(1);
    var z=new Date(a);if(mode==='W')z.setUTCDate(z.getUTCDate()+6);else if(mode==='M'){z.setUTCMonth(z.getUTCMonth()+1);z.setUTCDate(0);}return [a.toISOString().slice(0,10),z.toISOString().slice(0,10)];};
  var from,to, tables=[];
  if(!sku){
    from=safe(b.coverage_from);to=safe(b.coverage_to);
    if(b.complete!==true||!valid(from)||!valid(to)||from>to||to>=today||!Array.isArray(b.daily_rows)||!b.daily_rows.length||!Array.isArray(b.period_rows)||!b.period_rows.length)throw Error('OZPL_DAILY_SCOPE');
    var daily=checked(b.daily_rows.map(x=>{var d=safe(x.date),i=id(x.id),m=metrics(x);if(!valid(d)||d<from||d>to)throw Error('OZPL_DATE');
      return [d,i,safe(x.title),...m,...ratios(m),m.some(v=>v==='')?'OBSERVED_FIELDS_PARTIAL':'OBSERVED','Ozon Performance daily/json',stamp];}),2);
    var days=new Map();daily.forEach(r=>{var v=days.get(r[0])||[];v.push(r.slice(3,9));days.set(r[0],v);});
    if(days.size!==Math.round((Date.parse(to)-Date.parse(from))/86400000)+1)throw Error('OZPL_DAY_GAP');
    var periods=checked(b.period_rows.map(x=>{var f=safe(x.from),t=safe(x.to),i=id(x.id),m=metrics(x);if(!valid(f)||!valid(t)||f>t||t>=today)throw Error('OZPL_PERIOD');
      return [f,t,i,safe(x.title),safe(x.status),safe(x.placement),safe(x.objectType),...m,...ratios(m),num(x.budget),num(x.weeklyBudget),m.some(v=>v==='')?'OBSERVED_FIELDS_PARTIAL':'OBSERVED','Ozon Performance campaign/product/json',stamp];}),3);
    var store=[];['D','W','M'].forEach(mode=>{var groups=new Map();days.forEach((v,d)=>{var p=period(d,mode),key=p.join('|'),g=groups.get(key)||{p,values:[],days:0};g.values.push(...v);g.days++;groups.set(key,g);});
      groups.forEach(g=>{var m=sum(g.values),expected=Math.round((Date.parse(g.p[1])-Date.parse(g.p[0]))/86400000)+1;store.push([mode,...g.p,g.days,expected,g.values.length,...m,...ratios(m),g.days===expected&&m.every(x=>x!=='')?'COMPLETE':'OBSERVED_PARTIAL','Ozon Performance campaign daily; sums over observed windows',stamp]);});});
    tables.push(spec('API_Реклама_кампании_дни',['Дата','Кампания','Название',...mh,...rh,'Статус','Источник','Срез UTC'],daily,2,3));
    tables.push(spec('API_Реклама_кампании_периоды',['Начало','Конец','Кампания','Название','Статус кампании','Площадка','Тип',...mh,...rh,'Бюджет ₽','Недельный бюджет ₽','Статус','Источник','Срез UTC'],periods,3,7));
    tables.push(spec('API_Реклама_магазин',['Период','Начало','Конец','Наблюдаемых дней','Всего дней','Кампаний-дней',...mh,...rh,'Статус','Источник','Срез UTC'],store,3,3));
  }else{
    from=to=safe(b.date);if(!valid(from)||from>=today)throw Error('OZPL_SKU_DATE');
    var req=(b.requested_campaign_ids||[]).map(id),conf=(b.confirmed_campaign_ids||[]).map(id),rs=new Set(req),cs=new Set(conf);
    if(rs.size!==req.length||cs.size!==conf.length||conf.some(x=>!rs.has(x))||!Array.isArray(b.sku_rows)||!Array.isArray(b.sku_errors))throw Error('OZPL_SKU_SCOPE');
    var status=safe(b.source_status);if(!['COMPLETE','COMPLETE_EMPTY','NO_CPC_CAMPAIGNS','PARTIAL_RETRY_REQUIRED','CAMPAIGN_PAYMENT_TYPE_UNRESOLVED'].includes(status))throw Error('OZPL_SKU_STATUS');
    var complete=b.complete===true, full=['COMPLETE','COMPLETE_EMPTY','NO_CPC_CAMPAIGNS'].includes(status);
    if(complete!==full||(complete&&(b.sku_errors.length||cs.size!==rs.size))||(status==='NO_CPC_CAMPAIGNS'&&(req.length||b.sku_rows.length))||(status==='COMPLETE_EMPTY'&&b.sku_rows.length)||(status==='COMPLETE'&&!b.sku_rows.length))throw Error('OZPL_SKU_COMPLETENESS');
    var rows=checked(b.sku_rows.map(x=>{var d=safe(x.date),i=id(x.campaignId),s=id(x.sku),m=[num(x.views),num(x.clicks),num(x.expense,true),num(x.orders),num(x.sales,true),num(x.toCart)];if(d!==from||!cs.has(i))throw Error('OZPL_SKU_ROW_SCOPE');
      return [d,i,s,safe((b.campaign_names||{})[i]||''),...m,...ratios(m),complete&&m.every(v=>v!=='')?'OBSERVED_CPC':'OBSERVED_CPC_PARTIAL','Ozon Performance products/sku; CPC only; expense=расход, sales=сумма рекламных заказов; model отдельно raw',stamp];}),3);
    tables.push(spec('API_Реклама_SKU_дни',['Дата','Кампания','SKU','Название кампании',...mh,...rh,'Статус','Источник','Срез UTC'],rows,3,4));
    tables.push(spec('API_Реклама_SKU_сырье',['Дата','Кампания','SKU','Ответ API JSON','Срез UTC'],b.sku_rows.map(x=>{var raw=JSON.stringify(x);if(raw.length>45000)throw Error('OZPL_SKU_RAW_SIZE');return [safe(x.date),id(x.campaignId),id(x.sku),raw,stamp];}),3,4));
    tables.push(spec('API_Реклама_SKU_охват',['Дата','Статус','Полный CPC запрос','Запрошено кампаний','Подтверждено кампаний','SKU×кампания строк','Ошибок','Источник','Срез UTC'],[[from,status,complete,req.length,conf.length,rows.length,b.sku_errors.length,'Ozon Performance products/sku; CPC only; не вся реклама',stamp]],1,2));
  }
  return {c,cfg,from,to,stamp,tables,sku,confirmed:sku?cs:new Set(),sourceStatus:sku?String(b.source_status):'OBSERVED',sum,ratios,period,mh,rh,spec};
}
function ozPerfLightPublish_(b,sku,action){
  var p=ozPerfLightPlan_(b,sku),id=p.cfg.id;
  return sellmonitorGithubWithOzonSummaryLock_(p.c,action,function(){
    // The enabled Advanced Sheets service writes typed values with RAW and
    // avoids a full workbook recalculation after each SpreadsheetApp call.
    var meta=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties))'});
    if(meta.spreadsheetId!==id)throw Error('OZPL_TARGET');
    var tabs=new Map((meta.sheets||[]).map(x=>[x.properties.title,x.properties]));
    var col=n=>{var a='';for(;n>0;n=Math.floor((n-1)/26))a=String.fromCharCode(65+(n-1)%26)+a;return a;};
    var rng=(name,row,end,w)=>"'"+name.replace(/'/g,"''")+"'!A"+row+":"+col(w)+(end||'');
    var eq=(a,b)=>a.length===b.length&&a.every((v,i)=>String(v)===String(b[i])||(typeof v==='number'&&typeof b[i]==='number'&&Math.abs(v-b[i])<1e-8));
    var padded=(r,w)=>Array.from({length:w},(_,i)=>r[i]===undefined?'':r[i]);
    var specs=p.tables.map(t=>[t.name,t.head.length]);if(sku)specs.push(['API_Реклама_SKU_периоды',19]);
    specs.push(['API_Реклама_контроль',7]);
    var existing=specs.filter(x=>tabs.has(x[0])),loaded=new Map();
    if(existing.length){
      var ranges=existing.map(x=>rng(x[0],1,'',Math.min(x[1],tabs.get(x[0]).gridProperties.columnCount)));
      var got=Sheets.Spreadsheets.Values.batchGet(id,{ranges:ranges,valueRenderOption:'FORMULA',majorDimension:'ROWS'}).valueRanges||[];
      if(got.length!==existing.length)throw Error('OZPL_PREFLIGHT_READ');
      existing.forEach((x,i)=>loaded.set(x[0],got[i].values||[]));
    }
    var plans=[],out={};
    function stage(t){
      var w=t.head.length,raw=loaded.get(t.name)||[],rows=[],positions=new Map(),orig=[];
      var key=r=>JSON.stringify(r.slice(0,t.keyWidth).map(String));
      if(raw.length){
        if(!eq(padded(raw[0],w),t.head))throw Error('OZPL_HEADER '+t.name);
        raw.slice(1).forEach(rr=>{
          var r=padded(rr,w),k=key(r);if(r.some(x=>typeof x==='string'&&x.startsWith('=')))throw Error('OZPL_FORMULA_TARGET');
          if(positions.has(k)||!r[0])throw Error('OZPL_EXISTING_DUP');
          positions.set(k,rows.length);rows.push(r);orig.push(r.slice());
        });
      }
      var added=0,changed=0,keys=new Set(t.rows.map(key));
      t.rows.forEach(r=>{
        var k=key(r),at=positions.get(k),old=at===undefined?null:rows[at];
        if(old&&Date.parse(old[w-1])>Date.parse(p.stamp))throw Error('OZPL_STALE');
        if(!old){positions.set(k,rows.length);rows.push(r);added++;}
        else if(!eq(old.slice(0,w-1),r.slice(0,w-1))||(t.refresh===true&&!eq(old,r))){rows[at]=r;changed++;}
        // Unchanged business row keeps its last actual change timestamp.
      });
      if(t.name==='API_Реклама_кампании_дни'||t.name==='API_Реклама_SKU_дни'||t.name==='API_Реклама_SKU_периоды'){
        rows.forEach((r,at)=>{var k=key(r),absent=t.name==='API_Реклама_SKU_периоды'?(p.confirmed.size>0&&String(r[1])<=p.to&&String(r[2])>=p.from):(String(r[0])>=p.from&&String(r[0])<=p.to&&(t.name!=='API_Реклама_SKU_дни'||p.confirmed.has(String(r[1]))));
          if(!keys.has(k)&&absent&&r[w-3]!=='NOT_RETURNED_IN_LATEST_EXPORT'){
            if(Date.parse(r[w-1])>Date.parse(p.stamp))throw Error('OZPL_STALE');var v=r.slice();v[w-3]='NOT_RETURNED_IN_LATEST_EXPORT';v[w-1]=p.stamp;rows[at]=v;changed++;
          }
        });
      }
      var changes=[],start=-1,vals=[];
      function end(){if(start!==-1)changes.push({range:rng(t.name,start,start+vals.length-1,w),values:vals});start=-1;vals=[];}
      if(!raw.length){start=1;vals.push(t.head);}
      rows.forEach((r,i)=>{
        if(i>=orig.length||!eq(orig[i],r)){if(start===-1)start=i+2;vals.push(r);}else end();
      });end();
      var v={t,rows,changes,added,changed};plans.push(v);out[t.name]=v;return v;
    }
    p.tables.forEach(stage);
    if(sku){
      var sk=out['API_Реклама_SKU_дни'].rows,cov=out['API_Реклама_SKU_охват'].rows,coverage=new Map(cov.map(r=>[String(r[0]),r])),groups=new Map();
      sk.forEach(r=>{if(r[13]==='NOT_RETURNED_IN_LATEST_EXPORT')return;['W','M'].forEach(mode=>{var q=p.period(String(r[0]),mode);if(p.from<q[0]||p.from>q[1])return;var k=[mode,...q,String(r[2])].join('|'),v=groups.get(k)||{mode,q,sku:String(r[2]),rows:[],days:new Set()};v.rows.push(r.slice(4,10));v.days.add(String(r[0]));groups.set(k,v);});});
      var rows=[];groups.forEach(v=>{var m=p.sum(v.rows),obs=Array.from(coverage.values()).filter(r=>r[0]>=v.q[0]&&r[0]<=v.q[1]),full=obs.filter(r=>r[2]===true||String(r[2])==='true').length;
        var exp=Math.round((Date.parse(v.q[1])-Date.parse(v.q[0]))/86400000)+1;rows.push([v.mode,...v.q,v.sku,v.days.size,full,exp,...m,...p.ratios(m),'CPC observed rows only; '+(full===exp?'coverage complete':'coverage partial'),'Ozon Performance products/sku',p.stamp]);});
      stage(p.spec('API_Реклама_SKU_периоды',['Период','Начало','Конец','SKU','Дней с SKU','Полных CPC дней','Всего дней',...p.mh,...p.rh,'Статус','Источник','Срез UTC'],rows,4,4));
    }
    var check=p.spec('API_Реклама_контроль',['Контур','Начало источника','Конец источника','Строки источника','Статус','Источник','Проверено UTC'],[[sku?'SKU_CPC':'CAMPAIGNS',p.from,p.to,sku?b.sku_rows.length:b.daily_rows.length,p.sourceStatus,'Ozon Performance API',p.stamp]],1,1);
    check.refresh=true;stage(check);
    // Preflight exact existing headers/keys and stale timestamps for every table
    // before growing grids. All requests are scoped to this Light ID.
    var grids=[];plans.forEach(v=>{var t=v.t,n=Math.max(2,v.rows.length+1),w=t.head.length,x=tabs.get(t.name);
      if(!x)grids.push({addSheet:{properties:{title:t.name,gridProperties:{rowCount:n,columnCount:w,frozenRowCount:1}}}});
      else {if(n>x.gridProperties.rowCount)grids.push({appendDimension:{sheetId:x.sheetId,dimension:'ROWS',length:n-x.gridProperties.rowCount}});
        if(w>x.gridProperties.columnCount)grids.push({appendDimension:{sheetId:x.sheetId,dimension:'COLUMNS',length:w-x.gridProperties.columnCount}});}
    });
    if(grids.length)Sheets.Spreadsheets.batchUpdate({requests:grids},id);
    // Bound a single Values request below ~1.2M characters. Split only changed
    // runs into 500-row chunks, preserving their original native row positions.
    var batches=[],pending=[],size=0;
    function flush(){if(pending.length){batches.push(pending);pending=[];size=0;}}
    plans.forEach(v=>v.changes.forEach(change=>{
      var first=Number(change.range.match(/!A(\d+):/)[1]),w=v.t.head.length;
      for(var i=0;i<change.values.length;i+=500){var part=change.values.slice(i,i+500),item={range:rng(v.t.name,first+i,first+i+part.length-1,w),majorDimension:'ROWS',values:part},len=JSON.stringify(item).length;
        if(size+len>1200000)flush();pending.push(item);size+=len;
      }
    }));flush();
    batches.forEach(data=>Sheets.Spreadsheets.Values.batchUpdate({valueInputOption:'RAW',data:data},id));
    // Independent native readback of every expected row, including unchanged
    // history and control timestamp; RAW avoids date/ID coercion.
    var read=Sheets.Spreadsheets.Values.batchGet(id,{ranges:plans.map(v=>rng(v.t.name,1,v.rows.length+1,v.t.head.length)),valueRenderOption:'UNFORMATTED_VALUE',majorDimension:'ROWS'}).valueRanges||[];
    if(read.length!==plans.length)throw Error('OZPL_READBACK_COUNT');
    plans.forEach((v,i)=>{var actual=read[i].values||[],want=[v.t.head,...v.rows];if(actual.length!==want.length||actual.some((r,j)=>!eq(padded(r,v.t.head.length),want[j])))throw Error('OZPL_READBACK '+v.t.name);});
    var result={ok:true,action,store:String(b.store),coverage_from:p.from,coverage_to:p.to,target:'LIGHT',readback:true,archived_rows:0,charts:null,chart_ranges_readback:null,checked_readback:true,changed_ranges:plans.reduce((n,v)=>n+v.changes.length,0)};
    if(!sku){var d=out['API_Реклама_кампании_дни'],r=out['API_Реклама_кампании_периоды'],s=out['API_Реклама_магазин'];Object.assign(result,{daily_readback:true,period_readback:true,store_readback:true,source_daily_rows:b.daily_rows.length,source_period_rows:b.period_rows.length,daily_added:d.added,daily_changed:d.changed,period_added:r.added,period_changed:r.changed,store_rows:s.rows.length,daily_sha256:sellmonitorGithubOzonPerfDigest_(d.rows),period_sha256:sellmonitorGithubOzonPerfDigest_(r.rows)});}
    else {var d=out['API_Реклама_SKU_дни'],r=out['API_Реклама_SKU_периоды'];Object.assign(result,{date:p.from,source_status:p.sourceStatus,source_rows:b.sku_rows.length,daily_readback:true,coverage_readback:true,sku_readback:true,weekly_readback:true,monthly_readback:true,daily_added:d.added,daily_changed:d.changed,daily_removed:0,weekly_rows:r.rows.filter(x=>x[0]==='W').length,monthly_rows:r.rows.filter(x=>x[0]==='M').length});}
    return result;
  });
}
// END OZON_LIGHT_PERFORMANCE_V1

// WB_CURRENT_OPS_V1_BEGIN — current-only, fixed Light scope, no closed-day or SM writes.
function wbCurrentOpsNeed_(condition,code) { if(!condition) throw Error(code); }
function wbCurrentOpsDay_(v) {
  if(v instanceof Date && !isNaN(v.getTime())) return Utilities.formatDate(v,'Europe/Moscow','yyyy-MM-dd');
  var s=String(v||'').trim(), m=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  return m?m[3]+'-'+m[2]+'-'+m[1]:(/^\d{4}-\d{2}-\d{2}$/.test(s)?s:'');
}
function wbCurrentOpsId_(v) {
  var s=String(v==null?'':v).replace(/[\s,]/g,'');
  wbCurrentOpsNeed_(/^[1-9]\d{0,14}$/.test(s),'WB_CURRENT_SKU');
  return s;
}
function wbCurrentOpsIds_(values) {
  wbCurrentOpsNeed_(Array.isArray(values)&&values.length>0&&values.length<=5000,'WB_CURRENT_CATALOG');
  var ids=Object.create(null);
  values.forEach(function(v){var k=wbCurrentOpsId_(v);wbCurrentOpsNeed_(!ids[k],'WB_CURRENT_DUP_CATALOG');ids[k]=true;});
  return ids;
}
function wbCurrentOpsPayload_(body, now, today) {
  var alias=String(body.alias||''), day=String(body.day||''), stamp=String(body.observed_at||'');
  wbCurrentOpsNeed_(['ap','aa','yv'].indexOf(alias)>=0&&body.source==='WB_ANALYTICS_PRODUCTS_PERIOD_V1','WB_CURRENT_SCOPE');
  wbCurrentOpsNeed_(day===today&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+03:00$/.test(stamp)&&stamp.slice(0,10)===day,'WB_CURRENT_DATE');
  var time=Date.parse(stamp);
  wbCurrentOpsNeed_(isFinite(time)&&time<=now&&now-time<=20*60*1000,'WB_CURRENT_STALE');
  wbCurrentOpsNeed_(body.probe===true||body.probe===false,'WB_CURRENT_MODE');
  var catalog=wbCurrentOpsIds_(body.catalog), observed=wbCurrentOpsIds_(body.observed_catalog);
  var rows=Object.create(null);
  wbCurrentOpsNeed_(Array.isArray(body.rows)&&body.rows.length>0&&body.rows.length<=5000,'WB_CURRENT_ROWS');
  body.rows.forEach(function(r){
    wbCurrentOpsNeed_(Array.isArray(r)&&r.length===5,'WB_CURRENT_ROW_WIDTH');
    var k=wbCurrentOpsId_(r[0]);
    wbCurrentOpsNeed_(observed[k]&&!rows[k],'WB_CURRENT_DUP_OR_FOREIGN');
    var v=r.slice(1);
    v.forEach(function(x,j){ wbCurrentOpsNeed_(typeof x==='number'&&isFinite(x)&&x>=0&&(j===1||Math.floor(x)===x),'WB_CURRENT_NUMERIC'); });
    rows[k]=v;
  });
  var metadata=Object.create(null), metadataOriginal=Object.create(null);
  wbCurrentOpsNeed_(Array.isArray(body.metadata)&&body.metadata.length===Object.keys(observed).length,'WB_CURRENT_METADATA_SIZE');
  body.metadata.forEach(function(r){
    wbCurrentOpsNeed_(Array.isArray(r)&&r.length===3,'WB_CURRENT_METADATA');
    var k=wbCurrentOpsId_(r[0]);wbCurrentOpsNeed_(observed[k]&&!metadata[k],'WB_CURRENT_METADATA_DUP_OR_FOREIGN');
    wbCurrentOpsNeed_(typeof r[1]==='string'&&r[1].length<=500&&typeof r[2]==='string'&&r[2].length<=500,'WB_CURRENT_METADATA_TEXT');
    metadataOriginal[k]=r.slice(1);metadata[k]=r.slice(1).map(function(v){return /^[=+@-]/.test(v)?"'"+v:v;});
  });
  var union=Object.assign({},catalog,observed), count=Object.keys(rows).length, requested=Object.keys(union).length;
  var full=count===requested&&Object.keys(catalog).every(function(k){return !!observed[k];});
  var coverage=(full?'Весь ассортимент API':'Наблюдаемая сумма, неполное покрытие')+' · '+count+'/'+requested+' SKU · текущий день';
  return {alias:alias,day:day,stamp:stamp,probe:body.probe,catalog:catalog,observed:observed,rows:rows,metadata:metadata,metadataOriginal:metadataOriginal,union:union,count:count,requested:requested,full:full,coverage:coverage};
}
function wbCurrentOpsKnown_(sheet,rawText) {
  wbCurrentOpsNeed_(sheet&&sheet.getName()==='01_Дни','WB_CURRENT_RNP_TAB');
  return wbCurrentOpsKnownValues_(sheet.getRange(3,6,Math.max(1,sheet.getLastRow()-2),4).getValues(),rawText);
}
function wbCurrentOpsKnownValues_(values,rawText) {
  var out=Object.create(null);
  values.forEach(function(r){
    if(r[3]!=='pcs_ordersCount'||r[0]===''||r[0]==null)return;
    var id=wbCurrentOpsId_(r[0]);wbCurrentOpsNeed_(!out[id],'WB_CURRENT_DUP_RNP_SKU');
    var name=String(r[1]||r[2]||id);
    // Product text, not a formula.
    out[id]=!rawText&&/^[=+@-]/.test(name)?"'"+name:name;
  });
  wbCurrentOpsNeed_(Object.keys(out).length>0,'WB_CURRENT_EMPTY_RNP');
  return out;
}
function wbCurrentOpsScope_(state,known,others) {
  // For current funnel, the authenticated full price catalog verifies the account;
  // period rows are only an observed subset and never define the full assortment.
  // Content roster passes its complete list as observed, without a separate catalog.
  var own=Object.keys(known), observed=Object.keys(state.observed),
      actual=Object.keys(state.catalog||state.observed),
      matched=actual.filter(function(k){return !!known[k];}),
      seen=observed.filter(function(k){return !!known[k];});
  wbCurrentOpsNeed_(own.length>0&&actual.length>0&&observed.length>0,'WB_CURRENT_ACCOUNT_SCOPE');
  if(state.catalog)wbCurrentOpsNeed_(observed.every(function(k){return !!state.catalog[k];}),'WB_CURRENT_OBSERVED_OUTSIDE_CATALOG');
  wbCurrentOpsNeed_(matched.length>=0.65*own.length&&matched.length>=0.65*actual.length&&seen.length>=0.65*observed.length,'WB_CURRENT_ACCOUNT_SCOPE');
  others.forEach(function(other){
    wbCurrentOpsNeed_(actual.filter(function(k){return !!other[k];}).length<0.10*actual.length&&
      observed.filter(function(k){return !!other[k];}).length<0.10*observed.length,'WB_CURRENT_OTHER_ACCOUNT');
  });
  return matched;
}
function wbCurrentOpsStatus_(prior,state) {
  var priorText=String(prior||''), marker=' | WB_CUR:', parts=priorText.split(marker);
  if(parts.length>1){
    var old=parts[parts.length-1].split(';')[0];
    wbCurrentOpsNeed_(isFinite(Date.parse(old))&&Date.parse(old)<=Date.parse(state.stamp),'WB_CURRENT_NEWER_EXISTS');
    priorText=parts[0];
  }
  return priorText+marker+state.stamp+'; WB products API; '+state.coverage;
}
function wbCurrentOpsViewPlan_(values,state,known,capacity) {
  var headers=['Дата','nmId','Артикул','Заказы ВБ, шт','Заказы ВБ, ₽','Переходы в карточку','В корзину','Реклама ВБ, ₽','Рекл. показы','Рекл. клики','CPC, ₽','Заказы SM, шт','Заказы SM, ₽','Продажи SM, шт','Выручка SM, ₽','Прибыль SM, ₽ · предв.','Штраф ВБ, ₽','Хранение ВБ, ₽','Статус / источник'];
  wbCurrentOpsNeed_(values.length>=4&&JSON.stringify(values[3])===JSON.stringify(headers),'WB_CURRENT_VIEW_HEADER');
  var index=Object.create(null), last=values.length;
  values.slice(4).forEach(function(r,i){
    if(wbCurrentOpsDay_(r[0])!==state.day)return;
    var k=(r[1]===''||r[1]==null)?'store':wbCurrentOpsId_(r[1]);
    wbCurrentOpsNeed_(!index[k],'WB_CURRENT_DUP_VIEW');
    if(k==='store')wbCurrentOpsNeed_(String(r[2]).trim()==='Весь магазин','WB_CURRENT_STORE_ROW');
    index[k]={r:i+5,row:r};
  });
  var work=[], keys=Object.keys(state.rows), matched=keys.filter(function(k){return !!known[k];});
  wbCurrentOpsNeed_(matched.length>0,'WB_CURRENT_NO_MATCHED');
  var totals=[0,0,0,0]; keys.forEach(function(k){state.rows[k].forEach(function(v,j){totals[j]+=v;});});
  totals[1]=Math.round(totals[1]*100)/100;
  ['store'].concat(matched).forEach(function(k){
    var prev=index[k], vals=k==='store'?totals:state.rows[k], r, head=null, status;
    if(prev){
      r=prev.r;
      if(String(prev.row[18]||'').indexOf(' | WB_CUR:')<0&&prev.row.slice(3,7).some(function(v){return v!==''&&v!=null;})){
        var m=/(?:ВБ API|WB API).*?(\d\d):(\d\d)\s*МСК/.exec(String(prev.row[18]||''));
        wbCurrentOpsNeed_(!!m&&Date.parse(state.day+'T'+m[1]+':'+m[2]+':00+03:00')<=Date.parse(state.stamp),'WB_CURRENT_UNVERSIONED_OR_NEWER');
      }
      status=wbCurrentOpsStatus_(prev.row[18],state);
    }else{
      r=++last;wbCurrentOpsNeed_(r<=capacity,'WB_CURRENT_VIEW_CAPACITY');
      head=[state.day,k==='store'?'':Number(k),k==='store'?'Весь магазин':known[k]];
      status=wbCurrentOpsStatus_('',state);
    }
    work.push({r:r,head:head,values:vals,status:status});
  });
  return {work:work,matched:matched.length};
}
function wbCurrentOpsEqual_(a,b) {
  if(typeof a==='number'&&typeof b==='number')return Math.abs(a-b)<1e-8;
  if(a instanceof Date&&typeof b==='string'&&isFinite(Date.parse(b))) return a.getTime()===Date.parse(b);
  var x=String(a==null?'':a), y=String(b==null?'':b);
  return x===y||(y.charAt(0)==="'"&&x===y.slice(1));
}
function wbCurrentOpsReadback_(actual,expected,dayAt) {
  wbCurrentOpsNeed_(actual.length===expected.length,'WB_CURRENT_READBACK_WIDTH');
  expected.forEach(function(v,i){
    wbCurrentOpsNeed_(i===dayAt?wbCurrentOpsDay_(actual[i])===wbCurrentOpsDay_(v):wbCurrentOpsEqual_(actual[i],v),'WB_CURRENT_READBACK_CELL');
  });
}
function wbCurrentOpsClaim_(alias) {
  // Mirror the existing WB Inner and Ozon per-cabinet lease discipline.
  // This action exclusively owns 00_Оперативный_срез and 119_WB_Текущий_API.
  // Unrelated finance/FBS shared ScriptLock remains untouched.
  var props=PropertiesService.getScriptProperties(), key='WB_CURRENT_OPS_LEASE_'+alias,
      token=Utilities.getUuid(), claim=LockService.getUserLock();
  wbCurrentOpsNeed_(claim.tryLock(5000),'WB_CURRENT_BUSY');
  try {
    var now=Date.now(), prior=null;
    try{prior=JSON.parse(props.getProperty(key)||'null');}catch(ignored){}
    wbCurrentOpsNeed_(!prior||Number(prior.expiresAt)<=now,'WB_CURRENT_BUSY');
    props.setProperty(key,JSON.stringify({token:token,expiresAt:now+10*60*1000}));
    return {key:key,token:token};
  } finally {claim.releaseLock();}
}
function wbCurrentOpsRelease_(lease) {
  if(!lease)return;
  var release=LockService.getUserLock();
  if(!release.tryLock(5000))return; // Expiring lease still prevents duplicate writes.
  try {
    var props=PropertiesService.getScriptProperties(), prior=null;
    try{prior=JSON.parse(props.getProperty(lease.key)||'null');}catch(ignored){}
    if(prior&&prior.token===lease.token)props.deleteProperty(lease.key);
  } finally {release.releaseLock();}
}
function wbCurrentOpsViewGrowth_(current,need,cols,totalCells,rawGrowth) {
  var hardCap=10000000, reserve=100000;
  wbCurrentOpsNeed_(current>=1&&need>=1&&cols>=1&&totalCells>=0&&rawGrowth>=0,'WB_CURRENT_GRID_INPUT');
  if(need<=current&&rawGrowth===0)return current;
  var remaining=hardCap-reserve-totalCells-rawGrowth;
  wbCurrentOpsNeed_(remaining>=0,'WB_CURRENT_GRID_LIMIT');
  var max=current+Math.floor(remaining/cols);
  wbCurrentOpsNeed_(max>=need,'WB_CURRENT_VIEW_CAPACITY_LIMIT');
  return need<=current?current:Math.min(max,Math.max(need,current+500));
}

function wbCurrentOpsBatchPlan_(source,view,rawWrites,work) {
  // Exactly the same four write surfaces as the legacy publisher. No finance/formula cells.
  var requests=[], ranges=[], expected=[];
  function serial(day){
    wbCurrentOpsNeed_(/^\d{4}-\d{2}-\d{2}$/.test(day),'WB_CURRENT_BATCH_DATE');
    var n=Date.parse(day+'T00:00:00Z')/86400000+25569;
    wbCurrentOpsNeed_(isFinite(n)&&Math.floor(n)===n,'WB_CURRENT_BATCH_DATE');return n;
  }
  function cell(v){
    if(v===''||v==null)return {};
    if(typeof v==='number'){wbCurrentOpsNeed_(isFinite(v),'WB_CURRENT_BATCH_VALUE');return {userEnteredValue:{numberValue:v}};}
    if(typeof v==='boolean')return {userEnteredValue:{boolValue:v}};
    wbCurrentOpsNeed_(typeof v==='string','WB_CURRENT_BATCH_VALUE');
    return {userEnteredValue:{stringValue:v}};
  }
  function col(n){var a='';for(;n>0;n=Math.floor((n-1)/26))a=String.fromCharCode(65+(n-1)%26)+a;return a;}
  function add(sheet,writes,startCol,project,dateAt,textFrom,textTo){
    var groups=[],sorted=writes.slice().sort(function(a,b){return a.r-b.r;});
    sorted.forEach(function(w){
      var group=groups[groups.length-1];
      if(!group||group.start+group.rows.length!==w.r){group={start:w.r,rows:[]};groups.push(group);}
      var row=project(w).slice();
      if(dateAt>=0)row[dateAt]=serial(row[dateAt]);
      row=row.map(function(v){return v instanceof Date?v.toISOString():v==null?'':v;});
      group.rows.push(row);
    });
    groups.forEach(function(g){
      var start=g.start-1,end=start+g.rows.length,width=g.rows[0].length,sid=sheet.getSheetId();
      wbCurrentOpsNeed_(g.rows.every(function(r){return r.length===width;}),'WB_CURRENT_BATCH_WIDTH');
      requests.push({updateCells:{start:{sheetId:sid,rowIndex:start,columnIndex:startCol-1},
        rows:g.rows.map(function(r){return {values:r.map(cell)};}),fields:'userEnteredValue'}});
      function format(c1,c2,numberFormat){requests.push({repeatCell:{range:{sheetId:sid,startRowIndex:start,endRowIndex:end,startColumnIndex:c1,endColumnIndex:c2},
        cell:{userEnteredFormat:{numberFormat:numberFormat}},fields:'userEnteredFormat.numberFormat'}});}
      if(dateAt>=0)format(startCol-1+dateAt,startCol+dateAt,{type:'DATE',pattern:'dd.mm.yyyy'});
      if(textFrom!=null)format(textFrom,textTo,{type:'TEXT'});
      ranges.push("'"+sheet.getName()+"'!"+col(startCol)+g.start+":"+col(startCol+width-1)+end);
      expected.push({rows:g.rows,width:width});
    });
  }
  add(source,rawWrites,1,function(w){var row=w.row.slice();if(w.rawNames){row[3]=w.rawNames[0];row[4]=w.rawNames[1];}return row;},0,3,5);
  add(view,work.filter(function(w){return !!w.head;}),1,function(w){return w.head.concat(w.values);},0,null,null);
  add(view,work.filter(function(w){return !w.head;}),4,function(w){return w.values;},-1,null,null);
  add(view,work,19,function(w){return [w.status];},-1,null,null);
  wbCurrentOpsNeed_(requests.length>0&&ranges.length===expected.length,'WB_CURRENT_BATCH_EMPTY');
  return {requests:requests,ranges:ranges,expected:expected};
}
function wbCurrentOpsBatchReadback_(result,plan) {
  wbCurrentOpsNeed_(result&&Array.isArray(result.valueRanges)&&result.valueRanges.length===plan.expected.length,'WB_CURRENT_BATCH_READBACK_COUNT');
  plan.expected.forEach(function(g,i){
    var a=result.valueRanges[i], got=a.values||[];
    wbCurrentOpsNeed_(got.length<=g.rows.length,'WB_CURRENT_BATCH_READBACK_HEIGHT');
    g.rows.forEach(function(row,j){
      var back=got[j]||[];
      wbCurrentOpsNeed_(back.length<=g.width,'WB_CURRENT_BATCH_READBACK_WIDTH');
      row.forEach(function(v,k){
        var x=back[k]==null?'':back[k];
        wbCurrentOpsNeed_(typeof x===typeof v&&(typeof v==='number'?Math.abs(x-v)<1e-8:x===v),'WB_CURRENT_BATCH_READBACK_CELL');
      });
    });
  });
  return true;
}
function wbCurrentOpsFastWrite_(book,source,view,rawWrites,work) {
  var plan=wbCurrentOpsBatchPlan_(source,view,rawWrites,work), started=Date.now();
  // Atomic value + exact date/text formatting requests in one native request.
  // Never fall back/retry on an ambiguous batch response. Native readback is mandatory.
  Sheets.Spreadsheets.batchUpdate({requests:plan.requests},book.getId());
  var written=Date.now();
  var back=Sheets.Spreadsheets.Values.batchGet(book.getId(),{ranges:plan.ranges,valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'});
  wbCurrentOpsBatchReadback_(back,plan);
  return {batchWriteMs:written-started,batchReadbackMs:Date.now()-written};
}

function sellmonitorGithubPublishWbCurrentOps_(body,internalOptions) {
  var current=new Date(), today=Utilities.formatDate(current,'Europe/Moscow','yyyy-MM-dd');
  var state=wbCurrentOpsPayload_(body,current.getTime(),today);
  // Same exact Light destinations as sellmonitorGithubWriteWbTrafficLiteTables_.
  var stores=SMC_WB_INNER_SUMMARY_V1.stores,
      routes={ap:stores.sanych_wb.id,aa:stores.air_wb.id,yv:stores.hozyayushka_wb.id};
  var lease=null;
  try {
    if(!state.probe)lease=wbCurrentOpsClaim_(state.alias);
    var book=SpreadsheetApp.openById(routes[state.alias]);
    wbCurrentOpsNeed_(book.getId()===routes[state.alias],'WB_CURRENT_DESTINATION');
    if(internalOptions&&internalOptions.watchdog===true){
      wbCurrentOpsNeed_(!state.probe,'WB_WATCHDOG_MODE');
      var guardNow=Date.now();
      if(wbCurrentWatchdogBookFresh_(book,state.alias,state.day,guardNow))
        return {ok:true,action:'publish_wb_current_ops',alias:state.alias,day:state.day,skippedFresh:true,readback:false};
      state.coverage+=' · резервный облачный таймер';
    }
    var known=wbCurrentOpsKnown_(book.getSheetByName('01_Дни'),!!(internalOptions&&(internalOptions.fastBatch===true||internalOptions.fastBatchPlanProbe===true)));
    var others=Object.keys(routes).filter(function(k){return k!==state.alias;}).map(function(k){
      return wbCurrentOpsKnown_(SpreadsheetApp.openById(routes[k]).getSheetByName('01_Дни'));
    });
    wbCurrentOpsScope_(state,known,others);
    var view=book.getSheetByName('00_Оперативный_срез');
    wbCurrentOpsNeed_(view&&view.getLastRow()>=4,'WB_CURRENT_VIEW_MISSING');
    var plan=wbCurrentOpsViewPlan_(view.getRange(1,1,view.getLastRow(),19).getValues(),state,known,Math.max(view.getMaxRows(),view.getLastRow()+state.count+1));
    var source=book.getSheetByName('119_WB_Текущий_API');
    var rawHeaders=['Дата','Кабинет','nmId','Артикул WB','Название WB','Заказы ВБ, шт','Заказы ВБ, ₽','Переходы','Корзины',
      'Последнее наблюдение МСК','Проверка МСК','Каталог цен ожидает SKU','Воронка вернула SKU','Свежие показатели','Есть в РНП','Покрытие','Источник'];
    var rawIndex=Object.create(null), rawLast=1;
    if(source){
      wbCurrentOpsNeed_(source.getLastRow()>=1&&JSON.stringify(source.getRange(1,1,1,rawHeaders.length).getValues()[0])===JSON.stringify(rawHeaders),'WB_CURRENT_RAW_HEADER');
      rawLast=source.getLastRow();
      if(rawLast>1)source.getRange(2,1,rawLast-1,rawHeaders.length).getValues().forEach(function(r,i){
        if(wbCurrentOpsDay_(r[0])!==state.day)return;
        wbCurrentOpsNeed_(String(r[1])===state.alias,'WB_CURRENT_RAW_SCOPE');
        var k=wbCurrentOpsId_(r[2]);wbCurrentOpsNeed_(!rawIndex[k],'WB_CURRENT_RAW_DUP');
        var ts=r[10] instanceof Date?r[10].getTime():Date.parse(String(r[10]));
        wbCurrentOpsNeed_(isFinite(ts)&&ts<=Date.parse(state.stamp),'WB_CURRENT_RAW_NEWER');
        rawIndex[k]={r:i+2,row:r};
      });
    }
    var rawWrites=Object.keys(state.union).map(function(k){
      var prev=rawIndex[k], prior=prev?prev.row:[], names=state.metadata[k]||[prior[3]||'',prior[4]||''];
      // For missing current metrics keep the older observation explicitly dated; never invent zero.
      var fresh=!!state.rows[k], metrics=fresh?state.rows[k]:(prev?prior.slice(5,9):['','','','']);
      var observedAt=fresh?state.stamp:(prior[9]||'');
      return {r:prev?prev.r:++rawLast,rawNames:state.metadataOriginal[k]||null,row:[state.day,state.alias,Number(k),names[0],names[1]].concat(metrics,
        [observedAt,state.stamp,!!state.catalog[k],!!state.observed[k],fresh,!!known[k],state.coverage,'WB_ANALYTICS_PRODUCTS_PERIOD_V1'])};
    });
    var viewNeed=plan.work.reduce(function(n,w){return Math.max(n,w.r);},view.getLastRow()), viewRows=view.getMaxRows(),
        rawGrowth=source?Math.max(0,rawLast-source.getMaxRows())*source.getMaxColumns():Math.max(1000,rawLast)*26;
    if(viewNeed>viewRows||rawGrowth>0){
      var totalCells=book.getSheets().reduce(function(total,sh){return total+sh.getMaxRows()*sh.getMaxColumns();},0);
      viewRows=wbCurrentOpsViewGrowth_(viewRows,viewNeed,view.getMaxColumns(),totalCells,rawGrowth);
    }
    var batchTiming=null,batchPlanProof=null;
    if(internalOptions&&internalOptions.fastBatchPlanProbe===true){
      wbCurrentOpsNeed_(state.probe&&source,'WB_CURRENT_BATCH_PROBE_MODE');
      var preview=wbCurrentOpsBatchPlan_(source,view,rawWrites,plan.work);
      batchPlanProof={requestCount:preview.requests.length,readRanges:preview.ranges.length,
        valueCells:preview.expected.reduce(function(n,g){return n+g.rows.length*g.width;},0),
        gridGrowth:viewRows>view.getMaxRows()||rawLast>source.getMaxRows(),planningMs:Date.now()-current.getTime()};
    }
    function writeGroups(sheet,writes,col,project,dayAt) {
      var sorted=writes.slice().sort(function(a,b){return a.r-b.r;}), groups=[];
      sorted.forEach(function(w){
        var group=groups[groups.length-1];
        if(!group||group.start+group.rows.length!==w.r){group={start:w.r,rows:[]};groups.push(group);}
        group.rows.push(project(w));
      });
      groups.forEach(function(g){
        if(sheet===source&&col===1&&g.rows[0].length===17)sheet.getRange(g.start,4,g.rows.length,2).setNumberFormat('@');
        sheet.getRange(g.start,col,g.rows.length,g.rows[0].length).setValues(g.rows);
      });
      SpreadsheetApp.flush();
      groups.forEach(function(g){
        var back=sheet.getRange(g.start,col,g.rows.length,g.rows[0].length).getValues();
        g.rows.forEach(function(row,i){wbCurrentOpsReadback_(back[i],row,dayAt);});
      });
    }
    if(!state.probe){
      var beforeWrite=new Date();
      wbCurrentOpsNeed_(Utilities.formatDate(beforeWrite,'Europe/Moscow','yyyy-MM-dd')===state.day&&beforeWrite.getTime()-Date.parse(state.stamp)<=20*60*1000,'WB_CURRENT_STALE');
      var gridChanged=false;
      if(viewRows>view.getMaxRows()){view.insertRowsAfter(view.getMaxRows(),viewRows-view.getMaxRows());gridChanged=true;}
      if(!source){
        source=book.insertSheet('119_WB_Текущий_API');gridChanged=true;
        if(source.getMaxColumns()<rawHeaders.length)source.insertColumnsAfter(source.getMaxColumns(),rawHeaders.length-source.getMaxColumns());
        source.getRange(1,1,1,rawHeaders.length).setValues([rawHeaders]); source.hideSheet();
      }
      if(rawLast>source.getMaxRows()){source.insertRowsAfter(source.getMaxRows(),rawLast-source.getMaxRows());gridChanged=true;}
      // Explicit internal pilot only. Existing primary and watchdog behavior remains unchanged.
      if(internalOptions&&internalOptions.fastBatch===true){
        if(gridChanged)SpreadsheetApp.flush();
        batchTiming=wbCurrentOpsFastWrite_(book,source,view,rawWrites,plan.work);
      }else{
      writeGroups(source,rawWrites,1,function(w){return w.row;},0);
      writeGroups(view,plan.work.filter(function(w){return !!w.head;}),1,function(w){return w.head.concat(w.values);},0);
      writeGroups(view,plan.work.filter(function(w){return !w.head;}),4,function(w){return w.values;},-1);
      writeGroups(view,plan.work,19,function(w){return [w.status];},-1);
      }
    }
    return {ok:true,action:'publish_wb_current_ops',alias:state.alias,day:state.day,observed_at:state.stamp,probe:state.probe,
      source_rows:state.count,requested:state.requested,matched:plan.matched,raw_rows:rawWrites.length,full:state.full,readback:!state.probe,batchTiming:batchTiming,batchPlanProof:batchPlanProof};
  } finally {try{wbCurrentOpsRelease_(lease);}catch(ignored){}}
}
// WB_CURRENT_OPS_V1_END

// WB_CURRENT_ROSTER_READ_PROBE_V1_BEGIN — read-only comparison; no source API, write or timer.
function wbCurrentOpsKnownAdvanced_(id,rawText) {
  var res=Sheets.Spreadsheets.Values.get(id,"'01_Дни'!F3:I",{valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER',majorDimension:'ROWS'});
  wbCurrentOpsNeed_(res&&typeof res.range==='string'&&/^(?:'01_Дни'|01_Дни)!F3:I\d*$/.test(res.range)&&
    Array.isArray(res.values)&&res.values.length>0&&res.values.length<=30000,'WB_CURRENT_ROSTER_ADVANCED_RANGE');
  wbCurrentOpsNeed_(res.values.every(function(r){return Array.isArray(r)&&r.length<=4;}),'WB_CURRENT_ROSTER_ADVANCED_WIDTH');
  return {known:wbCurrentOpsKnownValues_(res.values,rawText),rows:res.values.length,cells:res.values.reduce(function(n,r){return n+r.length;},0)};
}
function wbCurrentRosterCompare_(body) {
  wbCurrentOpsNeed_(body&&body.action==='wb_current_roster_read_probe'&&body.mode==='PROBE'&&
    Object.keys(body).every(function(k){return ['action','mode','token','key'].indexOf(k)>=0;}),'WB_CURRENT_ROSTER_PROBE_MODE');
  var stores=SMC_WB_INNER_SUMMARY_V1.stores,routes={ap:stores.sanych_wb.id,aa:stores.air_wb.id,yv:stores.hozyayushka_wb.id};
  var results=[];
  Object.keys(routes).forEach(function(alias){
    var id=routes[alias],started=Date.now(),native=wbCurrentOpsKnown_(SpreadsheetApp.openById(id).getSheetByName('01_Дни'),true),nativeMs=Date.now()-started;
    started=Date.now();var advanced=wbCurrentOpsKnownAdvanced_(id,true),advancedMs=Date.now()-started;
    var keys=Object.keys(native).sort(),keys2=Object.keys(advanced.known).sort();
    wbCurrentOpsNeed_(JSON.stringify(keys)===JSON.stringify(keys2)&&keys.every(function(k){return native[k]===advanced.known[k];}),'WB_CURRENT_ROSTER_COMPARE_MISMATCH');
    results.push({alias:alias,rows:advanced.rows,value_cells:advanced.cells,sku_count:keys.length,native_ms:nativeMs,advanced_ms:advancedMs,exact:true});
  });
  return {ok:true,action:'wb_current_roster_read_probe',probe:true,native_write:false,source_api:false,results:results};
}
// WB_CURRENT_ROSTER_READ_PROBE_V1_END

// WB_CURRENT_WATCHDOG_V1_BEGIN — independent stale-only cloud fallback.
const WB_CURRENT_WATCHDOG_V1=Object.freeze({
  ap:{store:'sanych_wb',handler:'wbCurrentWatchdogAp_'},
  aa:{store:'air_wb',handler:'wbCurrentWatchdogAa_'},
  yv:{store:'hozyayushka_wb',handler:'wbCurrentWatchdogYv_'}
});
function wbCurrentWatchdogRoute_(alias) {
  wbCurrentOpsNeed_(Object.prototype.hasOwnProperty.call(WB_CURRENT_WATCHDOG_V1,alias),'WB_WATCHDOG_ALIAS');
  var cfg=WB_CURRENT_WATCHDOG_V1[alias], light=SMC_WB_INNER_SUMMARY_V1.stores[cfg.store], legacy=SMC_INNER_FINANCE_STORES[cfg.store];
  wbCurrentOpsNeed_(light&&light.id&&legacy&&legacy.spreadsheetId&&legacy.shopKey===alias&&legacy.storeId===cfg.store,'WB_WATCHDOG_ROUTE');
  return {book:light.id,source:legacy.spreadsheetId,handler:cfg.handler};
}
function wbCurrentWatchdogToken_(alias) {
  var r=wbCurrentWatchdogRoute_(alias), specs=sellmonitorGithubWbSeedSpecs_({}).filter(function(s){return s.sheetId===r.source;});
  wbCurrentOpsNeed_(specs.length===1&&specs[0].key,'WB_WATCHDOG_TOKEN_SCOPE');
  var key='SMC__'+r.source+'__'+specs[0].key;
  // Read only the already-seeded account-specific property. No migration or cross-account fallback.
  var token=PropertiesService.getUserProperties().getProperty(key)||PropertiesService.getScriptProperties().getProperty(key);
  wbCurrentOpsNeed_(typeof token==='string'&&token.length>=20,'WB_WATCHDOG_TOKEN_MISSING');
  return token;
}
function wbCurrentWatchdogDay_(now) {
  return Utilities.formatDate(new Date(now),'Europe/Moscow','yyyy-MM-dd');
}
function wbCurrentWatchdogStamp_(now) {
  return Utilities.formatDate(new Date(now),'Europe/Moscow',"yyyy-MM-dd'T'HH:mm:ss")+'+03:00';
}
function wbCurrentWatchdogFresh_(raw,view,alias,day,now) {
  var header=['Дата','Кабинет','nmId','Артикул WB','Название WB','Заказы ВБ, шт','Заказы ВБ, ₽','Переходы','Корзины',
    'Последнее наблюдение МСК','Проверка МСК','Каталог цен ожидает SKU','Воронка вернула SKU','Свежие показатели','Есть в РНП','Покрытие','Источник'];
  wbCurrentOpsNeed_(raw.length>=1&&JSON.stringify(raw[0])===JSON.stringify(header),'WB_WATCHDOG_RAW_HEADER');
  wbCurrentOpsNeed_(view.length>=4&&view[3][0]==='Дата'&&view[3][1]==='nmId'&&view[3][18]==='Статус / источник','WB_WATCHDOG_VIEW_HEADER');
  var stamps=[], seen=Object.create(null), store=[];
  raw.slice(1).forEach(function(r){
    if(wbCurrentOpsDay_(r[0])!==day)return;
    wbCurrentOpsNeed_(String(r[1])===alias,'WB_WATCHDOG_RAW_SCOPE');
    var k=wbCurrentOpsId_(r[2]);wbCurrentOpsNeed_(!seen[k],'WB_WATCHDOG_RAW_DUP');seen[k]=true;
    var ts=r[10] instanceof Date?r[10].getTime():Date.parse(String(r[10]));
    wbCurrentOpsNeed_(isFinite(ts)&&ts<=now,'WB_WATCHDOG_RAW_TIMESTAMP');
    stamps.push(ts);
  });
  view.slice(4).forEach(function(r){
    if(wbCurrentOpsDay_(r[0])===day&&(r[1]===''||r[1]==null)){
      wbCurrentOpsNeed_(String(r[2]).trim()==='Весь магазин','WB_WATCHDOG_STORE_ROW');store.push(String(r[18]||''));
    }
  });
  wbCurrentOpsNeed_(store.length<=1,'WB_WATCHDOG_DUP_STORE');
  if(!stamps.length||!store.length)return false;
  var last=Math.max.apply(null,stamps);
  // A raw-only/partially committed check never masks an older visible store total.
  if(stamps.some(function(t){return t!==last;}))return false;
  var parts=store[0].split(' | WB_CUR:');
  if(parts.length<2)return false;
  var vts=Date.parse(parts[parts.length-1].split(';')[0]);
  wbCurrentOpsNeed_(isFinite(vts)&&vts<=now,'WB_WATCHDOG_VIEW_TIMESTAMP');
  return vts===last&&now-last<=45*60*1000;
}
function wbCurrentWatchdogBookFresh_(book,alias,day,now) {
  var r=wbCurrentWatchdogRoute_(alias);
  wbCurrentOpsNeed_(book.getId()===r.book,'WB_WATCHDOG_DESTINATION');
  var raw=book.getSheetByName('119_WB_Текущий_API'), view=book.getSheetByName('00_Оперативный_срез');
  wbCurrentOpsNeed_(raw&&view&&raw.getLastRow()>=1&&view.getLastRow()>=4,'WB_WATCHDOG_SOURCE_MISSING');
  return wbCurrentWatchdogFresh_(raw.getRange(1,1,raw.getLastRow(),17).getValues(),
    view.getRange(1,1,view.getLastRow(),19).getValues(),alias,day,now);
}
function wbCurrentWatchdogRead_(token,method,url,body,started) {
  var opts={method:method,headers:{Authorization:token,Accept:'application/json'},muteHttpExceptions:true,followRedirects:false};
  if(body!=null){opts.contentType='application/json';opts.payload=JSON.stringify(body);}
  for(var i=0;i<3;i++){
    wbCurrentOpsNeed_(Date.now()-started<120000,'WB_WATCHDOG_SOURCE_TIMEOUT');
    var response=null;
    try{response=UrlFetchApp.fetch(url,opts);}catch(ignored){
      if(i===2)throw new Error('WB_WATCHDOG_NETWORK');
      Utilities.sleep(4000*(i+1));continue;
    }
    var status=response.getResponseCode();
    if(status>=200&&status<300){
      try{return JSON.parse(response.getContentText());}catch(ignored){throw new Error('WB_WATCHDOG_JSON');}
    }
    if(i<2&&[429,500,502,503,504].indexOf(status)>=0){
      var headers=response.getAllHeaders()||{}, retry=null;
      Object.keys(headers).forEach(function(k){if(k.toLowerCase()==='retry-after'||k.toLowerCase()==='x-ratelimit-retry')retry=Number(headers[k]);});
      var wait=isFinite(retry)&&retry!==null?retry:4*(i+1);
      if(wait<=30){Utilities.sleep(1000*Math.max(1,wait));continue;}
    }
    if([400,401,403,429,500,502,503,504].indexOf(status)>=0)throw new Error('WB_WATCHDOG_HTTP_'+status);
    throw new Error('WB_WATCHDOG_HTTP_OTHER');
  }
  throw new Error('WB_WATCHDOG_NETWORK');
}
function wbCurrentWatchdogNumber_(v,integer) {
  if(v==null||v==='')return null;
  wbCurrentOpsNeed_(typeof v==='number'||typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v),'WB_WATCHDOG_NUMERIC');
  var n=Number(v);
  wbCurrentOpsNeed_(isFinite(n)&&n>=0&&(!integer||Math.floor(n)===n),'WB_WATCHDOG_NUMERIC');
  return n;
}
function wbCurrentWatchdogText_(v) {
  if(v==null)return '';
  wbCurrentOpsNeed_(typeof v==='string'&&v.length<=500,'WB_WATCHDOG_TEXT');
  return v;
}
function wbCurrentWatchdogExtract_(response,day,seen,rows,metadata) {
  wbCurrentOpsNeed_(response&&response.data&&response.data.currency==='RUB'&&Array.isArray(response.data.products),'WB_WATCHDOG_PERIOD_RESPONSE');
  response.data.products.forEach(function(item){
    wbCurrentOpsNeed_(item&&item.product&&item.statistic&&item.statistic.selected,'WB_WATCHDOG_PERIOD_SHAPE');
    var p=item.product,k=wbCurrentOpsId_(p.nmId),stat=item.statistic.selected,period=stat.period||{};
    wbCurrentOpsNeed_(!seen[k]&&period.start===day&&period.end===day,'WB_WATCHDOG_PERIOD_SCOPE');
    seen[k]=true;metadata.push([Number(k),wbCurrentWatchdogText_(p.vendorCode),wbCurrentWatchdogText_(p.title)]);
    var vals=['orderCount','orderSum','openCount','cartCount'].map(function(f,i){return wbCurrentWatchdogNumber_(stat[f],i!==1);});
    if(vals.every(function(v){return v!==null;}))rows.push([Number(k)].concat(vals));
  });
  return response.data.products.length;
}
function wbCurrentWatchdogCollect_(alias) {
  var started=Date.now(), day=wbCurrentWatchdogDay_(started), token=wbCurrentWatchdogToken_(alias),
      catalog=Object.create(null), seen=Object.create(null), rows=[], metadata=[], n=0,limit=1000;
  for(var offset=0;offset<=5000;offset+=limit){
    var price=wbCurrentWatchdogRead_(token,'get','https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter?limit='+limit+'&offset='+offset,null,started);
    wbCurrentOpsNeed_(price&&price.data&&Array.isArray(price.data.listGoods),'WB_WATCHDOG_PRICE_RESPONSE');
    var goods=price.data.listGoods;wbCurrentOpsNeed_(goods.length<=limit,'WB_WATCHDOG_PAGINATION');
    goods.forEach(function(item){var k=wbCurrentOpsId_(item.nmID||item.nmId||item.nm);wbCurrentOpsNeed_(!catalog[k],'WB_WATCHDOG_PRICE_DUP');catalog[k]=true;});
    wbCurrentOpsNeed_(Object.keys(catalog).length<=5000,'WB_WATCHDOG_PAGINATION');
    if(goods.length<limit)break;
    wbCurrentOpsNeed_(offset<5000,'WB_WATCHDOG_PAGINATION');
  }
  for(var offset=0;offset<=5000;offset+=limit){
    if(offset)Utilities.sleep(20000);
    var raw=wbCurrentWatchdogRead_(token,'post','https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products',
      {selectedPeriod:{start:day,end:day},nmIds:[],brandNames:[],subjectIds:[],tagIds:[],skipDeletedNm:true,limit:limit,offset:offset},started);
    n=wbCurrentWatchdogExtract_(raw,day,seen,rows,metadata);wbCurrentOpsNeed_(n<=limit,'WB_WATCHDOG_PAGINATION');
    wbCurrentOpsNeed_(Object.keys(seen).length<=5000,'WB_WATCHDOG_PAGINATION');
    if(n<limit)break;
    wbCurrentOpsNeed_(offset<5000,'WB_WATCHDOG_PAGINATION');
  }
  var finish=Date.now();
  wbCurrentOpsNeed_(wbCurrentWatchdogDay_(finish)===day&&finish-started<15*60*1000&&rows.length>0,'WB_WATCHDOG_SOURCE_UNVERIFIED');
  return {alias:alias,source:'WB_ANALYTICS_PRODUCTS_PERIOD_V1',day:day,observed_at:wbCurrentWatchdogStamp_(finish),probe:true,
    catalog:Object.keys(catalog).map(Number),observed_catalog:Object.keys(seen).map(Number),rows:rows,metadata:metadata};
}
function wbCurrentWatchdogNativeProbe_(alias) {
  var payload=wbCurrentWatchdogCollect_(alias), result=sellmonitorGithubPublishWbCurrentOps_(payload);
  wbCurrentOpsNeed_(result.ok===true&&result.alias===alias&&result.probe===true&&result.readback===false&&result.matched>0,'WB_WATCHDOG_PROBE_FAILED');
  return result;
}
function wbCurrentWatchdogAdmin_(body,mode) {
  var alias=String(body.alias||''),r=wbCurrentWatchdogRoute_(alias),props=PropertiesService.getScriptProperties(),
      enabledKey='WB_CURRENT_WATCHDOG_ENABLED_'+alias,lastKey='WB_CURRENT_WATCHDOG_LAST_'+alias;
  wbCurrentOpsNeed_(body.mode===mode,'WB_WATCHDOG_MODE');
  if(mode==='PROBE'){
    var result=wbCurrentWatchdogNativeProbe_(alias);
    // Strictly read-only, including no proof/property writes.
    return {ok:true,action:'wb_current_watchdog_probe',alias:alias,source_rows:result.source_rows,requested:result.requested,matched:result.matched,probe:true};
  }
  if(mode==='BATCH_PLAN_PROBE'){
    var started=Date.now(),payload=wbCurrentWatchdogCollect_(alias),sourceMs=Date.now()-started;
    var proof=sellmonitorGithubPublishWbCurrentOps_(payload,{fastBatchPlanProbe:true});
    wbCurrentOpsNeed_(proof.ok===true&&proof.alias===alias&&proof.probe===true&&proof.readback===false&&proof.batchPlanProof&&proof.matched>0,'WB_CURRENT_BATCH_PROBE_FAILED');
    return {ok:true,action:'wb_current_watchdog_batch_plan_probe',alias:alias,probe:true,native_write:false,
      source_rows:proof.source_rows,requested:proof.requested,matched:proof.matched,sourceMs:sourceMs,plan:proof.batchPlanProof};
  }
  function owned(){return ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()===r.handler;});}
  if(mode==='INSTALL'){
    wbCurrentOpsNeed_(body.confirm==='WB_CURRENT_WATCHDOG_V1','WB_WATCHDOG_INSTALL_CONFIRM');
    // Re-probe natively in this invocation; never trust a caller-supplied proof.
    wbCurrentWatchdogNativeProbe_(alias);
    var lock=LockService.getUserLock();wbCurrentOpsNeed_(lock.tryLock(5000),'WB_WATCHDOG_INSTALL_BUSY');
    try{
      var mine=owned();wbCurrentOpsNeed_(mine.length<=1,'WB_WATCHDOG_DUP_TRIGGER');
      if(!mine.length)ScriptApp.newTrigger(r.handler).timeBased().everyMinutes(15).create();
      wbCurrentOpsNeed_(owned().length===1,'WB_WATCHDOG_INSTALL_FAILED');
      props.setProperty(enabledKey,'1');
      return {ok:true,action:'wb_current_watchdog_install',alias:alias,trigger_count:1,interval_minutes:15,stale_minutes:45};
    }finally{lock.releaseLock();}
  }
  wbCurrentOpsNeed_(mode==='STATUS','WB_WATCHDOG_MODE');
  var last=null;try{last=JSON.parse(props.getProperty(lastKey)||'null');}catch(ignored){}
  return {ok:true,action:'wb_current_watchdog_status',alias:alias,trigger_count:owned().length,enabled:props.getProperty(enabledKey)==='1',
    last:last&&{checkedAt:last.checkedAt,status:last.status,source_rows:last.source_rows,requested:last.requested,matched:last.matched}};
}
function wbCurrentWatchdogTick_(alias) {
  var r=wbCurrentWatchdogRoute_(alias),props=PropertiesService.getScriptProperties(),lastKey='WB_CURRENT_WATCHDOG_LAST_'+alias,now=Date.now(), persist=true, result={checkedAt:new Date(now).toISOString(),status:'DISABLED'};
  try{
    if(props.getProperty('WB_CURRENT_WATCHDOG_ENABLED_'+alias)!=='1')return;
    if(wbCurrentWatchdogBookFresh_(SpreadsheetApp.openById(r.book),alias,wbCurrentWatchdogDay_(now),now)){result.status='SKIPPED_FRESH';return;}
    var previous=null;try{previous=JSON.parse(props.getProperty(lastKey)||'null');}catch(ignored){}
    if(previous&&['WB_WATCHDOG_HTTP_401','WB_WATCHDOG_HTTP_403','WB_WATCHDOG_TOKEN_MISSING'].indexOf(previous.status)>=0&&now-Date.parse(previous.checkedAt)<2*60*60*1000){persist=false;result.status='SKIPPED_AUTH_BACKOFF';return;}
    var payload=wbCurrentWatchdogCollect_(alias);payload.probe=false;
    // The existing publisher reacquires the per-account lease and checks freshness again before any write.
    var applied=sellmonitorGithubPublishWbCurrentOps_(payload,{watchdog:true});
    wbCurrentOpsNeed_(applied&&applied.ok===true&&(applied.skippedFresh===true||applied.readback===true),'WB_WATCHDOG_READBACK');
    result.status=applied.skippedFresh===true?'SKIPPED_FRESH_UNDER_LEASE':'READBACK_PASS';
    result.source_rows=applied.source_rows;result.requested=applied.requested;result.matched=applied.matched;
  }catch(e){
    var safe=String(e&&e.message||'');
    result.status=/^(?:WB_CURRENT_|WB_WATCHDOG_)[A-Z0-9_]{1,60}$/.test(safe)?safe:'WB_WATCHDOG_INTERNAL';
  }finally{
    // Private status metadata only; never log raw source rows or credentials.
    if(persist&&result.status!=='DISABLED')props.setProperty(lastKey,JSON.stringify(result));
    console.log(JSON.stringify({alias:alias,status:result.status,checkedAt:result.checkedAt}));
  }
}
function wbCurrentWatchdogAp_(){wbCurrentWatchdogTick_('ap');}
function wbCurrentWatchdogAa_(){wbCurrentWatchdogTick_('aa');}
function wbCurrentWatchdogYv_(){wbCurrentWatchdogTick_('yv');}
// WB_CURRENT_WATCHDOG_V1_END



// WB_MATURE_COHORT_PRIVATE_PROBE_V1_BEGIN — original-order-date period source, read-only.
function wbMatureCohortPrivateNeed_(ok,code){if(!ok)throw new Error('WB_MATURE_COHORT_'+code);}
function wbMatureCohortPrivateHeaders_(){
  return ['account','start','end','nmId','orders','buyouts','cancels','unresolved','buyouts_per_order','buyouts_per_completed',
    'forecast_eligible','row_status','coverage','observed_at','source'];
}
function wbMatureCohortPrivatePlan_(body,now,known,others,existing) {
  var need=wbMatureCohortPrivateNeed_,alias=String(body.alias||''),source='WB_ANALYTICS_ORDER_DATE_COHORT_PERIOD_V1',
      start='2026-11-24',end='2026-12-11',header=wbMatureCohortPrivateHeaders_();
  need(['aa','yv'].indexOf(alias)>=0&&body.mode==='PROBE'&&body.source===source&&body.start===start&&body.end===end,'SCOPE');
  var stamp=String(body.observed_at||''),ts=Date.parse(stamp);
  need(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(stamp)&&isFinite(ts)&&ts<=now&&now-ts<=20*60000&&ts-Date.parse(end+'T23:59:59+03:00')>=12*86400000,'FRESHNESS');
  function id(v){need(typeof v==='number'&&Number.isSafeInteger(v)&&v>0,'ID');return String(v);}
  function ids(a){need(Array.isArray(a)&&a.length<=1000,'CATALOG');var map=Object.create(null);a.forEach(function(v){var k=id(v);need(!map[k],'DUP_CATALOG');map[k]=true;});return map;}
  var catalog=ids(body.catalog),observed=ids(body.observed_catalog),cat=Object.keys(catalog),obs=Object.keys(observed),
      own=Object.keys(known),matched=cat.filter(function(k){return !!known[k];}),rows=Object.create(null);
  need(cat.length>0&&own.length>0&&matched.length>=0.65*own.length&&matched.length>=0.65*cat.length,'ACCOUNT_SCOPE');
  others.forEach(function(other){need(!cat.some(function(k){return !!other[k];}),'FOREIGN_CATALOG');});
  need(obs.every(function(k){return !!catalog[k];}),'FOREIGN_OBSERVED');
  need(Array.isArray(body.rows)&&body.rows.length>0&&body.rows.length<=1000,'ROWS');
  body.rows.forEach(function(r){
    need(Array.isArray(r)&&r.length===5,'ROW');var k=id(r[0]);
    need(observed[k]&&!rows[k],'FOREIGN_OR_DUP');
    need(r.slice(1).every(function(v){return typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;}),'NUMERIC');
    need(r[1]-r[2]-r[3]===r[4],'BALANCE');rows[k]=r.slice(1);
  });
  var count=Object.keys(rows).length,coverage=(count===cat.length?'COMPLETE':'PARTIAL')+':'+count+'/'+cat.length,
      eligible=0,forecastMissing=0,expected=Object.create(null),plan=cat.map(function(k){
    var v=rows[k],status=v?'OBSERVED':observed[k]?'MISSING_FIELDS':'NO_API_ROW';
    var ok=!!v&&v[0]>=20&&v[3]===0;
    if(ok)eligible++;else forecastMissing++;
    var row=[alias,start,end,Number(k)].concat(v||['','','',''],[
      v&&v[0]>0?v[1]/v[0]:'',v&&v[1]+v[2]>0?v[1]/(v[1]+v[2]):'',ok,status,coverage,stamp,source]);
    expected[k]=row;return row;
  });
  var snapshotSeen=Object.create(null),latest=Object.create(null),exact=Object.create(null),historyRows=0;
  if(existing!==null){
    need(existing.length>=1&&JSON.stringify(existing[0])===JSON.stringify(header),'NATIVE_HEADER');
    existing.slice(1).forEach(function(r){
      need(r.length===header.length&&String(r[0])===alias&&r[14]===source,'NATIVE_SCOPE');
      var k=id(r[3]),f=String(r[1]),t=String(r[2]),when=String(r[13]),stampMs=Date.parse(when);
      need(/^\d{4}-\d\d-\d\d$/.test(f)&&/^\d{4}-\d\d-\d\d$/.test(t)&&f<=t&&isFinite(stampMs)&&stampMs<=now,'NATIVE_KEY');
      var base=[alias,f,t,k].join('|'),key=base+'|'+stampMs;need(!snapshotSeen[key],'NATIVE_DUP_SNAPSHOT');snapshotSeen[key]=true;
      if(!latest[base]||latest[base]<stampMs)latest[base]=stampMs;
      if(f===start&&t===end&&catalog[k]){
        need(stampMs<=ts,'NATIVE_NEWER');
        if(stampMs===ts)exact[k]=r;
      }
      historyRows++;
    });
  }
  var exactMatches=0,exactMismatch=0;
  function equal(a,b){if(typeof a==='number'&&typeof b==='number')return Math.abs(a-b)<1e-10;return a===b;}
  Object.keys(exact).forEach(function(k){if(expected[k].every(function(v,i){return equal(exact[k][i],v);}))exactMatches++;else exactMismatch++;});
  need(exactMismatch===0,'NATIVE_SAME_SNAPSHOT_MISMATCH');
  return {ok:true,action:'wb_mature_cohort_private_probe',alias:alias,probe:true,native_write:false,source_complete:count===cat.length,
    catalog_count:cat.length,matched_catalog:matched.length,observed_skus:obs.length,valid_skus:count,missing_skus:cat.length-obs.length,
    missing_fields_skus:obs.length-count,forecast_eligible_skus:eligible,forecast_fallback_skus:forecastMissing,
    planned_rows:plan.length,native_present:existing!==null,native_history_rows:historyRows,native_exact_matches:exactMatches,
    native_exact_missing:plan.length-exactMatches,native_readback_complete:exactMatches===plan.length};
}
function sellmonitorGithubWbMatureCohortPrivateProbe_(body){
  var alias=String(body.alias||''),need=wbMatureCohortPrivateNeed_;need(['aa','yv'].indexOf(alias)>=0,'ALIAS');
  var stores=SMC_WB_INNER_SUMMARY_V1.stores,routes={ap:stores.sanych_wb.id,aa:stores.air_wb.id,yv:stores.hozyayushka_wb.id},
      book=SpreadsheetApp.openById(routes[alias]),known=wbCurrentOpsKnown_(book.getSheetByName('01_Дни')),
      others=Object.keys(routes).filter(function(k){return k!==alias;}).map(function(k){
        return wbCurrentOpsKnown_(SpreadsheetApp.openById(routes[k]).getSheetByName('01_Дни'));
      });
  need(book.getId()===routes[alias],'DESTINATION');
  var sh=book.getSheetByName('122_Выкуп_зрелый_период'),existing=null,headers=wbMatureCohortPrivateHeaders_();
  if(sh){
    need(sh.getLastRow()>=1,'NATIVE_HEADER');
    existing=sh.getRange(1,1,sh.getLastRow(),headers.length).getValues();
  }
  // No creation, no update, no property or trigger mutation. Candidate plan remains in memory.
  return wbMatureCohortPrivatePlan_(body,Date.now(),known,others,existing);
}
// WB_MATURE_COHORT_PRIVATE_PROBE_V1_END

// WB_CONTENT_ROSTER_V1_BEGIN — read-only WB regular Content list, private exact reconciliation.
function wbContentRosterPayload_(body,now,today) {
  var alias=String(body.alias||''),day=String(body.day||''),stamp=String(body.observed_at||'');
  wbCurrentOpsNeed_(['aa','yv'].indexOf(alias)>=0&&body.source==='WB_CONTENT_NONTRASH_LIST_V1'&&body.complete===true,'WB_CONTENT_SCOPE');
  var time=Date.parse(stamp);
  wbCurrentOpsNeed_(day===today&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+03:00$/.test(stamp)&&stamp.slice(0,10)===day&&
    isFinite(time)&&time<=now&&now-time<=20*60*1000,'WB_CONTENT_FRESHNESS');
  wbCurrentOpsNeed_(body.probe===true||body.probe===false,'WB_CONTENT_MODE');
  var rows=Object.create(null), ids=Object.create(null);
  wbCurrentOpsNeed_(Array.isArray(body.rows)&&body.rows.length>0&&body.rows.length<=5000,'WB_CONTENT_ROWS');
  body.rows.forEach(function(r){
    wbCurrentOpsNeed_(Array.isArray(r)&&r.length===4,'WB_CONTENT_ROW');
    var k=wbCurrentOpsId_(r[0]);wbCurrentOpsNeed_(!rows[k],'WB_CONTENT_DUP');
    var fields=r.slice(1).map(function(v){
      wbCurrentOpsNeed_(typeof v==='string'&&v.length<=500,'WB_CONTENT_METADATA');
      return /^[\s]*[=+@-]/.test(v)?"'"+v:v;
    });
    rows[k]=fields;ids[k]=true;
  });
  return {alias:alias,day:day,stamp:stamp,probe:body.probe,rows:rows,ids:ids};
}
function wbContentRosterCompare_(state,raw,known) {
  var expected=Object.create(null), funnel=Object.create(null), rawById=Object.create(null);
  raw.forEach(function(row){
    if(wbCurrentOpsDay_(row[0])!==state.day)return;
    wbCurrentOpsNeed_(String(row[1])===state.alias,'WB_CONTENT_RAW_SCOPE');
    var k=wbCurrentOpsId_(row[2]);wbCurrentOpsNeed_(!rawById[k],'WB_CONTENT_RAW_DUP');
    rawById[k]=row;
    if(row[11]===true)expected[k]=true;
    if(row[13]===true)funnel[k]=true;
  });
  var exp=Object.keys(expected), actual=Object.keys(state.ids);
  wbCurrentOpsNeed_(exp.length>0,'WB_CONTENT_EXPECTED_MISSING');
  var same=actual.filter(function(k){return !!expected[k];});
  // Already verified raw price catalog is the account-specific cross-check.
  wbCurrentOpsNeed_(same.length>=0.90*exp.length&&same.length>=0.90*actual.length,'WB_CONTENT_ACCOUNT_MISMATCH');
  wbCurrentOpsScope_({observed:state.ids},known,[]);
  var union=Object.assign({},expected,state.ids), nontrashNotRoster=actual.filter(function(k){return !known[k];});
  var records=Object.keys(union).map(function(k){
    var card=state.rows[k], prior=rawById[k]||[], official=!!card;
    function safePrior(v){v=String(v||'');return /^[\s]*[=+@-]/.test(v)?"'"+v:v;}
    return [state.day,state.alias,Number(k),official?card[0]:safePrior(prior[3]),official?card[1]:safePrior(prior[4]),
      official?card[2]:'',state.stamp,official,!!expected[k],!!known[k],!!funnel[k],prior[10]||'',
      official?'В основном списке WB, не корзина':'В каталоге цен, но отсутствует в полном списке Content',
      'WB_CONTENT_NONTRASH_LIST_V1'];
  });
  return {records:records,nontrash:actual.length,price_expected:exp.length,expected_matches:same.length,
    price_only:exp.length-same.length,content_only:actual.length-same.length,nontrash_not_in_rnp:nontrashNotRoster.length};
}
function wbContentRosterWriteGroup_(target,g,width) {
  // Vendor codes and source timestamps can look like dates. Set literal text first.
  target.getRange(g.start,4,g.values.length,4).setNumberFormat('@');
  target.getRange(g.start,12,g.values.length,3).setNumberFormat('@');
  target.getRange(g.start,1,g.values.length,width).setValues(g.values);
}
function sellmonitorGithubPublishWbContentRoster_(body) {
  var now=new Date(),state=wbContentRosterPayload_(body,now.getTime(),Utilities.formatDate(now,'Europe/Moscow','yyyy-MM-dd'));
  var routes={aa:'1-j79hqo5cKfz72SVqWzgFTV4eJeaNH2W5RsPr1P4rNg',yv:'1H_UpoQa0ZsY3hnnS6R4cM2xXiqezFRYa0ZDLhVYfZbQ'},
      lease=null, name='123_WB_Карточки_Контент',
      header=['Дата','Кабинет','nmId','Артикул WB','Название WB','Обновлено WB','Проверка Content МСК','В основном списке WB',
        'В каталоге цен','Есть в РНП','Есть свежая воронка','Проверка воронки МСК','Статус','Источник'];
  try {
    if(!state.probe)lease=wbCurrentOpsClaim_(state.alias);
    var book=SpreadsheetApp.openById(routes[state.alias]);
    wbCurrentOpsNeed_(book.getId()===routes[state.alias],'WB_CONTENT_DESTINATION');
    var known=wbCurrentOpsKnown_(book.getSheetByName('01_Дни')),raw=book.getSheetByName('119_WB_Текущий_API');
    wbCurrentOpsNeed_(raw&&raw.getLastRow()>1,'WB_CONTENT_RAW_MISSING');
    var head=raw.getRange(1,1,1,17).getValues()[0];
    wbCurrentOpsNeed_(head[0]==='Дата'&&head[1]==='Кабинет'&&head[2]==='nmId'&&head[10]==='Проверка МСК'&&
      head[11]==='Каталог цен ожидает SKU'&&head[13]==='Свежие показатели','WB_CONTENT_RAW_HEADER');
    var result=wbContentRosterCompare_(state,raw.getRange(2,1,raw.getLastRow()-1,17).getValues(),known);
    var target=book.getSheetByName(name), index=Object.create(null), last=1;
    if(target){
      wbCurrentOpsNeed_(target.getLastRow()>=1&&JSON.stringify(target.getRange(1,1,1,header.length).getValues()[0])===JSON.stringify(header),'WB_CONTENT_TARGET_HEADER');
      last=target.getLastRow();
      if(last>1)target.getRange(2,1,last-1,header.length).getValues().forEach(function(r,i){
        if(wbCurrentOpsDay_(r[0])!==state.day)return;
        wbCurrentOpsNeed_(String(r[1])===state.alias,'WB_CONTENT_TARGET_SCOPE');
        var k=wbCurrentOpsId_(r[2]),prev=r[6] instanceof Date?r[6].getTime():Date.parse(String(r[6]));
        wbCurrentOpsNeed_(!index[k]&&isFinite(prev)&&prev<=Date.parse(state.stamp),'WB_CONTENT_DUP_OR_NEWER');
        index[k]=i+2;
      });
    }
    var writes=result.records.map(function(row){var k=String(row[2]);return {r:index[k]||++last,row:row};});
    var growth=target?Math.max(0,last-target.getMaxRows())*target.getMaxColumns():Math.max(1000,last)*26;
    if(growth){
      var cells=book.getSheets().reduce(function(total,sh){return total+sh.getMaxRows()*sh.getMaxColumns();},0);
      wbCurrentOpsNeed_(cells+growth<=9900000,'WB_CONTENT_GRID_LIMIT');
    }
    if(!state.probe){
      var before=new Date();wbCurrentOpsNeed_(Utilities.formatDate(before,'Europe/Moscow','yyyy-MM-dd')===state.day&&
        before.getTime()-Date.parse(state.stamp)<=20*60*1000,'WB_CONTENT_FRESHNESS');
      if(!target){target=book.insertSheet(name);target.getRange(1,1,1,header.length).setValues([header]);target.setFrozenRows(1);target.hideSheet();}
      if(last>target.getMaxRows())target.insertRowsAfter(target.getMaxRows(),last-target.getMaxRows());
      var groups=[]; writes.sort(function(a,b){return a.r-b.r;}).forEach(function(w){
        var g=groups[groups.length-1];if(!g||g.start+g.values.length!==w.r){g={start:w.r,values:[]};groups.push(g);}g.values.push(w.row);
      });
      groups.forEach(function(g){wbContentRosterWriteGroup_(target,g,header.length);});
      SpreadsheetApp.flush();
      groups.forEach(function(g){
        var back=target.getRange(g.start,1,g.values.length,header.length).getValues();
        g.values.forEach(function(row,i){wbCurrentOpsReadback_(back[i],row,0);});
      });
    }
    return {ok:true,action:'publish_wb_content_roster',alias:state.alias,day:state.day,observed_at:state.stamp,probe:state.probe,
      nontrash:result.nontrash,price_expected:result.price_expected,expected_matches:result.expected_matches,
      price_only:result.price_only,content_only:result.content_only,nontrash_not_in_rnp:result.nontrash_not_in_rnp,
      rows:writes.length,readback:!state.probe};
  } finally {try{wbCurrentOpsRelease_(lease);}catch(ignored){}}
}
// WB_CONTENT_ROSTER_V1_END

// BEGIN FBS_STATUS_ONLY_POLL_V1
const FBS_STATUS_POLL_BOOKS=Object.freeze({
  SANYCH:'1v0qt-thJDOw3tLFdZVGhdXJdBM8rDPRz9mHlcHmuuyM',
  AIR:'1qJvhEOIku7sOMydfrUz0PR5dkcU0sLjv433pa1MFBcM',
  HOZYAYUSHKA:'1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk'
});
const FBS_STATUS_POLL_TERMINAL=new Set(['sold','canceled','canceled_by_client','declined_by_client','defect','canceled_by_missed_call','canceled_by_carrier']);
const FBS_STATUS_POLL_SELLER={new:'Новый',confirm:'На сборке',complete:'Передан в доставку',cancel:'Отменён продавцом',cancel_carrier:'Отменён перевозчиком'};
const FBS_STATUS_POLL_WB={waiting:'WB ожидает заказ',sorted:'Отсортирован WB',sold:'Продан',canceled:'Отменён WB',canceled_by_client:'Отказ покупателя',declined_by_client:'Отмена покупателем в первый час',ready_for_pickup:'Готов к получению',defect:'Брак',canceled_by_missed_call:'Отмена из-за недозвона',postponed_delivery:'Доставка отложена',accepted_by_carrier:'Принят перевозчиком',sent_to_carrier:'Отправлен перевозчику',delivering_by_carrier:'Доставка перевозчиком',canceled_by_carrier:'Отменён перевозчиком'};
function fbsPollSerial_(iso){return (Date.parse(iso)+3*3600000)/86400000+25569;}
function fbsPollCutoff_(now){
  // Marketplace status is documented only for orders <=3 calendar months.
  var d=new Date(now+3*3600000),y=d.getUTCFullYear(),m=d.getUTCMonth()-3,day=d.getUTCDate();
  var last=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  return Date.UTC(y,m,Math.min(day,last))/86400000+25569;
}
function fbsPollMeta_(body){
  var client=String(body&&body.client||'').trim().toUpperCase(),id=FBS_STATUS_POLL_BOOKS[client];
  if(!id)throw Error('FBS_POLL_CLIENT_NOT_ALLOWED');
  var m=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,properties(timeZone),sheets(properties(sheetId,title,gridProperties))'});
  if(m.spreadsheetId!==id||m.properties.timeZone!=='Europe/Moscow')throw Error('FBS_POLL_TARGET_OR_TIMEZONE');
  var sheets=new Map((m.sheets||[]).map(x=>[x.properties.title,x.properties]));
  var orders=sheets.get('📦 FBS Заказы'),history=sheets.get('🕘 История статусов');
  if(!orders||!history)throw Error('FBS_POLL_SHEETS_MISSING');
  var h=Sheets.Spreadsheets.Values.batchGet(id,{ranges:["'📦 FBS Заказы'!A1:W1","'🕘 История статусов'!A1:L1"],valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
  var a=h[0]&&h[0].values&&h[0].values[0]||[],b=h[1]&&h[1].values&&h[1].values[0]||[];
  if(a[0]!=='ID заказа'||a[1]!=='Дата заказа'||a[4]!=='Статус продавца'||a[5]!=='Статус WB'||a[6]!=='Статус по-русски'||a[7]!=='Артикул продавца'||a[21]!=='Последнее изменение'||a[22]!=='Последняя проверка'||
     JSON.stringify(b)!==JSON.stringify(['Время фиксации','ID заказа','Артикул продавца','Дата заказа','Старый supplierStatus','Новый supplierStatus','Старый wbStatus','Новый wbStatus','Возраст заказа','Тип события','Описание','Источник']))throw Error('FBS_POLL_SCHEMA');
  return {client,id,orders,history,capacity_state:client==='SANYCH'?fbsCapacityFromMeta_(client,id,m):null};
}
// Conservative existing Sanych workbook capacity. Do not rely on provider
// marketing about larger new books. Scope only the operational canonical ID.
// No trim/delete, no history diversion, no status change without room for all.
// Google Sheets provider GA documents a 20m limit for existing/new/imported
// workbooks. A separately verified canonical-owner capacity check established
// that this existing book can exceed 10m; 11m is a conservative operational
// soft cap, not an experimentally guaranteed provider maximum. No other book
// or route is brought into scope by this constant.
const FBS_CAPACITY_CELL_LIMIT_V1=11000000;
const FBS_CAPACITY_PERFORMANCE_WARNING_V1=9950000;
const FBS_CAPACITY_INGEST_RESERVE_V1=10000;
function fbsCapacityPlan_(state,newOrders,events,reserve,legacyInsert){
  var ints=[state.allocated,state.orderRows,state.orderCols,state.orderLast,state.historyRows,state.historyCols,state.historyLast,newOrders,events,reserve];
  if(!ints.every(x=>Number.isSafeInteger(x)&&x>=0)||state.orderCols<23||state.historyCols<12||state.orderLast>state.orderRows||state.historyLast>state.historyRows)throw Error('FBS_POLL_GRID_SCHEMA');
  var historyTail=legacyInsert?0:state.historyRows-state.historyLast,orderTail=state.orderRows-state.orderLast;
  var orderGrowth=Math.max(0,newOrders-orderTail)*state.orderCols,historyGrowth=Math.max(0,events-historyTail)*state.historyCols;
  var headroom=Math.max(0,FBS_CAPACITY_CELL_LIMIT_V1-state.allocated),available=Math.max(0,headroom-reserve-orderGrowth);
  var maxEvents=historyTail+Math.floor(available/state.historyCols);
  var projected=state.allocated+orderGrowth+historyGrowth;
  // No expansion if cap exceeded; writes to already allocated cells may continue.
  return {headroom,orderTail,historyTail,orderGrowth,historyGrowth,projected,maxEvents,cellLimit:FBS_CAPACITY_CELL_LIMIT_V1,performance_warning:state.allocated>=FBS_CAPACITY_PERFORMANCE_WARNING_V1,
    allowed:orderGrowth+historyGrowth===0||projected+reserve<=FBS_CAPACITY_CELL_LIMIT_V1};
}
function fbsCapacityFromMeta_(client,id,m){
  if(client!=='SANYCH'||id!==FBS_STATUS_POLL_BOOKS.SANYCH||m.spreadsheetId!==id||m.properties.timeZone!=='Europe/Moscow')throw Error('FBS_POLL_GRID_SCOPE');
  var sheets=(m.sheets||[]).map(x=>x.properties),orders=sheets.find(x=>x.title==='📦 FBS Заказы'),history=sheets.find(x=>x.title==='🕘 История статусов');
  if(!orders||!history)throw Error('FBS_POLL_GRID_SCHEMA');
  var allocated=sheets.reduce((n,x)=>n+Number(x.gridProperties.rowCount)*Number(x.gridProperties.columnCount),0);
  // No SpreadsheetApp.openById on the near-10m workbook, no unbounded scan.
  // Assume every allocated tail row is occupied unless separately proven.
  // This overestimates possible growth, never understates it.
  return {allocated,orderRows:orders.gridProperties.rowCount,orderCols:orders.gridProperties.columnCount,orderLast:orders.gridProperties.rowCount,
    historyRows:history.gridProperties.rowCount,historyCols:history.gridProperties.columnCount,historyLast:history.gridProperties.rowCount,tail_proof:'CONSERVATIVE_FULL_GRID'};
}
function fbsCapacityRead_(client,id){
  var m=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,properties(timeZone),sheets(properties(title,gridProperties))'});
  return fbsCapacityFromMeta_(client,id,m);
}
function fbsCapacityRequire_(client,id,newOrders,events,legacyInsert){
  if(client!=='SANYCH'||id!==FBS_STATUS_POLL_BOOKS.SANYCH||(!events&&!newOrders))return null;
  var cap=fbsCapacityPlan_(fbsCapacityRead_(client,id),newOrders,events,0,legacyInsert);
  if(!cap.allowed)throw Error('FBS_POLL_GRID_CAPACITY');
  return cap;
}
function fbsPollCandidates_(b){
  var p=fbsPollMeta_(b),start=Number(b.start_row||2),size=Number(b.page_rows||3000),staleHours=Number(b.stale_hours===undefined?1:b.stale_hours),now=Date.now();
  if(b.archive_only!==undefined&&typeof b.archive_only!=='boolean')throw Error('FBS_POLL_ARCHIVE_MODE');
  var archiveOnly=b.archive_only===true;
  if(!Number.isInteger(start)||start<2||!Number.isInteger(size)||size<1||size>5000||!isFinite(staleHours)||staleHours<0||staleHours>168)throw Error('FBS_POLL_PAGE');
  var end=Math.min(p.orders.gridProperties.rowCount,start+size-1),cutoff=fbsPollCutoff_(now),fresh=fbsPollSerial_(new Date(now-staleHours*3600000).toISOString());
  if(start>end)return {ok:true,action:'fbs_status_poll_candidates',client:p.client,known:[],candidates:[],next_row:null,scanned:0,archive_required:0,invalid_date:0};
  var values=Sheets.Spreadsheets.Values.batchGet(p.id,{ranges:["'📦 FBS Заказы'!A"+start+":F"+end,"'📦 FBS Заказы'!W"+start+":W"+end],valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'}).valueRanges||[];
  if(values.length!==2)throw Error('FBS_POLL_PAGE_READ');
  var rows=values[0].values||[],times=values[1].values||[],known=[],candidates=[],archive=0,invalid=0;
  rows.forEach((r,i)=>{
    var id=String(r[0]||'');if(!/^\d{6,20}$/.test(id))return;known.push(id);
    var seller=String(r[4]||''),wb=String(r[5]||'');if(FBS_STATUS_POLL_TERMINAL.has(wb))return;
    if(typeof r[1]!=='number'||!isFinite(r[1])){invalid++;return;}
    if(r[1]<cutoff){
      archive++;
      if(archiveOnly){var t=(times[i]||[])[0];candidates.push({id:id,row:start+i,checked:typeof t==='number'?t:0,created_day:new Date(Math.floor(r[1]-25569)*86400000).toISOString().slice(0,10)});}
      return;
    }
    if(archiveOnly)return;
    var t=(times[i]||[])[0];if(typeof t==='number'&&t>=fresh)return;
    candidates.push({id:id,row:start+i,checked:typeof t==='number'?t:0});
  });
  return {ok:true,action:'fbs_status_poll_candidates',client:p.client,known,candidates,next_row:end<p.orders.gridProperties.rowCount?end+1:null,scanned:end-start+1,archive_required:archive,invalid_date:invalid};
}
function fbsPollPlan_(observations,native,now){
  var seen=new Set(),rowSeen=new Set(),patch=[],events=[],stale=0,replay=0,skippedTerminal=0;
  observations.forEach(o=>{
    var id=String(o.id||''),row=Number(o.row),seller=String(o.supplierStatus||''),wb=String(o.wbStatus||''),ts=String(o.observedAt||''),ms=Date.parse(ts);
    if(!/^\d{6,20}$/.test(id)||seen.has(id)||!Number.isInteger(row)||row<2||rowSeen.has(row)||!Object.prototype.hasOwnProperty.call(FBS_STATUS_POLL_SELLER,seller)||!Object.prototype.hasOwnProperty.call(FBS_STATUS_POLL_WB,wb)||!isFinite(ms)||ms>now+5*60000||ms<now-60*60000)throw Error('FBS_POLL_OBSERVATION_INVALID');
    seen.add(id);rowSeen.add(row);
    var r=native[row];if(!r||String(r[0]||'')!==id)throw Error('FBS_POLL_ROW_ID_CHANGED');
    if(typeof r[1]!=='number'||r[1]<fbsPollCutoff_(now))throw Error('FBS_POLL_DATE_SCOPE');
    var os=String(r[4]||''),ow=String(r[5]||''),oldTs=r[22],serial=fbsPollSerial_(ts),changed=os!==seller||ow!==wb;
    if(FBS_STATUS_POLL_TERMINAL.has(ow)&&!FBS_STATUS_POLL_TERMINAL.has(wb)){skippedTerminal++;return;}
    if(typeof oldTs==='number'&&oldTs>=serial-1e-8){if(!changed&&Math.abs(oldTs-serial)<1e-8)replay++;else stale++;return;}
    var human=FBS_STATUS_POLL_SELLER[seller]+' / '+FBS_STATUS_POLL_WB[wb];
    patch.push({id,row,serial,seller,wb,human,changed,oldChange:r[21]});
    if(changed)events.push([serial,id,String(r[7]||''),r[1],os,seller,ow,wb,'','СМЕНА СТАТУСА',human+' · наблюдение API, не точная дата события','WB_STATUS_API_OBSERVED']);
  });
  return {patch,events,stale,replay,skippedTerminal};
}
function fbsPollApply_(b){
  if(b.source!=='wb_marketplace_status'||!Array.isArray(b.observations)||!b.observations.length||b.observations.length>200)throw Error('FBS_POLL_BATCH');
  var p=fbsPollMeta_(b),props=PropertiesService.getScriptProperties(),lock=LockService.getUserLock(),leaseKey='GITHUB_FBS_INGEST_LEASE_'+p.client,token=Utilities.getUuid(),claimed=false;
  if(!lock.tryLock(10000))return {ok:false,action:'fbs_status_poll_apply',client:p.client,error:'GITHUB_FBS_LOCK_BUSY'};
  try{
    var current;try{current=JSON.parse(props.getProperty(leaseKey)||'null')}catch(e){}
    if(current&&Number(current.expiresAt)>Date.now())return {ok:false,action:'fbs_status_poll_apply',client:p.client,error:'GITHUB_FBS_LOCK_BUSY'};
    props.setProperty(leaseKey,JSON.stringify({token:token,expiresAt:Date.now()+7*60000}));claimed=true;
  }finally{lock.releaseLock();}
  try{
    var nums=b.observations.map(o=>Number(o.row)).sort((a,b)=>a-b),groups=[];
    if(nums.some(x=>!Number.isInteger(x)||x<2||x>p.orders.gridProperties.rowCount))throw Error('FBS_POLL_ROW_RANGE');
    nums.forEach(n=>{var g=groups[groups.length-1];if(!g||n-g[1]>15||n-g[0]>200)groups.push([n,n]);else g[1]=n;});
    function readRows(){
      var map={};
      for(var i=0;i<groups.length;i+=40){var part=groups.slice(i,i+40),got=Sheets.Spreadsheets.Values.batchGet(p.id,{ranges:part.map(g=>"'📦 FBS Заказы'!A"+g[0]+":W"+g[1]),valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'}).valueRanges||[];
        if(got.length!==part.length)throw Error('FBS_POLL_NATIVE_READ');
        part.forEach((g,j)=>(got[j].values||[]).forEach((r,k)=>map[g[0]+k]=r));
      }return map;
    }
    var plan=fbsPollPlan_(b.observations,readRows(),Date.now()),requests=[];
    function val(x){return {userEnteredValue:typeof x==='number'?{numberValue:x}:{stringValue:String(x??'')}};}
    function cells(row,col,values){return {updateCells:{start:{sheetId:p.orders.sheetId,rowIndex:row-1,columnIndex:col-1},rows:[{values:values.map(val)}],fields:'userEnteredValue'}};}
    plan.patch.forEach(x=>{
      if(x.changed){requests.push(cells(x.row,5,[x.seller,x.wb,x.human]));requests.push(cells(x.row,22,[x.serial,x.serial]));}
      else requests.push(cells(x.row,23,[x.serial]));
    });
    if(plan.events.length)requests.push({appendCells:{sheetId:p.history.sheetId,rows:plan.events.map(r=>({values:r.map((x,i)=>{var c=val(x);if(i===0||i===3)c.userEnteredFormat={numberFormat:{type:'DATE_TIME',pattern:'dd.MM.yyyy HH:mm:ss'}};return c;})})),fields:'userEnteredValue,userEnteredFormat.numberFormat'}});
    fbsCapacityRequire_(p.client,p.id,0,plan.events.length,false);
    if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},p.id);
    // Atomic state+history update. Replaying same observedAt cannot duplicate a
    // transition; unchanged observations update W, never V or manual fields.
    var actual=readRows(),eq=(a,b)=>typeof a==='number'&&typeof b==='number'?Math.abs(a-b)<1e-8:String(a??'')===String(b??'');
    plan.patch.forEach(x=>{var r=actual[x.row]||[];if(String(r[0]||'')!==x.id||!eq(r[4],x.seller)||!eq(r[5],x.wb)||!eq(r[22],x.serial)||!eq(r[21],x.changed?x.serial:x.oldChange))throw Error('FBS_POLL_STATE_READBACK');});
    if(plan.events.length){
      var hs=SpreadsheetApp.openById(p.id).getSheetByName('🕘 История статусов'),last=hs.getLastRow(),first=Math.max(2,last-plan.events.length-100);
      var tail=Sheets.Spreadsheets.Values.get(p.id,"'🕘 История статусов'!A"+first+":L"+last,{valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'}).values||[];
      plan.events.forEach(e=>{if(!tail.some(r=>[0,1,4,5,6,7,9,11].every(i=>eq(r[i],e[i]))))throw Error('FBS_POLL_HISTORY_READBACK');});
    }
    return {ok:true,action:'fbs_status_poll_apply',client:p.client,received:b.observations.length,checked:plan.patch.length,changed:plan.events.length,unchanged:plan.patch.length-plan.events.length,replay:plan.replay,stale:plan.stale,skipped_terminal:plan.skippedTerminal,state_readback:true,history_readback:true};
  }finally{
    if(claimed&&lock.tryLock(10000)){try{var active;try{active=JSON.parse(props.getProperty(leaseKey)||'null')}catch(e){}if(active&&active.token===token)props.deleteProperty(leaseKey);}finally{lock.releaseLock();}}
  }
}
// END FBS_STATUS_ONLY_POLL_V1
// BEGIN FBS_STATUS_WAL_PLAN_V1
// Future Sanych-only monthly continuation. No dispatch, trigger, mutation or
// cutover is enabled in this branch. Canonical state must only follow exact
// durable external WAL readback, never a successful append response alone.
const FBS_WAL_SCHEMA_V1='FBS_STATUS_LEDGER_WAL_V1';
const FBS_WAL_HEADERS_V1={
 'Манифест':['schema','client','month','canonical_source_book','purpose','timezone','native_after_wal_readback'],
 '🕘 История статусов':['Время фиксации','ID заказа','Артикул продавца','Дата заказа','Старый supplierStatus','Новый supplierStatus','Старый wbStatus','Новый wbStatus','Возраст заказа','Тип события','Описание','Источник','Ключ события','Кабинет','Наблюдение UTC','W до','V до','Строка при наблюдении','Хеш ожидаемого состояния','Хеш события','WAL batch','Подготовлено UTC'],
 'WAL_Подтверждения':['Ключ события','Кабинет','WAL batch','Статус','Проверено UTC','W факт','V факт','Хеш состояния','Причина','Источник'],
 'WAL_Пакеты':['WAL batch','Кабинет','Наблюдение UTC','Событий','Состояний','План SHA256','Подготовлено UTC','Статус','Проверено UTC','Причина']
};
function fbsWalNeed_(v,code){if(!v)throw Error('FBS_WAL_'+code);}
function fbsWalHash_(v){return sellmonitorGithubSha256Hex_(JSON.stringify(v));}
function fbsWalNativeScalar_(v){return typeof v==='number'&&isFinite(v)?v:String(v??'');}
function fbsWalNativeState_(r){
  return [String(r[0]||''),fbsWalNativeScalar_(r[1]),String(r[4]||''),String(r[5]||''),fbsWalNativeScalar_(r[21]),fbsWalNativeScalar_(r[22])];
}
function fbsWalEventKey_(id,stamp,seller,wb){return fbsWalHash_(['SANYCH',id,stamp,seller,wb]);}
function fbsWalEventDigest_(row){return fbsWalHash_([row.slice(0,12),row[12],row[13],row[14],row[15],row[16],row[18]]);}
function fbsWalPlan_(observations,native,now){
  // Existing plan enforces exact order ID/current state, terminal rule, valid
  // source observation time, and no fabricated event for unchanged status.
  var p=fbsPollPlan_(observations,native,now),byId=new Map(observations.map(o=>[String(o.id),o])),changed=new Map(p.patch.filter(x=>x.changed).map(x=>[x.id,x]));
  var prepared=new Date(now).toISOString(),rows=p.events.map(e=>{
    var id=String(e[1]),o=byId.get(id),x=changed.get(id),old=native[x.row],stamp=new Date(Date.parse(o.observedAt)).toISOString();
    var key=fbsWalEventKey_(id,stamp,x.seller,x.wb),previous=fbsWalHash_(fbsWalNativeState_(old));
    var r=[...e,key,'SANYCH',stamp,fbsWalNativeScalar_(old[22]),fbsWalNativeScalar_(old[21]),x.row,previous,'','',''];
    r[19]=fbsWalEventDigest_(r);return r;
  });
  var batchId=fbsWalHash_(['SANYCH',rows.map(r=>r[19]).sort()]);
  rows.forEach(r=>{r[20]=batchId;r[21]=prepared;});
  var planDigest=fbsWalHash_([batchId,rows.map(r=>[r[12],r[19]]),p.patch.map(x=>[x.id,x.serial,x.seller,x.wb,x.changed])]);
  return {batchId,planDigest,rows,patch:p.patch,control:[batchId,'SANYCH',prepared,rows.length,p.patch.length,planDigest,prepared,'PREPARED','','']};
}
function fbsWalVerifyEvent_(e){
  fbsWalNeed_(Array.isArray(e)&&e.length===22&&e[13]==='SANYCH'&&/^\d{6,20}$/.test(String(e[1]))&&e[11]==='WB_STATUS_API_OBSERVED'
    &&e[12]===fbsWalEventKey_(String(e[1]),e[14],e[5],e[7])&&e[19]===fbsWalEventDigest_(e)
    &&typeof e[0]==='number'&&Math.abs(e[0]-fbsPollSerial_(e[14]))<1e-8&&isFinite(Date.parse(e[14]))
    &&/^[a-f0-9]{64}$/.test(e[18])&&/^[a-f0-9]{64}$/.test(e[20]),'EVENT_DIGEST');
  return e;
}
function fbsWalRecovery_(event,current,now){
  var e=fbsWalVerifyEvent_(event),stamp=e[0];
  if(!current||String(current[0]||'')!==String(e[1]))return {action:'BLOCKED',reason:'CANONICAL_ID_MISSING_OR_AMBIGUOUS'};
  var w=current[22],v=current[21],same=(a,b)=>typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<1e-8;
  if(typeof w==='number'&&w>stamp+1e-8)return {action:'SUPERSEDED',reason:'NEWER_NATIVE_OBSERVATION'};
  if(same(w,stamp)){
    if(String(current[4]||'')===e[5]&&String(current[5]||'')===e[7]&&same(v,stamp))return {action:'COMMITTED',reason:'EXACT_NATIVE_READBACK'};
    return {action:'BLOCKED',reason:'SAME_STAMP_STATE_MISMATCH'};
  }
  if(fbsWalHash_(fbsWalNativeState_(current))!==e[18])return {action:'BLOCKED',reason:'PREDECESSOR_CHANGED'};
  if(now-Date.parse(e[14])>60*60000||Date.parse(e[14])>now+5*60000)return {action:'REOBSERVE_REQUIRED',reason:'STALE_WAL_OBSERVATION'};
  return {action:'APPLY_PENDING',reason:'EXACT_PREDECESSOR_AND_FRESH_OBSERVATION',expectedState:[e[5],e[7],stamp,stamp]};
}
function fbsWalVerifyReadback_(wanted,actual){
  var map=new Map();
  actual.forEach(raw=>{var r=fbsWalVerifyEvent_(raw);fbsWalNeed_(!map.has(r[12]),'DUPLICATE_NATIVE_KEY');map.set(r[12],r);});
  wanted.forEach(raw=>{var r=fbsWalVerifyEvent_(raw),got=map.get(r[12]);fbsWalNeed_(got&&got[19]===r[19]&&JSON.stringify(got.slice(0,17))===JSON.stringify(r.slice(0,17))&&got[18]===r[18],'NATIVE_WAL_READBACK');});
  return true;
}
function fbsWalNativeTargetProbe_(client,month){
  fbsWalNeed_(client==='SANYCH'&&/^\d{4}-\d{2}$/.test(month),'SCOPE');
  var key='FBS_STATUS_WAL_SANYCH_'+month.replace('-','')+'_BOOK_ID',id=String(PropertiesService.getScriptProperties().getProperty(key)||'');
  var canonical=FBS_STATUS_POLL_BOOKS.SANYCH;
  fbsWalNeed_(/^[A-Za-z0-9_-]{30,}$/.test(id)&&id!==canonical&&!Object.values(FBS_STATUS_POLL_BOOKS).includes(id),'PRIVATE_REGISTRY');
  var m=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,properties(title),sheets(properties(title,gridProperties))'}),names=Object.keys(FBS_WAL_HEADERS_V1);
  fbsWalNeed_(m.spreadsheetId===id&&m.properties.title==='WB FBS — Саныч — приватное продолжение истории · '+month,'PRIVATE_TARGET');
  var tabs=new Map((m.sheets||[]).map(x=>[x.properties.title,x.properties]));
  fbsWalNeed_(tabs.size===names.length&&names.every(n=>tabs.has(n)),'PRIVATE_TABS');
  var ranges=names.map(n=>"'"+n+"'!A1:"+String.fromCharCode(64+FBS_WAL_HEADERS_V1[n].length)+(n==='Манифест'?2:1));
  var got=Sheets.Spreadsheets.Values.batchGet(id,{ranges,valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
  fbsWalNeed_(got.length===names.length,'PRIVATE_READBACK');
  names.forEach((n,i)=>fbsWalNeed_(JSON.stringify(got[i].values?.[0])===JSON.stringify(FBS_WAL_HEADERS_V1[n]),'PRIVATE_SCHEMA'));
  fbsWalNeed_(JSON.stringify(got[0].values[1])===JSON.stringify([FBS_WAL_SCHEMA_V1,client,month,canonical,'private_observed_status_continuation','Europe/Moscow',true]),'PRIVATE_MANIFEST');
  return {ok:true,client,month,private_target_verified:true,native_writes:0};
}
// END FBS_STATUS_WAL_PLAN_V1


// BEGIN HZ_ORDER_FEED_PRIVATE_V1
function hzOrderFeedManifest_(body){
  if(String(body.client||'')!=='HOZYAYUSHKA')throw Error('HZOF_SCOPE');
  var reportId=String(PropertiesService.getScriptProperties().getProperty('HZ_ORDER_FEED_REPORT_ID')||'');
  var fbsId=FBS_STATUS_POLL_BOOKS.HOZYAYUSHKA;
  if(!/^[A-Za-z0-9_-]{20,100}$/.test(reportId)||reportId===fbsId)throw Error('HZOF_PRIVATE_CONFIG');
  function get(id,ranges){
    var r=Sheets.Spreadsheets.Values.batchGet(id,{ranges:ranges,valueRenderOption:'UNFORMATTED_VALUE',majorDimension:'ROWS'});
    if(!r||!Array.isArray(r.valueRanges)||r.valueRanges.length!==ranges.length)throw Error('HZOF_SOURCE_READ');
    return r.valueRanges.map(x=>x.values||[]);
  }
  var report=get(reportId,["'Все возвраты'!A1:D500","'Все возвраты'!Z1:Z500","'Все возвраты'!V1:W500"]);
  if(String(report[0][0]?.[0])!=='ID заказа WB'||String(report[0][0]?.[1])!=='Артикул WB'||String(report[1][0]?.[0])!=='SRID'||String(report[0][0]?.[3])!=='Тип возврата'||String(report[2][0]?.[0])!=='Сверка'||String(report[2][0]?.[1])!=='Примечание')throw Error('HZOF_REPORT_HEADER');
  var s=(x)=>String(x==null?'':x).trim(),num=x=>/^\d{1,20}$/.test(x),sid=x=>/^[A-Za-z0-9._-]{1,160}$/.test(x);
  var rows=[],keys=new Set(),wanted=new Set(),excludedNoOrderDefects=0;
  for(var i=1;i<report[0].length;i++){
    var id=s(report[0][i]?.[0]),nm=s(report[0][i]?.[1]),srid=s(report[1][i]?.[0]);
    if(!id&&!nm&&!srid)continue;
    if(!id&&num(nm)&&sid(srid)&&s(report[0][i]?.[3])==='Возврат брака'&&s(report[2][i]?.[0])==='Брак, нет ID заказа'&&s(report[2][i]?.[1])==='Нет истории заказа'){excludedNoOrderDefects++;continue;}
    if(!num(id)||!num(nm)||!sid(srid))throw Error('HZOF_REPORT_ROW');
    var k=id+'|'+nm;if(keys.has(k))throw Error('HZOF_REPORT_DUP');keys.add(k);wanted.add(k);
    rows.push([i+1,id,nm,srid,'','','']);
  }
  if(rows.length!==411||excludedNoOrderDefects!==12)throw Error('HZOF_REPORT_SCOPE_COUNT');
  var fbs=get(fbsId,["'📦 FBS Заказы'!A1:A30001","'📦 FBS Заказы'!I1:I30001","'📦 FBS Заказы'!P1:Q30001","'📦 FBS Заказы'!B1:B30001"]);
  if(String(fbs[0][0]?.[0])!=='ID заказа'||String(fbs[1][0]?.[0])!=='Артикул WB'||String(fbs[2][0]?.[0])!=='orderUid'||String(fbs[2][0]?.[1])!=='rid'||String(fbs[3][0]?.[0])!=='Дата заказа')throw Error('HZOF_FBS_HEADER');
  var nativeMeta=Sheets.Spreadsheets.get(fbsId,{fields:'spreadsheetId,properties(timeZone)'});if(nativeMeta.spreadsheetId!==fbsId||nativeMeta.properties?.timeZone!=='Europe/Moscow')throw Error('HZOF_NATIVE_TIMEZONE');
  // WB FBS Date order is a native Google Sheet serial, displayed in Moscow (UTC+3 in this scope).
  var nativeCreated=x=>typeof x==='number'&&Number.isFinite(x)&&x>45000&&x<50000?new Date(Math.round((x-25569)*86400000)-3*3600000).toISOString():'';
  var matches=new Map(),dupes=new Set();
  for(var i=1;i<fbs[0].length;i++){
    var k=s(fbs[0][i]?.[0])+'|'+s(fbs[1][i]?.[0]);if(!wanted.has(k))continue;
    if(matches.has(k)){dupes.add(k);continue;}
    matches.set(k,[s(fbs[2][i]?.[1]),s(fbs[2][i]?.[0]),nativeCreated(fbs[3][i]?.[0])]);
  }
  rows.forEach(r=>{var k=r[1]+'|'+r[2],m=matches.get(k);if(m&&!dupes.has(k)){r[4]=sid(m[0])?m[0]:'';r[5]=sid(m[1])?m[1]:'';r[6]=m[2];}});
  return {reportId,rows,digest:sellmonitorGithubSha256Hex_(JSON.stringify(rows))};
}
function hzOrderFeedPrivate_(body){
  var mode=String(body.mode||'');
  if(mode==='manifest'){
    var p=hzOrderFeedManifest_(body);
    // Private authenticated response to the existing GitHub worker, no locator returned.
    return{ok:true,action:'hz_order_feed_private',mode,client:'HOZYAYUSHKA',manifest_sha256:p.digest,rows:p.rows};
  }
  if(mode!=='publish')throw Error('HZOF_MODE');
  // No shared global writer lock: the destination addSheet+updateCells is an
  // atomic Sheets batch. A concurrent duplicate create fails closed.
  var p=hzOrderFeedManifest_(body);
  {
    if(body.manifest_sha256!==p.digest||body.complete!==true||!Array.isArray(body.rows)||body.rows.length!==p.rows.length||body.facts_sha256!==sellmonitorGithubSha256Hex_(JSON.stringify(body.rows)))throw Error('HZOF_MANIFEST_MISMATCH');
    var from=String(body.period_from||''),to=String(body.period_to||''),snapshot=String(body.snapshot_token||''),collected=String(body.collected_at||''),now=Date.now();
    var validTs=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(x)&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(x)&&Number.isFinite(Date.parse(x));
    // The API labels its pagination token Z despite observed +3h wall-clock offset. Keep raw token as opaque; never interpret as event/capture time.
    if(![from,to,collected].every(validTs)||Date.parse(from)>=Date.parse(to)||Date.parse(to)-Date.parse(from)>31*86400000||Date.parse(to)>Date.parse(collected)||Date.parse(collected)>now+60000||now-Date.parse(collected)>20*60000||Date.parse(collected)-Date.parse(to)>15*60000)throw Error('HZOF_PERIOD');
    if(!validTs(snapshot)||body.snapshot_consistent!==true||Math.min(Math.abs(Date.parse(snapshot)-Date.parse(to)),Math.abs(Date.parse(snapshot)-Date.parse(to)-3*3600000))>120000)throw Error('HZOF_SNAPSHOT_TOKEN');
    var header=['ID заказа WB','Артикул WB','Строка исходного возврата','Путь точной сверки','SRID Order Feed','Статус Order Feed','Тип отмены','createdAt · WB','updatedAt · WB (текущий статус)','Факт отказа при получении','WB snapshot token (не время)','Начало окна статусов','Конец окна статусов','Источник / версия','Кабинет','Примечание','UTC сбора','Проверка времени createdAt / FBS'];
    var source='WB POST /api/analytics/v1/order-feed · HZOF_V2 · status-time selection';
    var used=new Set(),out=[header],stats={receipt:0,receiptTimeUnverified:0,other:0,unmatched:0,ambiguous:0};
    var allow=['created','buyout','cancel','return','returnDefective'],cancel=['app','receipt','expire','other'];
    var map=new Map(p.rows.map(r=>[r[1]+'|'+r[2],r])),seen=new Set();
    body.rows.forEach(x=>{
      var id=String(x.id||''),nm=String(x.nmId||''),k=id+'|'+nm,r=map.get(k);
      if(!r||seen.has(k))throw Error('HZOF_OUTPUT_SCOPE');seen.add(k);
      var path=String(x.path||''),srid=String(x.srid||''),status=String(x.status||''),type=String(x.cancelType||''),created=String(x.createdAt||''),updated=String(x.updatedAt||''),refusal='',note='',timeProof='';
      if(path==='REPORT_SRID'||path==='NATIVE_RID'||path==='NATIVE_UID'){
        var expected=path==='REPORT_SRID'?r[3]:path==='NATIVE_RID'?r[4]:r[5];
        if(!expected||expected!==srid||x.isMp!==true||!allow.includes(status)||(status==='cancel'?!cancel.includes(type):type!=='')||!validTs(created)||!validTs(updated)||Date.parse(created)>Date.parse(updated)||Date.parse(updated)<Date.parse(from)-3*3600000-2000||Date.parse(updated)>Date.parse(to)+3*3600000+2000||used.has(nm+'|'+srid))throw Error('HZOF_EXACT_RESULT');
        used.add(nm+'|'+srid);
        var zone=x=>x.match(/(Z|[+-]\d{2}:\d{2})$/i)?.[1];
        var aligned=!!r[6]&&Math.abs(Date.parse(created)-Date.parse(r[6]))<=2000&&zone(created)===zone(updated)&&Date.parse(updated)>=Date.parse(from)&&Date.parse(updated)<=Date.parse(to);
        timeProof=aligned?'CREATED_AT_MATCH_NATIVE_MSK':'TIMEZONE_OR_ORDER_TIME_UNVERIFIED';
        if(status==='cancel'&&type==='receipt'){if(aligned){refusal=updated;stats.receipt++;note='Точное время текущего статуса отказа при получении; createdAt сверено с заказом FBS';}else{stats.receiptTimeUnverified++;note='Отказ receipt подтверждён, сырое updatedAt сохранено; точность времени не доказана';}}
        else{stats.other++;note='Иной текущий статус; факт отказа при получении не доказан';}
        if(path!=='REPORT_SRID')note+='; SRID отчёта отличается, точное совпадение с native FBS по ID+nmId';
      }else if(['NOT_RETURNED_IN_WINDOW','AMBIGUOUS_EXACT','SCHEME_MISMATCH'].includes(path)){
        if(srid||status||type||created||updated)throw Error('HZOF_UNPROVEN_FACT_FIELDS');
        if(path==='NOT_RETURNED_IN_WINDOW'){stats.unmatched++;note='В полном окне текущих статусов точной записи не найдено';}
        else{stats.ambiguous++;note='Точные кандидаты не однозначны либо не подтверждена схема FBS';}
      }else throw Error('HZOF_PATH');
      out.push([id,nm,String(r[0]),path,srid,status,type,created,updated,refusal,snapshot,from,to,source,'HOZYAYUSHKA',note,collected,timeProof]);
    });
    if(seen.size!==p.rows.length)throw Error('HZOF_OUTPUT_GAP');
    var title='Order Feed — факт отказа',meta=Sheets.Spreadsheets.get(p.reportId,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties))'});
    if(meta.spreadsheetId!==p.reportId)throw Error('HZOF_TARGET');
    var exists=(meta.sheets||[]).find(x=>x.properties.title===title);
    if(exists){
      // Exactly idempotent retry only. Never replace existing private notes or rows.
      var previous=Sheets.Spreadsheets.Values.get(p.reportId,"'"+title+"'!A1:R412",{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
      if(JSON.stringify(previous)!==JSON.stringify(out))throw Error('HZOF_TARGET_EXISTS_DIFFERENT');
      return{ok:true,action:'hz_order_feed_private',mode,readback:true,idempotent:true,rows:out.length-1,stats};
    }
    var gid=2412204;
    if((meta.sheets||[]).some(x=>x.properties.sheetId===gid))throw Error('HZOF_TARGET_GID_OCCUPIED');
    var values=out.map(r=>({values:r.map(v=>({userEnteredValue:{stringValue:v}}))}));
    Sheets.Spreadsheets.batchUpdate({requests:[
      {addSheet:{properties:{sheetId:gid,title,gridProperties:{rowCount:out.length+10,columnCount:header.length,frozenRowCount:1}}}},
      {updateCells:{start:{sheetId:gid,rowIndex:0,columnIndex:0},rows:values,fields:'userEnteredValue'}},
      {repeatCell:{range:{sheetId:gid,startRowIndex:0,endRowIndex:1},cell:{userEnteredFormat:{backgroundColor:{red:0.14,green:0.25,blue:0.35},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}},wrapStrategy:'WRAP'}},fields:'userEnteredFormat'}}
    ]},p.reportId);
    var actual=Sheets.Spreadsheets.Values.get(p.reportId,"'"+title+"'!A1:R412",{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
    if(JSON.stringify(actual)!==JSON.stringify(out))throw Error('HZOF_READBACK');
    return{ok:true,action:'hz_order_feed_private',mode,readback:true,rows:out.length-1,stats};
  }
}
// END HZ_ORDER_FEED_PRIVATE_V1

// BEGIN FBS_STATUS_NATIVE_WATCHDOG_V1
const FBS_STATUS_NATIVE_WATCHDOG_V1=Object.freeze({
  SANYCH:{alias:'ap',handler:'fbsStatusWatchdogSanych_'},
  AIR:{alias:'aa',handler:'fbsStatusWatchdogAir_'},
  HOZYAYUSHKA:{alias:'yv',handler:'fbsStatusWatchdogHozy_'}
});
function fbsWdConfig_(client){
  client=String(client||'').trim().toUpperCase();
  if(!Object.prototype.hasOwnProperty.call(FBS_STATUS_NATIVE_WATCHDOG_V1,client))throw Error('FBS_WATCHDOG_CLIENT');
  var cfg=FBS_STATUS_NATIVE_WATCHDOG_V1[client];
  return {client:client,alias:cfg.alias,handler:cfg.handler};
}
function fbsWdToken_(cfg){
  // Same exact seeded user/script property and vendor source as the proven WB
  // current watchdog. No cross-account fallback or newly stored token.
  return wbCurrentWatchdogToken_(cfg.alias);
}
function fbsWdDuplicates_(rows){
  var seen=new Set(),duplicates=new Set();
  (rows||[]).forEach(r=>{var id=String((r||[])[0]||'');if(!/^\d{6,20}$/.test(id))return;
    if(seen.has(id))duplicates.add(id);else seen.add(id);});
  return duplicates;
}
function fbsWdSelect_(rows,duplicates,limit){
  return rows.filter(x=>!duplicates.has(String(x.id))).sort((a,b)=>a.checked-b.checked||a.row-b.row).slice(0,limit);
}
function fbsWdScan_(cfg,start,pageLimit,limit,staleHours,started){
  var p=fbsPollMeta_({client:cfg.client}),grid=p.orders.gridProperties.rowCount;
  var raw=Sheets.Spreadsheets.Values.get(p.id,"'📦 FBS Заказы'!A2:A"+grid,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
  var duplicates=fbsWdDuplicates_(raw),cursor=Number(start);
  if(!Number.isInteger(cursor)||cursor<2||cursor>grid)cursor=2;
  var pages=0,visited=new Set(),selected=[],scanned=0;
  while(pages<pageLimit&&!visited.has(cursor)&&selected.length<limit){
    if(Date.now()-started>180000)throw Error('FBS_WATCHDOG_SCAN_TIMEOUT');
    visited.add(cursor);
    var page=fbsPollCandidates_({client:cfg.client,start_row:cursor,page_rows:3000,stale_hours:staleHours});
    if(page.client!==cfg.client||!Array.isArray(page.candidates))throw Error('FBS_WATCHDOG_SCAN_SCHEMA');
    selected=selected.concat(fbsWdSelect_(page.candidates,duplicates,limit-selected.length));
    pages++;scanned+=Number(page.scanned||0);
    var next=page.next_row;
    if(next!==null&&(!Number.isInteger(next)||next<=cursor))throw Error('FBS_WATCHDOG_CURSOR');
    // Rotate through canonical pages. Missing source rows never gain freshness,
    // but do not prevent the remainder of the queue from receiving attention.
    cursor=next===null?2:next;
  }
  return {candidates:selected,next:cursor,pages:pages,scanned:scanned,duplicates:duplicates.size,capacity_state:p.capacity_state};
}
function fbsWdParse_(rows,response,observedAt){
  if(!response||!Array.isArray(response.orders)||response.orders.length>rows.length)throw Error('FBS_WATCHDOG_SOURCE_SCHEMA');
  var byId=new Map(rows.map(x=>[String(x.id),x])),seen=new Set(),out=[];
  if(byId.size!==rows.length)throw Error('FBS_WATCHDOG_DUPLICATE_REQUEST');
  response.orders.forEach(r=>{
    var id=String(r.id||''),seller=String(r.supplierStatus||''),wb=String(r.wbStatus||'');
    if(!byId.has(id)||seen.has(id))throw Error('FBS_WATCHDOG_SOURCE_SCOPE');
    seen.add(id);
    if(!Object.prototype.hasOwnProperty.call(FBS_STATUS_POLL_SELLER,seller)||!Object.prototype.hasOwnProperty.call(FBS_STATUS_POLL_WB,wb))return;
    out.push({id:id,row:byId.get(id).row,supplierStatus:seller,wbStatus:wb,observedAt:observedAt});
  });
  return {observations:out,missing:rows.length-out.length};
}
function fbsWdObserve_(cfg,rows,started){
  if(!rows.length||rows.length>200)throw Error('FBS_WATCHDOG_BATCH');
  if(Date.now()-started>220000)throw Error('FBS_WATCHDOG_SOURCE_TIMEOUT');
  var token=fbsWdToken_(cfg),ids=rows.map(x=>{var n=Number(x.id);if(!Number.isSafeInteger(n))throw Error('FBS_WATCHDOG_ID_RANGE');return n;});
  var response;
  try {response=UrlFetchApp.fetch('https://marketplace-api.wildberries.ru/api/v3/orders/status',
    {method:'post',contentType:'application/json',headers:{Authorization:token,Accept:'application/json'},payload:JSON.stringify({orders:ids}),muteHttpExceptions:true});}
  catch(e){throw Error('FBS_WATCHDOG_SOURCE_NETWORK');}
  var status=response.getResponseCode();
  if(status!==200)throw Error([400,401,403,429,500,502,503,504].includes(status)?'FBS_WATCHDOG_HTTP_'+status:'FBS_WATCHDOG_HTTP_OTHER');
  var data;try{data=JSON.parse(response.getContentText());}catch(e){throw Error('FBS_WATCHDOG_SOURCE_JSON');}
  return fbsWdParse_(rows,data,new Date().toISOString());
}
function fbsWdProbe_(cfg){
  var started=Date.now(),scan=fbsWdScan_(cfg,2,20,3,0,started);
  if(!scan.candidates.length)throw Error('FBS_WATCHDOG_NO_ELIGIBLE');
  var checked=fbsWdObserve_(cfg,scan.candidates,started);
  if(checked.missing||checked.observations.length!==scan.candidates.length)throw Error('FBS_WATCHDOG_PROBE_PARTIAL');
  return {ok:true,action:'fbs_status_watchdog_probe',client:cfg.client,probe:true,requested:scan.candidates.length,matched:checked.observations.length,scanned:scan.scanned,native_writes:0};
}
function fbsWdKey_(cfg,suffix){return 'FBS_STATUS_WATCHDOG_'+suffix+'_'+cfg.client;}
function fbsWdActive_(props,key){
  var value;try{value=JSON.parse(props.getProperty(key)||'null');}catch(e){throw Error('FBS_WATCHDOG_LEASE_SCHEMA');}
  return value&&Number(value.expiresAt)>Date.now();
}
function fbsWdClaim_(cfg,props){
  var lock=LockService.getUserLock(),key=fbsWdKey_(cfg,'RUN_LEASE');
  if(!lock.tryLock(10000))return null;
  try{
    if(fbsWdActive_(props,key)||fbsWdActive_(props,'GITHUB_FBS_INGEST_LEASE_'+cfg.client))return null;
    var token=Utilities.getUuid();props.setProperty(key,JSON.stringify({token:token,expiresAt:Date.now()+7*60000}));return token;
  }finally{lock.releaseLock();}
}
function fbsWdRelease_(cfg,props,token){
  var lock=LockService.getUserLock(),key=fbsWdKey_(cfg,'RUN_LEASE');
  if(lock.tryLock(10000)){try{var v=JSON.parse(props.getProperty(key)||'null');if(v&&v.token===token)props.deleteProperty(key);}finally{lock.releaseLock();}}
}
function fbsWdSafe_(e){
  var m=String(e&&e.message||'').match(/(?:^|\b)(FBS_WATCHDOG_[A-Z0-9_]+|FBS_POLL_[A-Z0-9_]+|GITHUB_FBS_LOCK_BUSY)(?:\b|$)/);
  return m?m[1]:'FBS_WATCHDOG_INTERNAL';
}
function fbsWdRecord_(cfg,props,status,values){
  var result={status:status,observed_at:new Date().toISOString(),scanned:Number(values&&values.scanned||0),selected:Number(values&&values.selected||0),
    checked:Number(values&&values.checked||0),changed:Number(values&&values.changed||0),missing:Number(values&&values.missing||0)};
  if(values&&Number.isSafeInteger(values.grid_headroom)){
    result.grid_headroom=values.grid_headroom;result.capacity_max_events=values.capacity_max_events;
    result.capacity_ingest_reserve=FBS_CAPACITY_INGEST_RESERVE_V1;
    result.grid_capacity_warning=values.grid_headroom<=50000;result.grid_performance_warning=values.grid_performance_warning===true;result.grid_soft_cap=values.grid_soft_cap;
    result.capacity_paused=status==='FBS_WATCHDOG_GRID_CAPACITY';result.capacity_limited=!!values.capacity_limited;
    props.setProperty(fbsWdKey_(cfg,'LAST_CAPACITY'),JSON.stringify({checked_at:result.observed_at,grid_headroom:result.grid_headroom,
      reserve_cells:result.capacity_ingest_reserve,max_events:result.capacity_max_events,warning:result.grid_capacity_warning,performance_warning:result.grid_performance_warning,soft_cap:result.grid_soft_cap,paused:result.capacity_paused,limited:result.capacity_limited}));
  }
  if(status==='READBACK_PASS'&&result.checked>0)props.setProperty(fbsWdKey_(cfg,'LAST_FULL_VERIFIED'),JSON.stringify(result));
  props.setProperty(fbsWdKey_(cfg,'LAST'),JSON.stringify(result));return result;
}
function fbsWdRun_(client){
  var cfg=fbsWdConfig_(client),props=PropertiesService.getScriptProperties(),started=Date.now();
  if(props.getProperty(fbsWdKey_(cfg,'ENABLED'))!=='1')return;
  var lease=fbsWdClaim_(cfg,props);if(!lease)return fbsWdRecord_(cfg,props,'SKIPPED_ACTIVE_LEASE',{});
  var stats={};
  try{
    var cursor=Number(props.getProperty(fbsWdKey_(cfg,'CURSOR'))||2);
    // Exact current native per-ID W, not stale history timestamps or a mere
    // GitHub run success, gates every observation. Four bounded rotating pages.
    var scan=fbsWdScan_(cfg,cursor,4,200,0.75,started);
    stats.scanned=scan.scanned;stats.selected=scan.candidates.length;
    if(!scan.candidates.length){props.setProperty(fbsWdKey_(cfg,'CURSOR'),String(scan.next));return fbsWdRecord_(cfg,props,'NO_STALE_CANDIDATES_IN_PAGE',stats);}
    if(fbsWdActive_(props,'GITHUB_FBS_INGEST_LEASE_'+cfg.client))return fbsWdRecord_(cfg,props,'SKIPPED_ACTIVE_INGEST',stats);
    if(cfg.client==='SANYCH'){
      var cap=fbsCapacityPlan_(scan.capacity_state,0,scan.candidates.length,FBS_CAPACITY_INGEST_RESERVE_V1,false);
      stats.grid_headroom=cap.headroom;stats.capacity_max_events=cap.maxEvents;stats.grid_performance_warning=cap.performance_warning;stats.grid_soft_cap=cap.cellLimit;
      // Worst case every observed order changes status; reserve room for
      // order ingestion. Do not ask WB for observations we cannot persist.
      if(cap.maxEvents<=0)return fbsWdRecord_(cfg,props,'FBS_WATCHDOG_GRID_CAPACITY',stats);
      if(cap.maxEvents<scan.candidates.length){stats.capacity_limited=true;scan.candidates=scan.candidates.slice(0,cap.maxEvents);}
      stats.selected=scan.candidates.length;
    }
    var observed=fbsWdObserve_(cfg,scan.candidates,started);stats.missing=observed.missing;
    if(observed.observations.length){
      if(Date.now()-started>240000)throw Error('FBS_WATCHDOG_APPLY_TIMEOUT');
      var applied=fbsPollApply_({client:cfg.client,source:'wb_marketplace_status',observations:observed.observations});
      if(!applied.ok){if(applied.error==='GITHUB_FBS_LOCK_BUSY')return fbsWdRecord_(cfg,props,'SKIPPED_ACTIVE_INGEST',stats);throw Error('FBS_WATCHDOG_APPLY_REJECTED');}
      if(applied.state_readback!==true||applied.history_readback!==true||applied.received!==observed.observations.length)throw Error('FBS_WATCHDOG_READBACK');
      stats.checked=applied.checked;stats.changed=applied.changed;
    }
    // A capacity-limited batch must not abandon the unsent candidates on this page.
    if(!stats.capacity_limited)props.setProperty(fbsWdKey_(cfg,'CURSOR'),String(scan.next));
    return fbsWdRecord_(cfg,props,observed.missing?'PARTIAL_SOURCE':'READBACK_PASS',stats);
  }catch(e){return fbsWdRecord_(cfg,props,fbsWdSafe_(e),stats);}
  finally{try{fbsWdRelease_(cfg,props,lease);}catch(e){}}
}
function fbsStatusWatchdogSanych_(){return fbsWdRun_('SANYCH');}
function fbsStatusWatchdogAir_(){return fbsWdRun_('AIR');}
function fbsStatusWatchdogHozy_(){return fbsWdRun_('HOZYAYUSHKA');}
function fbsWdTriggers_(cfg){return ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()===cfg.handler);}
function fbsWdStatus_(cfg){
  var props=PropertiesService.getScriptProperties(),last,verified,capacity;
  function read(suffix){try{return JSON.parse(props.getProperty(fbsWdKey_(cfg,suffix))||'null');}catch(e){return null;}}
  last=read('LAST');verified=read('LAST_FULL_VERIFIED');capacity=read('LAST_CAPACITY');
  return {ok:true,action:'fbs_status_watchdog_status',client:cfg.client,trigger_count:fbsWdTriggers_(cfg).length,
    enabled:props.getProperty(fbsWdKey_(cfg,'ENABLED'))==='1',last:last,last_full_verified:verified,capacity:capacity};
}
function fbsWdInstall_(cfg,b){
  if(b.confirm!=='FBS_STATUS_WATCHDOG_V1')throw Error('FBS_WATCHDOG_CONFIRM');
  fbsWdProbe_(cfg); // re-prove exact account source immediately before install
  var props=PropertiesService.getScriptProperties(),lock=LockService.getUserLock();
  if(!lock.tryLock(10000))throw Error('FBS_WATCHDOG_INSTALL_BUSY');
  try{
    var count=fbsWdTriggers_(cfg).length;
    if(count>1)throw Error('FBS_WATCHDOG_DUP_TRIGGER');
    if(count===0)ScriptApp.newTrigger(cfg.handler).timeBased().everyMinutes(15).create();
    if(fbsWdTriggers_(cfg).length!==1)throw Error('FBS_WATCHDOG_INSTALL_READBACK');
    if(!props.getProperty(fbsWdKey_(cfg,'CURSOR')))props.setProperty(fbsWdKey_(cfg,'CURSOR'),'2');
    props.setProperty(fbsWdKey_(cfg,'ENABLED'),'1');
    return {ok:true,action:'fbs_status_watchdog_install',client:cfg.client,trigger_count:1,interval_minutes:15,stale_minutes:45};
  }finally{lock.releaseLock();}
}
function fbsWdCapacityProbe_(cfg){
  if(cfg.client!=='SANYCH')throw Error('FBS_WATCHDOG_CAPACITY_SCOPE');
  var state=fbsCapacityRead_(cfg.client,FBS_STATUS_POLL_BOOKS.SANYCH),cap=fbsCapacityPlan_(state,0,200,FBS_CAPACITY_INGEST_RESERVE_V1,false),status=fbsWdStatus_(cfg);
  // Read-only metadata+trigger/property proof: no WB request, no SpreadsheetApp
  // open, no action that writes state/history/lease/cursor or installs timers.
  return {ok:true,action:'fbs_status_capacity_probe',client:cfg.client,native_writes:0,source_requests:0,
    allocated_cells:state.allocated,headroom:cap.headroom,order_rows:state.orderRows,order_columns:state.orderCols,
    history_rows:state.historyRows,history_columns:state.historyCols,tail_proof:state.tail_proof,
    reserve_cells:FBS_CAPACITY_INGEST_RESERVE_V1,max_events:cap.maxEvents,warning:cap.headroom<=50000,soft_cap:cap.cellLimit,performance_warning:cap.performance_warning,performance_warning_threshold:FBS_CAPACITY_PERFORMANCE_WARNING_V1,
    trigger_count:status.trigger_count,enabled:status.enabled,last_status:status.last?status.last.status:null,
    last_observed_at:status.last?status.last.observed_at:null};
}
function fbsWdDispatch_(action,b){
  var cfg=fbsWdConfig_(b.client);
  if(action==='fbs_status_capacity_probe')return fbsWdCapacityProbe_(cfg);
  if(action==='fbs_status_watchdog_probe')return fbsWdProbe_(cfg);
  if(action==='fbs_status_watchdog_status')return fbsWdStatus_(cfg);
  if(action==='fbs_status_watchdog_install')return fbsWdInstall_(cfg,b);
  throw Error('FBS_WATCHDOG_ROUTE');
}
// END FBS_STATUS_NATIVE_WATCHDOG_V1
// BEGIN OZON_RECEIPT_COHORT_AGGREGATE_V1
const OZON_RC_AGG_SCHEMA='OZON_RECEIPT_COHORT_AGGREGATE_V1';
function ozRcNeed_(v,code){if(!v)throw Error('OZON_RC_'+code);}
function ozRcDate_(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().slice(0,10)===x;}
function ozRcShift_(d,n){return new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);}
function ozRcInt_(x){return typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;}
function ozRcSku_(x){return typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x);}
function ozRcHex_(bytes){return bytes.map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');}
function ozRcParse_(b,now){
  var c=String(b.target_cabinet||''),cfg=SMC_OZON_LIGHT_V1[c],a=b.canonical,mode=b.mode,ts=b.observed_at;
  ozRcNeed_(cfg&&['PROBE','COMPACT_LIVE'].includes(mode)&&b.source===OZON_RC_AGG_SCHEMA&&b.complete===true&&JSON.stringify(b.completed_accounts)===JSON.stringify([c]),'SCOPE');
  ozRcNeed_(Array.isArray(a)&&a.length===11&&a[0]===OZON_RC_AGG_SCHEMA&&a[1]===c,'CANONICAL');
  ozRcNeed_(typeof ts==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(ts)&&isFinite(Date.parse(ts))&&Date.parse(ts)<=now+60000&&now-Date.parse(ts)<2*3600000,'STAMP');
  var today=Utilities.formatDate(new Date(Date.parse(ts)),'Europe/Moscow','yyyy-MM-dd');
  var rf=a[2],rt=a[3],cf=a[4],ct=a[5],stats=a[6],rr=a[7],rc=a[8],cr=a[9],cc=a[10];
  ozRcNeed_([rf,rt,cf,ct].every(ozRcDate_)&&rt===today&&rf===ozRcShift_(rt,-30)&&cf===rf&&ct===ozRcShift_(rt,-14),'WINDOW');
  ozRcNeed_(Array.isArray(stats)&&stats.length===8&&stats.every(ozRcInt_)&&stats[0]>0&&stats[0]===stats[1]&&stats[2]<=stats[0]&&stats[3]>=stats[2]&&stats[4]<=stats[3],'ACCOUNT_PROOF');
  ozRcNeed_([rr,rc,cr,cc].every(Array.isArray)&&rr.length<=20000&&cr.length<=20000&&rc.length===31&&cc.length===17,'ROW_LIMIT');
  var seen=new Set(),rByDay=new Map(),cByDay=new Map(),rTotal=0,rUnknown=0;
  rr.forEach(r=>{
    ozRcNeed_(Array.isArray(r)&&r.length===4&&ozRcDate_(r[0])&&r[0]>=rf&&r[0]<=rt&&(r[1]===''||ozRcDate_(r[1])&&r[1]<=r[0])&&ozRcSku_(r[2])&&ozRcInt_(r[3])&&r[3]>0,'RECEIPT_ROW');
    var k=JSON.stringify(r.slice(0,3));ozRcNeed_(!seen.has(k),'RECEIPT_DUP');seen.add(k);
    var d=rByDay.get(r[0])||[0,0,0];d[0]+=r[3];d[r[1]?1:2]+=r[3];rByDay.set(r[0],d);rTotal+=r[3];if(!r[1])rUnknown+=r[3];
  });
  ozRcNeed_(rTotal===stats[3]&&rUnknown===stats[4],'RECEIPT_TOTAL');
  rc.forEach((r,i)=>{
    ozRcNeed_(Array.isArray(r)&&r.length===5&&r[0]===ozRcShift_(rf,i)&&r[1]===(r[0]===rt?'CURRENT_PARTIAL':'FULL_CLOSED')&&r.slice(2).every(ozRcInt_)&&JSON.stringify(r.slice(2))===JSON.stringify(rByDay.get(r[0])||[0,0,0]),'RECEIPT_COVERAGE');
  });
  seen.clear();cr.forEach(r=>{
    ozRcNeed_(Array.isArray(r)&&r.length===8&&ozRcDate_(r[0])&&r[0]>=cf&&r[0]<=ct&&ozRcSku_(r[1])&&r.slice(2).every(ozRcInt_)&&r[2]+r[3]+r[4]>0&&r[5]<=r[2]&&r[6]<=r[3]&&r[7]<=r[4],'COHORT_ROW');
    var k=JSON.stringify(r.slice(0,2));ozRcNeed_(!seen.has(k),'COHORT_DUP');seen.add(k);
    var d=cByDay.get(r[0])||[0,0,0,0,0,0];r.slice(2).forEach((v,i)=>d[i]+=v);cByDay.set(r[0],d);
  });
  var postings=0;cc.forEach((r,i)=>{
    ozRcNeed_(Array.isArray(r)&&r.length===8&&r[0]===ozRcShift_(cf,i)&&r.slice(1).every(ozRcInt_)&&JSON.stringify(r.slice(2))===JSON.stringify(cByDay.get(r[0])||[0,0,0,0,0,0]),'COHORT_COVERAGE');postings+=r[1];
  });
  ozRcNeed_(postings===stats[5],'COHORT_TOTAL');
  var digest=sellmonitorGithubSha256Hex_(JSON.stringify(a)),sig=ozRcHex_(Utilities.computeHmacSha256Signature(digest+'|'+ts+'|'+mode,String(b.token||'')));
  ozRcNeed_(digest===b.source_digest&&sig===b.signature,'AUTH_DIGEST');
  var lookup=new Map(rc.map(r=>[r[0],r[1]]));
  var specs=[
    {name:'API_Отказы_Получение_Срезы',head:['Срез ID','Кабинет','Дата возврата API МСК','Дата заказа МСК','SKU','Отказы при получении, шт','Покрытие','Наблюдение UTC','Источник'],stamp:7,key:r=>JSON.stringify(r.slice(0,5)),rows:rr.map(r=>[digest,c,r[0],r[1],r[2],r[3],lookup.get(r[0]),ts,'Ozon Seller /v1/returns/list; explicit receipt reason; source return date'])},
    {name:'API_Отказы_Получение_Контроль',head:['Срез ID','Кабинет','Дата возврата API МСК','Покрытие','Отказы шт','С датой заказа','Без даты заказа','Строки возвратов в источнике','Подтверждённый кабинет строк','Наблюдение UTC','Источник'],stamp:9,key:r=>JSON.stringify(r.slice(0,3)),rows:rc.map(r=>[digest,c,...r,stats[0],stats[1],ts,'Ozon Seller /v1/returns/list; complete source pagination'])},
    {name:'API_Когорты_Заказов_Срезы',head:['Срез ID','Кабинет','Дата заказа МСК','SKU','Доставлено шт','Отменено шт','Не завершено шт','Отказы внутри доставленных','Отказы внутри отменённых','Отказы внутри незавершённых','Покрытие','Наблюдение UTC','Источник'],stamp:11,key:r=>JSON.stringify(r.slice(0,4)),rows:cr.map(r=>[digest,c,...r,'MATURE_STATUS_OBSERVATION_NOT_NET_BUYOUT',ts,'Ozon Seller FBO/FBS current posting status; original processing date'])},
    {name:'API_Когорты_Заказов_Контроль',head:['Срез ID','Кабинет','Дата заказа МСК','Уникальных отправлений','Доставлено шт','Отменено шт','Не завершено шт','Отказы внутри доставленных','Отказы внутри отменённых','Отказы внутри незавершённых','Дубли отправлений устранены*','Несовпадения связи отказа*','Покрытие','Наблюдение UTC','Источник'],stamp:13,key:r=>JSON.stringify(r.slice(0,3)),rows:cc.map(r=>[digest,c,...r,stats[6],stats[7],'MATURE_STATUS_OBSERVATION_NOT_NET_BUYOUT',ts,'Ozon Seller complete FBO/FBS source; *scope-wide metadata'])}
  ];
  return {cfg,c,mode,ts,digest,specs};
}
function ozRcEqual_(actual,expected,stamp,ignoreStamp){
  var norm=(r,i)=>r[i]===undefined||r[i]===null?'':r[i];
  return actual.length===expected.length&&actual.every((r,i)=>expected[i].every((v,k)=>(ignoreStamp&&k===stamp)?typeof r[k]==='string'&&isFinite(Date.parse(r[k])):norm(r,k)===v));
}
function ozRcPublish_(b){
  var p=ozRcParse_(b,Date.now());
  return sellmonitorGithubWithOzonSummaryLock_(p.c,'publish_ozon_receipt_cohort_aggregate',function(){
    var meta=Sheets.Spreadsheets.get(p.cfg.id,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties))'});
    ozRcNeed_(meta.spreadsheetId===p.cfg.id,'TARGET');
    var props=new Map((meta.sheets||[]).map(x=>[x.properties.title,x.properties])),ids=new Set([...props.values()].map(x=>x.sheetId)),cells=[...props.values()].reduce((s,x)=>s+x.gridProperties.rowCount*x.gridProperties.columnCount,0);
    var staged=[],existingSnapshot=false,latest=0;
    p.specs.forEach(t=>{
      var sheet=props.get(t.name),values=[];
      if(sheet){
        ozRcNeed_(sheet.gridProperties.columnCount>=t.head.length,'EXISTING_WIDTH');
        var col='';for(var n=t.head.length;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
        values=Sheets.Spreadsheets.Values.get(p.cfg.id,"'"+t.name+"'!A1:"+col,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
        ozRcNeed_(values.length>0&&JSON.stringify(values[0])===JSON.stringify(t.head),'EXISTING_HEADER');
        var seen=new Set();
        values.slice(1).forEach(r=>{
          ozRcNeed_(Array.isArray(r)&&typeof r[0]==='string'&&/^[a-f0-9]{64}$/.test(r[0])&&r[1]===p.c&&isFinite(Date.parse(r[t.stamp])),'EXISTING_SCOPE');
          var k=t.key(r);ozRcNeed_(!seen.has(k),'EXISTING_DUP');seen.add(k);latest=Math.max(latest,Date.parse(r[t.stamp]));
          if(r[0]===p.digest)existingSnapshot=true;
        });
      }
      staged.push({t,sheet,values});
    });
    if(existingSnapshot){
      staged.forEach(x=>{
        var actual=x.values.slice(1).filter(r=>r[0]===p.digest);
        ozRcNeed_(ozRcEqual_(actual,x.t.rows,x.t.stamp,true),'IDEMPOTENT_READBACK');
      });
      return {ok:true,action:'publish_ozon_receipt_cohort_aggregate',cabinet:p.c,probe:p.mode==='PROBE',idempotent:true,readback:p.mode!=='PROBE',existing_readback_verified:true,new_rows:0,native_writes:0,source_digest:p.digest};
    }
    ozRcNeed_(Date.parse(p.ts)>=latest,'STALE_SNAPSHOT');
    var requests=[],checks=[],newRows=0;
    function userCell(value){return {userEnteredValue:typeof value==='number'?{numberValue:value}:{stringValue:String(value)}};}
    staged.forEach(x=>{
      var t=x.t,sheet=x.sheet,rows=t.rows,start=x.values.length,sid;
      if(!sheet){
        do{sid=1000000000+Math.floor(Math.random()*1000000000);}while(ids.has(sid));ids.add(sid);
        var needed=Math.max(2,rows.length+1);cells+=needed*t.head.length;
        requests.push({addSheet:{properties:{sheetId:sid,title:t.name,hidden:true,gridProperties:{rowCount:needed,columnCount:t.head.length,frozenRowCount:1}}}});
        rows=[t.head,...rows];start=0;
      }else{
        sid=sheet.sheetId;
        if(start+rows.length>sheet.gridProperties.rowCount){
          var extra=start+rows.length-sheet.gridProperties.rowCount;cells+=extra*sheet.gridProperties.columnCount;
          requests.push({appendDimension:{sheetId:sid,dimension:'ROWS',length:extra}});
        }
      }
      newRows+=t.rows.length;
      if(rows.length){
        requests.push({updateCells:{start:{sheetId:sid,rowIndex:start,columnIndex:0},rows:rows.map(r=>({values:r.map(userCell)})),fields:'userEnteredValue'}});
        var col='';for(var n=t.head.length;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
        checks.push({range:"'"+t.name+"'!A"+(start+1)+":"+col+(start+rows.length),expected:rows});
      }
    });
    ozRcNeed_(cells<=9900000,'GRID_LIMIT');
    ozRcNeed_(JSON.stringify(requests).length<=5*1024*1024,'NATIVE_REQUEST_LIMIT');
    if(p.mode==='PROBE')return {ok:true,action:'publish_ozon_receipt_cohort_aggregate',cabinet:p.c,probe:true,idempotent:false,readback:false,new_rows:newRows,native_writes:0,source_digest:p.digest};
    // One atomic Advanced Sheets request; append only, no archive or visible
    // RNP cells changed, no prior snapshot deleted or overwritten.
    if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},p.cfg.id);
    var got=Sheets.Spreadsheets.Values.batchGet(p.cfg.id,{ranges:checks.map(x=>x.range),valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
    ozRcNeed_(got.length===checks.length,'READBACK_COUNT');
    checks.forEach((x,i)=>ozRcNeed_(ozRcEqual_(got[i].values||[],x.expected,-1,false),'NATIVE_READBACK'));
    return {ok:true,action:'publish_ozon_receipt_cohort_aggregate',cabinet:p.c,probe:false,idempotent:false,readback:true,new_rows:newRows,native_writes:newRows,source_digest:p.digest};
  });
}
// END OZON_RECEIPT_COHORT_AGGREGATE_V1


// BEGIN OZON_LIGHT_ORDERS_FRESHNESS_PROBE_V1
function ozLightOrdersFreshnessProbe_(body) {
  // Existing sellmonitorGithubWebAuth_ has already validated this action.
  // Never accept a spreadsheet locator, raw range, account ID, date or write mode.
  var action='ozon_light_orders_freshness_probe',c=body&&body.target_cabinet;
  var fail=function(code){return {ok:false,action:action,error:code};};
  if(typeof c!=='string'||!['1','2'].includes(c)||!body||body.action!==action||
     Object.keys(body).some(function(k){return !['token','key','action','target_cabinet'].includes(k);}))return fail('OZON_FRESHNESS_SCOPE');
  var cfg=SMC_OZON_LIGHT_V1[c],now=new Date(),today=Utilities.formatDate(now,'Europe/Moscow','yyyy-MM-dd');
  var head=['Дата','Заказы','Отправления','Штук','SKU','Строки','Статус','Срез UTC','Сумма заказов, ₽ (полное покрытие)','Единиц с подтверждённой ценой','Строк с полной ценой','Покрытие суммы','Срез цены UTC'];
  function key(v){
    if(v instanceof Date&&!isNaN(v.getTime()))return Utilities.formatDate(v,'Europe/Moscow','yyyy-MM-dd');
    if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)return '';
    return v;
  }
  function stamp(v){
    var d;
    if(v instanceof Date)d=v;
    else if(typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v))d=new Date(v);
    else return null;
    if(!Number.isFinite(d.getTime())||d.getTime()>now.getTime()+60000)return null;
    return d;
  }
  var nativeStage='TARGET',sh=null,last=null;
  try{
    if(!cfg||!cfg.id)return fail('OZON_FRESHNESS_TARGET');
    nativeStage='OPEN';var ss=SpreadsheetApp.openById(cfg.id);
    if(ss.getId()!==cfg.id)return fail('OZON_FRESHNESS_TARGET');
    nativeStage='SHEET';sh=ss.getSheetByName('API_Заказы_магазин');
    if(!sh||sh.getMaxColumns()<head.length)return fail('OZON_FRESHNESS_SCHEMA');
    nativeStage='HEADER';if(JSON.stringify(sh.getRange(1,1,1,head.length).getValues()[0])!==JSON.stringify(head))return fail('OZON_FRESHNESS_HEADER');
    nativeStage='BOUNDS';last=sh.getLastRow();
    if(!Number.isInteger(last)||last<1||last>2000)return fail('OZON_FRESHNESS_BOUNDS');
    var seen=new Set(),at=0;
    // Read keys only, never order quantities, prices, sales or individual postings.
    if(last>1){
      nativeStage='AXIS';var keys=sh.getRange(2,1,last-1,1).getValues();
      if(keys.length!==last-1)return fail('OZON_FRESHNESS_READ');
      for(var i=0;i<keys.length;i++){
        var raw=keys[i][0];if(raw===''||raw===null)return fail('OZON_FRESHNESS_BAD_AXIS');
        var k=key(raw);
        if(!k||k>today||seen.has(k))return fail('OZON_FRESHNESS_BAD_AXIS');
        seen.add(k);if(k===today)at=i+2;
      }
    }
    var out={ok:true,action:action,target:'LIGHT',cabinet:c,today:today,native_readback:true,
      checked_at:now.toISOString(),row_found:!!at,state:'TODAY_ROW_MISSING',observed_at:null,price_state:null,price_observed_at:null};
    if(!at)return out;
    nativeStage='STATUS';var state=sh.getRange(at,7,1,2).getValues()[0];
    nativeStage='PRICE';var price=sh.getRange(at,12,1,2).getValues()[0],d=stamp(state[1]);
    if(!['CURRENT','ABSENT_IN_COMPLETE_EXPORT'].includes(state[0])||!d||Utilities.formatDate(d,'Europe/Moscow','yyyy-MM-dd')!==today)return fail('OZON_FRESHNESS_CURRENT_ROW');
    var priceState=price[0],pd=price[1]===''||price[1]===null?null:stamp(price[1]);
    if(!['COMPLETE_RUB','PARTIAL_RUB','LEGACY_V2','ABSENT_PRICE'].includes(priceState))return fail('OZON_FRESHNESS_PRICE_STATUS');
    if((priceState==='LEGACY_V2'&&price[1]!==''&&price[1]!==null)||
       (priceState!=='LEGACY_V2'&&!pd)||(pd&&pd.getTime()>d.getTime()+60000))return fail('OZON_FRESHNESS_PRICE_STAMP');
    // Verify the exact same key/stamp again to reject a concurrently moving row.
    nativeStage='RECHECK';var again=sh.getRange(at,7,1,2).getValues()[0],againDate=stamp(again[1]);
    if(key(sh.getRange(at,1,1,1).getValues()[0][0])!==today||again[0]!==state[0]||!againDate||againDate.getTime()!==d.getTime())return fail('OZON_FRESHNESS_CHANGED_DURING_READ');
    nativeStage='RETURN';out.state=state[0];out.observed_at=d.toISOString();out.price_state=priceState;out.price_observed_at=pd?pd.toISOString():null;out.read_path='SPREADSHEET_APP';
    return out;
  }catch(e){return advancedFallback(nativeStage,sh,last);} // Stage codes only, no raw exception/IDs.

  function advancedFallback(stage, sheet, nativeLast){
    var fallbackStage='BOUNDS';
    function failed(code){
      var x=fail(code);x.native_stage=stage;x.fallback_stage=fallbackStage;return x;
    }
    try{
      // Do not infer the occupied row bound from the date column alone: a stray non-date
      // value elsewhere would be missed. Reuse an independently observed native last row.
      if(nativeLast===null&&sheet)nativeLast=sheet.getLastRow();
      if(!Number.isInteger(nativeLast)||nativeLast<1||nativeLast>2000)
        return failed('OZON_FRESHNESS_NATIVE_READ_FAILED');
      var tab="'API_Заказы_магазин'!";
      function get(ranges){
        var res=Sheets.Spreadsheets.Values.batchGet(cfg.id,{ranges:ranges.map(function(r){return tab+r;}),
          valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'});
        if(!res||res.spreadsheetId!==cfg.id||!Array.isArray(res.valueRanges)||res.valueRanges.length!==ranges.length)
          throw Error('OZON_FRESHNESS_BATCH_SCOPE');
        return res.valueRanges.map(function(r){return r.values||[];});
      }
      function advancedKey(x){
        if(typeof x==='number'&&Number.isFinite(x)&&x>0){
          var d=new Date((Math.floor(x)-25569)*86400000);
          return Number.isFinite(d.getTime())?d.toISOString().slice(0,10):'';
        }
        return key(x);
      }
      fallbackStage='HEADER_AXIS';
      var arr=get(nativeLast>1?['A1:M1','A2:A'+nativeLast]:['A1:M1']);
      if(JSON.stringify(arr[0][0])!==JSON.stringify(head))return failed('OZON_FRESHNESS_HEADER');
      var dates=arr[1]||[],set=new Set(),at=0;
      if(dates.length!==nativeLast-1)return failed('OZON_FRESHNESS_READ');
      for(var i=0;i<dates.length;i++){
        var k=advancedKey(dates[i][0]);
        if(!k||k>today||set.has(k))return failed('OZON_FRESHNESS_BAD_AXIS');
        set.add(k);if(k===today)at=i+2;
      }
      var out={ok:true,action:action,target:'LIGHT',cabinet:c,today:today,native_readback:true,
        checked_at:now.toISOString(),row_found:!!at,state:'TODAY_ROW_MISSING',observed_at:null,price_state:null,price_observed_at:null,
        read_path:'ADVANCED_VALUES',native_stage:stage};
      if(!at)return out;
      fallbackStage='STATUS_PRICE';
      arr=get(['G'+at+':H'+at,'L'+at+':M'+at]);
      var state=arr[0][0]||[],price=arr[1][0]||[],d=stamp(state[1]);
      if(price.length<2)price[1]='';
      if(!['CURRENT','ABSENT_IN_COMPLETE_EXPORT'].includes(state[0])||!d||Utilities.formatDate(d,'Europe/Moscow','yyyy-MM-dd')!==today)
        return failed('OZON_FRESHNESS_CURRENT_ROW');
      var ps=price[0],pd=price[1]===''||price[1]===null?null:stamp(price[1]);
      if(!['COMPLETE_RUB','PARTIAL_RUB','LEGACY_V2','ABSENT_PRICE'].includes(ps))return failed('OZON_FRESHNESS_PRICE_STATUS');
      if((ps==='LEGACY_V2'&&price[1]!==''&&price[1]!==null)||(ps!=='LEGACY_V2'&&!pd)||(pd&&pd.getTime()>d.getTime()+60000))
        return failed('OZON_FRESHNESS_PRICE_STAMP');
      fallbackStage='RECHECK';
      arr=get(['A'+at,'G'+at+':H'+at]);
      var again=arr[1][0]||[],againDate=stamp(again[1]);
      if(advancedKey((arr[0][0]||[])[0])!==today||again[0]!==state[0]||!againDate||againDate.getTime()!==d.getTime())
        return failed('OZON_FRESHNESS_CHANGED_DURING_READ');
      out.state=state[0];out.observed_at=d.toISOString();out.price_state=ps;out.price_observed_at=pd?pd.toISOString():null;
      return out;
    }catch(ignored){return failed('OZON_FRESHNESS_NATIVE_READ_FAILED');}
  }
}
// END OZON_LIGHT_ORDERS_FRESHNESS_PROBE_V1



// BEGIN OZON_LIGHT_ORDERS_ATOMIC_PLAN_V1
const OZA_V1=Object.freeze({
  control:'API_Контроль_заказов_атомарно',head:['Кабинет','Начало','Конец','Срез UTC','Ключ источника','SHA проекции','Состояние'],
  allowed:[6,7,8,9,26,28],maxRows:6000,maxReadCells:250000,maxRequests:900,maxCells:20000,maxBytes:1200000
});
function ozaFail_(code){throw Error('OZA_'+code);}
function ozaPad_(r,w){return Array.from({length:w},(_,i)=>r&&r[i]!=null?r[i]:'');}
function ozaEq_(a,b){return a===b||(typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<1e-7);}
function ozaRowEq_(a,b,w){return ozaPad_(a,w).every((x,i)=>ozaEq_(x,ozaPad_(b,w)[i]));}
function ozaCol_(n){let s='';for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
function ozaA1_(n,w,rows){return "'"+n.replace(/'/g,"''")+"'!A1:"+ozaCol_(w)+rows;}
function ozaCell_(v){
  if(v===''||v===null||v===undefined)return {};
  if(typeof v==='number'&&Number.isFinite(v))return {userEnteredValue:{numberValue:v}};
  if(typeof v==='boolean')return {userEnteredValue:{boolValue:v}};
  if(typeof v==='string'&&!v.startsWith('='))return {userEnteredValue:{stringValue:v}};
  ozaFail_('VALUE_TYPE_OR_FORMULA');
}
// Strict native reads: two bounded batchGets; no SpreadsheetApp calculation/write.
function ozaLoad_(p){
  let start=Date.now(),id=p.cfg.id,meta=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties,hidden))'});
  if(meta.spreadsheetId!==id||!Array.isArray(meta.sheets))ozaFail_('TARGET');
  let by=new Map(),ids=new Set();meta.sheets.forEach(x=>{let q=x.properties;if(!q||by.has(q.title)||ids.has(q.sheetId))ozaFail_('META');by.set(q.title,q);ids.add(q.sheetId);});
  let wanted=p.tables.map(t=>[t[0],t[1].length]).concat([['Дни',29],['Недели',29],['Месяцы',29]]);
  let ctl=by.get(OZA_V1.control);if(ctl)wanted.push([OZA_V1.control,OZA_V1.head.length]);
  let total=0,ranges=wanted.map(x=>{let q=by.get(x[0]),g=q&&q.gridProperties;if(!g||!Number.isInteger(g.rowCount)||g.rowCount<1||g.rowCount>OZA_V1.maxRows||g.columnCount<x[1])ozaFail_('GRID_BOUNDS');total+=g.rowCount*x[1];return ozaA1_(x[0],x[1],g.rowCount);});
  if(total>OZA_V1.maxReadCells)ozaFail_('READ_CAP');
  function get(render){let z=Sheets.Spreadsheets.Values.batchGet(id,{ranges:ranges,valueRenderOption:render,majorDimension:'ROWS'});if(!z||!Array.isArray(z.valueRanges)||z.valueRanges.length!==wanted.length)ozaFail_('NATIVE_READ');return z.valueRanges;}
  let eff=get('UNFORMATTED_VALUE'),raw=get('FORMULA'),tables=new Map();
  wanted.forEach((x,i)=>{let a=eff[i].values||[],b=raw[i].values||[],n=Math.max(a.length,b.length),w=x[1];if(n>by.get(x[0]).gridProperties.rowCount)ozaFail_('READ_BOUNDS');
    tables.set(x[0],{name:x[0],meta:by.get(x[0]),width:w,rows:Array.from({length:n},(_,j)=>ozaPad_(a[j],w)),raw:Array.from({length:n},(_,j)=>ozaPad_(b[j],w))});});
  return {id:id,by:by,ids:ids,tables:tables,readMs:Date.now()-start};
}
// Existing projection business logic consumes this strictly read-only in-memory adapter.
function ozaAdapter_(loaded){
  function sheet(name){let t=loaded.tables.get(name);if(!t)return null;return {
    getName:()=>name,getSheetId:()=>t.meta.sheetId,getLastRow:()=>t.rows.length,getMaxRows:()=>t.meta.gridProperties.rowCount,
    getRange:(row,col,n,w)=>({getValues:()=>Array.from({length:n},(_,i)=>Array.from({length:w},(_,j)=>t.rows[row+i-1]?.[col+j-1]??'')),
      getFormulas:()=>Array.from({length:n},(_,i)=>Array.from({length:w},(_,j)=>{let v=t.raw[row+i-1]?.[col+j-1];return typeof v==='string'&&v.startsWith('=')?v:'';}))})
  };}
  return {getId:()=>loaded.id,getSheetByName:sheet};
}
function ozaOrdersPreflight_(p,loaded){
  if(p.kind!=='orders'||p.orderVersion!==3||!['1','2'].includes(p.c)||loaded.id!==p.cfg.id)ozaFail_('SCOPE');
  let today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd'),ts=Date.parse(p.ts);
  if(p.from<'2026-12-23'||p.to!==today||Date.parse(p.to)-Date.parse(p.from)>3*86400000||!Number.isFinite(ts)||ts>Date.now()+60000||Utilities.formatDate(new Date(ts),'Europe/Moscow','yyyy-MM-dd')!==today)ozaFail_('CURRENT_WINDOW');
  let start=Date.now(),blocks=[],growth=new Map(),techEvidence=[],criticalProof=[];
  function append(name,row,col,values){if(!values.length)return;blocks.push({name:name,row:row,col:col,values:values});}
  p.tables.forEach(t=>{
    let [name,head,incoming,keyWidth,statusCol,tsCol]=t,x=loaded.tables.get(name),w=head.length;
    if(!x||!x.rows.length||!ozaRowEq_(x.rows[0],head,w)||!ozaRowEq_(x.raw[0],head,w))ozaFail_('TECH_HEADER');
    let original=x.rows.slice(1).map(r=>r.slice()),rows=original.map(r=>r.slice()),positions=new Map(),incomingKeys=new Set();
    let key=r=>JSON.stringify(r.slice(0,keyWidth).map(String));
    rows.forEach((r,i)=>{
      if(!r[0]||r.slice(0,keyWidth).some(v=>v==='')||x.raw[i+1].some(v=>typeof v==='string'&&v.startsWith('=')))ozaFail_('TECH_KEY_OR_FORMULA');
      let k=key(r);if(positions.has(k))ozaFail_('TECH_DUPLICATE');positions.set(k,i);
      if(String(r[0])>=p.from&&String(r[0])<=p.to){let old=Date.parse(r[tsCol]);if(!Number.isFinite(old)||old>ts)ozaFail_('TECH_STALE');}
    });
    incoming.forEach(r=>{let k=key(r);if(incomingKeys.has(k))ozaFail_('INPUT_DUPLICATE');incomingKeys.add(k);let at=positions.get(k);if(at===undefined){positions.set(k,rows.length);rows.push(r.slice());}else rows[at]=r.slice();});
    rows.forEach((r,i)=>{if(i<original.length&&String(r[0])>=p.from&&String(r[0])<=p.to&&!incomingKeys.has(key(r))){
      r[statusCol]='ABSENT_IN_COMPLETE_EXPORT';r[tsCol]=p.ts;r[tsCol+4]='ABSENT_PRICE';r[tsCol+5]=p.ts;
    }});
    // Physical positions preserved. Sparse rectangular runs only; no full sort.
    for(let i=0;i<original.length;i++){let c=0;while(c<w){if(ozaEq_(original[i][c],rows[i][c])){c++;continue;}let a=c;while(c<w&&!ozaEq_(original[i][c],rows[i][c]))c++;
      append(name,i+2,a+1,[rows[i].slice(a,c)]);}}
    if(rows.length>original.length)append(name,original.length+2,1,rows.slice(original.length));
    growth.set(name,rows.length+1);
    rows.forEach((r,i)=>{if(String(r[0])>=p.from&&String(r[0])<=p.to){techEvidence.push([name,key(r),r.map(String)]);if(name==='API_Заказы_магазин')criticalProof.push({name:name,row:i+2,col:1,values:[r.slice()]});}});
  });
  // Entire legacy plan, including absence and formula protection, BEFORE tech writes.
  let proj=ozLightProject_(ozaAdapter_(loaded),p,{planOnly:true});
  if(!proj||proj.verified!==false||!Array.isArray(proj.blocks)||!Array.isArray(proj.planned))ozaFail_('PROJECTION_PLAN');
  let legacyEvidence=[],periods=new Set();
  function period(d,w){let a=new Date(d+'T00:00:00Z');if(w)a.setUTCDate(a.getUTCDate()-((a.getUTCDay()+6)%7));else a.setUTCDate(1);let z=new Date(a);if(w)z.setUTCDate(z.getUTCDate()+6);else{z.setUTCMonth(z.getUTCMonth()+1);z.setUTCDate(0);}return a.toISOString().slice(0,10)+' — '+z.toISOString().slice(0,10);}
  proj.closed_days.forEach(d=>{periods.add('Недели|'+period(d,true));periods.add('Месяцы|'+period(d,false));});
  proj.planned.forEach(t=>{growth.set(t.name,t.rows.length+3);t.rows.forEach((r,i)=>{let d=String(r[0]);if((t.name==='Дни'&&d>=p.from&&d<=p.to)||(t.name!=='Дни'&&periods.has(t.name+'|'+d))){
    legacyEvidence.push([t.name,[d,String(r[1]),String(r[2])].join('|'),OZA_V1.allowed.map(c=>String(r[c]??''))]);
    if(r[1]==='МАГАЗИН')[[6,9],[26,26],[28,28]].forEach(q=>criticalProof.push({name:t.name,row:i+4,col:q[0]+1,values:[r.slice(q[0],q[1]+1)]}));
  }});});
  proj.blocks.forEach(b=>{
    let name=b.t.sh.getName(),original=loaded.tables.get(name).rows.length,w=b.values[0].length;
    if(!['Дни','Недели','Месяцы'].includes(name)||b.row<4||b.values.some(r=>r.length!==w))ozaFail_('PROJECTION_SCOPE');
    if(b.row>original){
      if(b.col!==1||w!==29||b.values.some(r=>r.slice(10,26).some(v=>v!==''&&v!=null)||r[27]!==''&&r[27]!=null))ozaFail_('NEW_FINANCE_PROTECTED');
    }else if(w!==1||!OZA_V1.allowed.includes(b.col-1)||b.row+b.values.length-1>original)ozaFail_('EXISTING_FINANCE_PROTECTED');
    append(name,b.row,b.col,b.values);
  });
  let evidence=techEvidence.concat(legacyEvidence).sort((a,b)=>{let x=a[0]+'|'+a[1],y=b[0]+'|'+b[1];return x<y?-1:x>y?1:0;});
  let digest=sellmonitorGithubSha256Hex_(JSON.stringify(evidence)),witness=[p.c,p.from,p.to,p.ts,p.source,digest,'ATOMIC_COMMIT'];
  let ctl=loaded.tables.get(OZA_V1.control),controlId,controlRow=2,create=null,prior=null;
  if(ctl){
    controlId=ctl.meta.sheetId;
    if(!ctl.rows.length||!ozaRowEq_(ctl.rows[0],OZA_V1.head,OZA_V1.head.length)||!ozaRowEq_(ctl.raw[0],OZA_V1.head,OZA_V1.head.length))ozaFail_('CONTROL_HEADER');
    let seen=new Set();ctl.rows.slice(1).forEach((r,i)=>{let k=r.slice(0,3).join('|');if(!r[0]||r[0]!==p.c||seen.has(k)||ctl.raw[i+1].some(v=>typeof v==='string'&&v.startsWith('=')))ozaFail_('CONTROL_SCOPE');seen.add(k);
      if(k===witness.slice(0,3).join('|')){prior=r;controlRow=i+2;}});
    if(!prior)controlRow=ctl.rows.length+1;
    if(prior&&(!Number.isFinite(Date.parse(prior[3]))||Date.parse(prior[3])>ts))ozaFail_('CONTROL_STALE');
  }else{
    controlId=2026122498;while(loaded.ids.has(controlId)&&controlId<2026122598)controlId++;if(loaded.ids.has(controlId))ozaFail_('CONTROL_ID');
    create={addSheet:{properties:{sheetId:controlId,title:OZA_V1.control,hidden:true,gridProperties:{rowCount:32,columnCount:OZA_V1.head.length,frozenRowCount:1}}}};
  }
  // Merge only contiguous changed rectangles with identical width/columns.
  // Never bridge an unchanged/formula cell to reduce request count.
  blocks.sort((a,b)=>a.name.localeCompare(b.name)||a.col-b.col||a.values[0].length-b.values[0].length||a.row-b.row);
  let merged=[];blocks.forEach(b=>{let last=merged[merged.length-1];if(last&&last.name===b.name&&last.col===b.col&&last.values[0].length===b.values[0].length&&last.row+last.values.length===b.row)last.values.push(...b.values);else merged.push({name:b.name,row:b.row,col:b.col,values:b.values.slice()});});
  blocks.splice(0,blocks.length,...merged);
  let witnessMatch=!!prior&&ozaRowEq_(prior,witness,OZA_V1.head.length);
  if(prior&&prior[3]===p.ts&&!witnessMatch)ozaFail_('WITNESS_DIGEST_CONFLICT');
  if(witnessMatch&&blocks.length)ozaFail_('WITNESS_NATIVE_CONFLICT');
  let requests=[],readBlocks=blocks.slice(),cells=0;
  if(!witnessMatch){
    if(create)requests.push(create);
    growth.forEach((n,name)=>{let q=loaded.tables.get(name).meta;if(n>q.gridProperties.rowCount)requests.push({appendDimension:{sheetId:q.sheetId,dimension:'ROWS',length:n-q.gridProperties.rowCount}});});
    if(ctl&&controlRow>ctl.meta.gridProperties.rowCount)requests.push({appendDimension:{sheetId:controlId,dimension:'ROWS',length:controlRow-ctl.meta.gridProperties.rowCount}});
    function typed(b,sid){let w=b.values[0].length;if(b.values.some(r=>r.length!==w))ozaFail_('RAGGED_BLOCK');cells+=b.values.length*w;requests.push({updateCells:{start:{sheetId:sid,rowIndex:b.row-1,columnIndex:b.col-1},rows:b.values.map(r=>({values:r.map(ozaCell_)})),fields:'userEnteredValue'}});}
    blocks.forEach(b=>typed(b,loaded.tables.get(b.name).meta.sheetId));
    if(create){let h={name:OZA_V1.control,row:1,col:1,values:[OZA_V1.head]};typed(h,controlId);readBlocks.push(h);}
    let w={name:OZA_V1.control,row:controlRow,col:1,values:[witness]};typed(w,controlId);readBlocks.push(w);
  }
  let bytes=Utilities.newBlob(JSON.stringify({requests:requests})).getBytes().length;
  if(requests.length>OZA_V1.maxRequests||cells>OZA_V1.maxCells||bytes>OZA_V1.maxBytes)ozaFail_('ATOMIC_CAP');
  return {id:loaded.id,requests:requests,readBlocks:readBlocks,criticalProof:criticalProof,controlId:controlId,witnessMatch:witnessMatch,digest:digest,cells:cells,bytes:bytes,
    nativeReadMs:loaded.readMs,planMs:Date.now()-start,sourceRows:p.n,changedBlocks:blocks.length,closedDays:proj.closed_days,currentDay:proj.current_day};
}
// Bounded native grid-filter comparison; every exact requested range required.
function ozaVerifyBlocks_(id,blocks,resolveId,render,code){
  for(let off=0;off<blocks.length;off+=80){
    let part=blocks.slice(off,off+80),filters=part.map(b=>({gridRange:{sheetId:resolveId(b.name),startRowIndex:b.row-1,endRowIndex:b.row-1+b.values.length,startColumnIndex:b.col-1,endColumnIndex:b.col-1+b.values[0].length}}));
    let out=Sheets.Spreadsheets.Values.batchGetByDataFilter({dataFilters:filters,valueRenderOption:render,majorDimension:'ROWS'},id);
    let vr=out&&out.valueRanges;if(!Array.isArray(vr)||vr.length!==part.length)ozaFail_(code+'_COUNT');
    let key=f=>JSON.stringify([f.sheetId,f.startRowIndex||0,f.endRowIndex,f.startColumnIndex||0,f.endColumnIndex]),mapped=new Map();
    vr.forEach(x=>{let fs=x.dataFilters;if(!Array.isArray(fs)||fs.length!==1||!fs[0].gridRange)ozaFail_(code+'_SCOPE');let k=key(fs[0].gridRange);if(mapped.has(k))ozaFail_(code+'_DUPLICATE');mapped.set(k,x.valueRange&&x.valueRange.values||[]);});
    part.forEach((b,i)=>{let rows=mapped.get(key(filters[i].gridRange));if(!rows||b.values.some((row,j)=>!ozaRowEq_(rows[j],row,row.length)))ozaFail_(code+'_VALUE');});
  }return true;
}
// Live pilot only: detect an external edit/new grid/row between native preflight
// and atomic commit. Existing cabinet lease remains the writer serialization.
function ozaPrewrite_(plan,loaded){
  let meta=Sheets.Spreadsheets.get(loaded.id,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties))'}),m=new Map((meta.sheets||[]).map(x=>[x.properties.title,x.properties]));
  if(meta.spreadsheetId!==loaded.id)ozaFail_('PREWRITE_TARGET');
  loaded.tables.forEach(t=>{let q=m.get(t.name);if(!q||q.sheetId!==t.meta.sheetId||q.gridProperties.rowCount!==t.meta.gridProperties.rowCount||q.gridProperties.columnCount!==t.meta.gridProperties.columnCount)ozaFail_('PREWRITE_GRID_CHANGED');});
  if(!loaded.tables.has(OZA_V1.control)&&(m.has(OZA_V1.control)||Array.from(m.values()).some(q=>q.sheetId===plan.controlId)))ozaFail_('PREWRITE_CONTROL_CHANGED');
  let expected=[];
  plan.readBlocks.forEach(b=>{let t=loaded.tables.get(b.name);if(!t)return;let n=Math.min(b.values.length,t.meta.gridProperties.rowCount-b.row+1),w=b.values[0].length;if(n<=0)return;
    expected.push({name:b.name,row:b.row,col:b.col,values:Array.from({length:n},(_,i)=>Array.from({length:w},(_,j)=>t.raw[b.row+i-1]?.[b.col+j-1]??''))});});
  return ozaVerifyBlocks_(loaded.id,expected,n=>loaded.tables.get(n).meta.sheetId,'FORMULA','PREWRITE_CHANGED');
}
function ozaReadback_(plan,loaded){
  let resolve=n=>n===OZA_V1.control?plan.controlId:loaded.tables.get(n).meta.sheetId;
  ozaVerifyBlocks_(plan.id,plan.readBlocks,resolve,'UNFORMATTED_VALUE','READBACK');
  return ozaVerifyBlocks_(plan.id,plan.criticalProof,resolve,'UNFORMATTED_VALUE','STORE_READBACK');
}
function ozLightOrdersAtomicDry_(body){
  let action='ozon_light_orders_atomic_plan';
  try{if(!body||body.action!==action||body.mode!=='PLAN_ONLY')ozaFail_('MODE');
    let p=ozLightParse_(body,'orders'),loaded=ozaLoad_(p),z=ozaOrdersPreflight_(p,loaded);
    return {ok:true,action:action,mode:'PLAN_ONLY',target:'LIGHT',cabinet:p.c,would_write:z.requests.length>0,requests:z.requests.length,changed_blocks:z.changedBlocks,changed_cells:z.cells,estimated_payload_bytes:z.bytes,critical_store_readback_ranges:z.criticalProof.length,native_preflight_ms:z.nativeReadMs,plan_ms:z.planMs,witness_match:z.witnessMatch,native_write:false};
  }catch(e){let code=String(e&&e.message||'');return {ok:false,action:action,error:/^OZA_[A-Z_]+$/.test(code)?code:'OZA_PLAN_REJECTED'};}
}
// Dormant writer: intentionally NOT registered in doPost. Explicit separate
// pilot approval/route is required before execution against real native files.
function ozLightOrdersAtomicPilotCommit_(body){
  if(!body||body.mode!=='ATOMIC_PILOT'||body.pilot_cabinet!==body.target_cabinet)ozaFail_('PILOT_SCOPE');
  let p=ozLightParse_(body,'orders');
  return sellmonitorGithubWithOzonSummaryLock_(p.c,'ozon_light_orders_atomic_pilot',function(){
    let loaded=ozaLoad_(p),z=ozaOrdersPreflight_(p,loaded);
    if(z.witnessMatch)return {ok:true,verified:true,no_write:true,source_rows:z.sourceRows,cabinet:p.c};
    ozaPrewrite_(z,loaded);
    // Single atomic request: native source + legacy projection + witness.
    Sheets.Spreadsheets.batchUpdate({requests:z.requests},z.id);
    ozaReadback_(z,loaded);
    return {ok:true,verified:true,no_write:false,cabinet:p.c,source_rows:z.sourceRows,requests:z.requests.length,changed_cells:z.cells,changed_blocks:z.changedBlocks,native_preflight_ms:z.nativeReadMs,plan_ms:z.planMs};
  });
}
// END OZON_LIGHT_ORDERS_ATOMIC_PLAN_V1
// BEGIN OZON_SKU_ACCRUAL_PRIVATE_PROBE_V1
/**
 * PROPOSAL ONLY: pure validation adapter for already authorized Apps Script
 * outer route. No SpreadsheetApp calls, no deployment, no native writes.
 * Expected ctx is constructed by owner-specific dispatcher from existing
 * exact target book mapping, not from caller body or public identifiers:
 * {cabinet:"1"|"2",nativeSkuRoster:[...],verifyDigest(canon,digest),
 * verifySignature(digest,observed,mode,sig),nowMs}
 */
function ozSkuAccrualValidate_(body,ctx) {
  function need(v,k){if(!v)throw new Error("OZON_SKU_PROBE_"+k);}
  function count(v){need(Number.isSafeInteger(v)&&v>=0&&v<=10000000,"COUNT");return v;}
  function id(v){need(typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v),"ID");return v;}
  function money(v,nullable){if(nullable&&v===null)return null;need(typeof v==="string"&&/^-?(?:0|[1-9][0-9]{0,11})\.[0-9]{2}$/.test(v),"MONEY");let n=Number(v.replace(".",""));need(Number.isSafeInteger(n),"MONEY_SAFE");return n;}
  function day(v){need(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v),"DATE");let t=Date.parse(v+"T00:00:00Z");need(Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v,"DATE_REAL");return t;}
  function add(map,key,n){let next=(map.get(key)||0)+n;need(Number.isSafeInteger(next),"SUM_SAFE");map.set(key,next);}
  need(body&&ctx&&body.action==="publish_ozon_sku_accrual"&&body.mode==="PROBE","MODE");
  need(body.complete===true&&body.source==="OZON_SKU_ACCRUAL_V1"&&body.target_cabinet===ctx.cabinet&&["1","2"].includes(ctx.cabinet)&&Array.isArray(body.completed_accounts)&&body.completed_accounts.length===1&&body.completed_accounts[0]===ctx.cabinet,"CABINET");
  need(typeof body.observed_at==="string"&&/(?:Z|[+-]\d{2}:\d{2})$/.test(body.observed_at),"OBSERVED");
  let obs=Date.parse(body.observed_at);need(Number.isFinite(obs)&&Number.isFinite(ctx.nowMs)&&Math.abs(ctx.nowMs-obs)<=15*60*1000,"FRESHNESS");
  need(typeof body.source_digest==="string"&&/^[a-f0-9]{64}$/.test(body.source_digest)&&typeof body.signature==="string"&&/^[a-f0-9]{64}$/.test(body.signature),"SIGNATURE_SHAPE");
  need(typeof ctx.verifyDigest==="function"&&typeof ctx.verifySignature==="function","VERIFIER");
  need(ctx.verifyDigest(body.canonical,body.source_digest)===true&&ctx.verifySignature(body.source_digest,body.observed_at,"PROBE",body.signature)===true,"AUTH");
  let a=body.canonical;need(Array.isArray(a)&&a.length===8&&a[0]===body.source&&a[1]===ctx.cabinet,"CANONICAL");
  let start=day(a[2]),end=day(a[3]),today=new Date(obs+3*3600000).toISOString().slice(0,10),current=day(today),n=(end-start)/86400000+1;
  need(Number.isInteger(n)&&n>=1&&n<=31&&end<=current,"RANGE");
  let roster=a[4],days=a[5],rows=a[6],fees=a[7];
  need(Array.isArray(roster)&&roster.length>0&&roster.length<=20000&&Array.isArray(days)&&days.length===n&&Array.isArray(rows)&&rows.length<=12000&&Array.isArray(fees)&&fees.length<=60000,"BOUNDS");
  let own=new Set();for(let x of roster){id(x);need(!own.has(x),"DUP_ROSTER");own.add(x);}
  need(Array.isArray(ctx.nativeSkuRoster)&&ctx.nativeSkuRoster.length>0,"NATIVE_ROSTER_MISSING");
  let native=new Set();for(let x of ctx.nativeSkuRoster){x=id(String(x));need(!native.has(x)&&own.has(x),"NATIVE_ROSTER_MISMATCH");native.add(x);}
  let dmap=new Map(),dpost=new Map(),ditem=new Map(),dpc=new Map(),skuMap=new Map(),feeSum=new Map(),feeSeen=new Set(),sourceOnly=0,sourceRows=0;
  for(let i=0;i<days.length;i++){
    let r=days[i];need(Array.isArray(r)&&r.length===20&&day(r[0])===start+i*86400000,"DAY_ROW");
    let state=r[0]===today?"CURRENT_PARTIAL":"OBSERVED_CLOSED_NOT_FINAL";need(r[1]===state,"DAY_STATE");
    for(let j=2;j<=6;j++)count(r[j]);count(r[18]);count(r[19]);need(r[2]===r[3]+r[4]+r[5]+r[6]&&r[18]<=r[3]&&r[19]<=r[4],"DAY_COUNTS");
    let m=r.slice();for(let j=7;j<=17;j++)m[j]=money(r[j],false);
    need(m[7]===m[8]+m[9]+m[10]+m[11]&&m[8]===m[12]+m[13]&&m[9]===m[14]+m[15]&&m[10]===m[16]&&m[11]===m[17],"DAY_RECONCILE");
    dmap.set(r[0],m);sourceRows+=r[2];need(Number.isSafeInteger(sourceRows),"SOURCE_COUNT");
  }
  for(let r of rows){
    need(Array.isArray(r)&&r.length===23&&dmap.has(r[0])&&own.has(id(r[1])),"SKU_ROW");
    let key=r[0]+"|"+r[1];need(!skuMap.has(key),"DUP_SKU_DAY");if(!native.has(r[1]))sourceOnly++;
    for(let j of [2,3,4,11,12,13,14,15,16,17,18,19,20,21])count(r[j]);
    let pt=money(r[5],false),it=money(r[6],false),sa=money(r[7],true),co=money(r[8],true),de=money(r[9],true),re=money(r[10],false),st=money(r[22],false);
    need((r[11]===0)===(sa===null)&&(r[12]===0)===(co===null)&&(r[13]===0)===(de===null),"COMPONENT_COVERAGE");
    for(let j of [11,12,13,18,19,20,21])need(r[j]<=r[2],"POSTING_COUNT");
    need(r[3]<=r[4]&&pt===(sa||0)+(co||0)+(de||0)+re&&st===pt+it,"SKU_RECONCILE");
    skuMap.set(key,{item:it,leaves:r[4]});add(dpost,r[0],pt);add(ditem,r[0],it);add(dpc,r[0],r[2]);
  }
  for(let r of fees){
    need(Array.isArray(r)&&r.length===4&&dmap.has(r[0]),"FEE_ROW");id(r[1]);id(r[2]);
    let key=r[0]+"|"+r[1],fkey=key+"|"+r[2];need(skuMap.has(key)&&!feeSeen.has(fkey),"FEE_KEY");feeSeen.add(fkey);add(feeSum,key,money(r[3],false));
  }
  for(let [key,o] of skuMap){need((feeSum.get(key)||0)===o.item,"FEE_RECONCILE");if(o.leaves===0)need(!feeSum.has(key),"FEE_WITHOUT_LEAF");else need(feeSum.has(key),"FEE_MISSING");}
  for(let [d,m] of dmap){need((dpost.get(d)||0)===m[12]&&(ditem.get(d)||0)===m[14]&&(dpc.get(d)||0)+m[18]===m[3],"NATIVE_DAY_RECONCILE");}
  // PROBE deliberately returns only counts/digest over the existing protected
  // response. No phase can write any existing or new sheet.
  return {ok:true,action:body.action,cabinet:ctx.cabinet,source_digest:body.source_digest,probe:true,native_writes:0,source_rows:sourceRows,day_rows:days.length,sku_day_rows:rows.length,fee_rows:fees.length,source_only_sku_day_rows:sourceOnly,roster_verified:true,profit_claimed:false};
}
function ozSkuAccrualProbe_(body){
  const action='publish_ozon_sku_accrual';
  function need(v,k){if(!v)throw Error('OZON_SKU_PROBE_'+k);}
  function hex(bytes){return bytes.map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');}
  function sameHex(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
  // Existing authenticated doPost route has already verified the full webhook
  // token against the compiled hash. Reject arbitrary locators or write modes.
  let allowed=['action','mode','token','source','target_cabinet','complete','completed_accounts','observed_at','source_digest','signature','canonical'];
  need(body&&body.action===action&&body.mode==='PROBE'&&Object.keys(body).every(k=>allowed.includes(k))&&typeof body.token==='string'&&body.token.length>0,'REQUEST_SCOPE');
  let c=body.target_cabinet,cfg=typeof c==='string'&&SMC_OZON_LIGHT_V1[c];
  need(['1','2'].includes(c)&&cfg&&body.complete===true&&JSON.stringify(body.completed_accounts)===JSON.stringify([c]),'TARGET_SCOPE');
  let now=Date.now(),stamp=Date.parse(body.observed_at);
  need(typeof body.observed_at==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(body.observed_at)&&Number.isFinite(stamp)&&stamp<=now+60000&&now-stamp<=15*60*1000,'STAMP');
  need(Array.isArray(body.canonical)&&body.canonical.length===8&&body.canonical[0]==='OZON_SKU_ACCRUAL_V1'&&body.canonical[1]===c&&body.source===body.canonical[0],'CANONICAL_SCOPE');
  let canon=JSON.stringify(body.canonical);
  need(typeof canon==='string'&&canon.length<=4*1024*1024,'BODY_LIMIT');
  let digest=sellmonitorGithubSha256Hex_(canon),sig=hex(Utilities.computeHmacSha256Signature(digest+'|'+body.observed_at+'|PROBE',body.token));
  need(sameHex(digest,body.source_digest)&&sameHex(sig,body.signature),'AUTH');
  // No lease, ScriptProperties update, Sheet insertion, batchUpdate, or
  // native write occurs. Metadata/ranges below are fixed by existing registry.
  let meta=Sheets.Spreadsheets.get(cfg.id,{fields:'spreadsheetId,sheets(properties(sheetId,title,hidden,gridProperties))'});
  need(meta&&meta.spreadsheetId===cfg.id&&Array.isArray(meta.sheets),'TARGET');
  let props=new Map(meta.sheets.map(s=>[s.properties.title,s.properties]));
  let main=props.get('01_Дни');
  need(main&&main.gridProperties&&main.gridProperties.columnCount>=9&&main.gridProperties.rowCount>=81&&main.gridProperties.rowCount<=20000,'NATIVE_ROSTER_GRID');
  let nativeRows=Sheets.Spreadsheets.Values.get(cfg.id,"'01_Дни'!F3:I"+main.gridProperties.rowCount,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
  let native=[];
  for(let i=79;i<nativeRows.length;i+=79){
    let r=nativeRows[i]||[],sku=String(r[0]===undefined?'':r[0]);
    if(!sku&&!r[3])continue;
    need(/^[1-9][0-9]{0,19}$/.test(sku)&&r[3]==='fin_Profit','NATIVE_ROSTER_ROW');native.push(sku);
  }
  need(native.length>0&&native.length<=1000,'NATIVE_ROSTER_COUNT');
  let validated=ozSkuAccrualValidate_(body,{cabinet:c,nativeSkuRoster:native,nowMs:now,verifyDigest:(a,b)=>sameHex(sellmonitorGithubSha256Hex_(JSON.stringify(a)),b),verifySignature:(d,t,m,s)=>sameHex(hex(Utilities.computeHmacSha256Signature(d+'|'+t+'|'+m,body.token)),s)});
  let a=body.canonical,visible=new Set(native),skuScope=(sku)=>visible.has(sku)?'NATIVE_RNP_SKU':'SOURCE_ACCOUNT_ONLY_NOT_MAIN_RNP',state=new Map(a[5].map(r=>[r[0],r[1]])),source='Ozon Seller /v1/finance/accrual/by-day; observed signed source; not net profit or retained buyout';
  function nativeMoney(x){return x===null?'':Number(x);}
  function dayNative(r){return r.map((v,i)=>i>=7&&i<=17?nativeMoney(v):v);}
  function skuNative(r){return r.slice(2).map((v,i)=>[5,6,7,8,9,10,22].includes(i+2)?nativeMoney(v):v);}
  let specs=[
    {name:'API_Финансы_магазин_v1',head:['Срез ID','Кабинет','Дата начисления API','Покрытие','Строки источника','POSTING строк','ITEM строк','NON_ITEM строк','OTHER строк','Начисления всего ₽ (не прибыль)','POSTING всего','ITEM всего','NON_ITEM всего','OTHER всего','POSTING по SKU','POSTING неразнесено','ITEM по SKU','ITEM неразнесено','NON_ITEM общие','OTHER общие','POSTING неразнесено строк','ITEM неразнесено строк','Наблюдение UTC','Источник'],stamp:22,key:r=>JSON.stringify(r.slice(0,3)),rows:a[5].map(r=>[digest,c,...dayNative(r),body.observed_at,source])},
    {name:'API_Финансы_SKU_дни_v1',head:['Срез ID','Кабинет','Дата начисления API','SKU','Привязка RNP','Покрытие','POSTING строк','ITEM групп','ITEM листьев','POSTING top ₽','ITEM top ₽','sale_amount API ₽','commission API ₽','delivery API ₽','Остаток POSTING ₽','Строк sale_amount','Строк commission','Строк delivery','Положит. sale qty API','Положит. sale qty неизвестно','Отриц. sale qty API','Отриц. sale qty неизвестно','Неполные компоненты строк','Только доставка строк','Только комиссия строк','Остаток строк','SKU top ₽ (не прибыль)','Наблюдение UTC','Источник'],stamp:27,key:r=>JSON.stringify(r.slice(0,4)),rows:a[6].map(r=>[digest,c,r[0],r[1],skuScope(r[1]),state.get(r[0]),...skuNative(r),body.observed_at,source])},
    {name:'API_Финансы_SKU_сборы_v1',head:['Срез ID','Кабинет','Дата начисления API','SKU','Тип сбора API ID','Начислено ₽','Привязка RNP','Покрытие','Наблюдение UTC','Источник'],stamp:8,key:r=>JSON.stringify(r.slice(0,5)),rows:a[7].map(r=>[digest,c,r[0],r[1],r[2],nativeMoney(r[3]),skuScope(r[1]),state.get(r[0]),body.observed_at,source])}
  ];
  let grid=0;for(let sh of props.values()){let g=sh.gridProperties;if(g){need(Number.isSafeInteger(g.rowCount)&&Number.isSafeInteger(g.columnCount),'GRID_META');grid+=g.rowCount*g.columnCount;}}
  let planCells=0,planRows=0,newTabs=0,totalPlanBytes=0,anySnapshot=false,existing=[],latest=0;
  function col(n){let out='';for(;n;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out;}
  function value(v){return v===null||v===undefined?'':v;}
  for(let t of specs){
    need(t.rows.every(r=>r.length===t.head.length),'PLAN_WIDTH');
    let p=props.get(t.name),values=[];
    if(p){
      let g=p.gridProperties;
      need(p.hidden===true&&g&&g.columnCount===t.head.length&&g.rowCount<=50000&&g.rowCount*g.columnCount<=1200000,'EXISTING_GRID');
      values=Sheets.Spreadsheets.Values.get(cfg.id,"'"+t.name+"'!A1:"+col(t.head.length)+g.rowCount,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
      need(values.length>0&&JSON.stringify(values[0])===JSON.stringify(t.head),'EXISTING_HEADER');
      let keys=new Set();
      for(let r of values.slice(1)){
        need(Array.isArray(r)&&typeof r[0]==='string'&&/^[a-f0-9]{64}$/.test(r[0])&&r[1]===c&&typeof r[2]==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r[2])&&isFinite(Date.parse(r[t.stamp])),'EXISTING_SCOPE');
        let k=t.key(r);need(!keys.has(k),'EXISTING_DUP');keys.add(k);latest=Math.max(latest,Date.parse(r[t.stamp]));
      }
      let match=values.slice(1).filter(r=>r[0]===digest);if(match.length)anySnapshot=true;
      existing.push({t,match});
      let extra=Math.max(0,values.length+t.rows.length-g.rowCount);planCells+=extra*g.columnCount;
    }else{
      newTabs++;planCells+=Math.max(2,t.rows.length+1)*t.head.length;existing.push({t,match:[]});
    }
    planRows+=t.rows.length;totalPlanBytes+=JSON.stringify(t.rows).length+t.rows.length*t.head.length*42;
  }
  if(anySnapshot){
    need(newTabs===0,'PARTIAL_SNAPSHOT');
    for(let x of existing){
      need(x.match.length===x.t.rows.length,'SNAPSHOT_COUNT');
      for(let i=0;i<x.match.length;i++)for(let j=0;j<x.t.head.length;j++)if(j!==x.t.stamp)need(value(x.match[i][j])===value(x.t.rows[i][j]),'SNAPSHOT_MISMATCH');
    }
    return Object.assign(validated,{idempotent:true,existing_readback_verified:true,new_rows:0,planned_grid_cells_delta:0,new_tabs:0,native_writes:0});
  }
  need(stamp>=latest,'STALE_PLAN');
  need(grid+planCells<=9900000&&totalPlanBytes<=5*1024*1024&&planRows<=72031,'NATIVE_PLAN_LIMIT');
  return Object.assign(validated,{idempotent:false,existing_readback_verified:false,new_rows:planRows,planned_grid_cells_delta:planCells,new_tabs:newTabs,native_writes:0,planned_only:true,readback:false});
}
// END OZON_SKU_ACCRUAL_PRIVATE_PROBE_V1

