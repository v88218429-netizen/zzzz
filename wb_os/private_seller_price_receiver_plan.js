'use strict';
// Pure design for an owner-authorized bridge receiver. No live Apps Script,
// HTTP, credentials, destination IDs, trigger or sheet operations.
const RAW=['fetched_at_utc','source_observed_at_utc','timestamp_provenance','account_code','nmId','sizeId','techSizeName','vendorCode','currency','list_price','seller_discount_pct','discounted_price','discounted_price_provenance','wb_club_discount_pct','wb_club_price','club_price_provenance','source_endpoint','snapshot_revision','stable_key','row_digest','checked_at_utc','status'];
const MANIFEST=['account_code','snapshot_revision','source_endpoint','fetched_at_utc','source_observed_at_utc','timestamp_provenance','checked_at_utc','expected_nmId_count','received_nmId_count','received_size_rows','missing_nmId_count','extra_nmId_count','duplicate_key_count','invalid_price_count','changed_row_count','unchanged_row_count','manifest_sha256','status','error_code'];
const API='https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter';
const ACCOUNTS=['AP','AA','YV'];
function fail(code){throw new Error(code);}
function key(v){return v===null||v===undefined?'':String(v).trim();}
function num(v,positive=false){return typeof v==='number'&&Number.isFinite(v)&&(positive?v>0:v>=0);}
function privateAcl(acl){
 return !!acl&&acl.shared===false&&!acl.sharedDrive&&acl.ownerVerified===true&&
  Array.isArray(acl.permissions)&&acl.permissions.length===1&&acl.permissions[0].type==='user'&&acl.permissions[0].role==='owner';
}
// Receiver independently reads own native 119 catalog-price expected keys. No
// caller-supplied raw key set is trusted; only its exact digest is compared.
function verifiedRoster({account,rows,checkedAt,now,sha256,maxAgeMs=3600000}){
 if(!ACCOUNTS.includes(account)||!Number.isFinite(checkedAt)||!Number.isFinite(now)||checkedAt>now||now-checkedAt>maxAgeMs)
  fail('PRIVATE_ROSTER_STALE_OR_SCOPE');
 const expected=new Set();
 for(const r of rows){
  if(r.account!==account||!r.currentDay||!/^\d+$/.test(key(r.nmId)))fail('PRIVATE_ROSTER_ROW_SCOPE');
  if(r.priceExpected!==true)continue;
  const k=key(r.nmId);if(expected.has(k))fail('PRIVATE_ROSTER_DUPLICATE');
  expected.add(k);
 }
 if(!expected.size)fail('PRIVATE_ROSTER_EMPTY');
 return {expected,digest:sha256([...expected].sort()),count:expected.size,checkedAt};
}
function businessDigest(row,sha256){return sha256(row.slice(3,17).concat([row[18],row[21]]));}
function validatePayload({payload,roster,now,sha256,maxAgeMs=1800000}){
 if(!payload||!ACCOUNTS.includes(payload.account)||payload.source!==API||payload.complete!==true||
    payload.rosterDigest!==roster.digest||!Array.isArray(payload.rows)||!payload.rows.length)fail('PRICE_PAYLOAD_SCOPE');
 const fetched=Date.parse(payload.fetchedAt);
 if(!Number.isFinite(fetched)||fetched>now||now-fetched>maxAgeMs)fail('PRICE_PAYLOAD_STALE');
 const gids=new Set(),nms=new Set(),sizesByNm=new Map();
 for(const row of payload.rows){
  if(!Array.isArray(row)||row.length!==RAW.length||row[3]!==payload.account||row[0]!==payload.fetchedAt||
     row[16]!==API||row[2]!=='FETCH_OBSERVED'||row[1]!==''||row[20]!==payload.fetchedAt||row[21]!=='VERIFIED')fail('PRICE_ROW_SCOPE');
  const nm=key(row[4]);if(!roster.expected.has(nm))fail('PRICE_ROSTER_EXTRA');
  if(!num(row[9],true)||!num(row[10])||row[10]>100||!num(row[11],true)||row[12]!=='WB_API'||
     (row[13]!==''&&(!num(row[13])||row[13]>100))||
     (row[14]!==''&&!num(row[14],true))||
     (row[14]===''?row[15]!=='NOT_PROVIDED':row[15]!=='WB_API')||!key(row[8]))fail('PRICE_FIELD_INVALID');
  let parts;try{parts=JSON.parse(row[18]);}catch{fail('PRICE_STABLE_KEY_INVALID');}
  if(!Array.isArray(parts)||parts.length!==4||parts[0]!==payload.account||parts[1]!==nm||
     !['SIZE_ID','SINGLE_SIZE'].includes(parts[2])||!key(parts[3]))fail('PRICE_STABLE_KEY_INVALID');
  if(parts[2]==='SIZE_ID'&&(!key(row[5])||key(row[5])!==parts[3]))fail('PRICE_SIZE_KEY_MISMATCH');
  if(parts[2]==='SINGLE_SIZE'&&(key(row[5])||parts[3]!==(key(row[6])||'UNKEYED_SINGLE')))fail('PRICE_SIZE_KEY_MISMATCH');
  if(gids.has(row[18]))fail('PRICE_DUPLICATE_SIZE_KEY');gids.add(row[18]);nms.add(nm);
  const sizes=sizesByNm.get(nm)||[];sizes.push(parts[2]);sizesByNm.set(nm,sizes);
  if(row[19]!==businessDigest(row,sha256))fail('PRICE_ROW_DIGEST_MISMATCH');
 }
 for(const sizes of sizesByNm.values())if(sizes.length>1&&sizes.includes('SINGLE_SIZE'))fail('PRICE_MULTI_SIZE_UNKEYED');
 if(nms.size!==roster.count)fail('PRICE_ROSTER_INCOMPLETE');
 if(!Array.isArray(payload.sizeCounts)||payload.sizeCounts.length!==roster.count)fail('PRICE_SIZE_MANIFEST_INCOMPLETE');
 const counts=new Map();
 for(const x of payload.sizeCounts){
  if(!Array.isArray(x)||x.length!==2||!roster.expected.has(key(x[0]))||counts.has(key(x[0]))||
     !Number.isInteger(x[1])||x[1]<=0)fail('PRICE_SIZE_MANIFEST_INVALID');
  counts.set(key(x[0]),x[1]);
 }
 for(const [nm,sizes] of sizesByNm)if(counts.get(nm)!==sizes.length)fail('PRICE_SIZE_COVERAGE_INCOMPLETE');
 // Python sender and receiver must agree on canonical sort order (stable keys).
 const canonical=[...payload.rows].sort((a,b)=>a[18]<b[18]?-1:a[18]>b[18]?1:0);
 const revision=sha256([payload.account,roster.digest,canonical.map(r=>[r[18],r[19]])]);
 if(payload.revision!==revision||payload.rows.some(r=>r[17]!==revision))fail('PRICE_REVISION_MISMATCH');
 return {rows:canonical,revision,nmIds:nms.size,fetchedAt:payload.fetchedAt,account:payload.account};
}
function plan({acl,rawHeader,manifestHeader,roster,payload,current,capacity,now,sha256,snapshotRevision,expectedRevision}){
 if(!privateAcl(acl))fail('PRIVATE_DEST_ACL_REFUSED');
 if(JSON.stringify(rawHeader)!==JSON.stringify(RAW)||JSON.stringify(manifestHeader)!==JSON.stringify(MANIFEST))fail('PRIVATE_DEST_HEADER_MISMATCH');
 if(snapshotRevision!==expectedRevision)fail('PRIVATE_DEST_REVISION_CHANGED');
 const stage=validatePayload({payload,roster,now,sha256});
 const old=new Map(),positions=new Map();
 current.forEach((row,i)=>{
  if(!row.some(v=>v!==''&&v!==null&&v!==undefined))return;
  if(row[3]!==stage.account||!key(row[18])||old.has(row[18])||row[19]!==businessDigest(row,sha256))fail('PRIVATE_CURRENT_SOURCE_INVALID');
  old.set(row[18],row);positions.set(row[18],i+2);
 });
 const fresh=new Map(stage.rows.map(r=>[r[18],r]));
 if([...old.keys()].some(k=>!fresh.has(k)))fail('PRICE_RETIRED_KEYS_REQUIRE_REVIEW');
 let last=Math.max(1,...positions.values()),changes=[],expected=new Map();
 for(const [k,row] of fresh){
  const before=old.get(k);
  if(before&&before[19]===row[19]){expected.set(k,before);continue;}
  const at=before?positions.get(k):++last;
  if(at>capacity)fail('PRIVATE_DEST_NO_SAFE_CAPACITY');
  changes.push({row:at,values:row});expected.set(k,row);
 }
 const manifest=[stage.account,stage.revision,API,stage.fetchedAt,'','FETCH_OBSERVED',new Date(now).toISOString(),
  roster.count,stage.nmIds,stage.rows.length,0,0,0,0,changes.length,stage.rows.length-changes.length,stage.revision,'VERIFIED',''];
 return {changes,manifest,expected,deleteRows:0,expectedRevision,requireAtomicBatch:true,requireNativeReadback:true};
}
module.exports={RAW,MANIFEST,API,privateAcl,verifiedRoster,businessDigest,validatePayload,plan};