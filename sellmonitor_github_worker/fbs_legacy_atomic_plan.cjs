'use strict';
// Pure planner only. No GAS dispatcher, workflow, credentials, connector,
// default target, property or mutation. Native shadow dry proof is separate.
const SELLER={new:'Новый',confirm:'На сборке',complete:'Передан в доставку',cancel:'Отменён продавцом'};
const WB={waiting:'WB ожидает заказ',sorted:'Отсортирован WB',sold:'Продан',canceled:'Отменён WB',canceled_by_client:'Отказ покупателя',declined_by_client:'Отмена покупателем в первый час',ready_for_pickup:'Готов к получению',defect:'Брак',canceled_by_missed_call:'Отмена из-за недозвона'};
const TERMINAL=new Set(['sold','canceled','canceled_by_client','declined_by_client','defect','canceled_by_missed_call']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k),num=x=>typeof x==='number'&&Number.isFinite(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,c)=>{if(!ok)throw Error('FBS_LEGACY_ATOMIC_'+c);};
const same=(a,b)=>num(a)&&num(b)?Math.abs(a-b)<1e-8:String(a??'')===String(b??'');
const human=(s,w)=>SELLER[s]+' / '+WB[w];
const value=x=>({userEnteredValue:num(x)?{numberValue:x}:typeof x==='boolean'?{boolValue:x}:{stringValue:String(x??'')}});
const cells=(sheet,row,col,rows)=>({updateCells:{start:{sheetId:sheet,rowIndex:row-1,columnIndex:col-1},rows:rows.map(r=>({values:r.map(value)})),fields:'userEnteredValue'}});
const idOk=x=>/^\d{6,20}$/.test(String(x));
function eventKey(row){return JSON.stringify([Math.round(Number(row[0])*86400000),String(row[1]),row[4],row[5],row[6],row[7],row[9],row[11]]);}
function description(h,src){return src==='WB_STATUS_API_OBSERVED'?h+' · наблюдение API, не точная дата события':h;}
function build(input){
  need(input&&input.mode==='DRY_ONLY'&&['SANYCH','AIR','HOZYAYUSHKA'].includes(input.client),'SCOPE');
  const g=input.grid;
  need(g&&[g.allocated,g.orderSheet,g.historySheet,g.orderRows,g.orderCols,g.orderLast,g.historyRows,g.historyCols,g.historyLast,g.cellLimit,g.reserve].every(int)
    &&g.orderSheet!==g.historySheet&&g.orderCols>=45&&g.historyCols>=12&&g.orderLast>=1&&g.historyLast>=1
    &&g.orderLast<=g.orderRows&&g.historyLast<=g.historyRows&&g.orderTailExact===true&&g.historyTailExact===true
    &&g.idIndexUnique===true,'GRID');
  need(Array.isArray(input.observations)&&input.observations.length<=50&&Array.isArray(input.native),'BATCH');
  const native=new Map(),rows=new Set(),seen=new Set(),events=[],updates=[],inserts=[],unchanged=[],replay=[],requests=[],expected=[];
  for(const n of input.native){need(n&&idOk(n.id)&&int(n.row)&&n.row>=2&&n.row<=g.orderLast&&!native.has(String(n.id))&&!rows.has(n.row)&&num(n.created)&&num(n.w)&&num(n.v),'NATIVE_STATE');native.set(String(n.id),n);rows.add(n.row);}
  const prior=new Map();
  for(const e of input.priorEvents||[]){const k=eventKey(e);need(!prior.has(k),'HISTORY_DUP');prior.set(k,e);}
  for(const o of input.observations){
    const id=String(o.id||''),s=String(o.seller||''),w=String(o.wb||'');
    need(idOk(id)&&!seen.has(id)&&own(SELLER,s)&&own(WB,w)&&num(o.created)&&num(o.observed)&&o.observed>=o.created,'OBSERVATION');seen.add(id);
    const n=native.get(id),h=human(s,w),src=String(o.source||'');
    need(['GITHUB_WB_FBS','WB_STATUS_API_OBSERVED'].includes(src),'SOURCE');
    if(n){
      need(same(n.created,o.created)&&(!o.article||same(n.article,o.article)),'NATIVE_ID_DATE');
      if(TERMINAL.has(n.wb)&&!TERMINAL.has(w))throw Error('FBS_LEGACY_ATOMIC_TERMINAL_REGRESSION');
      const changed=n.seller!==s||n.wb!==w;
      if(o.observed<n.w-1e-8)throw Error('FBS_LEGACY_ATOMIC_STALE');
      if(same(o.observed,n.w)){
        need(!changed,'SAME_TIMESTAMP_CONFLICT');
        if(o.expectedPrior){
          const e=[o.observed,id,String(n.article||''),o.created,o.expectedPrior.seller,s,o.expectedPrior.wb,w,'','СМЕНА СТАТУСА',description(h,src),src];
          need(prior.has(eventKey(e))&&e.every((v,i)=>same(v,prior.get(eventKey(e))[i])),'REPLAY_EVENT_MISSING');
        }
        replay.push(id);continue;
      }
      if(!changed){unchanged.push(id);continue;}
      if(o.expectedPrior)need(o.expectedPrior.seller===n.seller&&o.expectedPrior.wb===n.wb,'PRIOR_STATE');
      const event=[o.observed,id,String(n.article||''),o.created,n.seller,s,n.wb,w,'','СМЕНА СТАТУСА',description(h,src),src];
      need(!prior.has(eventKey(event)),'PREEXISTING_EVENT_WITH_OLD_STATE');
      updates.push({row:n.row,id,seller:s,wb:w,human:h,stamp:o.observed});events.push(event);
      expected.push({row:n.row,id,seller:s,wb:w,human:h,v:o.observed,w:o.observed,before:{id,seller:n.seller,wb:n.wb,human:n.human,v:n.v,w:n.w}});
      continue;
    }
    need(src==='GITHUB_WB_FBS'&&o.absentProven===true&&Array.isArray(o.insertRow)&&o.insertRow.length===45,'INSERT_PROOF');
    const r=o.insertRow.slice();
    need(String(r[0])===id&&same(r[1],o.created)&&r[4]===s&&r[5]===w&&r[6]===h&&same(r[21],o.observed)&&same(r[22],o.observed)&&r[32]==='GITHUB_WB_FBS','INSERT_SCHEMA');
    const row=g.orderLast+inserts.length+1,age=Math.max(0,Math.floor((o.observed-o.created)*1440));
    const event=[o.observed,id,String(r[7]||''),o.created,'',s,'',w,age+' мин','СНИМОК СТАТУСА','Статус WB подтверждён при импорте из GitHub',src];
    need(!prior.has(eventKey(event)),'INSERT_EVENT_PREEXISTS');
    inserts.push(r);events.push(event);expected.push({row,id,seller:s,wb:w,human:h,v:o.observed,w:o.observed,insertRow:r,before:{absent:true}});
  }
  const orderGrowth=Math.max(0,g.orderLast+inserts.length-g.orderRows),historyGrowth=Math.max(0,g.historyLast+events.length-g.historyRows);
  const added=orderGrowth*g.orderCols+historyGrowth*g.historyCols;
  need(added===0||g.allocated+added+g.reserve<=g.cellLimit,'CAPACITY');
  if(orderGrowth)requests.push({appendDimension:{sheetId:g.orderSheet,dimension:'ROWS',length:orderGrowth}});
  if(historyGrowth)requests.push({appendDimension:{sheetId:g.historySheet,dimension:'ROWS',length:historyGrowth}});
  // Contiguous state segments; no non-target manual columns.
  updates.sort((a,b)=>a.row-b.row);let segments=[];
  for(const p of updates){const a=segments[segments.length-1];if(a&&a[a.length-1].row+1===p.row)a.push(p);else segments.push([p]);}
  for(const a of segments){requests.push(cells(g.orderSheet,a[0].row,5,a.map(x=>[x.seller,x.wb,x.human])));requests.push(cells(g.orderSheet,a[0].row,22,a.map(x=>[x.stamp,x.stamp])));}
  if(inserts.length)requests.push(cells(g.orderSheet,g.orderLast+1,1,inserts));
  if(events.length)requests.push(cells(g.historySheet,g.historyLast+1,1,events));
  const keys=events.map(eventKey);need(new Set(keys).size===keys.length,'EVENT_DUP');
  need(requests.length<=2*input.observations.length+4,'REQUEST_BOUND');
  return {mode:'DRY_ONLY',client:input.client,requests,expected,events,historyStart:g.historyLast+1,historyEnd:g.historyLast+events.length,
    stats:{observed:seen.size,changed:updates.length,inserted:inserts.length,unchanged:unchanged.length,replay:replay.length,events:events.length,
      segments:segments.length,subrequests:requests.length,nativeBatchCalls:requests.length?1:0,addedCells:added,projected:g.allocated+added}};
}
function verify(plan,actual){
  need(plan&&plan.mode==='DRY_ONLY'&&actual&&Array.isArray(actual.state)&&Array.isArray(actual.history),'READBACK_SCOPE');
  const rows=new Map(actual.state.map(x=>[x.row,x]));need(rows.size===actual.state.length,'READBACK_DUP_ROW');
  for(const e of plan.expected){const r=rows.get(e.row);need(r&&String(r.id)===e.id&&r.seller===e.seller&&r.wb===e.wb&&r.human===e.human&&same(r.v,e.v)&&same(r.w,e.w),'READBACK_STATE');
    if(e.insertRow)need(Array.isArray(r.insertRow)&&e.insertRow.every((x,i)=>same(x,r.insertRow[i])),'READBACK_INSERT');}
  const index=new Map();for(const e of actual.history){const k=eventKey(e),a=index.get(k)||[];a.push(e);index.set(k,a);}
  for(const e of plan.events){const a=index.get(eventKey(e))||[];need(a.length===1&&e.every((v,i)=>same(v,a[0][i])),'READBACK_HISTORY');}
  return {ok:true,state:plan.expected.length,history:plan.events.length};
}
// Ambiguous transport result: only exact native readback may identify whether
// the atomic batch committed. A caller must hold the same verified writer lease
// and re-read exact target ranges/tails before any separately approved retry.
function classifyAmbiguous(plan,actual){
  if(!plan.requests.length)return 'NO_WRITE_REQUIRED';
  if(!actual||actual.sameLease!==true||actual.nativeSnapshotStable!==true)return 'AMBIGUOUS_HALT';
  try{verify(plan,actual);return 'COMMITTED_VERIFIED';}catch(e){}
  if(!Array.isArray(actual.state)||!Array.isArray(actual.history))return 'AMBIGUOUS_HALT';
  const rows=new Map(actual.state.map(r=>[r.row,r]));if(rows.size!==actual.state.length)return 'AMBIGUOUS_HALT';
  const keys=new Set(actual.history.map(eventKey));
  if(plan.events.some(e=>keys.has(eventKey(e))))return 'AMBIGUOUS_HALT';
  for(const e of plan.expected){
    const r=rows.get(e.row),b=e.before;
    if(b.absent){if(!r||r.blankVerified!==true||r.id)return 'AMBIGUOUS_HALT';continue;}
    if(!r||String(r.id)!==b.id||r.seller!==b.seller||r.wb!==b.wb||!same(r.human,b.human)||!same(r.v,b.v)||!same(r.w,b.w))return 'AMBIGUOUS_HALT';
  }
  return 'NOT_COMMITTED_VERIFIED';
}
// No blind timeout retry: caller must reconcile actual state AND history first.
// Start conservatively, increase only following measured successful isolated
// readback; provider response time is not inferred from dry plan.
function nextBatchSize(previous,measurements){
  need(Number.isInteger(previous)&&previous>=5&&previous<=50&&Array.isArray(measurements),'BATCH_TELEMETRY');
  if(measurements.some(x=>!x||x.ok!==true||!Number.isFinite(x.elapsedMs)||x.elapsedMs>=180000))return Math.max(5,Math.floor(previous/2));
  if(measurements.length<3)return previous;
  const recent=measurements.slice(-3);if(recent.every(x=>x.elapsedMs<=60000))return Math.min(50,previous+5);
  return previous;
}
module.exports={build,verify,classifyAmbiguous,nextBatchSize,eventKey};
