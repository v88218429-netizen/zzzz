const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
new vm.Script(full);
const s=full.split("// WB_CAMPAIGN_V3_CANDIDATE_PROBE_V1_BEGIN")[1].split("// WB_CAMPAIGN_V3_CANDIDATE_PROBE_V1_END")[0];
const context={};vm.createContext(context);vm.runInContext(s.slice(s.indexOf("\n")+1),context);
const now=Date.parse("2026-12-24T11:20:00Z"),oldTime="2026-12-24T11:10:00Z",older="2026-12-24T11:00:00Z";
const v3="WB /api/advert/v3/adverts",v2="WB /api/advert/v2/adverts";
function row(ad,nm,over={}){
 return Object.assign({alias:"yv",advert_id:ad,nm_id:nm,name:"synthetic",status:9,bid_type:"manual",payment_type:"cpm",currency:"RUB",
  placements:["search"],search_bid:nm==null?null:100,recommendation_bid:null,combined_bid:null,updated_at:oldTime,
  source:v3,quality:"FACT_CURRENT_CAMPAIGN_SKU_SETTINGS_V3"},over);
}
function payload(){
 const retained={status:7,source:v2,quality:"STALE_V3_RETAIN_V2"};
 return {alias:"yv",mode:"PROBE",source:"WB_CAMPAIGN_V3_CANDIDATE_V1",observed_at:"2026-12-24T11:19:00Z",catalog:[1],
  listing:[[101,9],[102,7]],v3_campaigns:[[101,9,oldTime],[102,11,older]],
  rows:[row(101,null),row(101,1),row(102,null,retained),row(102,1,retained)]};
}
function old(){return [["yv",102,1,"synthetic",7,"manual","cpm","RUB",100,"",true,false,oldTime,oldTime,v2,"FACT_CURRENT_CAMPAIGN_SKU_SETTINGS",oldTime]];}
function check(p=payload(),legacy=old(),native=null,others=[{}]){return context.wbCampaignCandidateProbeCheck_(p,now,{"1":"own"},others,legacy,native);}
test("stale completed HZ retained only with independent status and exact persisted old provenance",()=>{
 const p=payload(),r=check(p);
 assert.equal(r.retained_rows,2);assert.equal(r.retained_legacy_pass,2);assert.equal(r.active_campaigns,1);
 assert.equal(r.retention_preflight_ready,true);assert.equal(r.migration_ready,false);assert.equal(r.native_write,false);
 const missing=check(p,[]);assert.equal(missing.retained_legacy_missing,2);assert.equal(missing.retention_preflight_ready,false);
 const mismatch=old();mismatch[0][8]=101;assert.equal(check(p,mismatch).retained_legacy_mismatch,1);
 p.listing[1][1]=11;assert.throws(()=>check(p),/RETAIN_NOT_CLOSED/);
});
test("stale source timestamp cannot replace completed or synthesized bid",()=>{
 const p=payload();p.v3_campaigns[1][2]="2026-12-24T11:11:00Z";assert.throws(()=>check(p),/STALE_EVIDENCE/);
 const q=payload();q.rows[1].recommendation_bid=0;assert.throws(()=>check(q),/DISABLED_BID/);
});
test("historical omitted campaign retained even without SKU baseline, not falsely marked persisted",()=>{
 const p=payload();p.rows.push(row(103,null,{status:7,source:v2,quality:"MISSING_FROM_V3_HISTORICAL"}));
 const r=check(p);assert.equal(r.retained_legacy_missing,1);assert.equal(r.retention_preflight_ready,false);
});
test("active coverage, account isolation and no duplicates",()=>{
 const p=payload();p.listing.push([104,9]);assert.throws(()=>check(p),/ACTIVE_COVERAGE/);
 const q=payload();q.rows.push(q.rows[0]);assert.throws(()=>check(q),/ROW_DUP/);
 assert.throws(()=>check(payload(),old(),null,[{"1":"other"}]),/FOREIGN_CATALOG/);
 const u=payload();u.rows[1].nm_id=2;assert.throws(()=>check(u),/ACTIVE_FOREIGN_SKU/);
});
test("native exact comparator never writes and guards all canonical fields",()=>{
 const p=payload();const r=check(p,old(),JSON.parse(JSON.stringify(p.rows)));
 assert.equal(r.native_matches,4);assert.equal(r.native_missing,0);assert.equal(r.native_write,false);
 const n=JSON.parse(JSON.stringify(p.rows));n[1].search_bid=101;n.pop();const q=check(p,old(),n);
 assert.equal(q.native_mismatch,1);assert.equal(q.native_missing,1);
});
test("receiver refuses all apply modes",()=>{const p=payload();p.mode="APPLY";assert.throws(()=>check(p),/MODE/);
 assert.match(full,/action === 'wb_campaign_settings_v3_candidate_probe'/);assert.doesNotMatch(s,/\.setValues\(|\.insertSheet\(|\.deleteRows\(|\.batchUpdate\(/);
});
