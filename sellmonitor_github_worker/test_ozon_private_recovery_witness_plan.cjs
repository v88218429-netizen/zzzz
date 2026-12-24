'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),p=require('./ozon_private_recovery_witness_plan.cjs');
const mac=s=>crypto.createHmac('sha256','synthetic-only-test-key').update(s).digest('hex');
const from='2026-01-02',to='2026-01-03',stamp='2026-01-03T10:00:00Z',scope={cabinet:'1',from,to,stamp,runKey:'GH:123:1:1'};
const synthetic=()=>{
 const st=[[from,2,2,3,11111,'COMPLETE_RUB',stamp],[to,1,1,2,22222,'COMPLETE_RUB',stamp]];
 const sk=[[from,'101',1,1,1,1111,'COMPLETE_RUB',stamp],[from,'102',1,1,2,10000,'COMPLETE_RUB',stamp],[to,'101',1,1,2,22222,'COMPLETE_RUB',stamp]];
 const store=st.map(([d,o,p,q,m,c,t])=>[d,o,p,q,0,0,'CURRENT',t,m/100,q,0,c,t]);
 const sku=sk.map(([d,s,o,p,q,m,c,t])=>[d,s,'synthetic-offer','synthetic-title',o,p,q,0,'CURRENT','',t,m/100,q,0,c,t]);
 const legacy=[],wr=[];
 [...st.map(([d,o,p,q,m])=>[d,'STORE','',o,p,q,m]),...sk.map(([d,s,o,p,q,m])=>[d,'SKU',s,o,p,q,m])].forEach(([d,k,s,o,p,q,m])=>{let r=Array(29).fill('');r[0]=d;r[1]=k==='STORE'?'МАГАЗИН':'SKU';r[2]=s;r[7]=m/100;r[8]=q;r[9]=o;r[26]='prior | [API_AUTO] '+stamp+' | [ORDER_RUB] COMPLETE';r[28]=p;legacy.push(r);wr.push([d,k,s,q,m/100]);});
 const native={store,sku,legacy,wide:{dateAxisVerified:true,rosterVerified:true,rows:wr}};
 const w=p.witnessSeal(scope,st,sk,'ORDERS_NATIVE_BEGIN',mac);
 return {st,sk,native,w};
};
const decide=(proof,phase='ORDERS_NATIVE_BEGIN',more={})=>p.recoveryDecision({cabinet:'1',attempt:0,failure:'ORDERS_AMBIGUOUS',proof,phase,financeDue:true,newerNative:false,writerActive:false,...more});
test('private signed witness contains only scope/stamp/phase/HMAC and no raw data',()=>{let x=synthetic();assert.deepEqual(Object.keys(x.w).sort(),['version','runKey','cabinet','from','to','stamp','phase','aggregateMac','phaseMac'].sort());assert(!JSON.stringify(x.w).includes('synthetic-offer'));assert(!JSON.stringify(x.w).includes('11111'));assert.equal(x.w.aggregateMac.length,64);});
test('complete exact authoritative source/date/stamp/keys native tech legacy and wide permit finance only',()=>{let x=synthetic(),v=p.proof(x.w,scope,x.native,mac);assert.deepEqual(v,{status:'ORDERS_EXACT',tech:true,legacy:true,wide:true});assert.equal(decide(v),'FINANCE_ONLY');assert.equal(decide(v,'FINANCE_VERIFIED'),'NO_SOURCE_RETRY_EXACT');});
test('direct other cabinet, date, timestamp, tampered phase or HMAC refused',()=>{for(const patch of [{cabinet:'2'},{from:'2026-01-01'},{stamp:'2026-01-03T10:00:01Z'},{phase:'FINANCE_VERIFIED'},{runKey:'GH:124:1:1'},{aggregateMac:'0'.repeat(64)}]){let x=synthetic();assert.equal(p.proof({...x.w,...patch},scope,x.native,mac).status,'WITNESS_INVALID')}});
test('native technical duplicate key, wrong amount, missing day or stale stamp never exact',()=>{for(const change of [n=>n.sku.push(n.sku[0]),n=>n.sku[0][11]+=1,n=>n.store.pop(),n=>n.sku[0][10]='2026-01-03T09:00:00Z',n=>n.sku[0][14]='PARTIAL_RUB']){let x=synthetic();change(x.native);assert.equal(p.proof(x.w,scope,x.native,mac).status,'TECH_UNVERIFIED')}});
test('native exact tech but partial legacy projection requests projection-only, no vendor source reread',()=>{let x=synthetic();x.native.legacy[1][8]=123;let v=p.proof(x.w,scope,x.native,mac);assert.equal(v.status,'LEGACY_UNVERIFIED');assert.equal(decide(v),'PROJECTION_ONLY_NO_VENDOR')});
test('native exact tech and legacy but missing wide SKU or bad date header hold visible layout gap',()=>{for(const f of [n=>n.wide.rows.pop(),n=>n.wide.dateAxisVerified=false,n=>n.wide.rows[3][4]+=1]){let x=synthetic();f(x.native);let v=p.proof(x.w,scope,x.native,mac);assert.equal(v.status,'WIDE_UNVERIFIED');assert.equal(decide(v),'HOLD_VISIBLE_LAYOUT_GAP')}});
test('extra positive legacy or wide keys rejected, extra zero does not invalidate complete expected',()=>{let x=synthetic();let extra=x.native.legacy[2].slice();extra[2]='999';extra[8]=1;x.native.legacy.push(extra);assert.equal(p.proof(x.w,scope,x.native,mac).status,'LEGACY_UNVERIFIED');extra[8]=0;extra[7]=0;assert.equal(p.proof(x.w,scope,x.native,mac).status,'ORDERS_EXACT');x.native.wide.rows.push([from,'SKU','999',1,1]);assert.equal(p.proof(x.w,scope,x.native,mac).status,'WIDE_UNVERIFIED')});
test('source failed or absent proof permits at most one exact scoped source recovery; newer/active/attempt3 block',()=>{assert.equal(decide(null,'ORDERS_NATIVE_BEGIN',{failure:'SOURCE_FETCH_FAILED'}),'ONE_BOUNDED_SOURCE_RETRY');assert.equal(decide(null,'ORDERS_NATIVE_BEGIN',{attempt:1}),'HOLD_BOUNDED_ATTEMPT_EXHAUSTED');assert.equal(decide(null,'ORDERS_NATIVE_BEGIN',{attempt:3}),'HOLD_BOUNDED_ATTEMPT_EXHAUSTED');assert.equal(decide(null,'ORDERS_NATIVE_BEGIN',{newerNative:true}),'HOLD_NEWER_NATIVE');assert.equal(decide(null,'ORDERS_NATIVE_BEGIN',{writerActive:true}),'WAIT_OWN_WRITER')});

test('new fetch failure cannot reuse a previous committed witness even on same date and exact values',()=>{let x=synthetic(),v=p.proof(x.w,scope,x.native,mac);assert.equal(v.status,'ORDERS_EXACT');assert.equal(p.proof(x.w,{...scope,runKey:'GH:124:1:1'},x.native,mac).status,'WITNESS_INVALID');assert.equal(decide(v,'FINANCE_VERIFIED',{failure:'SOURCE_FETCH_FAILED'}),'ONE_BOUNDED_SOURCE_RETRY')});
