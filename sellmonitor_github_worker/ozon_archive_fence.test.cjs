const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const whole=fs.readFileSync(process.env.OZON_FENCE_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const start=whole.indexOf('function doPost(e) {'),end=whole.indexOf("    if (action === 'seed_wb_tokens') {",start);
assert.ok(start>=0&&end>start,'dispatcher prefix');
const src=whole.slice(start,end)+'\nreturn {unhandled:true};\n} catch(e) { throw e; }\n}';
function fixture(){
 let calls=[];
 let post=new Function('sellmonitorGithubWebAuth_','sellmonitorGithubWebJson_','ozPerfLightPublish_','ozLightPublish_',src+'\nreturn doPost;')(
  (token,action)=>{if(token!=='test')throw Error('unauthorized');calls.push(['auth',action])},
  x=>x,(b,sku,a)=>{calls.push(['ads',sku,a]);return {ok:true,route:'ads'}},
  (b,k,a)=>{calls.push(['light',b.target_cabinet,k,b.mode,a]);return {ok:true,route:'light',mode:b.mode}});
 const send=(b)=>post({postData:{contents:JSON.stringify({token:'test',...b})}});
 return {calls,send};
}
test('legacy explicit and no-target archive write actions fenced after auth',()=>{
 const {calls,send}=fixture();
 for(let b of [{action:'publish_ozon_summary_orders'},{action:'publish_ozon_summary_orders',target_cabinet:'1'},{action:'resume_ozon_export'},{action:'publish_ozon_api_orders'},{action:'publish_ozon_api_finance'},{action:'publish_ozon_api_orders',target_cabinet:'all'},{action:'publish_ozon_api_finance',target_cabinet:'bad'}]){
  const r=send(b);assert.equal(r.ok,false);assert.equal(r.error,'OZON_ARCHIVE_ONLY');assert.equal(r.write_performed,false);
 }
 assert.equal(calls.filter(x=>x[0]!=='auth').length,0);
});
test('v3 scoped API and scoped dry recovery remain reachable',()=>{
 const {calls,send}=fixture();
 assert.equal(send({action:'publish_ozon_api_orders',target_cabinet:'1',source:'ozon_seller_api_v3'}).mode,'COMPACT_LIVE');
 assert.equal(send({action:'publish_ozon_api_finance',target_cabinet:'2'}).mode,'COMPACT_LIVE');
 assert.equal(send({action:'publish_ozon_light_orders',target_cabinet:'2'}).mode,'DRY_RUN');
 assert.equal(send({action:'publish_ozon_light_finance',target_cabinet:'1'}).mode,'DRY_RUN');
 assert.deepEqual(calls.filter(x=>x[0]==='light').map(x=>x.slice(1,4)),[['1','orders','COMPACT_LIVE'],['2','finance','COMPACT_LIVE'],['2','orders','DRY_RUN'],['1','finance','DRY_RUN']]);
});
test('Performance and unrelated read-only/WB actions unaffected',()=>{
 const {send}=fixture();
 assert.equal(send({action:'publish_ozon_performance_daily'}).route,'ads');
 assert.equal(send({action:'publish_ozon_performance_sku_daily'}).route,'ads');
 assert.equal(send({action:'ozon_export_diagnostic'}).unhandled,true);
 assert.equal(send({action:'publish_wb_current_ops'}).unhandled,true);
 assert.throws(()=>send({token:'wrong',action:'resume_ozon_export'}),/unauthorized/);
});
test('compiled fence precedes retained legacy dispatch and leaves deploy anchors',()=>{
 const marker=whole.indexOf('OZON_ARCHIVE_WRITE_FENCE_V1'),oldSummary=whole.indexOf("    if (action === 'publish_ozon_summary_orders') {"),oldResume=whole.indexOf("    if (action === 'resume_ozon_export') {");
 assert.ok(marker>start&&marker<oldSummary&&marker<oldResume);
 assert.ok(whole.indexOf("    if (action === 'publish_ozon_api_orders') {")>marker);
 const oldFinance=whole.indexOf("    if (action === 'publish_ozon_api_finance') {");if(oldFinance>=0)assert.ok(oldFinance>marker);
});
