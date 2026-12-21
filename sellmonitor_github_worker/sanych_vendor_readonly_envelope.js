/* Local expiry schedules routine OAuth renewal; it is not proof of provider acceptance.
 * Inputs contain only booleans. Never return credentials or retry a 401 in this probe.
 */
function sanychVendorAuthCompatibilityV1_(s) {
  if(s.renewalAttempted===true) return s.normalAccessOk===true&&s.hasAccess===true?'one_provider_read':'no_credential';
  if(s.needsRenewal===true&&s.allowedRenewalConfig===true)return 'invoke_routine_once';
  return s.hasAccess===true?'one_provider_read':'no_credential';
}
function sanychVendorEnvelopeMetadataV1_(wire, date, accountId) {
  function own(o,k){return o!=null&&Object.prototype.hasOwnProperty.call(o,k);}
  function exactItem(x){return x&&Number(x.id)===2?x:null;}
  function matching(x){return Array.isArray(x)?x.map(exactItem).filter(Boolean):[exactItem(x)].filter(Boolean);}
  var expected=[],format=0,native=null;
  try { expected=matching(JSON.parse(wire));format=1; }
  catch(ignored){
    format=2;
    String(wire).split(/\r?\n/).forEach(function(line){
      if(!/^data:\s*/.test(line))return;
      try{expected=expected.concat(matching(JSON.parse(line.replace(/^data:\s*/,''))));}catch(noData){}
    });
  }
  var item=expected.length===1?expected[0]:null;
  var cats=['products','orders','postaggregated_orders','stocks','financial_operations','financial_report_rows','wb_expenses','postaggregated_expenses'];
  function mask(f){return cats.reduce(function(m,k,i){return m|(sellmonitorGithubInnerCategoryFresh_(f,k)?1<<i:0);},0);}
  function bounded(a){return Array.isArray(a)?Math.min(a.length,2001):-1;}
  function summarize(d){
    if(d==null||typeof d!=='object')return null;
    var parts=[d.data,d.data&&d.data.products,d.data&&d.data.items,d.products,d.items,d.rows,d.data&&d.data.rows,d.result&&d.result.products,d];
    var arrays=parts.map(bounded);
    var bit=arrays.reduce(function(bits,n,i){return bits|(n>=0?1<<i:0);},0);
    var rows=0;try{rows=bounded(sellmonitorGithubInnerProducts_(d));}catch(ignored){rows=-1;}
    var partial=d.partial===true?1:d.partial===false?0:-1;
    var inner=d.data&&d.data.partial===true?1:d.data&&d.data.partial===false?0:-1;
    var fresh=sellmonitorGithubInnerFreshness_(d), exact=sellmonitorGithubInnerFreshness_(d,date,accountId);
    return [partial,inner,rows,Math.max.apply(null,arrays),bit,mask(fresh),mask(exact)];
  }
  var result=item&&item.result,t=[],parsedNative;
  try {
    parsedNative=sellmonitorGithubParseInnerMcp_(wire);
    native=summarize(sellmonitorGithubMcpData_(parsedNative));
  }catch(ignored){}
  (result&&Array.isArray(result.content)?result.content:[]).slice(0,12).forEach(function(part){
    if(!part||part.type!=='text'||!own(part,'text'))return;
    try{var candidate=summarize(JSON.parse(part.text));if(candidate)t.push(candidate);}catch(ignored){}
  });
  // Choose the most informative text block but never merge its fields into canonical data.
  var first=t[0]||null;
  t.sort(function(a,b){return b[3]-a[3]||b[2]-a[2];});
  return {d:native,t:first,b:t[0]||null,s:summarize(result&&result.structuredContent),
    c:t.length,w:format,n:Math.min(12,expected.length),e:item&&(item.error||(result&&result.isError===true))?1:0};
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
  var date='2026-12-20';
  function post(body, session){
    var headers={Authorization:'Bearer '+token,Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-06-18'};
    if(session)headers['Mcp-Session-Id']=session;
    var r=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'application/json',payload:JSON.stringify(body),headers:headers,followRedirects:false,muteHttpExceptions:true});
    var code=r.getResponseCode();
    if(code<200||code>=300)throw new Error('HTTP'+code);
    var h=r.getAllHeaders();
    var next=String(h['Mcp-Session-Id']||h['mcp-session-id']||session||'');
    var wire=r.getContentText();
    return {session:next,wire:wire,reply:body.id===2?null:sellmonitorGithubParseInnerMcp_(wire)};
  }
  var init=post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Sellmonitor Control Center',version:SMC_GH.VERSION}}},'');
  if(!init.reply||init.reply.error||!init.reply.result)throw new Error('INITIALIZE');
  post({jsonrpc:'2.0',method:'notifications/initialized',params:{}},init.session);
  if(Number(p.getProperty('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb')||0)>Date.now())throw new Error(authWrite?'BUSY_AFTER_REFRESH':'BUSY');
  var call=post({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'analytics_get_product_list',arguments:{marketplaceCode:'wb',marketplaceAccountId:cfg.accountId,from:date,to:'2026-12-21',after:0,limit:2000}}},init.session);
  var verified=sanychVendorEnvelopeMetadataV1_(call.wire,date,cfg.accountId);
  verified.a=authWrite;
  return verified;
}

if(typeof module!=='undefined')module.exports={sanychVendorAuthCompatibilityV1_,sanychVendorEnvelopeMetadataV1_};
