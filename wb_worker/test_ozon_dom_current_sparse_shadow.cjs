'use strict';
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict'),test=require('node:test');
const src=fs.readFileSync(__dirname+'/../sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs','utf8');
const sparse=fs.readFileSync(__dirname+'/ozon_dom_current_sparse_shadow.gs','utf8');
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
 const tabs=new Map(),calls={get:0,reads:0,updates:0,readbacks:0,ranges:[]},rawOverride=new Map(),fault={mode:''};let nextId=101;
 function add(name,data,id=nextId++,rows=1000,cols=29,hidden=false){tabs.set(name,{id,name,rows,cols,hidden,data:data.map(r=>Array.from(r))});}
 function coords(range){let m=range.match(/^'([^']+)'!A(\d+):([A-Z]+)(\d+)$/);assert(m);return {t:tabs.get(m[1]),a:Number(m[2]),b:Number(m[4]),w:Array.from(m[3]).reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)};}
 function byId(id){return Array.from(tabs.values()).find(t=>t.id===id);}
 const Native={
  get(id){calls.get++;if(fault.mode==='external'&&calls.get===2){tabs.get('Дни').data[6][8]=1234;fault.mode='';}return {spreadsheetId:id,sheets:Array.from(tabs.values()).map(t=>({properties:{sheetId:t.id,title:t.name,hidden:t.hidden,gridProperties:{rowCount:t.rows,columnCount:t.cols}}}))};},
  Values:{
   batchGet(id,o){calls.reads++;calls.ranges.push(...o.ranges);return {valueRanges:o.ranges.map(q=>{let {t,a,b,w}=coords(q);assert(t);let rows=[];for(let i=a-1;i<Math.min(b,t.data.length);i++){let row=Array.from({length:w},(_,j)=>o.valueRenderOption==='FORMULA'&&rawOverride.has(t.name+'|'+i+'|'+j)?rawOverride.get(t.name+'|'+i+'|'+j):(t.data[i]?.[j]??''));while(row.length&&row.at(-1)==='')row.pop();rows.push(row);}while(rows.length&&!rows.at(-1).length)rows.pop();return {values:rows};})};},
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
    if(fault.mode==='corrupt'){fault.mode='';tabs.get('Дни').data[6][8]=1234;}
    return {replies:[]};
  }
 };
 const context=vm.createContext({Date:FixedDate,Utilities:{formatDate:()=>to,newBlob:s=>({getBytes:()=>Buffer.from(s)})},sellmonitorGithubSha256Hex_:sha,
  Sheets:{Spreadsheets:Native},sellmonitorGithubWithOzonSummaryLock_:(_c,_a,fn)=>fn()});
 const shadow=src.split('// BEGIN OZON_DOM_CURRENT_ATOMIC_PILOT_V1')[1].split('// END OZON_DOM_CURRENT_ATOMIC_PILOT_V1')[0];
 vm.runInContext(core+fast+shadow+'\n'+sparse,context);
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
 return {context,tabs,calls,rawOverride,fault,current,pilot,snapshot,old21,old22};
}
function planBody(b){return {...b,action:'ozon_dom_current_atomic_orders',mode:'PLAN_ONLY'}}
function pilotBody(b,q){return {...planBody(b),mode:'ATOMIC_PILOT',pilot_cabinet:'1',expected_source_key:q.source_key}}
function scopeRows(x,n,d){return x.tabs.get(n).data.filter(r=>r[0]===d).map(r=>r.slice());}
function invoke(x,b,marks=[]){return x.context.ozDomCurrentAtomicSparseShadow_(b,m=>marks.push(JSON.parse(JSON.stringify(m))))}
test('sparse exact mixed source, new SKU and store unique; closed finance untouched',()=>{
 let x=setup(2),r=x.current.records.map(v=>({...v})),newSku=sku(to,1003,2,400);
 newSku.order=r.find(v=>v.day===to).order;newSku.posting=r.find(v=>v.day===to).posting;r.push(newSku);
 const b=planBody(payload(r)),p=x.context.ozLightParse_(b,'orders'),s=x.tabs.get('API_Заказы_SKU');s.data=[p.tables[0][1],...p.tables[0][2]].map(r=>Array.from(r));
 const prior=Object.fromEntries(['Дни','API_Заказы_SKU','API_Заказы_магазин'].map(n=>[n,scopeRows(x,n,from)])),week=JSON.stringify(x.tabs.get('Недели').data),month=JSON.stringify(x.tabs.get('Месяцы').data);
 const marks=[],q=invoke(x,b,marks);assert.equal(x.calls.updates,0);assert(q.sparse_read_cells<15000);assert(!x.calls.ranges.some(z=>/Недели|Месяцы/.test(z)));assert.equal(q.current_day_readback,false);
 const y=invoke(x,pilotBody(b,q),marks);assert.equal(y.current_day_readback,true);assert.equal(y.historical_readback,false);assert.equal(y.finance_readback,false);assert.equal(x.calls.updates,1);
 for(const n of Object.keys(prior))assert.deepEqual(scopeRows(x,n,from),prior[n]);
 assert.equal(JSON.stringify(x.tabs.get('Недели').data),week);assert.equal(JSON.stringify(x.tabs.get('Месяцы').data),month);
 const logical=scopeRows(x,'Дни',to),newRow=logical.find(r=>r[2]==='1003'),store=logical.find(r=>r[1]==='МАГАЗИН');assert(newRow);assert.equal(newRow[8],2);assert.equal(newRow[7],4);assert(newRow.slice(10,26).every(v=>v===''||v==null));assert.equal(store[7],9);assert.equal(store[8],6);assert.equal(store[9],2);assert.equal(store[28],2);assert.equal(store[10],444);
 assert(marks.some(m=>m.stage==='ATOMIC_BATCH'&&m.state==='OK'));assert(marks.some(m=>m.stage==='NATIVE_READBACK'&&m.state==='OK'));assert(marks.every(m=>Object.keys(m).every(k=>['stage','state','elapsed_ms','error'].includes(k))));
 const same=invoke(x,pilotBody(b,q));assert.equal(same.native_write,false);assert.equal(x.calls.updates,1);
});
test('same canonical witness from old full plan permits sparse no-op exact receipt',()=>{
 const x=setup(3),b=planBody(x.current),q=x.context.ozDomCurrentAtomicOrders_(b);assert.equal(x.context.ozDomCurrentAtomicOrders_(pilotBody(b,q)).current_day_readback,true);
 const sparse=invoke(x,b);assert.equal(sparse.source_key,q.source_key);const y=invoke(x,pilotBody(b,sparse));assert.equal(y.native_write,false);assert.equal(y.current_day_readback,true);assert.equal(x.calls.updates,1);
});
test('transport after native batch stage marked unknown, exact same witness no second write',()=>{
 const x=setup(2),b=planBody(x.current),q=invoke(x,b),marks=[];x.fault.mode='after';assert.throws(()=>invoke(x,pilotBody(b,q),marks),/timeout-after/);assert.equal(x.calls.updates,1);assert(marks.some(m=>m.stage==='ATOMIC_BATCH'&&m.state==='ERROR'));assert(!marks.some(m=>m.stage==='NATIVE_READBACK'&&m.state==='OK'));assert(!JSON.stringify(marks).includes('timeout-after'));const before=x.snapshot();let v=invoke(x,pilotBody(b,q));assert.equal(v.native_write,false);assert.equal(x.snapshot(),before);assert.equal(x.calls.updates,1);
});
test('current target formula and missing positive source refused before write',()=>{
 let x=setup(2),b=planBody(x.current);x.rawOverride.set('Дни|6|8','=2+0');assert.throws(()=>invoke(x,b),/OZP_PROTECTED/);assert.equal(x.calls.updates,0);
 x=setup(2);let rs=x.current.records.filter(r=>!(r.day===to&&r.sku==='1001'));assert.throws(()=>invoke(x,planBody(payload(rs))),/OZP_ABSENT_RECONCILE/);assert.equal(x.calls.updates,0);
});
test('prewrite catches external edit, no historical overwrite',()=>{
 let x=setup(2),q=invoke(x,planBody(x.current));x.calls.get=0;x.fault.mode='external';assert.throws(()=>invoke(x,pilotBody(x.current,q)),/OZA_PREWRITE_CHANGED_VALUE/);assert.equal(x.calls.updates,0)
});
test('full payload digest, cabinet and partial price guards no write',()=>{
 let x=setup(2),b=planBody(x.current);assert.throws(()=>invoke(x,{...b,target_cabinet:'2'}),/OZDOM_ATOMIC_SCOPE/);let r=b.records.map(v=>({...v}));r.find(v=>v.day===from).qty++;assert.throws(()=>invoke(x,{...b,records:r}),/OZON_LIGHT_DIGEST|OZON_LIGHT_PRICE/);r=b.records.map(v=>({...v}));let p=r.find(v=>v.day===to);p.currency='';p.order_amount_minor=null;p.priced_qty=0;assert.throws(()=>invoke(x,planBody(payload(r))),/OZDOM_ATOMIC_PRICE_PARTIAL/);assert.equal(x.calls.updates,0)
});
test('sparse bounded 146 SKU case materially lowers native read area while retaining exact witness',()=>{
 const x=setup(146),b=planBody(x.current),q=invoke(x,b),p=x.context.ozDomCurrentAtomicPayload_(b),full=x.context.ozaLoad_(p);
 const oldCells=[...full.tables.values()].reduce((s,t)=>s+t.meta.gridProperties.rowCount*t.width,0);
 assert(q.sparse_read_cells<oldCells*0.25);assert.equal(x.calls.updates,0);
 const old=x.context.ozaOrdersPreflight_(p,full),fresh=x.context.ozaOrdersPreflight_(p,x.context.ozaLoadCurrentSparse_(p));assert.equal(old.digest,fresh.digest);
 console.log('SYNTHETIC_146_SKU_READ_CELLS: full='+oldCells+' sparse='+q.sparse_read_cells);
});test('append cannot overwrite unindexed protected cells below logical identities',()=>{
 let x=setup(2),r=x.current.records.map(v=>({...v}));r.push(sku(to,1003,1,100));let b=planBody(payload(r));
 let trailing=Array(29).fill('');trailing[10]=777;x.tabs.get('Дни').data.push(trailing);
 let q=invoke(x,b);assert.throws(()=>invoke(x,pilotBody(b,q)),/OZA_PREWRITE_CHANGED_VALUE/);assert.equal(x.calls.updates,0);assert.equal(x.tabs.get('Дни').data.at(-1)[10],777);
});test('coalesced readback keeps every changed and critical witness, fewer ranges',()=>{
 let x=setup(146),b=planBody(x.current),q=invoke(x,b),y=invoke(x,pilotBody(b,q));
 assert.equal(y.current_day_readback,true);assert(y.readback_ranges<y.original_witness_blocks);assert(y.readback_cells<=250000);assert.equal(x.calls.updates,1);
 console.log('SYNTHETIC_146_SKU_POSTREAD_RANGES: original='+y.original_witness_blocks+' coalesced='+y.readback_ranges);
});test('coalesced readback detects changed cell corruption',()=>{let x=setup(2),b=planBody(x.current),q=invoke(x,b),marks=[];x.fault.mode='corrupt';assert.throws(()=>invoke(x,pilotBody(b,q),marks),/OZA_SPARSE_READBACK_VALUE/);assert.equal(x.calls.updates,1);assert(marks.some(m=>m.stage==='NATIVE_READBACK'&&m.state==='ERROR'));assert(!marks.some(m=>m.stage==='NATIVE_READBACK'&&m.state==='OK'));});