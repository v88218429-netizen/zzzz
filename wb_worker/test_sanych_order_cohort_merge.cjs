'use strict';
const test=require("node:test");
const assert=require("node:assert/strict");
const {refresh}=require("./sanych_order_cohort_merge.cjs");
const h="nmID,dt,ordersCount,buyoutsCount,cancelCount,buyoutPercent\n";
const stamp="2026-12-23T09:00:00Z";
const baseline=()=>refresh([],h+"1,2026-11-30,10,8,1,80\n1,2026-12-01,2,1,0,50\n2,2026-12-01,4,0,1,0","2026-11-30","2026-12-01",stamp);
test("changes one order cohort and recomputes weighted cross-month week",()=>{
 const b=refresh(baseline(),h+"1,2026-12-01,2,2,0,100\n2,2026-12-01,4,1,1,25","2026-12-01","2026-12-01",stamp);
 const find=(k)=>b.find(r=>r[19]===k);
 assert.equal(find("НЕДЕЛЯ|2026-11-30|0")[9],11/16);
 assert.equal(find("МЕСЯЦ|2026-12-01|0")[9],3/6);
 assert.equal(find("МЕСЯЦ|2026-11-01|0")[9],0.8);
});
test("rejects unsafe, missing and out-of-scope input before writing",()=>{
 for(const data of ["1,2026-12-01,2,2,1,100","1,2026-12-01,2,2,0,100","2,2026-12-02,4,1,1,25",""]) {
  assert.throws(()=>refresh(baseline(),h+data,"2026-12-01","2026-12-01",stamp));
 }
});
test("zero order denominator stays blank",()=>{
 assert.equal(refresh([],h+"2,2026-12-01,0,0,0,0","2026-12-01","2026-12-01",stamp).find(r=>r[19]==="ДЕНЬ|2026-12-01|2")[9],"");
});
test("older snapshot cannot replace a known overlap",()=>{
 assert.throws(()=>refresh(baseline(),h+"1,2026-12-01,2,2,0,100\n2,2026-12-01,4,1,1,25","2026-12-01","2026-12-01","2026-12-22T09:00:00Z"),/UNSAFE_OVERLAP/);
});