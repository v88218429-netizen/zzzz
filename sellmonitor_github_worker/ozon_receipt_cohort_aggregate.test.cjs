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
 const sheets=new Map([['unrelated',{id:1,title:'unrelated',rowCount:10,colCount:10,rows:[['Keep']]}]]),writes=[],properties=new Map(),permit='synthetic-initial-permit-0001',fault={before:false,after:false,readback:false};
 function byId(id){return [...sheets.values()].find(x=>x.id===id);}
 function vals(range){let m=range.match(/^'([^']+)'!A(\d+):([A-Z]+)(\d*)$/);assert.ok(m,range);let sh=sheets.get(m[1]),last=m[4]?Number(m[4]):sh.rows.length;return {values:sh.rows.slice(Number(m[2])-1,last)};}
 const env={SMC_OZON_LIGHT_V1:{'1':{id:'dom-safe'},'2':{id:'hz-safe'}},sellmonitorGithubSha256Hex_:sha,
  Utilities:{formatDate:(d)=>new Date(d.getTime()+3*3600000).toISOString().slice(0,10),computeHmacSha256Signature:(s,k)=>{assert.equal(k,secret);return [...crypto.createHmac('sha256',k).update(s).digest()];}},
  sellmonitorGithubWithOzonSummaryLock_:(c,action,fn)=>{assert.equal(c,'1');return fn();},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>properties.get(k)||null,setProperty:(k,v)=>properties.set(k,v)})},
  Sheets:{Spreadsheets:{
   get:id=>{assert.equal(id,'dom-safe');return {spreadsheetId:id,properties:{title:'private-dom-native-title'},sheets:[...sheets.values()].map(s=>({properties:{sheetId:s.id,title:s.title,gridProperties:{rowCount:s.rowCount,columnCount:s.colCount}}}))};},
   Values:{get:(id,range)=>vals(range),batchGet:(id,opt)=>{if(fault.readback)throw Error('synthetic readback fault');return {valueRanges:opt.ranges.map(vals)};}},
   batchUpdate:(body,id)=>{assert.equal(id,'dom-safe');if(fault.before)throw Error('synthetic precommit');writes.push(body.requests);for(let req of body.requests){
    if(req.addSheet){let p=req.addSheet.properties;assert.equal(p.hidden,true);sheets.set(p.title,{id:p.sheetId,title:p.title,rowCount:p.gridProperties.rowCount,colCount:p.gridProperties.columnCount,rows:[]});}
    else if(req.appendDimension){byId(req.appendDimension.sheetId).rowCount+=req.appendDimension.length;}
    else if(req.updateCells){let u=req.updateCells,s=byId(u.start.sheetId);u.rows.forEach((r,i)=>{s.rows[u.start.rowIndex+i]=r.values.map(c=>c.userEnteredValue.numberValue??c.userEnteredValue.stringValue??'');});}
    else assert.fail('unexpected request');
   }if(fault.after)throw Error('synthetic lost response');}
  }}
 };
 const api=new Function(...Object.keys(env),code+';return {parse:ozRcParse_,publish:ozRcPublish_};')(...Object.values(env));
 function grant(overrides={}){let g={schema:'OZON_RECEIPT_INITIAL_NATIVE_APPLY_V1',cabinet:'1',book:'dom-safe',title:'private-dom-native-title',operation:'INITIAL_SOURCE_SNAPSHOT_ONLY',state:'AUTHORIZED',permit_id:permit,max_rows:1000,issued_at:new Date(now-1000).toISOString(),expires_at:new Date(now+20*60000).toISOString(),...overrides};properties.set('OZON_RC_INITIAL_APPLY_GRANT_1',JSON.stringify(g));return g;}
 function preflight(b=payload()){b.request_initial_apply_preflight=true;return api.publish(b);}
 function live(b,dry){b={...b,mode:'COMPACT_LIVE',initial_apply_permit_id:dry.initial_apply_permit_id,preflight_sha256:dry.preflight_sha256,preflight_new_rows:dry.new_rows};delete b.request_initial_apply_preflight;return sign(b);}
 return {api,sheets,writes,properties,grant,preflight,live,fault};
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

