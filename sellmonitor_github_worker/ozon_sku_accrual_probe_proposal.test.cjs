const assert=require("node:assert/strict");const fs=require("node:fs");const path=require("node:path");const fn=new Function(fs.readFileSync(path.join(__dirname,"ozon_sku_accrual_probe_PROPOSAL.gs"),"utf8")+";return ozonSkuAccrualProbeProposal")();
const d="2026-12-23",ts="2026-12-24T12:00:00+00:00";
const a=["OZON_SKU_ACCRUAL_V1","1",d,d,["11","22"],[[d,"OBSERVED_CLOSED_NOT_FINAL",4,2,1,1,0,"20.00","37.00","-7.00","-10.00","0.00","37.00","0.00","-7.00","0.00","-10.00","0.00",0,0]],[[d,"11",2,1,1,"37.00","-4.00","100.00","-45.00","-20.00","2.00",1,1,2,1,0,0,0,0,1,0,1,"33.00"],[d,"22",0,1,1,"0.00","-3.00",null,null,null,"0.00",0,0,0,0,0,0,0,0,0,0,0,"-3.00"]],[[d,"11","1","-4.00"],[d,"22","2","-3.00"]]];
const b={action:"publish_ozon_sku_accrual",mode:"PROBE",source:a[0],target_cabinet:"1",complete:true,completed_accounts:["1"],observed_at:ts,source_digest:"a".repeat(64),signature:"b".repeat(64),canonical:a};
const ctx={cabinet:"1",nativeSkuRoster:["11","22"],nowMs:Date.parse(ts),verifyDigest:()=>true,verifySignature:()=>true};
assert.equal(fn(b,ctx).native_writes,0);assert.equal(fn(b,ctx).sku_day_rows,2);
for(const [mut,regex] of [[x=>x.mode="COMPACT_LIVE",/MODE/],[x=>x.target_cabinet="2",/CABINET/],[x=>x.canonical[7][0][3]="-5.00",/FEE_RECONCILE/],[x=>x.canonical[6].push(x.canonical[6][0]),/DUP_SKU_DAY/],[x=>x.canonical[5][0][7]="21.00",/DAY_RECONCILE/]]){const x=JSON.parse(JSON.stringify(b));mut(x);assert.throws(()=>fn(x,ctx),regex);}
assert.throws(()=>fn(b,{...ctx,nativeSkuRoster:["11","33"]}),/NATIVE_ROSTER_MISMATCH/);
assert.throws(()=>fn(b,{...ctx,verifySignature:()=>false}),/AUTH/);
assert.throws(()=>fn(b,{...ctx,nowMs:Date.parse(ts)+16*60*1000}),/FRESHNESS/);
console.log("Ozon SKU accrual proposal: 9 synthetic assertions passed; no native writes.");
