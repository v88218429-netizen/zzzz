const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{test}=require('node:test');
const whole=fs.readFileSync(process.env.OZRC_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const code=whole.split('// BEGIN OZON_RECEIPT_COHORT_AGGREGATE_V1')[1].split('// END OZON_RECEIPT_COHORT_AGGREGATE_V1')[0];
const secret='synthetic-key',now=Date.now();
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const hmac=s=>crypto.createHmac('sha256',secret).update(s).digest('hex');
const today=new Date(now+3*3600000).toISOString().slice(0,10),shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
function payload(mode='PROBE',stamp=new Date(now).toISOString()){
 const rf=shift(today,-30),ct=shift(today,-14),d=shift(today,-20),e=shift(today,-2);
 const rr=[[e,d,'1234',2],[today,'','1234',1]],rc=Array.from({length:31},(_,i)=>{let x=shift(rf,i);return [x,x===today?'CURRENT_PARTIAL':'FULL_CLOSED',x===e?2:x===today?1:0,x===e?2:0,x===today?1:0];});
 const cr=[[d,'1234',2,1,1,1,0,0]],cc=Array.from({length:17},(_,i)=>{let x=shift(rf,i);return x===d?[x,2,2,1,1,1,0,0]:[x,0,0,0,0,0,0,0]});
 const a=['OZON_RECEIPT_COHORT_AGGREGATE_V1','1',rf,today,rf,ct,[10,10,2,3,1,2,0,0],rr,rc,cr,cc];
 return sign({target_cabinet:'1',completed_accounts:['1'],complete:true,mode,source:a[0],observed_at:stamp,canonical:a,token:secret});
}
function sign(b){b.source_digest=sha(JSON.stringify(b.canonical));b.signature=hmac(b.source_digest+'|'+b.observed_at+'|'+b.mode);return b;}
function fixture(){
 const sheets=new Map([['unrelated',{id:1,title:'unrelated',rowCount:10,colCount:10,rows:[['Keep']]}]]),writes=[];
 function byId(id){return [...sheets.values()].find(x=>x.id===id);}
 function vals(range){let m=range.match(/^'([^']+)'!A(\d+):([A-Z]+)(\d*)$/);assert.ok(m,range);let sh=sheets.get(m[1]),last=m[4]?Number(m[4]):sh.rows.length;return {values:sh.rows.slice(Number(m[2])-1,last)};}
 const env={SMC_OZON_LIGHT_V1:{'1':{id:'dom-safe'},'2':{id:'hz-safe'}},sellmonitorGithubSha256Hex_:sha,
  Utilities:{formatDate:(d)=>new Date(d.getTime()+3*3600000).toISOString().slice(0,10),computeHmacSha256Signature:(s,k)=>{assert.equal(k,secret);return [...crypto.createHmac('sha256',k).update(s).digest()];}},
  sellmonitorGithubWithOzonSummaryLock_:(c,action,fn)=>{assert.equal(c,'1');return fn();},
  Sheets:{Spreadsheets:{
   get:id=>{assert.equal(id,'dom-safe');return {spreadsheetId:id,sheets:[...sheets.values()].map(s=>({properties:{sheetId:s.id,title:s.title,gridProperties:{rowCount:s.rowCount,columnCount:s.colCount}}}))};},
   Values:{get:(id,range)=>vals(range),batchGet:(id,opt)=>({valueRanges:opt.ranges.map(vals)})},
   batchUpdate:(body,id)=>{assert.equal(id,'dom-safe');writes.push(body.requests);for(let req of body.requests){
    if(req.addSheet){let p=req.addSheet.properties;assert.equal(p.hidden,true);sheets.set(p.title,{id:p.sheetId,title:p.title,rowCount:p.gridProperties.rowCount,colCount:p.gridProperties.columnCount,rows:[]});}
    else if(req.appendDimension){byId(req.appendDimension.sheetId).rowCount+=req.appendDimension.length;}
    else if(req.updateCells){let u=req.updateCells,s=byId(u.start.sheetId);u.rows.forEach((r,i)=>{s.rows[u.start.rowIndex+i]=r.values.map(c=>c.userEnteredValue.numberValue??c.userEnteredValue.stringValue??'');});}
    else assert.fail('unexpected request');
   }}
  }}
 };
 const api=new Function(...Object.keys(env),code+';return {parse:ozRcParse_,publish:ozRcPublish_};')(...Object.values(env));
 return {api,sheets,writes};
}
test('exact canonical digest, scope and both full coverage axes',()=>{
 let {api}=fixture();let b=payload(),p=api.parse(b,now);assert.equal(p.specs.length,4);assert.equal(p.specs[0].rows.length,2);
 assert.equal(p.specs[0].rows[1][3],'');assert.equal(p.specs[0].rows[1][6],'CURRENT_PARTIAL');
 let wrong=payload();wrong.target_cabinet='2';assert.throws(()=>api.parse(wrong,now),/SCOPE|CANONICAL/);
 wrong=payload();wrong.signature='broken';assert.throws(()=>api.parse(wrong,now),/AUTH_DIGEST/);
 wrong=payload();wrong.canonical[7].push(wrong.canonical[7][0]);sign(wrong);assert.throws(()=>api.parse(wrong,now),/RECEIPT_DUP/);
 wrong=payload();wrong.canonical[8][0][2]=100;sign(wrong);assert.throws(()=>api.parse(wrong,now),/RECEIPT_COVERAGE/);
 wrong=payload();wrong.canonical[9][0][5]=99;sign(wrong);assert.throws(()=>api.parse(wrong,now),/COHORT_ROW/);
});
test('probe no changes; atomic append/readback, exact idempotent native replay',()=>{
 let {api,sheets,writes}=fixture();
 let dry=api.publish(payload());assert.equal(dry.probe,true);assert.equal(dry.readback,false);assert.equal(writes.length,0);assert.equal(sheets.size,1);
 let b=payload('COMPACT_LIVE');let out=api.publish(b);assert.equal(out.readback,true);assert.equal(out.idempotent,false);assert.equal(writes.length,1);assert.equal(sheets.size,5);
 assert.deepEqual(sheets.get('unrelated').rows,[['Keep']]);
 let old=JSON.stringify([...sheets.values()].map(x=>x.rows));let replay=api.publish(payload('COMPACT_LIVE',new Date(now+1000).toISOString()));
 assert.equal(replay.idempotent,true);assert.equal(replay.new_rows,0);assert.equal(writes.length,1);assert.equal(JSON.stringify([...sheets.values()].map(x=>x.rows)),old);
 let probeAgain=api.publish(payload('PROBE',new Date(now+1000).toISOString()));assert.equal(probeAgain.probe,true);assert.equal(probeAgain.readback,false);assert.equal(probeAgain.existing_readback_verified,true);assert.equal(probeAgain.native_writes,0);assert.equal(writes.length,1);
});
test('new complete snapshot append without clearing old or visible rows',()=>{
 let {api,sheets,writes}=fixture();let first=payload('COMPACT_LIVE');api.publish(first);
 let old=sheets.get('API_Отказы_Получение_Срезы').rows.slice();
 let b=payload('COMPACT_LIVE',new Date(now+1000).toISOString());b.canonical[6][0]++;b.canonical[6][1]++;sign(b);
 let out=api.publish(b);assert.equal(out.readback,true);assert.equal(out.idempotent,false);assert.equal(writes.length,2);
 assert.deepEqual(sheets.get('API_Отказы_Получение_Срезы').rows.slice(0,old.length),old);
 assert.equal(sheets.get('API_Отказы_Получение_Срезы').rows.length,old.length+2);
});
