'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const pure=fs.readFileSync(require('node:path').join(__dirname,'fbs_legacy_atomic_plan.cjs'),'utf8').replace(/^'use strict';\n/,'').replace('module.exports={build,verify,classifyAmbiguous,nextBatchSize,eventKey};','return {build,verify,classifyAmbiguous,nextBatchSize,eventKey};');
test('embedded pure planner exact source parity',()=>{assert.ok(src.includes('function fbsLegacyAtomicPlannerV1_(){\n'+pure+'\n}'));});
function fixture(){
 const at=src.indexOf('const FBS_LEGACY_ATOMIC_CANARY_PROP_V1='),end=src.indexOf('function fbsLegacyAtomicCanaryApplyV1_',at);
 assert.ok(at>=0&&end>at);
 const map=new Map(),props={getProperty:k=>map.get(k)||'',setProperty:(k,v)=>map.set(k,v)};
 const p='FBS_LEGACY_ATOMIC_CANARY_V1',lease='GITHUB_FBS_INGEST_LEASE_SANYCH',book='synthetic-book',grant='g'.repeat(24),token='synthetic-lease';
 const api=new Function('FBS_STATUS_POLL_BOOKS','PropertiesService',src.slice(at,end)+';return {claim:fbsLegacyAtomicCanaryClaimV1_,state:fbsLegacyAtomicCanaryStateV1_};')({SANYCH:book},{getScriptProperties:()=>props});
 const permit={schema:p,client:'SANYCH',book,grant,state:'ARMED',expiresAt:Date.now()+3600000};
 map.set(lease,JSON.stringify({token,expiresAt:Date.now()+420000}));
 const b={client:'SANYCH',orders:[{}],atomicCanary:{schema:p,event:'schedule',batchIndex:0,runId:'1234',grant}};
 return {api,map,props,p,permit,b,token};
}
test('default absent flag keeps every store legacy, no property writes',()=>{const f=fixture();const before=f.map.size;for(const c of ['SANYCH','AIR','HOZYAYUSHKA'])assert.equal(f.api.claim({client:c},f.props,f.token),null);assert.equal(f.map.size,before);});
test('explicit canary only exact armed Sanych scheduled first batch, same lease',()=>{
 const f=fixture();assert.throws(()=>f.api.claim(f.b,f.props,f.token),/CANARY_SCOPE/);
 f.map.set(f.p,JSON.stringify(f.permit));
 for(const b of [{...f.b,client:'AIR'},{...f.b,atomicCanary:{...f.b.atomicCanary,event:'push'}},{...f.b,orders:Array(11).fill({})}])assert.throws(()=>f.api.claim(b,f.props,f.token),/CANARY_SCOPE/);
 assert.throws(()=>f.api.claim(f.b,f.props,'wrong'),/CANARY_LEASE/);
 const ctx=f.api.claim(f.b,f.props,f.token);assert.equal(JSON.parse(f.map.get(f.p)).state,'RUNNING');
 assert.throws(()=>f.api.claim(f.b,f.props,f.token),/CANARY_NOT_ARMED/);
 assert.throws(()=>f.api.claim({client:'SANYCH'},f.props,f.token),/RECONCILIATION_REQUIRED/);
 assert.equal(f.api.claim({client:'AIR'},f.props,f.token),null);
 f.api.state(ctx,'CANONICAL_VERIFIED',{changed:1,events:1});f.api.state(ctx,'DONE',{changed:1,events:1});
 assert.throws(()=>f.api.claim(f.b,f.props,f.token),/REPLAY_BLOCKED/);
 assert.equal(f.api.claim({...f.b,atomicCanary:{...f.b.atomicCanary,runId:'1235'}},f.props,f.token),null);
});
test('failed canary sticky halt until reconciliation; other stores unchanged',()=>{const f=fixture();f.map.set(f.p,JSON.stringify(f.permit));const ctx=f.api.claim(f.b,f.props,f.token);f.api.state(ctx,'HALT',null);assert.throws(()=>f.api.claim({client:'SANYCH'},f.props,f.token),/RECONCILIATION_REQUIRED/);assert.equal(f.api.claim({client:'HOZYAYUSHKA'},f.props,f.token),null);});
test('atomic path occurs before legacy state/history write; alternate after canonical proof',()=>{const core=src.slice(src.indexOf('function sellmonitorGithubFbsIngestBatchV1Core_('));assert.ok(core.indexOf('fbsCapacityRequire_(client,spreadsheetId,insert.length,events.length,true)')<core.indexOf('if(atomicCanaryContext)return fbsLegacyAtomicCanaryApplyV1_'));assert.ok(core.indexOf('if(atomicCanaryContext)return fbsLegacyAtomicCanaryApplyV1_')<core.indexOf("mark('STATE_WRITE_START')"));const wrapper=src.slice(src.indexOf('function sellmonitorGithubFbsIngestBatchV1_('),src.indexOf('function fbsLegacyAtomicPlannerV1_('));assert.ok(wrapper.indexOf("'CANONICAL_VERIFIED'")<wrapper.indexOf("'ALTERNATE_COPY_INGEST_START'"));assert.match(wrapper,/delete alternateBody.atomicCanary/);assert.ok(wrapper.indexOf("'ALTERNATE_COPY_INGEST_DONE'")<wrapper.indexOf("'DONE',result"));});

