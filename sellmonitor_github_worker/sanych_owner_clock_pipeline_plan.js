/** Pure transitions for one Sanych owner-clock pipeline; no I/O or timer operations.
 * Callers must acquire the existing same-store report lease for each write stage.
 */
function sanychOwnerClockPipelinePlanV1(input) {
  if(!input||input.storeId!=='sanych_wb'||input.ownerClockUidVerified!==true)
    throw Error('SANYCH_PIPELINE_OWNER_SCOPE');
  const now=Number(input.now),today=Number(input.todayMskSerial);
  if(!Number.isFinite(now)||!Number.isInteger(today))throw Error('SANYCH_PIPELINE_TIME');
  const eligible=(day)=>Number.isInteger(day)&&day<today&&day>=today-7;
  const digestOk=(x)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
  const old=input.saved??{version:1,items:[]};
  if(old.version!==1||!Array.isArray(old.items)||old.items.length>7)
    throw Error('SANYCH_PIPELINE_CHECKPOINT');
  const items=old.items.filter(x=>eligible(x.day)).map(x=>({...x}));
  const stages=['archive','render','rollup','done'];
  if(new Set(items.map(x=>x.day)).size!==items.length||items.some(x=>!stages.includes(x.stage)||!digestOk(x.digest)||!['factual','partial'].includes(x.trust)))
    throw Error('SANYCH_PIPELINE_UNVERIFIED_CHECKPOINT');
  const rank={partial:1,factual:2};
  const source=input.source;
  if(source?.attempted===true&&source.native_partition_readback===true&&eligible(source.day)&&digestOk(source.digest)&&rank[source.trust]){
    const i=items.findIndex(x=>x.day===source.day);
    const prev=i>=0?items[i]:null;
    if(!prev||(prev.digest!==source.digest&&rank[source.trust]>=rank[prev.trust])){
      const next={day:source.day,digest:source.digest,trust:source.trust,stage:'archive',notBefore:now,acceptedAt:now};
      if(i<0)items.push(next);else items[i]=next;
    }
  }
  const stageResult=input.stageResult;
  if(stageResult){
    const row=items.find(x=>x.day===stageResult.day&&x.digest===stageResult.digest&&x.stage===stageResult.stage);
    if(!row||row.stage==='done')throw Error('SANYCH_PIPELINE_RESULT_MISMATCH');
    if(stageResult.transportUncertain===true)row.notBefore=now+610000;
    else if(stageResult.native_readback===true&&stageResult.ok===true){
      row.stage=stages[stages.indexOf(row.stage)+1];row.notBefore=now;
    }else row.notBefore=now+60000;
  }
  items.sort((a,b)=>a.day-b.day);
  const state={version:1,items};
  if(!input.reportLeaseAvailable||Number(input.elapsedMs)>40000)return {state,next:null};
  const next=items.find(x=>x.stage!=='done'&&Number(x.notBefore||0)<=now);
  return {state,next:next?{day:next.day,stage:next.stage,digest:next.digest,trust:next.trust}:null};
}
