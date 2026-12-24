/** Isolated private Ozon search-query receiver proposal. DO NOT merge or deploy
 * to shared Apps Script. Target and authenticators are private Script Properties.
 * Disabled by default. Initial December snapshot only; no replace or broad writes.
 */
var OQ_CFG={title:'Ozon — Поисковый срез SKU × день · 01–23.12.2026 (источник)',from:'2026-12-01',to:'2026-12-23',schema:'OZON_QUERY_SEARCH_SLICE_V1',scope:'SEARCH_QUERY_ANALYTICS_ONLY_NOT_TOTAL_FUNNEL_OR_ORGANIC',fields:['unique_search_users','unique_view_users','position','view_conversion','gmv'],max:50000,
  tabs:{'1':['DOM_Поисковые_запросы','DOM_Покрытие'],'2':['Хозяюшка_Поисковые_запросы','Хозяюшка_Покрытие']},
  dataHeader:['Дата','SKU Ozon','Артикул продавца','Статус строки','Искали товар, уник.','Увидели товар, уник. (поисковый срез)','Позиция в поиске','Конверсия просмотров (API raw)','GMV по запросам (API raw)','Дата наблюдения UTC','Источник'],
  controlHeader:['Дата','SKU в базе','SKU с поисковым ответом','SKU без строки','Искали (число заполненных)','Увидели (число заполненных)','Позиция (число заполненных)','Конверсия (число заполненных)','GMV (число заполненных)','Дата наблюдения UTC']};