test('native mock one atomic batch, exact state/history and ambiguous transport behavior',()=>{
 const start=src.indexOf('function fbsLegacyAtomicPlannerV1_('),end=src.indexOf('// END FBS_LEGACY_ATOMIC_CANARY_DORMANT_V1',start),code=src.slice(start,end);
 const create=new Date('2026-01-01T00:00:00Z'),now=new Date('2026-01-02T00:00:00Z'),created=46000,stamp=46001;
 const old=['123456789',created,'','','complete','waiting','Передан в доставку / WB ожидает заказ','SYNTHETIC'],expectedHuman='Передан в доставку / Продан';
 const event=[stamp,old[0],old[7],created,'complete','complete','waiting','sold','','СМЕНА СТАТУСА',expectedHuman,'GITHUB_WB_FBS'];
 function fixture(transport='',corrupt=false){
  let order=old.slice(),times=[stamp-0.1,stamp-0.1],historyRows=3,lastEvent=[stamp-1,'888888888'],writes=0,stage=[];
  const book='synthetic-book',ctx={leaseToken:'synthetic-lease',startedAt:Date.now(),grant:'g'.repeat(24),runId:'1234'};
  const key='FBS_LEGACY_ATOMIC_CANARY_V1',map=new Map([[key,JSON.stringify({state:'RUNNING',grant:ctx.grant,runId:ctx.runId})]]);
  const props={getProperty:k=>k===key?map.get(k):JSON.stringify({token:ctx.leaseToken,expiresAt:Date.now()+420000}),setProperty:(k,v)=>map.set(k,v)};
  const Utilities={DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(_a,t)=>[...require('node:crypto').createHash('sha256').update(t).digest()],newBlob:t=>({getBytes:()=>Buffer.from(t)})};
  function rows(a){
    if(a.includes('A2:A4'))return [['111111111'],['222222222'],[old[0]]];
    if(a.includes('A3:L3'))return [lastEvent];
    if(a.includes('A4:L4'))return [corrupt?[...event.slice(0,10),'corrupted',event[11]]:event];
    if(a.includes('A4:H4'))return [order];
    if(a.includes('V4:W4'))return [times];
    if(a.includes('A4:A4'))return [[old[0]]];
    throw Error('unexpected fixture range');
  }
  const Sheets={Spreadsheets:{get:()=>({sheets:[{properties:{title:'📦 FBS Заказы',sheetId:11}},{properties:{title:'🕘 История статусов',sheetId:12}}]}),Values:{batchGet:(_id,{ranges})=>({valueRanges:ranges.map(a=>({values:rows(a)}))})},batchUpdate:({requests})=>{
    writes++;if(transport==='NO_COMMIT')throw Error('timeout');
    assert.equal(requests.length,4);assert.equal(requests[0].appendDimension.sheetId,12);assert.equal(requests[1].updateCells.start.columnIndex,4);assert.equal(requests[2].updateCells.start.columnIndex,21);assert.equal(requests[3].updateCells.start.sheetId,12);
    order=old.slice();order[5]='sold';order[6]=expectedHuman;times=[stamp,stamp];historyRows++;
    if(transport==='COMMITTED')throw Error('timeout after commit');
  }}};
  const capacity=()=>({allocated:10000+(historyRows-3)*19,orderRows:4,orderCols:59,historyRows,historyCols:19});
  const apply=new Function('Sheets','PropertiesService','FBS_STATUS_POLL_BOOKS','FBS_CAPACITY_CELL_LIMIT_V1','fbsCapacityFromMeta_','Utilities',code+';return fbsLegacyAtomicCanaryApplyV1_;')(Sheets,{getScriptProperties:()=>props},{SANYCH:book},11000000,capacity,Utilities);
  const run=()=>apply(ctx,book,[{id:old[0],created:create,seller:'complete',wb:'sold',source:{article:old[7]}}],{[old[0]]:4},4,[],[event],x=>x===create?created:x===now?stamp:x,now,x=>stage.push(x));
  return {run,writes:()=>writes,stage};
 }
 for(const transport of ['','COMMITTED']){const f=fixture(transport),r=f.run();assert.equal(r.atomic_canary,true);assert.equal(r.history_readback,true);assert.equal(f.writes(),1);}
 const a=fixture('NO_COMMIT');assert.throws(a.run,/AMBIGUOUS_HALT/);assert.equal(a.writes(),1);
 const b=fixture('',true);assert.throws(b.run,/READBACK_HALT/);assert.equal(b.writes(),1);
});

