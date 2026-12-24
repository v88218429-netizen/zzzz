const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const whole=fs.readFileSync(process.env.FBS_POLL_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const code=whole.split('// BEGIN FBS_STATUS_ONLY_POLL_V1')[1].split('// END FBS_STATUS_ONLY_POLL_V1')[0];
const orderHeader=['ID заказа','Дата заказа','Возраст, мин','Возраст','Статус продавца','Статус WB','Статус по-русски','Артикул продавца','Артикул WB','Цена, ₽','ID поставки','Склад продавца','Офис назначения','Тип доставки','Тип груза','orderUid','rid','Первое обнаружение','Первый confirm','Первый complete','Момент отмены','Последнее изменение','Последняя проверка'];
const histHeader=['Время фиксации','ID заказа','Артикул продавца','Дата заказа','Старый supplierStatus','Новый supplierStatus','Старый wbStatus','Новый wbStatus','Возраст заказа','Тип события','Описание','Источник'];
const serial=ms=>(ms+3*3600000)/86400000+25569;
const now=Date.now(), stamp=new Date(now).toISOString();
function row(id,wb,old=5,age=20){let r=Array(59).fill('');r[0]=id;r[1]=serial(now-age*86400000);r[4]='complete';r[5]=wb;r[6]='old human';r[7]='manual article';r[21]=serial(now-10*86400000);r[22]=serial(now-old*86400000);r[30]='manual note';return r}
function fixture(){
 let rows=[orderHeader,row('1234567','waiting'),row('2345678','ready_for_pickup'),row('3456789','sold'),row('4567890','sorted',0),row('5678901','waiting',5,130)];
 let history=[histHeader],writes=[],props=new Map();
 const ID='1f9dxXeZxkDth8h2C9GA7L7WqAr1-Ok-Oi5YtufLYOOk';
 function read(range){let m=range.match(/^'([^']+)'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/);assert.ok(m);let col=x=>[...x].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);let vals=m[1]==='📦 FBS Заказы'?rows:history;return {values:vals.slice(Number(m[3])-1,Number(m[5])).map(r=>r.slice(col(m[2])-1,col(m[4])))};}
 const Sheets={Spreadsheets:{
  get:id=>{assert.equal(id,ID);return {spreadsheetId:id,properties:{timeZone:'Europe/Moscow'},sheets:[{properties:{title:'📦 FBS Заказы',sheetId:1,gridProperties:{rowCount:100,columnCount:59}}},{properties:{title:'🕘 История статусов',sheetId:2,gridProperties:{rowCount:100,columnCount:26}}}]};},
  Values:{batchGet:(id,opt)=>{assert.equal(id,ID);return {valueRanges:opt.ranges.map(read)}},get:(id,range,opt)=>read(range)},
  batchUpdate:(body,id)=>{assert.equal(id,ID);writes.push(body.requests);body.requests.forEach(req=>{
    let unwrap=c=>c.userEnteredValue.numberValue??c.userEnteredValue.stringValue??'';
    if(req.updateCells){let u=req.updateCells;assert.equal(u.start.sheetId,1);u.rows.forEach((v,i)=>v.values.forEach((c,j)=>rows[u.start.rowIndex+i][u.start.columnIndex+j]=unwrap(c)));}
    else if(req.appendCells){assert.equal(req.appendCells.sheetId,2);req.appendCells.rows.forEach(x=>history.push(x.values.map(unwrap)));}
    else assert.fail('unexpected write');
  });return {};}
 }};
 const env={Sheets,SpreadsheetApp:{openById:id=>({getSheetByName:n=>({getLastRow:()=>history.length})})},PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},LockService:{getUserLock:()=>({tryLock:()=>true,releaseLock(){}})},Utilities:{getUuid:()=> 'synthetic'}};
 const api=new Function(...Object.keys(env),code+';return {candidates:fbsPollCandidates_,apply:fbsPollApply_,plan:fbsPollPlan_};')(...Object.values(env));
 return {api,rows,history,writes,props};
}
const obs=(id,row,wb,observedAt=stamp)=>({id,row,supplierStatus:'complete',wbStatus:wb,observedAt});
test('candidate includes supplier complete and old unresolved; no terminal/fresh/archive rows',()=>{
 let {api}=fixture();let a=api.candidates({client:'HOZYAYUSHKA',start_row:2,page_rows:100,stale_hours:24});
 assert.equal(a.known.length,5);assert.deepEqual(a.candidates.map(x=>x.id),['1234567','2345678']);assert.equal(a.archive_required,1);assert.equal(a.invalid_date,0);
});
test('atomic changed event plus unchanged checked W only; repeat same payload idempotent',()=>{
 let {api,rows,history,writes}=fixture(),oldV=rows[2][21],oldManual=rows[1][30],b={client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('1234567',2,'canceled_by_client'),obs('2345678',3,'ready_for_pickup')]};
 let a=api.apply(b);assert.equal(a.changed,1);assert.equal(a.unchanged,1);assert.equal(a.state_readback,true);assert.equal(a.history_readback,true);
 assert.equal(rows[1][5],'canceled_by_client');assert.equal(rows[2][21],oldV);assert.equal(rows[2][22],serial(now));assert.equal(rows[1][30],oldManual);
 assert.equal(history.length,2);assert.equal(history[1][0],serial(now));assert.equal(history[1][7],'canceled_by_client');assert.equal(history[1][11],'WB_STATUS_API_OBSERVED');assert.equal(writes.length,1);assert.ok(writes[0].some(x=>x.updateCells)&&writes[0].some(x=>x.appendCells));
 let repeat=api.apply(b);assert.equal(repeat.checked,0);assert.equal(repeat.changed,0);assert.equal(repeat.replay,2);assert.equal(history.length,2);assert.equal(writes.length,1);
});
test('wrong row, stale source and terminal regression preserve current state',()=>{
 let {api,rows,writes}=fixture();
 assert.throws(()=>api.apply({client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('9999999',2,'sold')]}),/ROW_ID_CHANGED/);assert.equal(writes.length,0);
 let source=new Date(now-30000).toISOString();rows[1][22]=serial(now);
 let r=api.apply({client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('1234567',2,'sold',source)]});assert.equal(r.stale,1);assert.equal(writes.length,0);
 r=api.apply({client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('3456789',4,'waiting')]});assert.equal(r.skipped_terminal,1);assert.equal(writes.length,0);
});
test('same-store legacy ingest lease respected; unknown client rejected',()=>{
 let {api,props}=fixture();props.set('GITHUB_FBS_INGEST_LEASE_HOZYAYUSHKA',JSON.stringify({token:'existing',expiresAt:now+60000}));
 let r=api.apply({client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('1234567',2,'sold')]});assert.equal(r.error,'GITHUB_FBS_LOCK_BUSY');
 assert.throws(()=>api.candidates({client:'other'}),/CLIENT_NOT_ALLOWED/);
});

test('archive-only probe returns exact older unresolved dates and cannot publish old status',()=>{
 let {api,rows,writes}=fixture();let a=api.candidates({client:'HOZYAYUSHKA',start_row:2,page_rows:100,stale_hours:0,archive_only:true});
 assert.equal(a.known.length,5);assert.equal(a.archive_required,1);assert.deepEqual(a.candidates.map(x=>x.id),['5678901']);
 assert.equal(a.candidates[0].created_day,new Date(Math.floor(rows[5][1]-25569)*86400000).toISOString().slice(0,10));
 assert.throws(()=>api.candidates({client:'HOZYAYUSHKA',archive_only:'false'}),/ARCHIVE_MODE/);
 assert.throws(()=>api.apply({client:'HOZYAYUSHKA',source:'wb_marketplace_status',observations:[obs('5678901',6,'sold')]}),/DATE_SCOPE/);
 assert.equal(writes.length,0);
});
