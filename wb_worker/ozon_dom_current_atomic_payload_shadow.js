// Inactive DOM current-only atomic receiver using the exact existing PR305
// native plan and full collector v3 verification. No route registration.
// Full rolling payload is verified before deriving strictly today's scope.
function ozDomCurrentAtomicPayload_(body){
 const action='ozon_dom_current_atomic_orders';
 if(!body||body.action!==action||!['PLAN_ONLY','ATOMIC_PILOT'].includes(body.mode)||body.target_cabinet!=='1'||body.order_schema_version!==3)throw Error('OZDOM_ATOMIC_SCOPE');
 const today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
 const full=ozLightParse_(body,'orders');
 if(full.c!=='1'||full.kind!=='orders'||full.to!==today||full.from>today||full.from<'2026-12-23')throw Error('OZDOM_ATOMIC_WINDOW');
 if(!Number.isFinite(Date.parse(full.ts))||Date.parse(full.ts)>Date.now()+5*60*1000||Date.now()-Date.parse(full.ts)>6*60*60*1000)throw Error('OZDOM_ATOMIC_STAMP');
 const tables=full.tables.map(t=>[t[0],t[1],t[2].filter(r=>r[0]===today),...t.slice(3)]);
 const sku=tables.find(t=>t[0]==='API_Заказы_SKU')?.[2],store=tables.find(t=>t[0]==='API_Заказы_магазин')?.[2];
 if(!sku?.length||store?.length!==1)throw Error('OZDOM_ATOMIC_EMPTY_DAY');
 if(sku.some(r=>r[14]!=='COMPLETE_RUB')||store[0][11]!=='COMPLETE_RUB')throw Error('OZDOM_ATOMIC_PRICE_PARTIAL');
 const r=store[0],units=sku.reduce((s,x)=>s+x[6],0),money=sku.reduce((s,x)=>s+Math.round(x[11]*100),0),lines=sku.reduce((s,x)=>s+x[7],0);
 if(!Number.isSafeInteger(units)||!Number.isSafeInteger(money)||units!==r[3]||money!==Math.round(r[8]*100)||lines!==r[5]||sku.length!==r[4])throw Error('OZDOM_ATOMIC_RECONCILE');
 // Scope witness retains original cryptographic full export identity, and
 // a separate digest of current projected source facts. Never assert historical
 // source or financial readback based on current-date write.
 const currentDigest=sellmonitorGithubSha256Hex_(JSON.stringify(tables.map(t=>[t[0],t[2]])));
 return {...full,from:today,to:today,tables,n:body.records.filter(row=>String(row.day)===today).length,
  source:'ozon-dom-current-v1|parent_sha256='+full.digest+'|day='+today+'|scope_sha256='+currentDigest,
  fullSourceDigest:full.digest,currentDigest};
}
function ozDomCurrentAtomicOrders_(body){
 const p=ozDomCurrentAtomicPayload_(body),action='ozon_dom_current_atomic_orders';
 function prepare(){let loaded=ozaLoad_(p),z=ozaOrdersPreflight_(p,loaded);if(z.closedDays.length||!z.currentDay)throw Error('OZDOM_ATOMIC_NOT_CURRENT');return {loaded,z};}
 function status(z,write,verified){return {ok:true,action,cabinet:'1',day:p.to,source_key:p.source,source_rows:p.n,full_source_sha256:p.fullSourceDigest,current_source_sha256:p.currentDigest,native_write:write,current_day_readback:verified,historical_readback:false,finance_readback:false,requests:z.requests.length,changed_cells:z.cells};}
 if(body.mode==='PLAN_ONLY'){let {z}=prepare();return status(z,false,false)}
 if(body.pilot_cabinet!=='1'||body.expected_source_key!==p.source)throw Error('OZDOM_ATOMIC_PILOT_WITNESS');
 return sellmonitorGithubWithOzonSummaryLock_(p.c,action,function(){
  let {loaded,z}=prepare();
  if(z.witnessMatch){ozaReadback_(z,loaded);return status(z,false,true);}
  ozaPrewrite_(z,loaded);
  Sheets.Spreadsheets.batchUpdate({requests:z.requests},z.id);
  ozaReadback_(z,loaded);
  return status(z,true,true);
 });
}
// Deliberately NOT routed by doPost or called by the existing workflow.
