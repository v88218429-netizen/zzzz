'use strict';
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict'),test=require('node:test');
const src=fs.readFileSync(__dirname+'/SELLMONITOR_GITHUB_WORKER.gs','utf8');
const core=src.slice(src.indexOf('var SMC_OZON_LIGHT_V1'),src.indexOf('// BEGIN OZON_LIGHT_PERFORMANCE_V1'));
const fast=src.split('// BEGIN OZON_LIGHT_ORDERS_ATOMIC_PLAN_V1')[1].split('// END OZON_LIGHT_ORDERS_ATOMIC_PLAN_V1')[0];
const from='2026-12-23',to='2026-12-24',now='2026-12-24T11:00:00Z';
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const fields=['cabinet','day','posting','order','offer','sku','title','qty','currency','order_amount_minor','priced_qty'];
const sku=(d,i,qty,minor)=>({cabinet:'1',day:d,posting:d+'-p'+i,order:d+'-o'+i,offer:'offer-'+i,sku:String(i),title:'Item '+i,qty,currency:minor==null?'':'RUB',order_amount_minor:minor,priced_qty:minor==null?0:qty});
function payload(records,stamp=now){let rows=records.map(r=>fields.map(k=>r[k]==null?'':String(r[k]))).sort((a,b)=>{for(let i=0;i<6;i++)if(a[i]!==b[i])return a[i]<b[i]?-1:1;return 0;});let digest=sha(JSON.stringify(rows));return {action:'ozon_light_orders_atomic_plan',mode:'PLAN_ONLY',target_cabinet:'1',complete:true,completed_accounts:['1'],coverage_from:from,coverage_to:to,exported_at:stamp,source:'ozon_seller_api',source_key:'ozon-orders-v3|cabinet=1|period='+from+'..'+to+'|sha256='+digest,source_data_sha256:digest,records,order_schema_version:3};}
const header=['Период','Уровень','SKU','Артикул продавца','Категория','Товар','Покрытие','Сумма заказов, ₽','Заказано, шт.','Заказы уник.','Выручка, ₽','Выкупы, шт.','Возвраты, шт.','Себестоимость, ₽','Комиссия, ₽','Логистика, ₽','Налог, ₽','Расходы SKU, ₽','Прибыль SKU до общих, ₽','Реклама магазина, ₽ (~)','Прочие неразнесённые, ₽ (~)','Прибыль магазина, ₽ (~)','Маржа магазина','К выплате SKU, ₽','На складе (снимок)','В доставке (снимок)','Статус','Начисления Ozon ₽ (не прибыль)','Отправления, шт.'];
function row(date,level,s,amount,qty,finance){let r=Array(29).fill('');r[0]=date;r[1]=level;r[2]=s;r[3]=s?'offer-'+s:'';r[5]='Item';r[7]=amount;r[8]=qty;r[9]=qty;r[10]=finance;r[21]=finance;r[26]='prior';return r;}
function setup(count=2){
 class FixedDate extends Date {constructor(...a){super(...(a.length?a:[now]));}static now(){return new Date(now).getTime();}}
 const props=new Map();const tabs=new Map(),calls={get:0,reads:0,updates:0,readbacks:0},rawOverride=new Map(),fault={mode:''};let nextId=101;
 function add(name,data,id=nextId++,rows=1000,cols=29,hidden=false){tabs.set(name,{id,name,rows,cols,hidden,data:data.map(r=>Array.from(r))});}
 function coords(range){let m=range.match(/^'([^']+)'!A1:[A-Z]+(\d+)$/);assert(m);return tabs.get(m[1]);}
 function byId(id){return Array.from(tabs.values()).find(t=>t.id===id);}
 const Native={
  get(id){calls.get++;if(fault.mode==='external'&&calls.get===2){tabs.get('Дни').data[6][8]=1234;fault.mode='';}return {spreadsheetId:id,sheets:Array.from(tabs.values()).map(t=>({properties:{sheetId:t.id,title:t.name,hidden:t.hidden,gridProperties:{rowCount:t.rows,columnCount:t.cols}}}))};},
  Values:{
   batchGet(id,o){calls.reads++;return {valueRanges:o.ranges.map(q=>{let t=coords(q);assert(t);let rows=t.data.map((r,i)=>r.map((v,j)=>o.valueRenderOption==='FORMULA'&&rawOverride.has(t.name+'|'+i+'|'+j)?rawOverride.get(t.name+'|'+i+'|'+j):v));return {values:rows};})};},
   batchGetByDataFilter(o,id){calls.readbacks++;return {valueRanges:o.dataFilters.slice().reverse().map(f=>{let q=f.gridRange,t=byId(q.sheetId);return {dataFilters:[{gridRange:q}],valueRange:{values:Array.from({length:q.endRowIndex-q.startRowIndex},(_,i)=>Array.from({length:q.endColumnIndex-q.startColumnIndex},(_,j)=>o.valueRenderOption==='FORMULA'&&rawOverride.has(t.name+'|'+(q.startRowIndex+i)+'|'+(q.startColumnIndex+j))?rawOverride.get(t.name+'|'+(q.startRowIndex+i)+'|'+(q.startColumnIndex+j)):(t.data[q.startRowIndex+i]?.[q.startColumnIndex+j]??'')))}};})};}
  },
  batchUpdate(body,id){calls.updates++;if(fault.mode==='before'){fault.mode='';throw Error('timeout-before');}
    for(const req of body.requests){
      if(req.addSheet){let p=req.addSheet.properties;add(p.title,[],p.sheetId,p.gridProperties.rowCount,p.gridProperties.columnCount,p.hidden);continue;}
      if(req.appendDimension){let p=req.appendDimension,t=byId(p.sheetId);assert.equal(p.dimension,'ROWS');t.rows+=p.length;continue;}
      let u=req.updateCells;assert(u);assert.equal(u.fields,'userEnteredValue');let t=byId(u.start.sheetId);assert(t);
      u.rows.forEach((r,i)=>{let at=u.start.rowIndex+i;while(t.data.length<=at)t.data.push([]);r.values.forEach((v,j)=>{let c=u.start.columnIndex+j,e=v.userEnteredValue;t.data[at][c]=e===undefined?'':('numberValue'in e?e.numberValue:'boolValue'in e?e.boolValue:e.stringValue);rawOverride.delete(t.name+'|'+at+'|'+c);});});
    }
    if(fault.mode==='after'){fault.mode='';throw Error('timeout-after-commit');}
    return {replies:[]};
  }
 };
 const context=vm.createContext({Date:FixedDate,Utilities:{formatDate:()=>to,newBlob:s=>({getBytes:()=>Buffer.from(s)})},sellmonitorGithubSha256Hex_:sha,
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v)})},Sheets:{Spreadsheets:Native},sellmonitorGithubWithOzonSummaryLock_:(_c,_a,fn)=>fn()});
 vm.runInContext(core+fast,context);
 let oldRec=[],newRec=[];
 for(let i=1;i<=count;i++){let id=1000+i;oldRec.push(sku(from,id,1,100),sku(to,id,1,100));newRec.push(sku(from,id,2,200),sku(to,id,2,250));}
 let old=payload(oldRec,'2026-12-24T10:00:00Z'),p=context.ozLightParse_(old,'orders');
 for(let t of p.tables)add(t[0],[t[1],...t[2]],nextId++,1000,t[1].length);
 let old21=row('2026-12-21','МАГАЗИН','',1000,10,777),old22=row('2026-12-22','МАГАЗИН','',2000,20,888);
 const ds=[[],[],header,old21,old22,row(from,'МАГАЗИН','',count,count,333),row(to,'МАГАЗИН','',count,count,444)];
 for(let i=1;i<=count;i++){let id=String(1000+i);ds.push(row(from,'SKU',id,1,1,111),row(to,'SKU',id,1,1,222));}
 add('Дни',ds);add('Недели',[[],[],header]);add('Месяцы',[[],[],header]);
 let current=payload(newRec);let pilot=b=>({...b,mode:'ATOMIC_PILOT',pilot_cabinet:'1'});
 const snapshot=()=>JSON.stringify(Array.from(tabs.values()).map(t=>[t.name,t.data]));
 return {context,tabs,calls,rawOverride,fault,current,pilot,snapshot,old21,old22,props};
}
test('dry planner has no write, bounded changed blocks, exact own scope',()=>{
 const x=setup(23),before=x.snapshot(),v=x.context.ozLightOrdersAtomicDry_(x.current);
 assert.equal(v.ok,true);assert.equal(v.native_write,false);assert.equal(v.mode,'PLAN_ONLY');assert.equal(x.calls.updates,0);assert.equal(x.snapshot(),before);assert(v.requests<=900&&v.changed_cells<=20000&&v.estimated_payload_bytes<1200000);
 console.log('SYNTHETIC_23_SKU_ATOMIC_PLAN='+JSON.stringify({requests:v.requests,changed_blocks:v.changed_blocks,changed_cells:v.changed_cells,estimated_bytes:v.estimated_payload_bytes}));
});
test('atomic pilot exact commit + same payload no write; prior finance/protected formulas stay intact',()=>{
 const x=setup(3),day=x.tabs.get('Дни'),before=day.data.slice(3,5).map(r=>r.slice());x.rawOverride.set('Дни|6|10','=1+1');
 const res=x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current));assert.equal(res.verified,true);assert.equal(x.calls.updates,1);assert.equal(day.data[6][10],444);assert.equal(x.rawOverride.get('Дни|6|10'),'=1+1');assert.deepEqual(day.data.slice(3,5),before);
 assert.equal(day.data[6][8],6);assert.equal(day.data[6][7],7.5);assert.equal(x.tabs.get('API_Контроль_заказов_атомарно').data.length,2);
 const same=x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current));assert.equal(same.no_write,true);assert.equal(x.calls.updates,1);
});
test('ambiguous after atomic commit verified on exact retry, no second write or duplicates',()=>{
 const x=setup(2);x.fault.mode='after';assert.throws(()=>x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current)),/timeout-after/);assert.equal(x.calls.updates,1);
 const first=x.snapshot();let v=x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current));assert.equal(v.no_write,true);assert.equal(x.snapshot(),first);assert.equal(x.calls.updates,1);
});
test('timeout before commit leaves old source untouched, retry writes once',()=>{
 const x=setup(2),old=x.snapshot();x.fault.mode='before';assert.throws(()=>x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current)),/timeout-before/);assert.equal(x.snapshot(),old);
 assert.equal(x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current)).verified,true);
});
test('partial v3 money preserves prior stronger legacy amount and finance',()=>{
 const x=setup(2),r=x.current.records.map(v=>({...v}));r.find(v=>v.day===to).currency='';r.find(v=>v.day===to).order_amount_minor=null;r.find(v=>v.day===to).priced_qty=0;
 const partial=payload(r),day=x.tabs.get('Дни');assert.equal(x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(partial)).verified,true);
 assert.equal(day.data[6][7],2);assert.equal(day.data[6][10],444);assert.match(day.data[6][26],/ORDER_RUB\] PARTIAL/);
});
test('protected formula or absent positive prior fails preflight before any tech write',()=>{
 let x=setup(2);x.rawOverride.set('Дни|6|8','=2+0');let old=x.snapshot();assert.equal(x.context.ozLightOrdersAtomicDry_(x.current).ok,false);assert.equal(x.calls.updates,0);assert.equal(x.snapshot(),old);
 x=setup(2);const missing=payload(x.current.records.filter(r=>!(r.day===to&&r.sku==='1001')));assert.equal(x.context.ozLightOrdersAtomicDry_(missing).ok,false);assert.equal(x.calls.updates,0);
});
test('same witness with externally changed projection rejects without overwrite',()=>{
 const x=setup(2);x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current));x.tabs.get('Дни').data[6][8]=1234;
 assert.equal(x.context.ozLightOrdersAtomicDry_(x.current).error,'OZA_WITNESS_NATIVE_CONFLICT');assert.equal(x.calls.updates,1);
});
test('synthetic full 146 SKU per day bounded after sparse coalescing',()=>{
 const x=setup(146);const v=x.context.ozLightOrdersAtomicDry_(x.current);assert.equal(v.ok,true);assert(v.requests<=900&&v.changed_cells<=20000&&v.estimated_payload_bytes<1200000);assert.equal(x.calls.updates,0);
 console.log('SYNTHETIC_146_SKU_ATOMIC_PLAN='+JSON.stringify({requests:v.requests,changed_blocks:v.changed_blocks,changed_cells:v.changed_cells,estimated_bytes:v.estimated_payload_bytes}));
});
test('dormant writer not exposed; only authenticated dry action',()=>{
 const auth=src.indexOf('sellmonitorGithubWebAuth_(body.token || body.key, action)'),plan=src.indexOf("action === 'ozon_light_orders_atomic_plan'");
 assert(auth>=0&&plan>auth);assert(!src.includes("action === 'ozon_light_orders_atomic_pilot'"));
});

