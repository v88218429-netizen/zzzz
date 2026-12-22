/**
 * Proposed internal function for a SEPARATELY authenticated owner deployment.
 * Not HTTP entry point. Do NOT expose through the existing 96/97 route without review.
 * Include the tested cohort core with CommonJS export stripped at build time.
 */
function sanychCohort99_(workbook, payload, probe) {
  const prop = PropertiesService.getScriptProperties();
  if (!workbook || workbook.getId() !== prop.getProperty("SANYCH_COHORT_BOOK_ID")) throw Error("BOOK_SCOPE");
  if (!payload || payload.source !== "WB_ANALYTICS_ORDER_DATE_COHORT"
      || typeof payload.csv !== "string" || payload.csv.length > 2000000
      || typeof probe !== "boolean") throw Error("PAYLOAD_SCOPE");
  const target = workbook.getSheets().filter(x => x.getSheetId() === 990029 && x.getName() === "99_Выкуп_по_заказам");
  if (target.length !== 1) throw Error("TAB_SCOPE");
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw Error("LEASE_BUSY");
  try {
    const sh=target[0], tz=workbook.getSpreadsheetTimeZone(), last=sh.getLastRow();
    if (last<2 || sh.getLastColumn()!==20) throw Error("GRID_SCOPE");
    const rows=sh.getRange(2,1,last-1,20).getValues();
    // Read typed sheets dates without applying user's machine timezone or local date parsing.
    for(const r of rows) for(const j of [2,3]) if(r[j] instanceof Date)
      r[j]=Math.floor(Date.parse(Utilities.formatDate(r[j],tz,"yyyy-MM-dd")+"T00:00:00Z")/86400000)+25569;
    const merged=refresh(rows,payload.csv,payload.start,payload.end,payload.snapshotAt);
    const byKey=new Map(merged.map(r=>[r[19],r]));
    const all=[];
    for(const r of rows){
      const k=r[19];
      if(!k || !byKey.has(k)) throw Error("PRIOR_KEY_MISSING");
      all.push(byKey.get(k));byKey.delete(k);
    }
    for (const r of byKey.values()) all.push(r);
    if(all.length>=30000) throw Error("JOB_SIZE_REVIEW");
    if(probe) return {verified:all.length,written:false};
    if(sh.getMaxRows()<all.length+1) sh.insertRowsAfter(sh.getMaxRows(),all.length+1-sh.getMaxRows());
    const added=all.length-rows.length;
    if(added>0){
      sh.getRange(last+1,3,added,2).setNumberFormat("dd.mm.yyyy");
      sh.getRange(last+1,10,added,1).setNumberFormat("0.00%");
    }
    const rng=sh.getRange(2,1,all.length,20);
    // Data only. Existing native row keys keep their physical positions.
    rng.setValues(all);
    if(sh.getLastRow() !== all.length+1) throw Error("READBACK_SIZE");
    const proof=sh.getRange(2,5,all.length,16).getValues();
    for(let i=0;i<all.length;i++) {
      if(proof[i][15]!==all[i][19]) throw Error("READBACK_KEY");
      for(let j=0;j<=5;j++) {
        const observed=proof[i][j],wanted=all[i][j+4];
        if(typeof wanted==="number" ? typeof observed!=="number"||Math.abs(observed-wanted)>1e-10 : observed!==wanted)
          throw Error("READBACK_VALUE");
      }
    }
    return {verified:all.length,written:true};
  } finally {lock.releaseLock()}
}