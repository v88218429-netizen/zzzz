"""Generate an immutable, authenticated Sanych-only launcher snapshot. No live IDs or data."""
import re
def patch(text):
    def once(old,new):
        nonlocal text
        if text.count(old)!=1: raise ValueError('HEAD anchor mismatch')
        text=text.replace(old,new,1)
    if 'WB_SANYCH_DRIVER_SELF_CHECK_V1' not in text: raise ValueError('Sanych clock patch absent')
    dates="const SANYCH_REPLAY_DATES_20261221_V1=['2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20'];"
    once('function doGet(e) {','function sanychIsolatedDisabledLegacyGet_(e) {')
    once('function doPost(e) {','function sanychIsolatedDisabledLegacyPost_(e) {')
    text += '\n'+ dates + '''
function sanychIsolatedSurface_(){
  try{
    var url=String(ScriptApp.getService().getUrl()||'');
    if(/^https:\/\/script\.google\.com\//.test(url)&&/\/dev$/.test(url))return 'legacy_dev';
    if(/^https:\/\/script\.google\.com\//.test(url)&&/\/exec$/.test(url))return 'isolated_exec';
  }catch(ignored){}
  return 'unknown';
}
function doGet(e){
  if(sanychIsolatedSurface_()==='legacy_dev')return sanychIsolatedDisabledLegacyGet_(e);
  return sellmonitorGithubWebJson_({ok:false,error:'unsupported'});
}
function doPost(e){
  var surface=sanychIsolatedSurface_();
  if(surface==='legacy_dev')return sanychIsolatedDisabledLegacyPost_(e);
  if(surface!=='isolated_exec')return sellmonitorGithubWebJson_({ok:false,error:'unsupported'});
  try{
    var t=e&&e.postData&&String(e.postData.contents||'');
    if(!t||t.length>1200) return sellmonitorGithubWebJson_({ok:false,error:'invalid_request'});
    var b=JSON.parse(t);
    sellmonitorGithubWebAuth_(b.token,'sanych_isolated_20261221_v1');
    var allowedKeys=['action','token','date'];
    if(Object.keys(b).some(function(k){return allowedKeys.indexOf(k)<0;}))
      return sellmonitorGithubWebJson_({ok:false,error:'invalid_request'});
    if (b.action==='sanych_isolated_ping' && !b.date)
      return sellmonitorGithubWebJson_({ok:true,scope:'sanych_wb',stable_unchanged:true});
    var day=String(b.date||'');
    if(b.action!=='sanych_isolated_tick'||SANYCH_REPLAY_DATES_20261221_V1.indexOf(day)<0)
      return sellmonitorGithubWebJson_({ok:false,error:'invalid_scope'});
    var r=sellmonitorGithubInnerFinanceTick('sanych_wb',day);
    var result={ok:r.ok===true,store:'sanych_wb',requested_date:day,attempted:r.attempted===true,
      partial:r.partial===true, finance_rows:Number(r.finance_rows||0),source_rows:Number(r.source_rows||0),
      lease_remaining_ms:Number(r.lease_remaining_ms||0)};
    if(/^[a-z_]{1,60}$/.test(String(r.reason||'')))result.reason=r.reason;
    if(/^\\d{4}-\\d{2}-\\d{2}$/.test(String(r.date||'')))result.date=r.date;
    return sellmonitorGithubWebJson_(result);
  }catch(ignored){return sellmonitorGithubWebJson_({ok:false,error:'request_refused'});}
}
'''
    once('function sellmonitorGithubInnerFinanceTick(requestedStoreId) {',
         """function sellmonitorGithubInnerFinanceTick(requestedStoreId,isolatedDate) {
  if(isolatedDate && (requestedStoreId!=='sanych_wb'||SANYCH_REPLAY_DATES_20261221_V1.indexOf(isolatedDate)<0))
    throw new Error('ISOLATED_SCOPE');""")
    once('sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc)||{}','sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc,isolatedDate)||{}')
    once('function sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc) {','function sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc,isolatedDate) {')
    once('if (replayDate) {\n    dateKey = replayDate;',
         """if (isolatedDate) {
    if(cfg.storeId!=='sanych_wb'||SANYCH_REPLAY_DATES_20261221_V1.indexOf(isolatedDate)<0||isolatedDate>cutoff)
      throw new Error('ISOLATED_SCOPE');
    dateKey=isolatedDate;
    var minCoverage=Number(cfg.minProductCount||50);
    if(!sellmonitorGithubInnerFinanceCoverageGaps_(cfg,dateKey,dateKey,minCoverage).some(function(g){return g.date===dateKey;}))
      return {ok:true,attempted:false,reason:'already_complete',date:dateKey};
    if(sellmonitorGithubInnerWeeklyReportDueAtMs_(dateKey)>now||now-lastReplayForDay(dateKey)<partialReplayIntervalMs)
      return {ok:true,attempted:false,reason:'partial_replay_cooldown',date:dateKey};
    isPartialReplay=true;
  } else if (replayDate) {
    dateKey = replayDate;""")
    return text
if __name__=='__main__':
    import sys
    from pathlib import Path
    a,b=map(Path,sys.argv[1:])
    b.write_text(patch(a.read_text()))
