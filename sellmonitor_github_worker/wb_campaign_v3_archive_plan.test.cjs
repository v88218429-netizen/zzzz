const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const full=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");new vm.Script(full);
const s=full.split("// WB_CAMPAIGN_V3_ARCHIVE_PLAN_PROBE_V1_BEGIN")[1].split("// WB_CAMPAIGN_V3_ARCHIVE_PLAN_PROBE_V1_END")[0];
const context={wbCampaignCandidateProbeStamp_:v=>Date.parse(v),PropertiesService:{getScriptProperties:()=>({getProperty:()=>null,setProperty(){throw Error("forbidden")}})}};
vm.createContext(context);vm.runInContext(s.slice(s.indexOf("\n")+1),context);
const old="2026-12-24T11:10:00Z",older="2026-12-24T11:00:00Z",stamp="2026-12-24T11:20:00Z",v2="WB /api/advert/v2/adverts";
function row(nm){return {alias:"yv",advert_id:102,nm_id:nm,name:"synthetic",status:7,bid_type:"manual",payment_type:"cpm",currency:"RUB",
 placements:["search"],search_bid:nm==null?null:100,recommendation_bid:null,combined_bid:null,updated_at:old,source:v2,quality:"STALE_V3_RETAIN_V2"};}
function payload(){return {alias:"yv",observed_at:stamp,listing:[[102,7]],v3_campaigns:[[102,11,older]],rows:[row(null),row(1)]};}
function pair(){return ["yv",102,1,"synthetic",7,"manual","cpm","RUB",'["search"]',100,"","",old,v2,"STALE_V3_RETAIN_V2",7,11,older,stamp];}
test("campaign-only and campaign/SKU archive snapshots are separate exact rows",()=>{
 const p=payload(),h=context.wbCampaignArchivePlanRows_(p,false,[]),r=context.wbCampaignArchivePlanRows_(p,true,[]);
 assert.equal(h.planned,1);assert.equal(r.planned,1);assert.equal(h.retained,1);assert.equal(r.retained,1);
 assert.equal(context.wbCampaignArchivePlanRows_(p,true,[pair()]).exact_snapshot_matches,1);
 const wrong=pair();wrong[9]=101;assert.throws(()=>context.wbCampaignArchivePlanRows_(p,true,[wrong]),/SAME_SNAPSHOT_MISMATCH/);
});
test("prior archive newer/timestamp conflicts acknowledged and history never overwritten",()=>{
 const prior=pair();prior[18]="2026-12-24T11:19:00Z";prior[12]="2026-12-24T11:11:00Z";
 assert.equal(context.wbCampaignArchivePlanRows_(payload(),true,[prior]).newer_existing,1);
 const conflict=pair();conflict[18]="2026-12-24T11:19:00Z";conflict[9]=101;
 assert.equal(context.wbCampaignArchivePlanRows_(payload(),true,[conflict]).same_timestamp_conflict,1);
 assert.throws(()=>context.wbCampaignArchivePlanRows_(payload(),true,[prior,prior]),/DUP_HISTORY/);
});
test("missing private destination fails closed, no caller locator/apply or property binding",()=>{
 assert.throws(()=>context.sellmonitorGithubWbCampaignArchiveDestinationProbe_({action:"wb_campaign_v3_archive_destination_probe",mode:"PROBE"}),/DESTINATION_NOT_CONFIGURED/);
 assert.throws(()=>context.sellmonitorGithubWbCampaignArchiveDestinationProbe_({action:"wb_campaign_v3_archive_destination_probe",mode:"PROBE",book:"other"}),/MODE/);
 assert.throws(()=>context.sellmonitorGithubWbCampaignArchiveDestinationProbe_({action:"wb_campaign_v3_archive_destination_probe",mode:"APPLY"}),/MODE/);
 assert.doesNotMatch(s,/\.setValues\(|\.insertSheet\(|\.setProperty\(|\.deleteRows\(|\.batchUpdate\(/);
});
