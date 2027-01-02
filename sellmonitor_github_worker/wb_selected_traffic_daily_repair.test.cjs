const assert=require('node:assert/strict'), crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const start=source.indexOf('/* WB_SELECTED_TRAFFIC_DAILY_REPAIR_V1:');
const end=source.indexOf('function sellmonitorGithubPublishWbTraffic_',start);
assert(start>=0&&end>start,'exact staged helper marker');
const ctx={};vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
const ds=['2026-12-28','2026-12-29','2026-12-30'],digest=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(alias='aa'){
  const ads=[],funnel=[],organic=[];
  for(const d of ds){
    ads.push([alias,d,'1','2','100','5','1','1','20','100','src','quality','offer']);
    funnel.push([alias,d,'2','offer','8','2','1','100','src']);
    organic.push([alias,d,'2','offer','8','5','3','src','src','formula','DERIVED_COMPLETE','1','0','0']);
  }
  return {ads,funnel,organic};
}
let f=fixture(),rows=ctx.wbSelectedTrafficRowsV1_('aa',f,'2026-12-30T13:10:04+03:00');
assert.equal(rows.length,3);assert.equal(rows[2][3],20);assert.equal(rows[2][10],3);
f.organic[2][10]='ADVERTISING_COVERAGE_INCOMPLETE';rows=ctx.wbSelectedTrafficRowsV1_('aa',f,'2026-12-30T13:10:04+03:00');
assert.equal(rows[2][9],'');assert.equal(rows[2][10],'');assert.match(rows[2][11],/НЕПОЛНО/);
f=fixture();f.ads[0][8]='';rows=ctx.wbSelectedTrafficRowsV1_('aa',f,'2026-12-30T13:10:04+03:00');assert.equal(rows[0][3],'');
f=fixture();f.ads[0][0]='yv';assert.throws(()=>ctx.wbSelectedTrafficRowsV1_('aa',f,'x'),/ROW_SCOPE/);
f=fixture();f.ads.push(f.ads[0]);assert.throws(()=>ctx.wbSelectedTrafficRowsV1_('aa',f,'x'),/DUP_KEY/);
f=fixture();f.funnel=f.funnel.slice(1);assert.throws(()=>ctx.wbSelectedTrafficRowsV1_('aa',f,'x'),/DATE_GAP/);
f=fixture();f.organic[0][6]='4';rows=ctx.wbSelectedTrafficRowsV1_('aa',f,'2026-12-30T13:10:04+03:00');assert.equal(rows[0][10],'');assert.match(rows[0][11],/РАСХОЖДЕНИЕ/);
const cfg={alias:'aa',book:'exact',lastRow:2,maxRows:10,sourceDigest:'x'};
const old=[['2026-12-27',...Array(17).fill('')]],empty=[Array(18).fill('')];
let plan=ctx.wbSelectedTrafficAppendPlanV1_(rows,old,empty,empty,cfg,x=>String(x||''),digest);
assert.equal(plan.planned.length,3);assert.equal(plan.planned[0].row,3);assert.equal(plan.planned[2].values[17],'Предварительно · покрытие проверить');
old[0][0]='2026-12-29';old[0][1]=999;
plan=ctx.wbSelectedTrafficAppendPlanV1_(rows,old,empty,empty,cfg,x=>String(x||''),digest);
assert.equal(plan.preserved[0],'2026-12-29');assert.equal(plan.blocked[0],'2026-12-28');assert.equal(plan.planned[0].day,'2026-12-30');assert.equal(old[0][1],999);
assert.throws(()=>ctx.wbSelectedTrafficAppendPlanV1_(rows,old,empty,empty,{...cfg,maxRows:2},x=>String(x||''),digest),/CAPACITY/);
assert.throws(()=>ctx.wbSelectedTrafficAppendPlanV1_(rows,[old[0],old[0]],[empty[0],empty[0]],[empty[0],empty[0]],{...cfg,lastRow:3},x=>String(x||''),digest),/DATE_ORDER/);
assert(source.includes("if (body.selected_daily_repair===true) return sellmonitorGithubSelectedTrafficDailyRepairV1_(body);"));
console.log('WB_SELECTED_TRAFFIC_DAILY_REPAIR_OFFLINE_TESTS_OK');