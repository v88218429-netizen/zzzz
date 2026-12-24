const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
const source=full.split("// WB_CURRENT_OPS_V1_BEGIN")[1].split("// WB_CURRENT_OPS_V1_END")[0];
new vm.Script(full);
const context={Utilities:{formatDate(){throw Error("unexpected date conversion");}}};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf("\n")+1),context);
const now=Date.parse("2026-12-24T11:00:00+03:00");
const day="2026-12-24";
const headers=["Дата","nmId","Артикул","Заказы ВБ, шт","Заказы ВБ, ₽","Переходы в карточку","В корзину","Реклама ВБ, ₽","Рекл. показы","Рекл. клики","CPC, ₽","Заказы SM, шт","Заказы SM, ₽","Продажи SM, шт","Выручка SM, ₽","Прибыль SM, ₽ · предв.","Штраф ВБ, ₽","Хранение ВБ, ₽","Статус / источник"];
function payload(over={}){
  return Object.assign({alias:"aa",day,observed_at:"2026-12-24T10:59:00+03:00",source:"WB_ANALYTICS_PRODUCTS_PERIOD_V1",probe:true,
    catalog:[100,101,102],observed_catalog:[100,101],rows:[[100,2,350,10,3],[101,1,150,6,2]],
    metadata:[[100,"vendor","title"],[101,"=formula","title2"]]},over);
}
function row(date,nm,name,wb,sm,status){
  return [date,nm,name,...wb,"","","","",...sm,"","",status];
}
test("payload is current only, unique, explicitly partial and catalog metadata preserved",()=>{
  const v=context.wbCurrentOpsPayload_(payload(),now,day);
  assert.equal(v.count,2);assert.equal(v.requested,3);assert.equal(v.full,false);
  assert.equal(v.metadata["101"][0],"'=formula");assert.equal(v.union["102"],true);
  assert.match(v.coverage,/неполное покрытие/);
});
test("wrong account, stale, wrong day, duplicate, foreign, unknown number and metadata rejected",()=>{
  for(const override of [{alias:"unknown"},{day:"2026-12-23"},{observed_at:"2026-12-24T09:00:00+03:00"},
    {rows:[[100,2,350,10,3],[100,2,350,10,3]]},{rows:[[999,2,350,10,3]]},
    {rows:[[100,null,350,10,3]]},{metadata:[[999,"x","x"],[100,"",""]]}]){
    assert.throws(()=>context.wbCurrentOpsPayload_(payload(override),now,day),/WB_CURRENT_/);
  }
});
test("account roster overlap checked independently; cross-store rejected",()=>{
  const s=context.wbCurrentOpsPayload_(payload(),now,day);
  assert.equal(context.wbCurrentOpsScope_(s,{"100":"a","101":"b"},[{"500":"x"}]).length,2);
  assert.throws(()=>context.wbCurrentOpsScope_(s,{"999":"a"},[]),/WB_CURRENT_ACCOUNT_SCOPE/);
  assert.throws(()=>context.wbCurrentOpsScope_(s,{"100":"a","101":"b"},[{"101":"x"}]),/WB_CURRENT_OTHER_ACCOUNT/);
});
test("view only writes current fields; store observed sum includes SKU outside RNP scope and SM remains separate",()=>{
  const s=context.wbCurrentOpsPayload_(payload(),now,day);
  const old=row("23.12.2026","","Весь магазин",[99,99,99,99],[1,2,3,4,5],"closed");
  const current=row("24.12.2026","","Весь магазин",["","","",""],[18,23470,2,3986,1276],"SM 08:56");
  const sku=row("24.12.2026",100,"SKU",["","","",""],[1,2,3,4,5],"SM current");
  const p=context.wbCurrentOpsViewPlan_([[""],[],[],headers,old,current,sku],s,{"100":"SKU"},400);
  assert.equal(p.matched,1); assert.equal(p.work.length,2);
  assert.deepEqual(JSON.parse(JSON.stringify(p.work[0].values)),[3,500,16,5]);
  assert.equal(p.work[0].r,6); assert.equal(p.work[0].head,null);
  assert.match(p.work[0].status,/^SM 08:56/); assert.equal(p.work[1].r,7);
});
test("new current SKU append, existing later or unversioned WB not clobbered",()=>{
  const s=context.wbCurrentOpsPayload_(payload(),now,day);
  const curr=row("24.12.2026","","Весь магазин",[1,2,3,4],[1,2,3,4,5],"ВБ API 07:01 МСК");
  const p=context.wbCurrentOpsViewPlan_([[""],[],[],headers,curr],s,{"100":"SKU"},400);
  assert.equal(p.work[1].r,6);
  assert.deepEqual(JSON.parse(JSON.stringify(p.work[1].head)),[day,100,"SKU"]);
  curr[18]="ВБ API 11:10 МСК";
  assert.throws(()=>context.wbCurrentOpsViewPlan_([[""],[],[],headers,curr],s,{"100":"SKU"},400),/WB_CURRENT_UNVERSIONED_OR_NEWER/);
  curr[18]="unknown";
  assert.throws(()=>context.wbCurrentOpsViewPlan_([[""],[],[],headers,curr],s,{"100":"SKU"},400),/WB_CURRENT_UNVERSIONED_OR_NEWER/);
});

