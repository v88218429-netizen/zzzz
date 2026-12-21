/* Local expiry schedules routine OAuth renewal; it is not proof of provider acceptance.
 * Inputs contain only booleans. Never return credentials or retry a 401 in this probe.
 */
function sanychVendorAuthCompatibilityV1_(s) {
  if(s.renewalAttempted===true) return s.normalAccessOk===true&&s.hasAccess===true?'one_provider_read':'no_credential';
  if(s.needsRenewal===true&&s.allowedRenewalConfig===true)return 'invoke_routine_once';
  return s.hasAccess===true?'one_provider_read':'no_credential';
}
function sanychVendorEnvelopeMetadataV1_(envelope, date, accountId) {
  var item=Array.isArray(envelope)?envelope.filter(function(x){return x&&x.id===2;})[0]:envelope;
  if(!item||item.id!==2||item.error||!item.result||item.result.isError===true)throw new Error('RPC');
  var categories=['products','orders','postaggregated_orders','stocks','financial_operations','financial_report_rows','wb_expenses','postaggregated_expenses'];
  function mask(f){return categories.reduce(function(m,k,i){return m|(sellmonitorGithubInnerCategoryFresh_(f,k)?1<<i:0);},0);}
  function safeDay(v){var k=String(v||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(k)?k:'';}
  function analyze(d){
    if(!d||typeof d!=='object')return null;
    var water=['',''], info=d.freshness||d.sourceFreshness||d.source_freshness||(d.data&&(d.data.freshness||d.data.sourceFreshness||d.data.source_freshness));
    if(typeof info==='string'){try{info=JSON.parse(info);}catch(ignored){info=null;}}
    if(info&&Array.isArray(info.accounts)){
      var exact=info.accounts.filter(function(a){return a&&String(a.marketplaceAccountId)===String(accountId);});
      if(exact.length===1)water=[safeDay(exact[0].dataIsUpTo),safeDay(exact[0].financialReportsUpTo)];
    }
    var n=d.partial===true?1:d.partial===false?0:-1;
    var fLegacy=sellmonitorGithubInnerFreshness_(d), fExact=sellmonitorGithubInnerFreshness_(d,date,accountId);
    var products=sellmonitorGithubInnerProducts_(d), amountMask=0;
    ['revenueAmount','profitAmount','ad'].forEach(function(k,i){
      if(products.some(function(p){var v=p&&p[k]&&p[k].price;return (typeof v==='number'&&isFinite(v)&&v!==0)||(typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v)&&Number(v)!==0);}))amountMask|=1<<i;
    });
    return [n,mask(fLegacy),mask(fExact),amountMask,water[0],water[1]];
  }
  var result=item.result,texts=[];
  (Array.isArray(result.content)?result.content:[]).slice(0,4).forEach(function(b){
    if(!b||b.type!=='text'||typeof b.text!=='string')return;
    try{texts.push(JSON.parse(b.text));}catch(ignored){}
  });
  return {d:analyze(sellmonitorGithubMcpData_(item)),t:analyze(texts[0]),s:analyze(result.structuredContent),c:texts.length};
}
function sanychVendorEnvelopeReadV1_(){
  if(String(ScriptApp.getScriptId())!==SANYCH_DIAGNOSTIC_PROJECT_V1)throw new Error('PROJECT');
  var cfg=SMC_INNER_FINANCE_STORES.sanych_wb;
  if(!cfg||cfg.storeId!=='sanych_wb'||cfg.accountId!==SANYCH_DIAGNOSTIC_STORE_V1.accountId||cfg.spreadsheetId!==SANYCH_DIAGNOSTIC_STORE_V1.spreadsheetId)throw new Error('SCOPE');
  var now=Date.now(), p=PropertiesService.getScriptProperties();
  if(Number(p.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb')||0)>now)throw new Error('BUSY');
  var authWrite=0, token='';
  var ownerClock=ScriptApp.getProjectTriggers().filter(function(t){
    return t.getHandlerFunction()==='sellmonitorGithubInnerFinanceTickSanych' &&
      t.getEventType()===ScriptApp.EventType.CLOCK;
  });
  if(ownerClock.length!==1)throw new Error('OWNER');
  var lock=LockService.getUserLock();
  if(!lock.tryLock(1500))throw new Error('BUSY');
  try{
    if(Number(p.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb')||0)>Date.now())throw new Error('BUSY');
    var cp=PropertiesService.getUserProperties(), prefix='SMC__'+cfg.spreadsheetId+'__';
    var userKeys=cp.getKeys(), scriptKeys=p.getKeys();
    function lookup(k) {
      // Match the exact Sanych-only production resolver precedence without migrating on read.
      var v=cp.getProperty(prefix+k);
      if(v!==null)return v;
      v=p.getProperty(prefix+k);
      if(v!==null)return v;
      return p.getProperty(k);
    }
    function has(k){return userKeys.indexOf(prefix+k)>=0||scriptKeys.indexOf(prefix+k)>=0||scriptKeys.indexOf(k)>=0;}
    token=String(lookup('SM_INNER_MCP_ACCESS_TOKEN')||'');
    var expires=Number(lookup('SM_INNER_MCP_EXPIRES_AT')||0);
    var next=sanychVendorAuthCompatibilityV1_({
      hasAccess:!!token, needsRenewal:!token||!Number.isFinite(expires)||expires<=Date.now()+120000,
      allowedRenewalConfig:has('SM_INNER_MCP_REFRESH_TOKEN')&&has('SM_INNER_MCP_CLIENT_ID')&&
        lookup('SM_INNER_MCP_TOKEN_ENDPOINT')==='https://sellmonitor.com/mcp/inner-analytics/oauth/token'
    });
    if(next==='invoke_routine_once'){
      var normal=sanychScopedExistingOAuthRefreshV1_(cfg.spreadsheetId);
      authWrite=normal&&normal.refreshed===true?1:0;
      token=String(lookup('SM_INNER_MCP_ACCESS_TOKEN')||'');
      next=sanychVendorAuthCompatibilityV1_({
        renewalAttempted:true, normalAccessOk:!!normal&&normal.ok===true, hasAccess:!!token
      });
    }
    if(next!=='one_provider_read')throw new Error('AUTH');

  }finally{lock.releaseLock();}
  if(Number(p.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb')||0)>Date.now())throw new Error(authWrite?'BUSY_AFTER_REFRESH':'BUSY');
  var endpoint='https://sellmonitor.com/mcp/inner-analytics';
  if(SMC_INNER_FINANCE.endpoint!==endpoint)throw new Error('SCOPE');
  var date='2026-12-19';
  function post(body, session){
    var headers={Authorization:'Bearer '+token,Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-06-18'};
    if(session)headers['Mcp-Session-Id']=session;
    var r=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'application/json',payload:JSON.stringify(body),headers:headers,followRedirects:false,muteHttpExceptions:true});
    var code=r.getResponseCode();
    if(code<200||code>=300)throw new Error('HTTP'+code);
    var h=r.getAllHeaders();
    var next=String(h['Mcp-Session-Id']||h['mcp-session-id']||session||'');
    return {session:next,reply:sellmonitorGithubParseInnerMcp_(r.getContentText())};
  }
  var init=post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Sellmonitor Control Center',version:SMC_GH.VERSION}}},'');
  if(!init.reply||init.reply.error||!init.reply.result)throw new Error('INITIALIZE');
  post({jsonrpc:'2.0',method:'notifications/initialized',params:{}},init.session);
  if(Number(p.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb')||0)>Date.now())throw new Error(authWrite?'BUSY_AFTER_REFRESH':'BUSY');
  var call=post({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'analytics_get_product_list',arguments:{marketplaceCode:'wb',marketplaceAccountId:cfg.accountId,from:date,to:'2026-12-20',after:0,limit:2000}}},init.session);
  var verified=sanychVendorEnvelopeMetadataV1_(call.reply,date,cfg.accountId);
  verified.a=authWrite;
  return verified;
}

if(typeof module!=='undefined')module.exports={sanychVendorAuthCompatibilityV1_};
