/** Separate owner WEB_APP for Sanych day axis; not used by the shared worker. */
function sanychAxisScopedProbe_(action, body) {
  const bookId='1kdeQ-N80Ul0WvekuPxM1QS8FRz0I3g5eOpsgcK0g9Ls', iso='2026-12-09';
  if(body.store!=='sanych_wb'||(action!=='sanych_day_axis_probe'&&action!=='sanych_day_axis_snapshot'))throw new Error('SANYCH_DAY_AXIS_ROUTE_SCOPE');
  const ss=SpreadsheetApp.openById(bookId), sh=ss.getSheetByName('01_Дни'), tz=ss.getSpreadsheetTimeZone();
  if(!sh||sh.getSheetId()!==625973470||String(sh.getRange('A2').getDisplayValue())!=='Уровень'
     ||String(sh.getRange('I2').getDisplayValue())!=='parameter')throw new Error('SANYCH_DAY_AXIS_PROBE_WORKBOOK_MISMATCH');
  function leased_(){
    const props=PropertiesService.getScriptProperties();
    for(const name of ['SMC_WB_INNER_PUBLISH_LEASE_V1','SMC_WB_INNER_PUBLISH_LEASE_V2_ALL','SMC_WB_INNER_PUBLISH_LEASE_V2_sanych_wb']){
      const raw=props.getProperty(name);
      if(!raw)continue;
      let v;try{v=JSON.parse(raw)}catch(e){throw new Error('SANYCH_DAY_AXIS_LEASE_STATE_UNVERIFIED')}
      if(!Number.isFinite(Number(v?.expiresAt)))throw new Error('SANYCH_DAY_AXIS_LEASE_STATE_UNVERIFIED');
      if(Number(v.expiresAt)>Date.now())return true;
    }
    return false;
  }
  if(leased_())throw new Error('SANYCH_DAY_AXIS_PUBLISH_LEASE_ACTIVE');
  const vals=sh.getRange(2,15,1,Math.max(1,sh.getLastColumn()-14)).getValues()[0];
  const k_=(x)=>x instanceof Date?Utilities.formatDate(x,tz,'yyyy-MM-dd'):
    typeof x==='number'?Utilities.formatDate(new Date(Date.UTC(1899,11,30)+Math.floor(x)*86400000),tz,'yyyy-MM-dd'):String(x||'');
  const hits=[];
  for(let i=0;i<vals.length;i++) if(k_(vals[i])===iso)hits.push(i+15);
  if(hits.length!==1||hits[0]!==27)throw new Error('SANYCH_DAY_AXIS_PROBE_DATE_COLUMN_MOVED');
  const axis=sh.getRange(1,27,sh.getLastRow(),1), f=axis.getFormulas().map(x=>String(x[0]||''));
  const hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(f),Utilities.Charset.UTF_8)
      .map(x=>('0'+(x&255).toString(16)).slice(-2)).join('');
  if(action==='sanych_day_axis_probe'){
    const access=UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/'+bookId+'?fields=spreadsheetId',{
      headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true
    });
    if(access.getResponseCode()!==200||JSON.parse(access.getContentText()).spreadsheetId!==bookId)
      throw new Error('SANYCH_DAY_AXIS_PROBE_READ_SCOPE_DENIED');
    return {ok:true,native:true,axis:'01_Дни',date:iso,column:27,formula_count:f.filter(Boolean).length,formula_digest:hash};
  }
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000))throw new Error('SANYCH_DAY_AXIS_SNAPSHOT_LEASE_BUSY');
  try {
    if(leased_())throw new Error('SANYCH_DAY_AXIS_PUBLISH_LEASE_ACTIVE');
    const arc=ss.getSheetByName('Архив_RNP_матрицы_до_обновления_20261031');
    if(!arc||!arc.isSheetHidden())throw new Error('SANYCH_DAY_AXIS_PRIVATE_ARCHIVE_NOT_VERIFIED');
    const old=axis.getValues(), after=axis.getFormulas().map(x=>String(x[0]||''));
    if(JSON.stringify(after)!==JSON.stringify(f)||k_(old[1][0])!==iso)throw new Error('SANYCH_DAY_AXIS_SNAPSHOT_CONCURRENT_CHANGE');
    const marker='SANYCH_AXIS_EXACT_PREWRITE_SNAPSHOT_V1', segments=[], now=new Date();
    let part=[],n=2,n0=1;
    const commit=()=>{if(part.length)segments.push([now,'Саныч','01_Дни',iso,n0,'['+part.join(',')+']',marker]);part=[];n=2};
    old.forEach((v,i)=>{
      const x=v[0],entry=JSON.stringify({column:27,row:i+1,value:x instanceof Date?{date:x.toISOString()}:x,formula:f[i]});
      if(entry.length>39000)throw new Error('SANYCH_DAY_AXIS_SNAPSHOT_SINGLE_CELL_LIMIT');
      if(part.length&&n+entry.length+1>39500)commit();
      if(!part.length)n0=i+1;
      part.push(entry);n+=entry.length+1;
    });
    commit();
    const tail=Math.max(2,arc.getLastRow()-100);
    const previous=arc.getLastRow()>=tail?arc.getRange(tail,2,arc.getLastRow()-tail+1,6).getValues():[];
    const have=new Set(previous.map(r=>JSON.stringify(r.map(String))));
    const todo=segments.filter(r=>!have.has(JSON.stringify(r.slice(1).map(String))));
    if(todo.length){
      const offset=arc.getLastRow()+1;
      if(offset+todo.length-1>arc.getMaxRows())arc.insertRowsAfter(arc.getMaxRows(),todo.length+20);
      arc.getRange(offset,4,todo.length,1).setNumberFormat('@');
      arc.getRange(offset,1,todo.length,7).setValues(todo);
      SpreadsheetApp.flush();
      const written=arc.getRange(offset,2,todo.length,6).getValues();
      for(let j=0;j<written.length;j++)if(JSON.stringify(written[j].map(String))!==JSON.stringify(todo[j].slice(1).map(String)))
        throw new Error('SANYCH_DAY_AXIS_PRIVATE_SNAPSHOT_READBACK_MISMATCH');
    }
    return {ok:true,snapshot_verified:true,date:iso,column:27,formula_count:f.filter(Boolean).length,formula_digest:hash,segments:segments.length};
  } finally {lock.releaseLock()}
}