function oqAssert_(ok,code){if(!ok)throw new Error(code);}
function oqSame_(a,b){a=String(a||'');b=String(b||'');if(a.length!==b.length)return false;var x=0;for(var i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;}
function oqHex_(signed){return signed.map(function(b){var v=(b+256)%256;return ('0'+v.toString(16)).slice(-2);}).join('');}
function oqJson_(x){return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);}
function oqDays_(){var out=[];for(var d=1;d<=23;d++)out.push('2026-12-'+('0'+d).slice(-2));return out;}
function oqDecimal_(v){if(v===null)return '';oqAssert_(typeof v==='string'&&v.length<=60&&/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v),'METRIC_FORMAT');var n=Number(v);oqAssert_(isFinite(n)&&n>=0&&n<=1e15,'METRIC_RANGE');return n;}
function oqText_(v,max){oqAssert_(typeof v==='string'&&v.length<=max&&!/[\x00-\x1F\x7F]/.test(v),'TEXT_INVALID');return /^[=+\-@']/u.test(v)?"'"+v:v;}
function oqValidate_(p,expectedAccount,requestedCabinet) {
  oqAssert_(p&&p.schema===OQ_CFG.schema&&p.scope===OQ_CFG.scope&&p.source_method==='/v1/analytics/product-queries','SCHEMA');
  oqAssert_(p.cabinet===requestedCabinet&&oqSame_(p.account_sha256,expectedAccount),'ACCOUNT_MISMATCH');
  oqAssert_(p.period_from===OQ_CFG.from&&p.period_to===OQ_CFG.to,'PERIOD');
  oqAssert_(typeof p.as_of_utc==='string'&&p.as_of_utc.length<=40&&isFinite(Date.parse(p.as_of_utc)),'AS_OF');
  oqAssert_(Array.isArray(p.rows)&&p.rows.length>0&&p.rows.length<=OQ_CFG.max&&Array.isArray(p.coverage)&&p.coverage.length===23,'ROW_LIMIT');
  var days=oqDays_(), seen=Object.create(null), roster=Object.create(null), byDay=Object.create(null), data=[],coverage=[];
  days.forEach(function(day){byDay[day]={rows:0,observed:0,absent:0,nonnull:[0,0,0,0,0],skus:Object.create(null)};});
  p.rows.forEach(function(r){
    oqAssert_(r&&r.cabinet===requestedCabinet&&byDay[r.day],'ROW_SCOPE');
    oqAssert_(typeof r.sku==='string'&&/^[1-9]\d{0,18}$/.test(r.sku),'SKU_FORMAT');
    var k=r.day+'|'+r.sku;oqAssert_(!seen[k],'DUPLICATE');seen[k]=true;roster[r.sku]=true;
    var c=byDay[r.day];c.rows++;c.skus[r.sku]=true;
    var observed=r.status==='OBSERVED_QUERY_ROW';oqAssert_(observed||r.status==='NO_QUERY_ROW','ROW_STATUS');
    var m=OQ_CFG.fields.map(function(f,i){oqAssert_(Object.prototype.hasOwnProperty.call(r,f),'MISSING_METRIC');if(!observed)oqAssert_(r[f]===null,'UNOBSERVED_METRIC');if(r[f]!==null)c.nonnull[i]++;return oqDecimal_(r[f]);});
    if(observed)c.observed++;else{c.absent++;oqAssert_(r.offer_id==='','UNOBSERVED_OFFER');}
    data.push([r.day,r.sku,oqText_(r.offer_id,250),r.status].concat(m,[p.as_of_utc,'OZON_PRODUCT_QUERIES']));
  });
  var n=Object.keys(roster).length;oqAssert_(n>0&&p.rows.length===n*23,'ROSTER_TOTAL');
  var controlSeen=Object.create(null);
  p.coverage.forEach(function(r){
    var d=byDay[r.day];oqAssert_(d&&!controlSeen[r.day],'DUPLICATE_DAY_CONTROL');controlSeen[r.day]=true;
    oqAssert_(d.rows===n&&Object.keys(d.skus).length===n&&r.seed_sku_count===n&&r.observed_query_skus===d.observed&&r.absent_skus===d.absent,'COVERAGE_MISMATCH');
    OQ_CFG.fields.forEach(function(f,i){oqAssert_(r.metric_nonnull_counts&&r.metric_nonnull_counts[f]===d.nonnull[i],'METRIC_COVERAGE_MISMATCH');});
    coverage.push([r.day,n,d.observed,d.absent].concat(d.nonnull,[p.as_of_utc]));
  });
  oqAssert_(Object.keys(controlSeen).length===23,'MISSING_DAY_CONTROL');
  return {data:data,coverage:coverage};
}
function oqReadBack_(sh,values){
  var actual=sh.getRange(2,1,values.length,values[0].length).getValues();
  // Offer ids escaped as text can read back without the escape apostrophe.
  for(var i=0;i<values.length;i++)for(var j=0;j<values[i].length;j++){
    var exp=values[i][j]; if(j===2&&typeof exp==='string'&&exp.charAt(0)==="'"&&values[0].length===11) exp=exp.slice(1);
    var got=actual[i][j];oqAssert_(String(got)===String(exp),'READBACK_MISMATCH');
  }
}
function oqInitialWriteOrVerify_(sh,header,rows){
  oqAssert_(sh&&sh.getLastColumn()===header.length,'TARGET_HEADER_WIDTH');
  var h=sh.getRange(1,1,1,header.length).getValues()[0];
  oqAssert_(JSON.stringify(h)===JSON.stringify(header),'TARGET_HEADER_MISMATCH');
  if(sh.getLastRow()>1){
    oqAssert_(sh.getLastRow()===rows.length+1,'TARGET_NOT_EMPTY');
    oqReadBack_(sh,rows);return 'VERIFIED_EXISTING';
  }
  if(sh.getMaxRows()<rows.length+1)sh.insertRowsAfter(sh.getMaxRows(),rows.length+1-sh.getMaxRows());
  if(header.length===11){sh.getRange(2,1,rows.length,4).setNumberFormat('@');sh.getRange(2,10,rows.length,2).setNumberFormat('@');}
  else {sh.getRange(2,1,rows.length,1).setNumberFormat('@');sh.getRange(2,10,rows.length,1).setNumberFormat('@');}
  sh.getRange(2,1,rows.length,header.length).setValues(rows);
  SpreadsheetApp.flush();oqReadBack_(sh,rows);return 'WRITTEN_VERIFIED';
}
function doPost(e){
  var lock=null;
  try {
    var p=PropertiesService.getScriptProperties();
    oqAssert_(p.getProperty('OZON_QUERY_ENABLED')==='1','DISABLED');
    var key=p.getProperty('SELLMONITOR_GITHUB_WEBHOOK_SECRET');var target=p.getProperty('OZON_QUERY_TARGET_SHEET_ID');var dom=p.getProperty('OZON_QUERY_DOM_ACCOUNT_SHA256'), hz=p.getProperty('OZON_QUERY_HZ_ACCOUNT_SHA256');
    oqAssert_(key&&target&&/^[a-f0-9]{64}$/.test(dom||'')&&/^[a-f0-9]{64}$/.test(hz||'')&&!oqSame_(dom,hz),'CONFIG_MISSING');
    oqAssert_(e&&e.postData&&typeof e.postData.contents==='string'&&e.postData.contents.length<=16*1024*1024,'BODY_LIMIT');
    var envelope=JSON.parse(e.postData.contents);
    oqAssert_(envelope&&envelope.action==='ozon_query_private_initial_snapshot'&&/^[0-9]{13}$/.test(envelope.ts||'')&&Math.abs(Date.now()-Number(envelope.ts))<=5*60*1000&&/^[a-f0-9]{32}$/.test(envelope.nonce||'')&&typeof envelope.data==='string'&&/^[a-f0-9]{64}$/.test(envelope.mac||''),'ENVELOPE');
    var mac=oqHex_(Utilities.computeHmacSha256Signature(envelope.ts+'\n'+envelope.nonce+'\n'+envelope.data,key,Utilities.Charset.UTF_8));
    oqAssert_(oqSame_(mac,envelope.mac),'AUTH');
    var bytes=Utilities.base64Decode(envelope.data);var body=JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));var c=body.cabinet;
    oqAssert_(c==='1'||c==='2','CABINET');var v=oqValidate_(body,c==='1'?dom:hz,c);
    lock=LockService.getScriptLock();oqAssert_(lock.tryLock(15000),'BUSY');
    var ss=SpreadsheetApp.openById(target);oqAssert_(ss.getName()===OQ_CFG.title,'TARGET_TITLE');
    var tabs=OQ_CFG.tabs[c];
    var d=oqInitialWriteOrVerify_(ss.getSheetByName(tabs[0]),OQ_CFG.dataHeader,v.data);
    var q=oqInitialWriteOrVerify_(ss.getSheetByName(tabs[1]),OQ_CFG.controlHeader,v.coverage);
    return oqJson_({ok:true,schema:OQ_CFG.schema,cabinet:c,rows:v.data.length,days:v.coverage.length,source_status:d,coverage_status:q,readback:true});
  }catch(err){
    // Never echo exception body, identifiers, private payload or target.
    var code=String(err&&err.message||'ERROR');return oqJson_({ok:false,code:/^[A-Z_]{1,48}$/.test(code)?code:'ERROR'});
  }finally{if(lock)try{lock.releaseLock();}catch(err){}}
}
