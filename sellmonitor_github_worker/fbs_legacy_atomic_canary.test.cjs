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
