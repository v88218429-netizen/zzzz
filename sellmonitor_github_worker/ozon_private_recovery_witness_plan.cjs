'use strict';
// Draft pure witness / decision contract only. NOT imported by existing worker,
// no network, no Apps Script or Sheets writes, no real IDs/rows, no logs.
// Production adapter must pass existing authenticated webhook HMAC function;
// persist sealed witness only in own private ScriptProperties under cabinet lease.
const DOMAIN='OZON-PRIVATE-RECOVERY-WITNESS-V1';
const PHASES=['ORDERS_NATIVE_BEGIN','ORDERS_VERIFIED','FINANCE_NATIVE_BEGIN','FINANCE_VERIFIED'];
function require_(ok,code){if(!ok)throw new Error(code);}
function day(d){require_(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d,'DATE');return d;}
function dateWindow(x){require_(x&&['1','2'].includes(x.cabinet),'CABINET');let a=day(x.from),b=day(x.to),n=(Date.parse(b)-Date.parse(a))/86400000+1;require_(Number.isInteger(n)&&n>=1&&n<=4,'WINDOW');require_(typeof x.stamp==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(x.stamp)&&Number.isFinite(Date.parse(x.stamp)),'STAMP');require_(typeof x.runKey==='string'&&/^GH:[1-9][0-9]{0,19}:[1-9][0-9]{0,3}:[12]$/.test(x.runKey)&&x.runKey.endsWith(':'+x.cabinet),'RUN_KEY');return {cabinet:x.cabinet,from:a,to:b,stamp:x.stamp,runKey:x.runKey,days:n};}
function integer(v){require_(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0,'INTEGER');return v;}
function minor(v){require_(typeof v==='number'&&Number.isFinite(v)&&v>=0,'MONEY');let x=Math.round(v*100);require_(Number.isSafeInteger(x)&&Math.abs(x-v*100)<1e-5,'MONEY');return x;}
function id(v){let s=String(v??'');require_(/^[1-9][0-9]{0,20}$/.test(s),'SKU');return s;}
function rowsCanon(scope,store,sku){
 let c=dateWindow(scope),seen=new Set(),out=[],storeByDay=new Map(),skuByDay=new Map();
 function one(d,k,s,o,p,q,m){
  day(d);require_(d>=c.from&&d<=c.to,'ROW_DAY');let key=[d,k,s].join('|');require_(!seen.has(key),'DUPLICATE');seen.add(key);
  let row=[d,k,s,integer(o),integer(p),integer(q),integer(m)];out.push(row);return row;
 }
 store.forEach(r=>{let [d,o,p,q,m,cov,stamp]=r;require_(cov==='COMPLETE_RUB'&&stamp===c.stamp,'INCOMPLETE_OR_STALE');let row=one(d,'STORE','',o,p,q,m);storeByDay.set(d,row);});
 sku.forEach(r=>{let [d,s,o,p,q,m,cov,stamp]=r;require_(cov==='COMPLETE_RUB'&&stamp===c.stamp,'INCOMPLETE_OR_STALE');let row=one(d,'SKU',id(s),o,p,q,m),arr=skuByDay.get(d)||[];arr.push(row);skuByDay.set(d,arr);});
 require_(storeByDay.size===c.days,'STORE_DAY_GAP');
 storeByDay.forEach((s,d)=>{let a=skuByDay.get(d)||[];let q=a.reduce((n,r)=>n+r[5],0),m=a.reduce((n,r)=>n+r[6],0);require_(q===s[5]&&m===s[6]&&Number.isSafeInteger(q)&&Number.isSafeInteger(m),'STORE_SKU_SUM');});
 return out.sort((a,b)=>{let x=a.slice(0,3).join('|'),y=b.slice(0,3).join('|');return x<y?-1:x>y?1:0;});
}
function fromNative(scope,storeRows,skuRows){
 let c=dateWindow(scope),inScope=r=>typeof r[0]==='string'&&r[0]>=c.from&&r[0]<=c.to;
 // Native A:M and A:P, excludes unrelated historical dates only.
 let stores=storeRows.filter(inScope).map(r=>[r[0],r[1],r[2],r[3],minor(r[8]),r[11],r[7]]);
 let skus=skuRows.filter(inScope).map(r=>[r[0],String(r[1]),r[4],r[5],r[6],minor(r[11]),r[14],r[10]]);
 return rowsCanon(c,stores,skus);
}
function witnessSeal(scope,store,sku,phase,mac){
 let c=dateWindow(scope);require_(PHASES.includes(phase)&&typeof mac==='function','PHASE_OR_MAC');
 let canon=rowsCanon(c,store,sku);
 let payload=[DOMAIN,c.runKey,c.cabinet,c.from,c.to,c.stamp,canon];
 let aggregateMac=mac(JSON.stringify(payload));require_(typeof aggregateMac==='string'&&/^[a-f0-9]{64}$/.test(aggregateMac),'MAC');
 let w={version:DOMAIN,runKey:c.runKey,cabinet:c.cabinet,from:c.from,to:c.to,stamp:c.stamp,phase,aggregateMac};
 w.phaseMac=mac(JSON.stringify([DOMAIN,'PHASE',w.runKey,w.cabinet,w.from,w.to,w.stamp,w.aggregateMac,w.phase]));require_(/^[a-f0-9]{64}$/.test(w.phaseMac),'MAC');return w;
}
function equalMac(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==64||b.length!==64)return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
function verifyWitness(w,scope,mac){
 let c=dateWindow(scope);require_(w&&w.version===DOMAIN&&w.runKey===c.runKey&&w.cabinet===c.cabinet&&w.from===c.from&&w.to===c.to&&w.stamp===c.stamp&&PHASES.includes(w.phase),'WITNESS_SCOPE');
 let h=mac(JSON.stringify([DOMAIN,'PHASE',w.runKey,w.cabinet,w.from,w.to,w.stamp,w.aggregateMac,w.phase]));require_(equalMac(h,w.phaseMac),'WITNESS_PHASE_MAC');return c;
}
function verifyTech(w,scope,storeRows,skuRows,mac){
 let c=verifyWitness(w,scope,mac),rows=fromNative(c,storeRows,skuRows),h=mac(JSON.stringify([DOMAIN,c.runKey,c.cabinet,c.from,c.to,c.stamp,rows]));require_(equalMac(h,w.aggregateMac),'TECH_WITNESS_MISMATCH');return rows;
}
function verifyLegacy(scope,expected,legacy){
 let c=dateWindow(scope),keys=new Map(expected.map(r=>[r.slice(0,3).join('|'),r])),seen=new Set();
 legacy.filter(r=>typeof r[0]==='string'&&r[0]>=c.from&&r[0]<=c.to).forEach(r=>{
   let type=r[1]==='МАГАЗИН'?'STORE':r[1]==='SKU'?'SKU':null;require_(type,'LEGACY_KIND');
   let k=[r[0],type,type==='STORE'?'':id(r[2])].join('|');require_(!seen.has(k),'LEGACY_DUPLICATE');seen.add(k);
   let want=keys.get(k),q=r[8],amount=r[7];
   if(!want){require_((q===''||q===0)&&(amount===''||amount===0),'LEGACY_EXTRA_POSITIVE');return;}
   let status=String(r[26]??'');
   require_(integer(r[9])===want[3]&&integer(r[28])===want[4]&&integer(q)===want[5]&&minor(amount)===want[6]&&status.includes(c.stamp)&&status.includes('[API_AUTO]')&&status.includes('[ORDER_RUB] COMPLETE'),'LEGACY_MISMATCH');
   keys.delete(k);
 });
 require_(keys.size===0,'LEGACY_MISSING');return true;
}
function verifyWide(scope,expected,wide){
 // Adapter must prove exact unique date header and SKU roster first, not assume column M.
 let c=dateWindow(scope),keys=new Map(expected.map(r=>[r.slice(0,3).join('|'),r])),seen=new Set();
 require_(wide&&wide.dateAxisVerified===true&&wide.rosterVerified===true&&Array.isArray(wide.rows),'WIDE_AXIS');
 wide.rows.forEach(r=>{let [d,k,s,q,m]=r;day(d);require_(d>=c.from&&d<=c.to&&['SKU','STORE'].includes(k),'WIDE_SCOPE');
   let key=[d,k,k==='STORE'?'':id(s)].join('|');require_(!seen.has(key),'WIDE_DUPLICATE');seen.add(key);
   let want=keys.get(key);if(!want){require_((q===''||q===0)&&(m===''||m===0),'WIDE_EXTRA_POSITIVE');return;}
   require_(integer(q)===want[5]&&minor(m)===want[6],'WIDE_VALUE');keys.delete(key);
 });
 require_(keys.size===0,'WIDE_MISSING_ROSTER_OR_VALUE');return true;
}
function proof(w,scope,native,mac){
 // No per-row details returned. Newer snapshot is never overwritten by stale retry.
 try{verifyWitness(w,scope,mac);}catch(e){return {status:'WITNESS_INVALID',tech:false,legacy:false,wide:false};}
 let rows;try{rows=verifyTech(w,scope,native.store,native.sku,mac);}catch(e){return {status:'TECH_UNVERIFIED',tech:false,legacy:false,wide:false};}
 try{verifyLegacy(scope,rows,native.legacy);}catch(e){return {status:'LEGACY_UNVERIFIED',tech:true,legacy:false,wide:false};}
 try{verifyWide(scope,rows,native.wide);}catch(e){return {status:'WIDE_UNVERIFIED',tech:true,legacy:true,wide:false};}
 return {status:'ORDERS_EXACT',tech:true,legacy:true,wide:true};
}
function recoveryDecision({cabinet,attempt,failure,proof,phase,financeDue,newerNative,writerActive}){
 require_(['1','2'].includes(cabinet)&&Number.isInteger(attempt)&&attempt>=0,'DECISION_SCOPE');
 require_(['SOURCE_FETCH_FAILED','ORDERS_AMBIGUOUS','FINANCE_FAILED'].includes(failure),'DECISION_FAILURE');
 if(writerActive)return 'WAIT_OWN_WRITER';
 if(newerNative)return 'HOLD_NEWER_NATIVE';
 // PR303 existing DOM attempt3+ fence retained; new design only one retry.
 if(attempt>=1)return 'HOLD_BOUNDED_ATTEMPT_EXHAUSTED';
 const exact=proof&&proof.status==='ORDERS_EXACT'&&proof.tech===true&&proof.legacy===true&&proof.wide===true;
 if(failure!=='SOURCE_FETCH_FAILED'&&exact&&PHASES.includes(phase)){
   if(financeDue===true&&phase!=='FINANCE_VERIFIED')return 'FINANCE_ONLY';
   return 'NO_SOURCE_RETRY_EXACT';
 }
 if(failure!=='SOURCE_FETCH_FAILED'&&proof&&proof.tech===true&&proof.legacy===false)return 'PROJECTION_ONLY_NO_VENDOR';
 if(failure!=='SOURCE_FETCH_FAILED'&&proof&&proof.tech===true&&proof.legacy===true&&proof.wide===false)return 'HOLD_VISIBLE_LAYOUT_GAP';
 return 'ONE_BOUNDED_SOURCE_RETRY';
}
module.exports={DOMAIN,rowsCanon,fromNative,witnessSeal,verifyWitness,verifyTech,verifyLegacy,verifyWide,proof,recoveryDecision};
).test(x.runKey),'RUN_KEY');return {cabinet:x.cabinet,from:a,to:b,stamp:x.stamp,runKey:x.runKey,days:n};}
function integer(v){require_(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0,'INTEGER');return v;}
function minor(v){require_(typeof v==='number'&&Number.isFinite(v)&&v>=0,'MONEY');let x=Math.round(v*100);require_(Number.isSafeInteger(x)&&Math.abs(x-v*100)<1e-5,'MONEY');return x;}
function id(v){let s=String(v??'');require_(/^[1-9][0-9]{0,20}$/.test(s),'SKU');return s;}
function rowsCanon(scope,store,sku){
 let c=dateWindow(scope),seen=new Set(),out=[],storeByDay=new Map(),skuByDay=new Map();
 function one(d,k,s,o,p,q,m){
  day(d);require_(d>=c.from&&d<=c.to,'ROW_DAY');let key=[d,k,s].join('|');require_(!seen.has(key),'DUPLICATE');seen.add(key);
  let row=[d,k,s,integer(o),integer(p),integer(q),integer(m)];out.push(row);return row;
 }
 store.forEach(r=>{let [d,o,p,q,m,cov,stamp]=r;require_(cov==='COMPLETE_RUB'&&stamp===c.stamp,'INCOMPLETE_OR_STALE');let row=one(d,'STORE','',o,p,q,m);storeByDay.set(d,row);});
 sku.forEach(r=>{let [d,s,o,p,q,m,cov,stamp]=r;require_(cov==='COMPLETE_RUB'&&stamp===c.stamp,'INCOMPLETE_OR_STALE');let row=one(d,'SKU',id(s),o,p,q,m),arr=skuByDay.get(d)||[];arr.push(row);skuByDay.set(d,arr);});
 require_(storeByDay.size===c.days,'STORE_DAY_GAP');
 storeByDay.forEach((s,d)=>{let a=skuByDay.get(d)||[];let q=a.reduce((n,r)=>n+r[5],0),m=a.reduce((n,r)=>n+r[6],0);require_(q===s[5]&&m===s[6]&&Number.isSafeInteger(q)&&Number.isSafeInteger(m),'STORE_SKU_SUM');});
 return out.sort((a,b)=>{let x=a.slice(0,3).join('|'),y=b.slice(0,3).join('|');return x<y?-1:x>y?1:0;});
}
function fromNative(scope,storeRows,skuRows){
 let c=dateWindow(scope),inScope=r=>typeof r[0]==='string'&&r[0]>=c.from&&r[0]<=c.to;
 // Native A:M and A:P, excludes unrelated historical dates only.
 let stores=storeRows.filter(inScope).map(r=>[r[0],r[1],r[2],r[3],minor(r[8]),r[11],r[7]]);
 let skus=skuRows.filter(inScope).map(r=>[r[0],String(r[1]),r[4],r[5],r[6],minor(r[11]),r[14],r[10]]);
 return rowsCanon(c,stores,skus);
}
function witnessSeal(scope,store,sku,phase,mac){
 let c=dateWindow(scope);require_(PHASES.includes(phase)&&typeof mac==='function','PHASE_OR_MAC');
 let canon=rowsCanon(c,store,sku);
 let payload=[DOMAIN,c.cabinet,c.from,c.to,c.stamp,canon];
 let aggregateMac=mac(JSON.stringify(payload));require_(typeof aggregateMac==='string'&&/^[a-f0-9]{64}$/.test(aggregateMac),'MAC');
 let w={version:DOMAIN,cabinet:c.cabinet,from:c.from,to:c.to,stamp:c.stamp,phase,aggregateMac};
 w.phaseMac=mac(JSON.stringify([DOMAIN,'PHASE',w.runKey,w.cabinet,w.from,w.to,w.stamp,w.aggregateMac,w.phase]));require_(/^[a-f0-9]{64}$/.test(w.phaseMac),'MAC');return w;
}
function equalMac(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==64||b.length!==64)return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
function verifyWitness(w,scope,mac){
 let c=dateWindow(scope);require_(w&&w.version===DOMAIN&&w.cabinet===c.cabinet&&w.from===c.from&&w.to===c.to&&w.stamp===c.stamp&&PHASES.includes(w.phase),'WITNESS_SCOPE');
 let h=mac(JSON.stringify([DOMAIN,'PHASE',w.runKey,w.cabinet,w.from,w.to,w.stamp,w.aggregateMac,w.phase]));require_(equalMac(h,w.phaseMac),'WITNESS_PHASE_MAC');return c;
}
function verifyTech(w,scope,storeRows,skuRows,mac){
 let c=verifyWitness(w,scope,mac),rows=fromNative(c,storeRows,skuRows),h=mac(JSON.stringify([DOMAIN,c.cabinet,c.from,c.to,c.stamp,rows]));require_(equalMac(h,w.aggregateMac),'TECH_WITNESS_MISMATCH');return rows;
}
function verifyLegacy(scope,expected,legacy){
 let c=dateWindow(scope),keys=new Map(expected.map(r=>[r.slice(0,3).join('|'),r])),seen=new Set();
 legacy.filter(r=>typeof r[0]==='string'&&r[0]>=c.from&&r[0]<=c.to).forEach(r=>{
   let type=r[1]==='МАГАЗИН'?'STORE':r[1]==='SKU'?'SKU':null;require_(type,'LEGACY_KIND');
   let k=[r[0],type,type==='STORE'?'':id(r[2])].join('|');require_(!seen.has(k),'LEGACY_DUPLICATE');seen.add(k);
   let want=keys.get(k),q=r[8],amount=r[7];
   if(!want){require_((q===''||q===0)&&(amount===''||amount===0),'LEGACY_EXTRA_POSITIVE');return;}
   let status=String(r[26]??'');
   require_(integer(r[9])===want[3]&&integer(r[28])===want[4]&&integer(q)===want[5]&&minor(amount)===want[6]&&status.includes(c.stamp)&&status.includes('[API_AUTO]')&&status.includes('[ORDER_RUB] COMPLETE'),'LEGACY_MISMATCH');
   keys.delete(k);
 });
 require_(keys.size===0,'LEGACY_MISSING');return true;
}
function verifyWide(scope,expected,wide){
 // Adapter must prove exact unique date header and SKU roster first, not assume column M.
 let c=dateWindow(scope),keys=new Map(expected.map(r=>[r.slice(0,3).join('|'),r])),seen=new Set();
 require_(wide&&wide.dateAxisVerified===true&&wide.rosterVerified===true&&Array.isArray(wide.rows),'WIDE_AXIS');
 wide.rows.forEach(r=>{let [d,k,s,q,m]=r;day(d);require_(d>=c.from&&d<=c.to&&['SKU','STORE'].includes(k),'WIDE_SCOPE');
   let key=[d,k,k==='STORE'?'':id(s)].join('|');require_(!seen.has(key),'WIDE_DUPLICATE');seen.add(key);
   let want=keys.get(key);if(!want){require_((q===''||q===0)&&(m===''||m===0),'WIDE_EXTRA_POSITIVE');return;}
   require_(integer(q)===want[5]&&minor(m)===want[6],'WIDE_VALUE');keys.delete(key);
 });
 require_(keys.size===0,'WIDE_MISSING_ROSTER_OR_VALUE');return true;
}
function proof(w,scope,native,mac){
 // No per-row details returned. Newer snapshot is never overwritten by stale retry.
 try{verifyWitness(w,scope,mac);}catch(e){return {status:'WITNESS_INVALID',tech:false,legacy:false,wide:false};}
 let rows;try{rows=verifyTech(w,scope,native.store,native.sku,mac);}catch(e){return {status:'TECH_UNVERIFIED',tech:false,legacy:false,wide:false};}
 try{verifyLegacy(scope,rows,native.legacy);}catch(e){return {status:'LEGACY_UNVERIFIED',tech:true,legacy:false,wide:false};}
 try{verifyWide(scope,rows,native.wide);}catch(e){return {status:'WIDE_UNVERIFIED',tech:true,legacy:true,wide:false};}
 return {status:'ORDERS_EXACT',tech:true,legacy:true,wide:true};
}
function recoveryDecision({cabinet,attempt,failure,proof,phase,financeDue,newerNative,writerActive}){
 require_(['1','2'].includes(cabinet)&&Number.isInteger(attempt)&&attempt>=0,'DECISION_SCOPE');
 require_(['SOURCE_FETCH_FAILED','ORDERS_AMBIGUOUS','FINANCE_FAILED'].includes(failure),'DECISION_FAILURE');
 if(writerActive)return 'WAIT_OWN_WRITER';
 if(newerNative)return 'HOLD_NEWER_NATIVE';
 // PR303 existing DOM attempt3+ fence retained; new design only one retry.
 if(attempt>=1)return 'HOLD_BOUNDED_ATTEMPT_EXHAUSTED';
 const exact=proof&&proof.status==='ORDERS_EXACT'&&proof.tech===true&&proof.legacy===true&&proof.wide===true;
 if(exact&&PHASES.includes(phase)){
   if(financeDue===true&&phase!=='FINANCE_VERIFIED')return 'FINANCE_ONLY';
   return 'NO_SOURCE_RETRY_EXACT';
 }
 if(proof&&proof.tech===true&&proof.legacy===false)return 'PROJECTION_ONLY_NO_VENDOR';
 if(proof&&proof.tech===true&&proof.legacy===true&&proof.wide===false)return 'HOLD_VISIBLE_LAYOUT_GAP';
 return 'ONE_BOUNDED_SOURCE_RETRY';
}
module.exports={DOMAIN,rowsCanon,fromNative,witnessSeal,verifyWitness,verifyTech,verifyLegacy,verifyWide,proof,recoveryDecision};