test('same stamp different actual source conflict remains fail-closed',()=>{
 const x=setup(2);x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current));let r=x.current.records.map(v=>({...v}));r.find(v=>v.day===to).order_amount_minor+=1;
 assert.equal(x.context.ozLightOrdersAtomicDry_(payload(r)).error,'OZA_WITNESS_DIGEST_CONFLICT');assert.equal(x.calls.updates,1);
});
test('existing source tag whitespace/order canonical, real unrelated flags retained',()=>{
 const a=setup(2),b=setup(2);a.tabs.get('Дни').data[6][26]='prior | [ORDER_RUB] COMPLETE old | [API_AUTO] old | MANUAL_KEEP';
 b.tabs.get('Дни').data[6][26]='prior | [API_AUTO] old | [ORDER_RUB] COMPLETE old | MANUAL_KEEP';
 a.context.ozLightOrdersAtomicPilotCommit_(a.pilot(a.current));b.context.ozLightOrdersAtomicPilotCommit_(b.pilot(b.current));
 let x=a.tabs.get('Дни').data[6][26],y=b.tabs.get('Дни').data[6][26];assert.equal(x,y);assert.match(x,/MANUAL_KEEP/);assert.match(x,/ORDER_RUB\] COMPLETE/);
 assert.equal(a.context.ozLightOrdersAtomicPilotCommit_(a.pilot(a.current)).no_write,true);
});
test('external change after plan is rejected before atomic write',()=>{
 let x=setup(2);x.fault.mode='external';assert.throws(()=>x.context.ozLightOrdersAtomicPilotCommit_(x.pilot(x.current)),/OZA_PREWRITE_CHANGED_VALUE/);assert.equal(x.calls.updates,0);assert.equal(x.tabs.get('Дни').data[6][8],1234);
});

