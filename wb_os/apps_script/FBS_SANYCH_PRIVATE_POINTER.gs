// BEGIN FBS_SANYCH_PRIVATE_POINTER_V1
// Shared by central worker and separate supply project. No credential values,
// candidate workbook IDs or owner grants in source. Default target unchanged.
// A private PREPARED manifest has no effect; ARMED requires exact shared native
// manifest and explicit owner grant. One native ACTIVE cell/epoch is the cutover
// boundary for both projects after a separately reviewed idle migration.
const FBS_SANYCH_POINTER_SCHEMA_V1='FBS_SANYCH_PRIVATE_POINTER_V1';
const FBS_SANYCH_POINTER_PROPERTY_V1='FBS_SANYCH_MIGRATION_POINTER_V1';
const FBS_SANYCH_POINTER_ACTIVATED_EPOCH_V1='FBS_SANYCH_MIGRATION_ACTIVATED_EPOCH_V1';
const FBS_SANYCH_POINTER_TAB_V1='FBS_Манифест_миграции';
const FBS_SANYCH_POINTER_HEADER_V1=['schema','client','original_book','candidate_book','epoch','state','proof_sha256','owner_grant','verified_at','activated_at','archive_history_mode','owner_private_verified'];
function fbsSanychPointerNeed_(ok,code){if(!ok)throw Error('FBS_SANYCH_POINTER_'+code);}
function fbsSanychPointerId_(x){return typeof x==='string'&&/^[A-Za-z0-9_-]{30,100}$/.test(x);}
function fbsSanychPointerStamp_(x){return typeof x==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(x)&&isFinite(Date.parse(x));}
function fbsSanychPointerResolvePure_(original,forbidden,privateText,readManifest,now,activatedEpoch){
  fbsSanychPointerNeed_(fbsSanychPointerId_(original),'ORIGINAL');
  function old(phase,epoch){return {activeId:original,archiveId:original,phase,epoch:epoch||'',historyBooks:[original]};}
  // A sticky per-project latch is written only during reviewed cutover. Once
  // latched, missing/reverted config must fail closed instead of returning old.
  if(!privateText){fbsSanychPointerNeed_(!activatedEpoch,'ACTIVE_CONFIG_MISSING');return old('DEFAULT');}
  var cfg;try{cfg=JSON.parse(privateText);}catch(e){throw Error('FBS_SANYCH_POINTER_PRIVATE_JSON');}
  fbsSanychPointerNeed_(cfg&&cfg.schema===FBS_SANYCH_POINTER_SCHEMA_V1&&cfg.client==='SANYCH'&&cfg.original_book===original
    &&fbsSanychPointerId_(cfg.candidate_book)&&cfg.candidate_book!==original&&!(forbidden||[]).includes(cfg.candidate_book)
    &&typeof cfg.candidate_title==='string'&&cfg.candidate_title.startsWith('WB FBS — Саныч — SHADOW')
    &&typeof cfg.epoch==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(cfg.epoch)
    &&['PREPARED','ARMED'].includes(cfg.state),'PRIVATE_SCOPE');
  if(cfg.state==='PREPARED'){fbsSanychPointerNeed_(!activatedEpoch,'ACTIVE_CONFIG_REGRESSION');return old('PREPARED',cfg.epoch);}
  fbsSanychPointerNeed_(typeof cfg.owner_grant==='string'&&/^[A-Za-z0-9_-]{24,100}$/.test(cfg.owner_grant)
    &&typeof cfg.proof_sha256==='string'&&/^[a-f0-9]{64}$/.test(cfg.proof_sha256)
    &&fbsSanychPointerStamp_(cfg.verified_at)&&fbsSanychPointerStamp_(cfg.activation_deadline),'OWNER_GRANT');
  var verified=Date.parse(cfg.verified_at),deadline=Date.parse(cfg.activation_deadline);
  fbsSanychPointerNeed_(verified<=now+60000&&deadline>=verified&&deadline-verified<=24*3600000,'GRANT_WINDOW');
  fbsSanychPointerNeed_(typeof readManifest==='function','MANIFEST_READER');
  var m=readManifest(cfg.candidate_book),rows=m&&m.rows;
  fbsSanychPointerNeed_(m&&m.id===cfg.candidate_book&&m.title===cfg.candidate_title&&m.timeZone==='Europe/Moscow'
    &&Array.isArray(rows)&&rows.length===2&&JSON.stringify(rows[0])===JSON.stringify(FBS_SANYCH_POINTER_HEADER_V1),'NATIVE_MANIFEST_SCHEMA');
  var v=rows[1];
  fbsSanychPointerNeed_(Array.isArray(v)&&v.length===12&&v[0]===FBS_SANYCH_POINTER_SCHEMA_V1&&v[1]==='SANYCH'&&v[2]===original
    &&v[3]===cfg.candidate_book&&v[4]===cfg.epoch&&['PREPARED','ACTIVE'].includes(v[5])
    &&v[6]===cfg.proof_sha256&&v[7]===cfg.owner_grant&&v[8]===cfg.verified_at
    &&v[10]==='READ_ONLY_ARCHIVE'&&v[11]===true,'NATIVE_MANIFEST_SCOPE');
  if(v[5]==='PREPARED'){
    fbsSanychPointerNeed_(v[9]===''||v[9]===null,'UNARMED_ACTIVATION');
    // Expired unactivated grant cannot select the shadow.
    fbsSanychPointerNeed_(!activatedEpoch,'CUTOVER_PENDING');
    return old(now>deadline?'EXPIRED_PREPARED':'ARMED_PREPARED',cfg.epoch);
  }
  fbsSanychPointerNeed_(activatedEpoch===cfg.epoch,'PROJECT_ACTIVATION_MISMATCH');
  fbsSanychPointerNeed_(fbsSanychPointerStamp_(v[9])&&Date.parse(v[9])>=verified&&Date.parse(v[9])<=deadline&&Date.parse(v[9])<=now+60000,'ACTIVATION_WINDOW');
  // Once explicitly activated in the allowed window, a valid epoch persists.
  // Expiry limits activation only; never revert a live pointer on clock expiry.
  return {activeId:cfg.candidate_book,archiveId:original,phase:'ACTIVE',epoch:cfg.epoch,historyBooks:[original,cfg.candidate_book]};
}
function fbsSanychReadPointerManifest_(id){
  var m=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,properties(title,timeZone)'});
  var r=Sheets.Spreadsheets.Values.get(id,"'"+FBS_SANYCH_POINTER_TAB_V1+"'!A1:L2",{valueRenderOption:'UNFORMATTED_VALUE'});
  return {id:m.spreadsheetId,title:m.properties.title,timeZone:m.properties.timeZone,rows:r.values||[]};
}
function fbsSanychResolvePrivatePointer_(original,forbidden){
  var props=PropertiesService.getScriptProperties(),raw=props.getProperty(FBS_SANYCH_POINTER_PROPERTY_V1),epoch=props.getProperty(FBS_SANYCH_POINTER_ACTIVATED_EPOCH_V1);
  return fbsSanychPointerResolvePure_(original,forbidden||[],raw,fbsSanychReadPointerManifest_,Date.now(),epoch);
}
function fbsSanychHistoryUnionPlan_(archiveRows,activeRows){
  var seen=new Map(),out=[];
  function ingest(rows,role){
    rows.forEach(r=>{
      fbsSanychPointerNeed_(Array.isArray(r)&&r.length>=12&&typeof r[0]==='number'&&isFinite(r[0])&&/^\d{6,20}$/.test(String(r[1])),'HISTORY_ROW');
      var normalized=r.slice(0,12).map(v=>v??''),key=JSON.stringify([normalized[0],String(normalized[1]),normalized[4],normalized[5],normalized[6],normalized[7],normalized[9],normalized[11]]),prior=seen.get(key);
      if(prior){fbsSanychPointerNeed_(JSON.stringify(prior)===JSON.stringify(normalized),'HISTORY_DUP_CONFLICT');return;}
      seen.set(key,normalized);out.push({archive_role:role,values:normalized});
    });
  }
  ingest(archiveRows,'ARCHIVE');ingest(activeRows,'ACTIVE');
  out.sort((a,b)=>a.values[0]-b.values[0]);
  return out;
}
// END FBS_SANYCH_PRIVATE_POINTER_V1
