const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
new vm.Script(full);
const ctx={Utilities:{}};
vm.createContext(ctx);
for(const [begin,end] of [["// WB_CURRENT_OPS_V1_BEGIN","// WB_CURRENT_OPS_V1_END"],["// WB_CONTENT_ROSTER_V1_BEGIN","// WB_CONTENT_ROSTER_V1_END"]]){
  const source=full.split(begin)[1].split(end)[0];
  vm.runInContext(source.slice(source.indexOf("\n")+1),ctx);
}
const day="2026-12-24", now=Date.parse(day+"T12:00:00+03:00");
function payload(ids,more={}){
  return Object.assign({alias:"aa",day,observed_at:day+"T11:59:00+03:00",source:"WB_CONTENT_NONTRASH_LIST_V1",complete:true,probe:true,
    rows:ids.map(n=>[n,"vendor"+n,"name"+n,"updated"])},more);
}
function raw(ids){
  return ids.map(n=>[day,"aa",n,"raw vendor","raw title",0,0,0,0,day+"T11:30:00+03:00",day+"T11:30:00+03:00",true,true,n!==110,true,"current","WB"]);
}
test("full regular Content roster exact current account; missing RNP marked not deleted",()=>{
  const ids=Array.from({length:11},(_,i)=>100+i);
  const known=Object.fromEntries(ids.slice(0,10).map(i=>[i,"sku"]));
  const state=ctx.wbContentRosterPayload_(payload(ids),now,day);
  const result=ctx.wbContentRosterCompare_(state,raw(ids),known);
  assert.equal(result.nontrash,11);assert.equal(result.price_expected,11);
  assert.equal(result.expected_matches,11);assert.equal(result.nontrash_not_in_rnp,1);
  const row=result.records.find(r=>r[2]===110);
  assert.equal(row[7],true);assert.equal(row[8],true);assert.equal(row[9],false);assert.equal(row[10],false);
});
test("same count does not imply same IDs, exact union and both missing directions",()=>{
  const price=Array.from({length:11},(_,i)=>100+i);
  const content=price.slice(0,10).concat(999);
  const known=Object.fromEntries(price.slice(0,10).map(i=>[i,"sku"]));
  const result=ctx.wbContentRosterCompare_(ctx.wbContentRosterPayload_(payload(content),now,day),raw(price),known);
  assert.equal(result.expected_matches,10);assert.equal(result.price_only,1);assert.equal(result.content_only,1);
  assert.equal(result.records.find(r=>r[2]===110)[7],false);
  assert.equal(result.records.find(r=>r[2]===999)[8],false);
});
test("wrong or incomplete account rejected; no AP; duplicates, stale rejected",()=>{
  for(const p of [payload([100],{alias:"ap"}),payload([100],{complete:false}),payload([100,100]),payload([100],{observed_at:day+"T10:00:00+03:00"})])
    assert.throws(()=>ctx.wbContentRosterPayload_(p,now,day),/WB_CONTENT_/);
  const state=ctx.wbContentRosterPayload_(payload([999,998]),now,day);
  assert.throws(()=>ctx.wbContentRosterCompare_(state,raw([100,101]),{"100":"a","101":"b"}),/WB_CONTENT_ACCOUNT_MISMATCH/);
});

test("roster text ranges formatted before write; date-like vendor remains literal",()=>{
 const calls=[],target={getRange:(...args)=>({
  setNumberFormat:f=>calls.push(["format",args,f]),
  setValues:v=>calls.push(["values",args,v])
 })};
 const values=[[day,"aa",123,"07,09,2022","title",day,day+"T11:59:00+03:00",true,true,true,true,"","status","source"]];
 ctx.wbContentRosterWriteGroup_(target,{start:5,values},14);
 assert.deepEqual(calls[0],["format",[5,4,1,4],"@"]);
 assert.deepEqual(calls[1],["format",[5,12,1,3],"@"]);
 assert.deepEqual(calls[2],["values",[5,1,1,14],values]);
 assert.equal(calls[2][2][0][3],"07,09,2022");
});