const onceKey='OZA_DOM_ORDERS_ATOMIC_ONCE_20261224',onceAction='ozon_light_orders_atomic_dom_pilot_20261224',onceId='DOM-ORDERS-20261224-ONCE-V1';
function arm(x,patch={}){x.props.set(onceKey,JSON.stringify({id:onceId,cabinet:'1',from,to,enabled:true,state:'ARMED',expected_prior_stamp:'2026-12-24T10:00:00Z',not_before:'2026-12-24T10:58:00Z',expires_at:'2026-12-24T11:10:00Z',...patch}));}
function once(x,mode='COMMIT_ONCE',patch={}){return x.context.ozLightOrdersAtomicDomOnce_({...x.current,action:onceAction,pilot_id:onceId,mode,...patch});}
test('exact once route absent disabled wrong cabinet date expiry or stale grant, no native write',()=>{
 for(const g of [null,{enabled:false},{not_before:'2026-12-24T11:01:00Z'},{expires_at:'2026-12-24T10:59:00Z'},{cabinet:'2'},{from:'2026-12-22'}]){
  const x=setup(2);if(g)arm(x,g);assert.equal(once(x).ok,false);assert.equal(x.calls.updates,0);assert.equal(x.calls.get,0);
 }
 const x=setup(2);arm(x);assert.equal(once(x,'COMMIT_ONCE',{target_cabinet:'2'}).error,'OZA_PILOT_SCOPE');assert.equal(x.calls.updates,0);
});
test('exact owner grant bound consumed before single atomic issue; protected literal/formula and readback proof',()=>{
 const x=setup(2);arm(x);x.rawOverride.set('Дни|6|10','=1+1');let v=once(x);
 assert.equal(v.ok,true);assert.equal(v.native_write,true);assert.equal(v.protected_readback,true);assert.equal(v.exact_witness,true);assert.equal(x.calls.updates,1);
 let g=JSON.parse(x.props.get(onceKey));assert.equal(g.state,'VERIFIED');assert.equal(g.stamp,now);assert.equal(g.source,x.current.source_key);assert.equal(g.baseline.digest.length,64);assert(!JSON.stringify(g).includes('Item '));
 assert.equal(once(x).ok,false);assert.equal(x.calls.updates,1);
 let z=once(x,'VERIFY_ONLY');assert.equal(z.verified,true);assert.equal(z.native_write,false);assert.equal(x.calls.updates,1);
});
test('ambiguous atomic before issue consumes grant forever, verify-only cannot issue or claim',()=>{
 const x=setup(2);arm(x);let before=x.snapshot();x.fault.mode='before';let v=once(x);assert.equal(v.ok,false);assert.equal(v.retry_write,false);
 assert.equal(x.snapshot(),before);assert.equal(JSON.parse(x.props.get(onceKey)).state,'IN_FLIGHT');assert.equal(once(x).ok,false);
 assert.equal(once(x,'VERIFY_ONLY').ok,false);assert.equal(x.calls.updates,1);
});
test('ambiguous after commit exact verify-only succeeds without second source or native write',()=>{
 const x=setup(2);arm(x);x.fault.mode='after';assert.equal(once(x).ok,false);assert.equal(JSON.parse(x.props.get(onceKey)).state,'IN_FLIGHT');
 let updated=x.snapshot();assert.equal(once(x).ok,false);let v=once(x,'VERIFY_ONLY');assert.equal(v.ok,true);assert.equal(v.native_write,false);assert.equal(v.protected_readback,true);assert.equal(x.snapshot(),updated);assert.equal(x.calls.updates,1);
});
test('protected historical or finance edit after ambiguous issue cannot be hidden by verified witness',()=>{
 const x=setup(2);arm(x);x.fault.mode='after';assert.equal(once(x).ok,false);x.tabs.get('Дни').data[3][10]=123;
 assert.equal(once(x,'VERIFY_ONLY').error,'OZA_PILOT_PROTECTED_MISMATCH');assert.equal(x.calls.updates,1);
});
test('ambiguous verify requires exact bound source stamp and key, private grant cannot rearm automatically',()=>{
 const x=setup(2);arm(x);x.fault.mode='after';once(x);
 let r=x.current.records.map(v=>({...v}));r[0].order_amount_minor+=1;
 assert.equal(once(x,'VERIFY_ONLY',{...payload(r),action:onceAction,pilot_id:onceId,mode:'VERIFY_ONLY'}).error,'OZA_PILOT_GRANT');
 assert.equal(once(x,'VERIFY_ONLY',{exported_at:'2026-12-24T11:00:01Z'}).error,'OZA_PILOT_GRANT');assert.equal(x.calls.updates,1);
});

test('grant prior current-day native stamp must exactly match prior verified snapshot',()=>{
 const x=setup(2);arm(x,{expected_prior_stamp:'2026-12-24T10:00:01Z'});assert.equal(once(x).error,'OZA_PILOT_PRIOR_STAMP_CHANGED');assert.equal(x.calls.updates,0);assert.equal(JSON.parse(x.props.get(onceKey)).state,'ARMED');
});