test('public dispatcher still hard-gated to PROBE',()=>{
 assert.match(whole,/action\s*===\s*['"]publish_ozon_receipt_cohort_aggregate['"][\s\S]{0,180}mode\s*!==\s*['"]PROBE['"]/);
});
test('probe no changes and unauthorized native mode rejected',()=>{
 let {api,sheets,writes}=fixture();
 let dry=api.publish(payload());assert.equal(dry.probe,true);assert.equal(dry.authorized_private_preflight,false);assert.equal(dry.native_writes,0);assert.equal(writes.length,0);assert.equal(sheets.size,1);
 assert.throws(()=>api.publish(payload('COMPACT_LIVE')),/PRIVATE_MANIFEST_SCOPE/);assert.equal(writes.length,0);
});
test('authorized private preflight, atomic exact readback, consumed one-shot and replay',()=>{
 let {api,sheets,writes,properties,grant,preflight,live}=fixture();grant();
 let b=payload(),dry=preflight(b);assert.equal(dry.authorized_private_preflight,true);assert.equal(dry.initial_apply_possible,true);assert.equal(writes.length,0);
 let q=live(b,dry),out=api.publish(q);assert.equal(out.readback,true);assert.equal(out.idempotent,false);assert.equal(writes.length,1);assert.equal(sheets.size,5);
 assert.equal(JSON.parse(properties.get('OZON_RC_INITIAL_APPLY_GRANT_1')).state,'CONSUMED');
 assert.deepEqual(sheets.get('unrelated').rows,[['Keep']]);
 let old=JSON.stringify([...sheets.values()].map(x=>x.rows));let replay=api.publish(q);
 assert.equal(replay.idempotent,true);assert.equal(replay.new_rows,0);assert.equal(writes.length,1);assert.equal(JSON.stringify([...sheets.values()].map(x=>x.rows)),old);
 let probeAgain=api.publish(payload('PROBE',new Date(now+1000).toISOString()));assert.equal(probeAgain.probe,true);assert.equal(probeAgain.readback,false);assert.equal(probeAgain.existing_readback_verified,true);assert.equal(probeAgain.native_writes,0);assert.equal(writes.length,1);
 let changed=payload('COMPACT_LIVE',new Date(now+1000).toISOString());changed.canonical[6][0]++;changed.canonical[6][1]++;sign(changed);changed.initial_apply_permit_id=q.initial_apply_permit_id;
 assert.throws(()=>api.publish(changed),/PRIVATE_MANIFEST_CONSUMED/);assert.equal(writes.length,1);
});
test('wrong manifest target, expiry, cap and permit fail closed',()=>{
 let {api,writes,grant,preflight,live}=fixture();grant({book:'wrong'});assert.throws(()=>preflight(),/PRIVATE_MANIFEST_SCOPE/);
 grant({title:'wrong'});assert.throws(()=>preflight(),/PRIVATE_MANIFEST_SCOPE/);
 grant({expires_at:new Date(now-1).toISOString()});assert.throws(()=>preflight(),/PRIVATE_MANIFEST_EXPIRED/);
 grant({max_rows:1});assert.throws(()=>preflight(),/PRIVATE_MANIFEST_INITIAL_SCOPE/);
 grant();let b=payload(),dry=preflight(b),q=live(b,dry);q.initial_apply_permit_id='wrong';assert.throws(()=>api.publish(q),/PRIVATE_MANIFEST_PERMIT/);assert.equal(writes.length,0);
});
test('same snapshot and exact native plan required; changed grid blocks',()=>{
 let {api,sheets,writes,grant,preflight,live}=fixture();grant();let b=payload(),dry=preflight(b),q=live(b,dry);
 let wrong={...q,preflight_sha256:'0'.repeat(64)};assert.throws(()=>api.publish(wrong),/PRIVATE_PREFLIGHT_CHANGED/);
 wrong={...q,preflight_new_rows:q.preflight_new_rows+1};assert.throws(()=>api.publish(wrong),/PRIVATE_PREFLIGHT_CHANGED/);
 sheets.get('unrelated').rowCount++;assert.throws(()=>api.publish(q),/PRIVATE_PREFLIGHT_CHANGED/);assert.equal(writes.length,0);
});
test('partial existing source cannot receive a second initial append',()=>{
 let {api,sheets,writes,grant,preflight}=fixture();grant();let p=api.parse(payload(),now),name=p.specs[0].name,head=p.specs[0].head;
 sheets.set(name,{id:20,title:name,rowCount:10,colCount:head.length,rows:[head]});
 assert.throws(()=>preflight(),/PRIVATE_MANIFEST_INITIAL_SCOPE/);assert.equal(writes.length,0);assert.deepEqual(sheets.get(name).rows,[head]);
});

test('ambiguous commit verified without retry, unverified does not consume permit',()=>{
 let {api,writes,properties,grant,preflight,live,fault}=fixture();grant();let b=payload(),d=preflight(b),q=live(b,d);
 fault.before=true;assert.throws(()=>api.publish(q),/NATIVE_COMMIT_UNVERIFIED/);assert.equal(writes.length,0);
 assert.equal(JSON.parse(properties.get('OZON_RC_INITIAL_APPLY_GRANT_1')).state,'AUTHORIZED');
 fault.before=false;fault.after=true;let out=api.publish(q);assert.equal(out.ambiguous_native_response_verified,true);assert.equal(writes.length,1);
 assert.equal(JSON.parse(properties.get('OZON_RC_INITIAL_APPLY_GRANT_1')).state,'CONSUMED');
});
test('successful atomic write but unavailable readback does not consume; exact replay reads only',()=>{
 let {api,writes,properties,grant,preflight,live,fault}=fixture();grant();let b=payload(),d=preflight(b),q=live(b,d);
 fault.readback=true;assert.throws(()=>api.publish(q),/NATIVE_READBACK_UNVERIFIED/);assert.equal(writes.length,1);
 assert.equal(JSON.parse(properties.get('OZON_RC_INITIAL_APPLY_GRANT_1')).state,'AUTHORIZED');
 fault.readback=false;let r=api.publish(q);assert.equal(r.idempotent,true);assert.equal(r.existing_readback_verified,true);assert.equal(writes.length,1);
 assert.equal(JSON.parse(properties.get('OZON_RC_INITIAL_APPLY_GRANT_1')).state,'CONSUMED');
});
