/* Offline current-day Ozon DOM native source-only projection contract.
 * No network, no Apps Script route, no production deployment. Caller must
 * acquire the existing cabinet lease and independently authorize exact target.
 * Source aggregates cannot prove original posting digest: use verified source
 * witness (stamp + full current-date aggregate digest supplied by caller).
 */
'use strict';
const fail=s=>{throw Error(s)};
const skuHeader=['Дата','SKU','Артикул','Товар','Заказы','Отправления','Штук','Строки','Статус','Артикулы API','Срез UTC','Сумма заказов, ₽ (полное покрытие)','Единиц с подтверждённой ценой','Строк с полной ценой','Покрытие суммы','Срез цены UTC'];
const shopHeader=['Дата','Заказы','Отправления','Штук','SKU','Строки','Статус','Срез UTC',...skuHeader.slice(11)];
const metricColumns=[7,8,9,28]; // H,I,J,AC zero-based, no finance/status rewrite
const eq=(a,b)=>a===b;
const cents=x=>{if(typeof x==='string'&&/^\d+(?:\.\d{1,2})?$/.test(x))x=Number(x);if(typeof x!=='number'||!Number.isFinite(x)||x<0||!Number.isSafeInteger(Math.round(x*100))||Math.abs(x*100-Math.round(x*100))>1e-5)fail('RUB');return Math.round(x*100)};
const qty=x=>{if(typeof x==='string'&&/^\d+$/.test(x))x=Number(x);if(!Number.isSafeInteger(x)||x<0)fail('COUNT');return x};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function planCurrentDom(input){
 const {cabinet,targetId,expectedTargetId,day,today,stamp,skuRows,storeRows,targetRows,targetFormulas,verifiedWitness}=input;
 if(cabinet!=='1'||!targetId||targetId!==expectedTargetId||day!==today||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(stamp)))fail('SCOPE');
 if(!same(skuRows[0],skuHeader)||!same(storeRows[0],shopHeader)||targetRows.length!==targetFormulas.length)fail('SCHEMA');
 const shop=storeRows.slice(1).filter(r=>r[0]===day);
 const sk=skuRows.slice(1).filter(r=>r[0]===day);
 if(shop.length!==1||!sk.length)fail('SOURCE_COVERAGE');
 const sourceWitness=JSON.stringify([cabinet,day,stamp,shop,sk.slice().sort((a,b)=>String(a[1]).localeCompare(String(b[1])))]);
 if(!verifiedWitness||sourceWitness!==verifiedWitness)fail('UNVERIFIED_WITNESS');
 const r=shop[0],keyed=new Map(),skuKeys=new Set();
 if(r[6]!=='CURRENT'||r[7]!==stamp||r[12]!==stamp||r[11]!=='COMPLETE_RUB'||qty(r[3])!==qty(r[9])||qty(r[5])!==qty(r[10])||qty(r[4])!==sk.length)fail('STORE_WITNESS');
 const totals=[0,0,0];
 for(const x of sk){
   if(typeof x[1]!=='string'||!/^\d+$/.test(x[1])||skuKeys.has(x[1]))fail('DUP_SKU');
   skuKeys.add(x[1]);
   if(x[8]!=='CURRENT'&&x[8]!=='CURRENT · OFFER_VARIANTS')fail('SKU_STATUS');
   if(x[10]!==stamp||x[15]!==stamp||x[14]!=='COMPLETE_RUB'||qty(x[6])!==qty(x[12])||qty(x[7])!==qty(x[13]))fail('SKU_WITNESS');
   totals[0]+=qty(x[6]);totals[1]+=cents(x[11]);totals[2]+=qty(x[7]);
   keyed.set('SKU|'+x[1],[cents(x[11])/100,qty(x[6]),qty(x[4]),qty(x[5])]);
 }
 if(!same(totals,[qty(r[3]),cents(r[8]),qty(r[5])]))fail('SKU_STORE_RECONCILE');
 // Store unique orders and postings MUST come from store scope, not sum SKU.
 keyed.set('МАГАЗИН|',[cents(r[8])/100,qty(r[3]),qty(r[1]),qty(r[2])]);
 const found=new Set(),blocks=[];
 targetRows.forEach((v,i)=>{
   if(v[0]!==day)return;
   if(v.length!==29||targetFormulas[i].length!==29)fail('TARGET_SCHEMA');
   if(!['SKU','МАГАЗИН'].includes(v[1]))fail('TARGET_LEVEL');
   const k=v[1]+'|'+String(v[2]||'');
   if(found.has(k))fail('TARGET_DUPLICATE');
   found.add(k);
   const values=keyed.get(k);
   if(!values){if(metricColumns.some(c=>v[c]!==''&&v[c]!=null&&v[c]!==0))fail('TARGET_ABSENCE');return;}
   metricColumns.forEach((c,j)=>{
     if(targetFormulas[i][c])fail('TARGET_FORMULA');
     if(!eq(v[c],values[j]))blocks.push({row:i+4,col:c+1,before:v[c],after:values[j]});
   });
 });
 if([...keyed.keys()].some(k=>!found.has(k)))fail('TARGET_MISSING');
 return {cabinet,day,stamp,sourceWitness,sourceRows:sk.length+1,blocks,store: keyed.get('МАГАЗИН|'),protectedHistory:true};
}
// Recheck immediately before the single atomic native batch; callers must retain
// existing cabinet lease. This is optimistic evidence, not a new lock.
function verifyUnchangedPlan(oldPlan,latestInput){
 const next=planCurrentDom(latestInput);
 if(next.sourceWitness!==oldPlan.sourceWitness||!same(next.blocks,oldPlan.blocks))fail('PREWRITE_CHANGED');
 return true;
}
function verifyReadback(oldInput,oldPlan,newInput){
 if(newInput.verifiedWitness!==oldInput.verifiedWitness||!same(newInput.skuRows,oldInput.skuRows)||!same(newInput.storeRows,oldInput.storeRows))fail('READBACK_SOURCE_CHANGED');
 const expected=oldInput.targetRows.map(r=>r.slice());
 oldPlan.blocks.forEach(b=>{if(expected[b.row-4][b.col-1]!==b.before)fail('READBACK_PLAN');expected[b.row-4][b.col-1]=b.after});
 if(!same(expected,newInput.targetRows)||!same(oldInput.targetFormulas,newInput.targetFormulas))fail('READBACK_PROTECTED_CHANGED');
 if(planCurrentDom(newInput).blocks.length)fail('READBACK_PENDING');
 return true;
}
if(typeof module!=='undefined')module.exports={planCurrentDom,verifyUnchangedPlan,verifyReadback,skuHeader,shopHeader};
