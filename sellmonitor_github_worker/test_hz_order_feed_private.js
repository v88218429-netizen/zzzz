'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const code=src.split('// BEGIN HZ_ORDER_FEED_PRIVATE_V1')[1].split('// END HZ_ORDER_FEED_PRIVATE_V1')[0];
const REPORT='private_demo_report_id_1234567890',FBS='private_demo_fbs_id_0123456789';
let r=[['ID заказа WB','Артикул WB','Артикул продавца','Тип возврата']], sr=[['SRID']], scope=[['Сверка','Примечание']], f=[['ID заказа']], n=[['Артикул WB']], rid=[['orderUid','rid']];
for(let i=0;i<411;i++){r.push([100000+i,200+i%51,'','Возврат']);sr.push(['report.'+i]);scope.push(['','']);if(i<402){f.push([100000+i]);n.push([200+i%51]);rid.push(['nativeUid.'+i,'nativeRid.'+i]);}if(i>=1&&i<=12){r.push(['',900+i,'','Возврат брака']);sr.push(['defect.'+i]);scope.push(['Брак, нет ID заказа','Нет истории заказа']);}}
let output=null,props=REPORT;
const ctx={FBS_STATUS_POLL_BOOKS:{HOZYAYUSHKA:FBS},PropertiesService:{getScriptProperties:()=>({getProperty:k=>k==='HZ_ORDER_FEED_REPORT_ID'?props:''})},
 sellmonitorGithubSha256Hex_:s=>crypto.createHash('sha256').update(s).digest('hex'),
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 Sheets:{Spreadsheets:{
  Values:{batchGet(id){return{valueRanges:(id===REPORT?[r,sr,scope]:id===FBS?[f,n,rid]:[]).map(values=>({values}))};},get:()=>({values:output})},
  get:()=>({spreadsheetId:REPORT,sheets:output?[{properties:{title:'Order Feed — факт отказа',sheetId:2412204}}]:[]}),
  batchUpdate(req,id){assert.equal(id,REPORT);assert.equal(req.requests[0].addSheet.properties.title,'Order Feed — факт отказа');output=req.requests[1].updateCells.rows.map(x=>x.values.map(y=>y.userEnteredValue.stringValue));}
 }}};
vm.createContext(ctx);vm.runInContext(code,ctx);
const base={client:'HOZYAYUSHKA'};
let m=ctx.hzOrderFeedPrivate_({...base,mode:'manifest'});assert.equal(m.rows.length,411);assert.equal(m.rows[0][4],'nativeRid.0');assert.equal(m.rows[402][4],'');assert.ok(!('reportId'in m));assert.equal(m.rows[2][0],5);
const defectRow=3; scope[defectRow][0]='unexpected';
assert.throws(()=>ctx.hzOrderFeedPrivate_({...base,mode:'manifest'}),/HZOF_REPORT_ROW/);
scope[defectRow][0]='Брак, нет ID заказа';
const removed=r.pop(),removedSr=sr.pop(),removedScope=scope.pop();
assert.throws(()=>ctx.hzOrderFeedPrivate_({...base,mode:'manifest'}),/HZOF_REPORT_SCOPE_COUNT/);
r.push(removed);sr.push(removedSr);scope.push(removedScope);
const now=new Date(),to=now.toISOString(),from=new Date(now-86400000).toISOString(),created=new Date(now-3600000).toISOString(),updated=new Date(now-1800000).toISOString();
let rows=Array.from(m.rows,x=>({id:x[1],nmId:x[2],path:'NOT_RETURNED_IN_WINDOW'}));
rows[0]={id:rows[0].id,nmId:rows[0].nmId,path:'REPORT_SRID',srid:'report.0',status:'cancel',cancelType:'receipt',createdAt:created,updatedAt:updated,isMp:true};
rows[1]={id:rows[1].id,nmId:rows[1].nmId,path:'NATIVE_RID',srid:'nativeRid.1',status:'cancel',cancelType:'expire',createdAt:created,updatedAt:updated,isMp:true};
rows[2]={id:rows[2].id,nmId:rows[2].nmId,path:'AMBIGUOUS_EXACT'};
const facts=r=>crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex');
let req={...base,mode:'publish',manifest_sha256:m.manifest_sha256,complete:true,period_from:from,period_to:to,snapshot_time:to,rows,facts_sha256:facts(rows)};
let bad=structuredClone(req);bad.rows[0].srid='different';bad.facts_sha256=facts(bad.rows);assert.throws(()=>ctx.hzOrderFeedPrivate_(bad),/HZOF_EXACT_RESULT/);
bad=structuredClone(req);bad.rows[0].isMp=false;bad.facts_sha256=facts(bad.rows);assert.throws(()=>ctx.hzOrderFeedPrivate_(bad),/HZOF_EXACT_RESULT/);
bad=structuredClone(req);bad.rows[2].updatedAt=updated;bad.facts_sha256=facts(bad.rows);assert.throws(()=>ctx.hzOrderFeedPrivate_(bad),/HZOF_UNPROVEN_FACT_FIELDS/);
bad=structuredClone(req);bad.manifest_sha256='wrong';assert.throws(()=>ctx.hzOrderFeedPrivate_(bad),/HZOF_MANIFEST_MISMATCH/);
assert.equal(output,null);
let done=ctx.hzOrderFeedPrivate_(req);assert.equal(done.readback,true);assert.equal(done.stats.receipt,1);assert.equal(done.stats.other,1);assert.equal(done.stats.ambiguous,1);assert.equal(done.stats.unmatched,408);assert.equal(output[1][9],updated);assert.equal(output[2][9],'');assert.equal(output[3][9],'');assert.equal(ctx.hzOrderFeedPrivate_(req).idempotent,true);
bad=structuredClone(req);bad.rows[0].cancelType='app';bad.facts_sha256=facts(bad.rows);assert.throws(()=>ctx.hzOrderFeedPrivate_(bad),/HZOF_TARGET_EXISTS_DIFFERENT/);
props='';assert.throws(()=>ctx.hzOrderFeedPrivate_({...base,mode:'manifest'}),/HZOF_PRIVATE_CONFIG/);
console.log('PASS HZOF private scoped manifest, exact match, refusal category, idempotent readback, fail closed');
