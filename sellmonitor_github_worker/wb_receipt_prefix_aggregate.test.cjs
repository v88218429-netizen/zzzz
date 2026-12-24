const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),path=require('node:path');
const src=fs.readFileSync(process.env.WB_RC_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hmac=(x,k)=>crypto.createHmac('sha256',k).update(x).digest('hex');
const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
const stamp=new Date().toISOString();
function fixture(alias='aa'){
  const today=day,from=shift(today,-30),boundary=shift(today,-2),prior=shift(today,-1),ids=['10','20'];
  const a=['WB_RECEIPT_PREFIX_AGGREGATE_V1',alias,from,today,'a'.repeat(64),2,sha(JSON.stringify(ids)),boundary,[alias==='aa'?2000:5000,3,0,0,0],
   [[prior,from,'10',2],[today,prior,'20',1]],[[prior,'VALIDATED_PREFIX_FULL_CLOSED_DAY',20,2],[today,'VALIDATED_PREFIX_CURRENT_PARTIAL',5,1]],[],[]];
  return {alias,mode:'PROBE',source:a[0],original_date_cohort_complete:false,token:'test-only',observed_at:stamp,canonical:a};
}
function sign(b){b.source_digest=sha(JSON.stringify(b.canonical));b.signature=hmac(b.source_digest+'|'+b.observed_at+'|'+b.mode,b.token);return b;}
function ctx(){
  const catalogue=[['Дата','Кабинет','nmId','','','','','','','','Проверка МСК','Каталог цен ожидает SKU'],[day,'aa','10','','','','','','','',stamp,true],[day,'aa','20','','','','','','','',stamp,true]];
  const state={writes:0,tab:[],tables:{},catalogue,registry:{AP:'a'.repeat(43),AA:'b'.repeat(43),YV:'c'.repeat(43)}};
  const u={formatDate:(d)=>d.toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'}),computeHmacSha256Signature:(x,k)=>[...Buffer.from(hmac(x,k),'hex')]};
  const box={Utilities:u,sellmonitorGithubSha256Hex_:sha,wbCurrentWatchdogRoute_:a=>['ap','aa','yv'].includes(a)?{book:'book-'+a,source:'old-'+a}:null,
   wbCurrentOpsDay_:x=>x,wbCurrentOpsId_:x=>String(x),SpreadsheetApp:{openById:id=>({getId:()=>id,getSheetByName:n=>({getLastRow:()=>catalogue.length,getRange:()=>({getValues:()=>catalogue.map(x=>x.slice())})})})},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>state.registry[k.split('_').at(-1)]})},
   Sheets:{Spreadsheets:{get:id=>({spreadsheetId:id,properties:{title:'WB — Эйр — приватный источник отказов при получении'},sheets:state.tab.map(x=>({properties:x}))}),Values:{batchGet:()=>({valueRanges:Object.values(state.tables).map(values=>({values}))})},batchUpdate:()=>{state.writes++;throw Error('no write allowed')}}}};
  vm.createContext(box);vm.runInContext(src.slice(src.indexOf('// BEGIN WB_RECEIPT_PREFIX_AGGREGATE_V1'),src.indexOf('// END WB_RECEIPT_PREFIX_AGGREGATE_V1')),box);
  const headers=vm.runInContext('WB_RC_STORAGE_HEADERS',box);
  Object.entries(headers).forEach(([name,header],i)=>{state.tables[name]=[Array.from(header)];state.tab.push({title:name,sheetId:i+1,gridProperties:{rowCount:100,columnCount:header.length}})});
  state.tables['Манифест'].push(['WB_RECEIPT_PREFIX_AGGREGATE_V2','aa','receipt_event_daily_private_source',false]);
  return {box,state};
}
test('dispatcher hard gate and no extra source action',()=>{assert.match(src,/action==='publish_wb_receipt_prefix_aggregate'\)[\s\S]{0,150}body.mode!=='PROBE'/);});
test('successful scoped probe, no native writes',()=>{let {box,state}=ctx(),r=box.wbRcPublish_(sign(fixture()));assert.equal(r.probe,true);assert.equal(r.native_writes,0);assert.equal(r.catalogue_identity_verified,true);assert.equal(r.private_target_verified,true);assert.equal(r.planned_latest,2);assert.equal(r.changed_days,2);assert.equal(r.planned_versions,2);assert.equal(r.planned_sku_rows,2);assert.equal(r.planned_grid_growth,0);assert.equal(state.writes,0)});
test('bad HMAC rejected',()=>{let {box}=ctx(),b=sign(fixture());b.signature='0'.repeat(64);assert.throws(()=>box.wbRcParse_(b,Date.now()),/AUTH_DIGEST/)});
test('boundary and original cohort not claimable',()=>{let {box}=ctx(),b=fixture();b.canonical[9][0][0]=b.canonical[7];assert.throws(()=>box.wbRcParse_(sign(b),Date.now()),/ROW/);b=fixture();b.original_date_cohort_complete=true;assert.throws(()=>box.wbRcParse_(sign(b),Date.now()),/SCOPE/)});
test('independent source identity mismatch, no writes',()=>{let {box,state}=ctx(),b=fixture();b.canonical[6]='b'.repeat(64);assert.throws(()=>box.wbRcPublish_(sign(b)),/CATALOG_DIGEST/);assert.equal(state.writes,0)});
test('duplicate cube and bad coverage rejected',()=>{let {box}=ctx(),b=fixture();b.canonical[9].push(b.canonical[9][0]);assert.throws(()=>box.wbRcParse_(sign(b),Date.now()),/DUP/);b=fixture();b.canonical[10][0][3]=0;assert.throws(()=>box.wbRcParse_(sign(b),Date.now()),/COVERAGE/)});
test('observed fallback cannot disagree with exact prefix',()=>{let {box}=ctx(),b=fixture(),a=b.canonical;let first=a[2];a[8]=[2000,3,2000,3,1];a[11]=a[9].map(r=>r.slice());a[12]=Array.from({length:31},(_,i)=>{let d=shift(first,i),p=a[10].find(r=>r[0]===d);return [d,d===day?'OBSERVED_IDENTICAL_REPLAY_NO_ECHO_CURRENT_PARTIAL':'OBSERVED_IDENTICAL_REPLAY_NO_ECHO_CLOSED_DAY',p?p[2]:i===0?1975:0,p?p[3]:0]});assert.equal(box.wbRcParse_(sign(b),Date.now()).specs[1].rows.length,33);a[11][0][2]='30';assert.throws(()=>box.wbRcParse_(sign(b),Date.now()),/OBSERVED_PREFIX_CUBE_MISMATCH/)});
test('no mutation of existing bad schema',()=>{let {box,state}=ctx();state.tables['Дни_события'][0]=['wrong'];assert.throws(()=>box.wbRcPublish_(sign(fixture())),/PRIVATE_SCHEMA/);assert.equal(state.writes,0)});