test('admin PROBE only uses existing authorized native metadata/leases and returns no permit',()=>{
 const at=src.indexOf('const FBS_LEGACY_ATOMIC_CANARY_PROP_V1='),end=src.indexOf('function fbsLegacyAtomicCanaryClaimV1_',at),code=src.slice(at,end),key='FBS_LEGACY_ATOMIC_CANARY_V1';
 const map=new Map(),props={getProperty:k=>map.get(k)||'',setProperty:(k,v)=>map.set(k,v)};
 let reads=0,locks=0;const book='synthetic-book';
 const api=new Function('PropertiesService','FBS_STATUS_POLL_BOOKS','FBS_CAPACITY_CELL_LIMIT_V1','fbsWdConfig_','fbsWdStatus_','fbsWdActive_','fbsWdKey_','fbsCapacityRead_','LockService','Utilities',code+';return {admin:fbsLegacyAtomicAdminV1_,permit:fbsLegacyAtomicCanaryPermitV1_};')({getScriptProperties:()=>props},{SANYCH:book},11000000,c=>({client:c}),()=>({trigger_count:1,enabled:true}),()=>false,()=> 'synthetic-watchdog-lease',()=>{reads++;return {allocated:10000000};},{getUserLock:()=>({tryLock:()=>{locks++;return true},releaseLock(){}})},{getUuid:()=> 'a'.repeat(32)});
 const p=api.admin({client:'SANYCH',mode:'PROBE'});assert.equal(p.soft_cap,11000000);assert.equal(p.property_writes,0);assert.equal(p.native_writes,0);assert.equal(p.source_requests,0);assert.equal(p.permit_delivery,'EXISTING_AUTHENTICATED_STATUS_READ');assert.equal(map.size,0);assert.equal(locks,0);assert.equal(reads,1);assert.ok(!JSON.stringify(p).includes('grant'));
 const e={client:'SANYCH',atomicCanaryEligibility:{schema:'FBS_LEGACY_ATOMIC_CANARY_V1',event:'schedule',runId:'1234'}};
 assert.equal(api.permit(e),null);
 assert.throws(()=>api.admin({client:'AIR',mode:'PROBE'}),/ADMIN_SCOPE/);
 const armed=api.admin({client:'SANYCH',mode:'ARM',confirm:'ARM_NEXT_SCHEDULED_SANYCH_ATOMIC_CANARY_V1',approvalEpoch:'a'.repeat(40),expiresMinutes:15});
 assert.equal(armed.property_writes,1);assert.ok(!JSON.stringify(armed).includes('grant'));assert.equal(api.permit(e).grant,'a'.repeat(32));assert.equal(api.permit({...e,client:'AIR'}),null);
 const q=api.admin({client:'SANYCH',mode:'RECONCILE_PROBE'});assert.equal(q.classification,'UNCLAIMED_PERMIT');assert.equal(q.property_writes,0);
 const d=api.admin({client:'SANYCH',mode:'DEARM',confirm:'DEARM_SANYCH_ATOMIC_CANARY_V1',approvalEpoch:'a'.repeat(40)});assert.equal(d.state,'CANCELLED');assert.equal(api.permit(e),null);
});
