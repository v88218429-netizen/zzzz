'use strict';
const test=require("node:test");
const assert=require("node:assert/strict");
const {refresh}=require("./sanych_order_cohort_merge.cjs");
const h="nmID,dt,ordersCount,buyoutsCount,cancelCount,buyoutPercent\n";
const stamp="2026-12-23T09:00:00Z";
const baseline=()=>refresh([],h+"1,2026-11-30,10,8,1,89\n1,2026-12-01,2,1,0,100\n2,2026-12-01,4,0,1,0","2026-11-30","2026-12-01",stamp);
test("changes one order cohort and recomputes weighted cross-month week",()=>{
 const b=refresh(baseline(),h+"1,2026-12-01,2,2,0,100\n2,2026-12-01,4,1,1,50","2026-12-01","2026-12-01",stamp);
 const find=(k)=>b.find(r=>r[19]===k);
 assert.equal(find("НЕДЕЛЯ|2026-11-30|0")[9],11/13);
 assert.equal(find("МЕСЯЦ|2026-12-01|0")[9],3/4);
 assert.equal(find("МЕСЯЦ|2026-11-01|0")[9],8/9);
});
test("rejects unsafe, missing and out-of-scope input before writing",()=>{
 for(const data of ["1,2026-12-01,2,2,1,100","1,2026-12-01,2,2,0,100","2,2026-12-02,4,1,1,50",""]) {
  assert.throws(()=>refresh(baseline(),h+data,"2026-12-01","2026-12-01",stamp));
 }
});
test("zero order denominator stays blank",()=>{
 assert.equal(refresh([],h+"2,2026-12-01,0,0,0,0","2026-12-01","2026-12-01",stamp).find(r=>r[19]==="ДЕНЬ|2026-12-01|2")[9],"");
});
test("older snapshot cannot replace a known overlap",()=>{
 assert.throws(()=>refresh(baseline(),h+"1,2026-12-01,2,2,0,100\n2,2026-12-01,4,1,1,50","2026-12-01","2026-12-01","2026-12-22T09:00:00Z"),/UNSAFE_OVERLAP/);
});
test("completed denominator excludes pending; source K preserves raw official pct",()=>{
 const r=refresh([],h+"1,2026-12-01,2,1,0,100\n2,2026-12-01,3,0,0,0\n3,2026-12-01,4,0,2,0","2026-12-01","2026-12-01",stamp);
 const get=id=>r.find(x=>x[19]==="ДЕНЬ|2026-12-01|"+id);
 assert.deepEqual(get(1).slice(5,11),[2,1,0,1,1,100]);
 assert.deepEqual(get(2).slice(5,11),[3,0,0,3,"",0]);
 assert.deepEqual(get(3).slice(5,11),[4,0,2,2,0,0]);
 assert.equal(get(0)[9],1/3);
});
test("rejects contradictory provider percentage and never subtracts returns twice",()=>{
 assert.throws(()=>refresh([],h+"1,2026-12-01,2,1,0,50","2026-12-01","2026-12-01",stamp),/BUYOUT_PERCENT_MISMATCH/);
 assert.throws(()=>refresh([],h+"1,2026-12-01,2,0,0,50","2026-12-01","2026-12-01",stamp),/BUYOUT_PERCENT_MISMATCH/);
 const r=refresh([],h+"1,2026-12-01,5,3,2,60","2026-12-01","2026-12-01",stamp).find(x=>x[19]==="ДЕНЬ|2026-12-01|1");
 assert.deepEqual(r.slice(5,11),[5,3,2,0,.6,60]);
});
test("prior cohort raw counts and API pct retained while ratio recalculates",()=>{
 const prior=baseline(); const old=prior.find(x=>x[19]==="ДЕНЬ|2026-11-30|1");
 old[9]=old[6]/old[5];
 const next=refresh(prior,h+"1,2026-12-01,2,2,0,100\n2,2026-12-01,4,1,1,50","2026-12-01","2026-12-01",stamp),fixed=next.find(x=>x[19]===old[19]);
 assert.equal(fixed[9],8/9);assert.deepEqual(fixed.slice(5,9),old.slice(5,9));assert.deepEqual(fixed.slice(10),old.slice(10));
});
