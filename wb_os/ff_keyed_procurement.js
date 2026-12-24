'use strict';
// Private runner integration candidate. Pure read-only projection; no Sheets calls.
const HEADERS={name:'',plan:'План, шт',placed:'Размещен',accepted:'Принято ФФ факт, шт',
 receipt1:'1 приход',receipt2:'2 приход',receipt3:'3 приход',debt:'Долг поставщика',
 acceptedEvidence:'Факт принятия ФФ',status:'Статус прихода',comment:'Комменты'};
function fail(code){throw new Error(code);}
function key(v){return v===null||v===undefined?'':String(v).trim();}
function quantity(v,label){if(v===''||v===null||v===undefined)return null;
 if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isInteger(v))fail('INVALID_'+label);
 return v;}
function roles(headers){
 const out={};Object.keys(HEADERS).forEach(role=>{
  let matches=[];headers.forEach((v,i)=>{if(key(v)===HEADERS[role])matches.push(i);});
  // Blank name header is intentionally positional only in versioned legacy schema.
  if(role==='name'){if(key(headers[0])!=='')fail('NAME_HEADER_CHANGED');out[role]=0;return;}
  if(matches.length!==1)fail('HEADER_ROLE_AMBIGUOUS_'+role);
  out[role]=matches[0];
 });return out;
}
function buildNameMap(mapping){
 const names=new Map();
 for(const m of mapping){const name=key(m.name),pool=key(m.poolKey);
  if(!name||!pool)fail('UNMAPPED_POOL');
  if(!names.has(name))names.set(name,new Set());
  names.get(name).add(pool);
 }return names;
}
// Exact owner-side source order registry is required. Never infer numeric order ID
// from arbitrary sheet title; archived/duplicate editions cannot be imported twice.
function projectSupplierOrders({orders,mapping}){
 const names=buildNameMap(mapping),orderIds=new Set(),lineKeys=new Set(),lines=[],unresolved=[];
 for(const order of orders){
  const id=key(order.orderId);if(!id||orderIds.has(id))fail('ORDER_ID_DUPLICATE_OR_MISSING');orderIds.add(id);
  if(order.archived||order.closedRevision===false)fail('ORDER_REVISION_UNVERIFIED');
  const at=roles(order.headers),rows=order.rows;
  if(!Array.isArray(rows)||!Number.isInteger(order.nativeLastRow)||rows.length!==order.nativeLastRow-2)
   fail('SOURCE_TAIL_COVERAGE_INVALID');
  for(const [index,row] of rows.entries()){
   const name=key(row[at.name]),planned=quantity(row[at.plan],'PLAN'),accepted=quantity(row[at.accepted],'ACCEPTED'),
      placed=quantity(row[at.placed],'PLACED'),debt=quantity(row[at.debt],'DEBT');
   if(planned===null&&accepted===null&&placed===null)continue; // headings do not become stock
   if(!name){unresolved.push({orderId:id,nativeRow:index+3,reason:'MISSING_PRODUCT_NAME'});continue;}
   const match=names.get(name);
   if(!match||match.size!==1){unresolved.push({orderId:id,nativeRow:index+3,reason:'POOL_MAPPING_UNVERIFIED'});continue;}
   const poolKey=[...match][0],lineKey=JSON.stringify([id,poolKey]);
   if(lineKeys.has(lineKey)){unresolved.push({orderId:id,nativeRow:index+3,reason:'DUPLICATE_POOL_ORDER_LINE'});continue;}
   lineKeys.add(lineKey);
   const recordedAccepted=accepted===null?null:accepted;
   const plannedDebt=planned===null||recordedAccepted===null?null:Math.max(0,planned-recordedAccepted);
   if(plannedDebt!==null&&debt!==null&&debt!==plannedDebt){
     unresolved.push({orderId:id,nativeRow:index+3,reason:'DEBT_FORMULA_MISMATCH'});continue;
   }
   // Only confirmed placement minus confirmed cumulative accepted is firm inbound.
   // Legacy C blank is unknown; H is plan debt, not commitment or physical receipt.
   const firmInbound=placed===null||recordedAccepted===null?null:Math.max(0,placed-recordedAccepted);
   lines.push({lineKey,orderId:id,poolKey,planned,placed,recordedAccepted,reportedPlanDebt:debt,firmInbound,
     receiptEvidence:row[at.acceptedEvidence]||null,sourceRow:index+3});
  }
 }
 return {lines,unresolved,ready:unresolved.length===0};
}
// FBS debt is physical demand from exact unique marketplace order IDs, not
// K2 reservation or supplier debt. Caller must supply official status semantics.
function projectFbsDebt({orders,mapping,isPending}){
 const ids=new Map(),byPool=new Map(),unresolved=[];
 for(const o of orders){
  const id=JSON.stringify([key(o.marketplace),key(o.account),key(o.orderId)]);
  if(!key(o.marketplace)||!key(o.account)||!key(o.orderId))fail('FBS_KEY_INVALID');
  if(ids.has(id)){
   const old=ids.get(id);if(old.status===o.status&&old.sku===o.sku&&old.quantity===o.quantity)continue;
   fail('FBS_ORDER_REVISION_AMBIGUOUS');
  }ids.set(id,o);
  if(!isPending(o.status))continue;
  const m=mapping.get(JSON.stringify([key(o.marketplace),key(o.account),key(o.sku)]));
  if(!m||!m.poolKey||!Number.isInteger(m.coefficient)||m.coefficient<=0){
   unresolved.push({reason:'FBS_POOL_MAPPING_UNVERIFIED'});continue;}
  const qty=quantity(o.quantity,'FBS_QUANTITY');if(qty===null)fail('FBS_QUANTITY_MISSING');
  byPool.set(m.poolKey,(byPool.get(m.poolKey)||0)+qty*m.coefficient);
 }
 return {byPool,unresolved,ready:unresolved.length===0};
}
// Stock after reserve must not deduct the same reservation a second time.
function purchaseNeed({availableAfterReserve,targetFutureDemand,pendingPhysicalFbs,reservedForThoseOrders,firmInbound,coverageComplete}){
 if(!coverageComplete)return null;
 const inputs=[availableAfterReserve,targetFutureDemand,pendingPhysicalFbs,reservedForThoseOrders,firmInbound];
 if(inputs.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0))return null;
 if(reservedForThoseOrders>pendingPhysicalFbs)return null;
 return Math.max(0,Math.ceil(targetFutureDemand+pendingPhysicalFbs-reservedForThoseOrders-availableAfterReserve-firmInbound));
}
module.exports={roles,projectSupplierOrders,projectFbsDebt,purchaseNeed};