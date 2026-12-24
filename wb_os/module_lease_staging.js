'use strict';
// Pure design candidate. No Apps Script, HTTP, credentials, sheets or locks are touched.
// Production adapter must hold the real short lock only around lease CAS/commit,
// prove generation fencing and destination readback, and retain legacy locking
// until exact concurrent integration tests pass.
function fail(code){throw new Error(code);}
function key(v){return v===null||v===undefined?'':String(v).trim();}
function finite(v){return typeof v==='number'&&Number.isFinite(v);}
function shouldRun({lastVerifiedAt,now,intervalMs,force=false}){
 if(!finite(now)||!finite(intervalMs)||intervalMs<=0)fail('INVALID_CADENCE');
 return force||!finite(lastVerifiedAt)||lastVerifiedAt>now||now-lastVerifiedAt>=intervalMs;
}
// Call only under a short shared acquisition lock; external network stays outside.
// A superseded lease cannot commit because the generation is fenced at commit.
function acquireLease({current,module,owner,now,ttlMs,previousInactiveProof=false}){
 if(!key(module)||!key(owner)||!finite(now)||!finite(ttlMs)||ttlMs<=0)fail('INVALID_LEASE');
 if(current&&current.module!==module)fail('MODULE_LEASE_SCOPE_MISMATCH');
 if(current&&current.state==='ACTIVE'){
  if(!finite(current.expiresAt)||current.expiresAt>now)return {acquired:false,reason:'ACTIVE_OWNER'};
  // Expiry alone is not evidence that the old writer stopped. No blind steal.
  if(!previousInactiveProof)return {acquired:false,reason:'EXPIRED_OWNER_UNVERIFIED'};
 }
 return {acquired:true,lease:{module,owner,generation:(current?.generation||0)+1,
  state:'ACTIVE',startedAt:now,expiresAt:now+ttlMs}};
}
function assertCommitLease({current,token,now}){
 if(!current||!token||current.module!==token.module||current.owner!==token.owner||
    current.generation!==token.generation||current.state!=='ACTIVE'||
    !finite(now)||!finite(current.expiresAt)||now>=current.expiresAt)fail('LEASE_FENCE_REFUSED');
 return true;
}
function releaseLease({current,token}){
 if(!current||!token||current.module!==token.module||current.owner!==token.owner||
    current.generation!==token.generation)return current; // never release another owner
 return {...current,state:'RELEASED'};
}
// Exact per-account seller source roster. Source timestamps are observed, not
// copied from fetch time. A missing/invalid/foreign row cannot replace trusted data.
function validateSellerStage({expected,rows,now,maxAgeMs}){
 if(!finite(now)||!finite(maxAgeMs)||maxAgeMs<=0||!expected.length)fail('INVALID_PRICE_SCOPE');
 const expectedKeys=new Set(),seen=new Set(),accounts=new Map(),output=[];
 for(const r of expected){let k=JSON.stringify([key(r.account),key(r.nmId)]);
  if(!key(r.account)||!key(r.nmId)||expectedKeys.has(k))fail('EXPECTED_ROSTER_INVALID');
  expectedKeys.add(k);}
 for(const r of rows){
  let account=key(r.account),nmId=key(r.nmId),k=JSON.stringify([account,nmId]);
  if(!expectedKeys.has(k))fail('FOREIGN_OR_UNEXPECTED_PRICE_KEY');
  if(seen.has(k))fail('DUPLICATE_PRICE_KEY');seen.add(k);
  if(!finite(r.price)||r.price<=0)fail('INVALID_PRICE_VALUE');
  if(!finite(r.observedAt)||r.observedAt>now||now-r.observedAt>maxAgeMs)fail('STALE_PRICE_SOURCE');
  let a=accounts.get(account)||{count:0,oldestObservedAt:r.observedAt,newestObservedAt:r.observedAt};
  a.count++;a.oldestObservedAt=Math.min(a.oldestObservedAt,r.observedAt);
  a.newestObservedAt=Math.max(a.newestObservedAt,r.observedAt);accounts.set(account,a);
  output.push({...r,account,nmId,stableKey:k});
 }
 if(seen.size!==expectedKeys.size)fail('INCOMPLETE_PRICE_COVERAGE');
 return {verified:true,rows:output,perAccount:[...accounts.entries()].map(([account,a])=>({account,...a})),
  checkedAt:now,keyCount:seen.size};
}
// Commit planner is deliberately no-write, no deletion. The real adapter must
// atomically recheck lease/current revision and write only an authorized source range.
// New rows require exact free capacity; end-of-roster retirement is a separate task.
function planSellerCommit({stage,current,expectedRevision,actualRevision,capacity,lease,token,now}){
 assertCommitLease({current:lease,token,now});
 if(!stage?.verified||expectedRevision!==actualRevision)fail('SOURCE_REVISION_CHANGED');
 const old=new Map(),changes=[],newRows=[];
 for(const row of current){
  if(!row.stableKey||old.has(row.stableKey))fail('CURRENT_SOURCE_KEY_INVALID');
  old.set(row.stableKey,row);
 }
 const stagedKeys=new Set(stage.rows.map(x=>x.stableKey));
 if([...old.keys()].some(k=>!stagedKeys.has(k)))fail('RETIRED_KEYS_REQUIRE_REVIEW');
 for(const row of stage.rows){
  const before=old.get(row.stableKey);
  if(!before)newRows.push(row);
  else if(before.price!==row.price||before.observedAt!==row.observedAt)changes.push({stableKey:row.stableKey,before,row});
 }
 if(!Number.isInteger(capacity)||capacity<newRows.length)fail('NO_SAFE_SOURCE_CAPACITY');
 return {changes,newRows,noOp:!changes.length&&!newRows.length,deleteRows:0,expectedRevision,
  verification:{expectedKeys:stage.keyCount,perAccount:stage.perAccount,requireReadback:true}};
}
// Radar config fingerprint supplied by canonical exact task list hash. Cursor
// monotonicity and duplicate event IDs are independent of configuration changes.
function radarDelta({previousFingerprint,currentFingerprint,cursor,events,checkedAt}){
 if(!key(currentFingerprint)||!Number.isInteger(cursor)||cursor<0||!finite(checkedAt))fail('INVALID_RADAR_STATE');
 const seen=new Map(),fresh=[];
 for(const e of events){
  if(!Number.isInteger(e.cursor)||e.cursor<0||!key(e.eventId)||!key(e.digest))fail('INVALID_RADAR_EVENT');
  if(seen.has(e.eventId)&&seen.get(e.eventId)!==e.digest)fail('CONFLICTING_RADAR_EVENT');
  if(seen.has(e.eventId))continue;seen.set(e.eventId,e.digest);
  if(e.cursor>cursor)fresh.push(e);
 }
 fresh.sort((a,b)=>a.cursor-b.cursor);
 return {sendConfig:previousFingerprint!==currentFingerprint,events:fresh,
  nextCursor:fresh.length?Math.max(cursor,...fresh.map(e=>e.cursor)):cursor,checkedAt};
}
function sourceFreshness({observedAt,verifiedAt,checkedAt,now,maxAgeMs,maxCheckAgeMs}){
 if(![observedAt,verifiedAt,checkedAt,now,maxAgeMs,maxCheckAgeMs].every(finite)||
    maxAgeMs<=0||maxCheckAgeMs<=0||observedAt>verifiedAt||verifiedAt>checkedAt||checkedAt>now)
  return {state:'UNVERIFIED',ageMs:null};
 const ageMs=now-observedAt;
 if(now-checkedAt>maxCheckAgeMs)return {state:'CHECK_STALE',ageMs};
 if(ageMs>maxAgeMs)return {state:'SOURCE_STALE',ageMs};
 return {state:'VERIFIED_FRESH',ageMs};
}
module.exports={shouldRun,acquireLease,assertCommitLease,releaseLease,validateSellerStage,planSellerCommit,radarDelta,sourceFreshness};