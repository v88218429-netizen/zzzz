'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const code = source.slice(source.indexOf('var SMC_OZON_LIGHT_V1'),source.indexOf('// BEGIN OZON_LIGHT_PERFORMANCE_V1'));
const context = {Utilities:{formatDate:()=> '2026-12-24'},sellmonitorGithubSha256Hex_:s=>crypto.createHash('sha256').update(s).digest('hex'),
  SpreadsheetApp:{flush(){},openById(){return ss;}},sellmonitorGithubWithOzonSummaryLock_:(_c,_a,fn)=>fn()};
vm.createContext(context);vm.runInContext(code,context);
const now='2026-12-24T11:00:00Z',from='2026-12-23',to='2026-12-24';
const base=['cabinet','day','posting','order','offer','sku','title','qty'];
const v3=[...base,'currency','order_amount_minor','priced_qty'];
const sku=(day,post,order,sku,minor,qty=1,priced=qty)=>({cabinet:'1',day,posting:post,order,offer:'offer-'+sku,sku,title:'Товар '+sku,qty,currency:minor===null?'':'RUB',order_amount_minor:minor,priced_qty:priced});
function payload(records,version=3,ts=now){
  let fields=version===3?v3:base, rows=records.map(r=>fields.map(k=>r[k]===null||r[k]===undefined?'':String(r[k]))).sort((a,b)=>{for(let i=0;i<6;i++)if(a[i]!==b[i])return a[i]<b[i]?-1:1;return 0;});
  let digest=crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  let o={target_cabinet:'1',complete:true,completed_accounts:['1'],coverage_from:from,coverage_to:to,exported_at:ts,source:'ozon_seller_api',source_key:'ozon-orders-v'+version+'|cabinet=1|period='+from+'..'+to+'|sha256='+digest,source_data_sha256:digest,records};
  if(version===3)o.order_schema_version=3;return o;
}
const p=payload([sku(from,'a','1','10',10123),sku(from,'b','1','20',20776),sku(from,'c','2','10',100),sku(to,'d','3','10',null,2,0),sku(to,'e','4','20',500)]);
const parsed=context.ozLightParse_(p,'orders'); assert.equal(parsed.orderVersion,3);
const store=parsed.tables[1][2],rows=parsed.tables[0][2],r23=store.find(r=>r[0]===from),r24=store.find(r=>r[0]===to);
assert.equal(r23[1],2);assert.equal(r23[2],3);assert.equal(r23[3],3);assert.equal(r23[8],309.99);assert.equal(r23[11],'COMPLETE_RUB');
assert.equal(r24[3],3);assert.equal(r24[8],'');assert.equal(r24[9],1);assert.equal(r24[11],'PARTIAL_RUB');
assert.equal(rows.find(r=>r[0]===from&&r[1]==='10')[11],102.23);
assert.equal(rows.find(r=>r[0]===to&&r[1]==='20')[11],5);
let forged=structuredClone(p);forged.records[0].order_amount_minor++;assert.throws(()=>context.ozLightParse_(forged,'orders'),/DIGEST/);
forged=structuredClone(p);forged.records[0].currency='USD';assert.throws(()=>context.ozLightParse_(payload(forged.records),'orders'),/PRICE_VALUE/);
forged=structuredClone(p);forged.records[0].priced_qty=0;assert.throws(()=>context.ozLightParse_(payload(forged.records),'orders'),/PRICE_PARTIAL/);
assert.throws(()=>context.ozLightParse_(payload([...p.records,p.records[0]]),'orders'),/DUPLICATE/);
const legacy=context.ozLightParse_(payload(p.records,2),'orders');assert.equal(legacy.orderVersion,2);assert.equal(legacy.tables[1][2][0][8],'');
const hdr=['Период','Уровень','SKU','Артикул продавца','Категория','Товар','Покрытие','Сумма заказов, ₽','Заказано, шт.','Заказы уник.','Выручка, ₽','Выкупы, шт.','Возвраты, шт.','Себестоимость, ₽','Комиссия, ₽','Логистика, ₽','Налог, ₽','Расходы SKU, ₽','Прибыль SKU до общих, ₽','Реклама магазина, ₽ (~)','Прочие неразнесённые, ₽ (~)','Прибыль магазина, ₽ (~)','Маржа магазина','К выплате SKU, ₽','На складе (снимок)','В доставке (снимок)','Статус','Начисления Ozon ₽ (не прибыль)','Отправления, шт.'];
class Sheet{
  constructor(name,data){this.name=name;this.data=data;this.cols=Math.max(29,...data.map(r=>r.length));this.rows=100;}
  getName(){return this.name;}
  getLastRow(){return this.data.length;}
  getMaxRows(){return this.rows;}
  getMaxColumns(){return this.cols;}
  insertRowsAfter(_,n){this.rows+=n;}
  insertColumnsAfter(_,n){this.cols+=n;}
  getRange(r,c,h,w){const o=this;return{getValues(){return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>o.data[r+i-1]?.[c+j-1]??''));},getFormulas(){return Array.from({length:h},()=>Array(w).fill(''));},setValues(v){v.forEach((row,i)=>{while(o.data.length<r+i)o.data.push([]);row.forEach((x,j)=>o.data[r+i-1][c+j-1]=x);});return this;},setNumberFormat(){return this;}};}
}
function row(date,level,s,amount,qty,finance){let r=Array(29).fill('');r[0]=date;r[1]=level;r[2]=s;r[3]=s?'offer-'+s:'';r[5]='Товар';r[7]=amount;r[8]=qty;r[9]=qty;r[10]=finance;r[21]=finance;r[26]='исходный';return r;}
let old21=row('2026-12-21','МАГАЗИН','',100,1,77),old22=row('2026-12-22','МАГАЗИН','',200,1,88),old24=row(to,'МАГАЗИН','',999,3,111);
let tabs=new Map([['Дни',new Sheet('Дни',[[],[],hdr,old21.slice(),old22.slice(),old24.slice()])],['Недели',new Sheet('Недели',[[],[],hdr])],['Месяцы',new Sheet('Месяцы',[[],[],hdr])]]);
const ss={getId:()=>parsed.cfg.id,getSheetByName:n=>tabs.get(n),insertSheet(n){let sh=new Sheet(n,[]);tabs.set(n,sh);return sh;}};
context.ss=ss;
const verify=context.ozLightProject_(ss,parsed);assert.equal(verify.verified,true);
const dd=tabs.get('Дни').data;
assert.deepEqual(dd[3],old21);assert.deepEqual(dd[4],old22);
let cur=dd.find(r=>r[0]===to&&r[1]==='МАГАЗИН');assert.equal(cur[7],999);assert.equal(cur[21],111);assert.match(cur[26],/ORDER_RUB\] PARTIAL/);
let closed=dd.find(r=>r[0]===from&&r[1]==='МАГАЗИН');assert.equal(closed[7],309.99);assert.equal(closed[21],'');assert.match(closed[26],/ORDER_RUB\] COMPLETE/);
let week=tabs.get('Недели').data.find(r=>r[1]==='МАГАЗИН');assert.equal(week[7],609.99);assert.match(week[26],/3\/3 наблюдаемых дат/);
let month=tabs.get('Месяцы').data.find(r=>r[1]==='МАГАЗИН');assert.equal(month[7],609.99);
context.ozLightProject_(ss,parsed);assert.equal(dd.filter(r=>r[0]===from&&r[1]==='МАГАЗИН').length,1);
// Old API technical header migrates by appending only; old rows retain values.
for(const t of parsed.tables){let tsCol=t[5];let original=t[1].slice(0,tsCol+1);let sh=new Sheet(t[0],[Array.from(original)]);tabs.set(t[0],sh);}
context.ozLightPublish_({...p,mode:'COMPACT_LIVE'},'orders','publish_ozon_api_orders');
for(const t of parsed.tables){let sh=tabs.get(t[0]);assert.deepEqual(sh.data[0].slice(0,t[1].length),Array.from(t[1]));}
let v2=payload(p.records,2,'2026-12-24T11:01:00Z');context.ozLightPublish_({...v2,mode:'COMPACT_LIVE'},'orders','publish_ozon_api_orders');
let legacyClosed=tabs.get('API_Заказы_магазин').data.find(r=>r[0]===from);assert.equal(legacyClosed[8],309.99);assert.equal(legacyClosed[11],'LEGACY_V2_STALE');assert.equal(dd.find(r=>r[0]===from&&r[1]==='МАГАЗИН')[7],309.99);
console.log('PASS Ozon v3 exact SHA, money coverage, protected finance, period rollup, migration, v2 replay');