test('registry duplicate and manifest misbinding fail closed',()=>{let {box,state}=ctx();state.registry.AP=state.registry.AA;assert.throws(()=>box.wbRcPublish_(sign(fixture())),/PRIVATE_REGISTRY/);({box,state}=ctx());state.tables['Манифест'][1][1]='ap';assert.throws(()=>box.wbRcPublish_(sign(fixture())),/PRIVATE_MANIFEST/);assert.equal(state.writes,0)});
test('unchanged repeat only refreshes latest; correction versions only changed day',()=>{
 const {box,state}=ctx(),b=sign(fixture()),p=box.wbRcParse_(b,Date.now());
 const plan=box.wbRcPlan_(p,state.tables);
 plan.latestUpdates.forEach(u=>state.tables[u.name].push(Array.from(u.values)));
 plan.versionEvents.forEach(r=>state.tables['Версии_дней'].push(Array.from(r)));
 plan.skuRows.forEach(r=>state.tables['Версии_SKU'].push(Array.from(r)));
 let repeat=box.wbRcPlan_(p,state.tables);
 assert.equal(repeat.latestUpdates.length,2);assert.equal(repeat.versionEvents.length,0);assert.equal(repeat.skuRows.length,0);
 const correction=fixture();correction.canonical[9][0][3]=3;correction.canonical[10][0][3]=3;correction.canonical[8][1]=4;
 const next=box.wbRcPlan_(box.wbRcParse_(sign(correction),Date.now()),state.tables);
 assert.equal(next.versionEvents.length,1);assert.equal(next.skuRows.length,1);assert.equal(next.latestUpdates.filter(u=>u.changed).length,1);
 assert.equal(state.tables['Версии_дней'].length,3);assert.equal(state.writes,0);
});