test("per-cabinet lease allows different scopes, blocks same scope, verifies token on release",()=>{
  const props=new Map();let seq=0,held=false;
  context.PropertiesService={getScriptProperties:()=>({
    getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)
  })};
  context.LockService={getUserLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{held=false;}})};
  context.Utilities.getUuid=()=>String(++seq);
  const a=context.wbCurrentOpsClaim_("aa"), b=context.wbCurrentOpsClaim_("yv");
  assert.notEqual(a.key,b.key); assert.throws(()=>context.wbCurrentOpsClaim_("aa"),/WB_CURRENT_BUSY/);
  context.wbCurrentOpsRelease_({key:a.key,token:"stale"});assert.ok(props.has(a.key));
  context.wbCurrentOpsRelease_(a);assert.ok(!props.has(a.key));assert.ok(props.has(b.key));
  const next=context.wbCurrentOpsClaim_("aa");assert.notEqual(next.token,a.token);
  context.wbCurrentOpsRelease_(next);context.wbCurrentOpsRelease_(b);
});
test("growth preserves existing rows, reserves bounded space and refuses cap before writes",()=>{
  assert.equal(context.wbCurrentOpsViewGrowth_(2000,1999,19,8000000,0),2000);
  assert.equal(context.wbCurrentOpsViewGrowth_(2000,2010,19,8000000,0),2500);
  assert.equal(context.wbCurrentOpsViewGrowth_(2000,2010,19,9899700,0),2015);
  assert.throws(()=>context.wbCurrentOpsViewGrowth_(2000,2010,19,9899900,0),/WB_CURRENT_VIEW_CAPACITY_LIMIT/);
  assert.throws(()=>context.wbCurrentOpsViewGrowth_(2000,1999,19,9899900,200),/WB_CURRENT_GRID_LIMIT/);
});

test("full current catalog validates expanded active roster even when period observations are partial",()=>{
 const map=(n,start=1000)=>Object.fromEntries(Array.from({length:n},(_,i)=>[start+i,true]));
 const known=map(109),catalog=map(104),observed=map(70);
 assert.equal(context.wbCurrentOpsScope_({catalog,observed},known,[map(40,2000)]).length,104);
 // The same partial set must not pass as a complete account catalog.
 assert.throws(()=>context.wbCurrentOpsScope_({observed},known,[]),/WB_CURRENT_ACCOUNT_SCOPE/);
 assert.throws(()=>context.wbCurrentOpsScope_({catalog,observed:{...observed,9999:true}},known,[]),/WB_CURRENT_OBSERVED_OUTSIDE_CATALOG/);
 assert.throws(()=>context.wbCurrentOpsScope_({catalog:map(104,2000),observed:map(70,2000)},known,[]),/WB_CURRENT_ACCOUNT_SCOPE/);
});
test("observed foreign subset is rejected even when full catalog overlap passes",()=>{
 const map=(n,start=1000)=>Object.fromEntries(Array.from({length:n},(_,i)=>[start+i,true]));
 const known=map(109),other=map(2,2000);
 const catalog={...map(104),...other},observed={...map(10),...other};
 assert.throws(()=>context.wbCurrentOpsScope_({catalog,observed},known,[other]),/WB_CURRENT_OTHER_ACCOUNT/);
});
