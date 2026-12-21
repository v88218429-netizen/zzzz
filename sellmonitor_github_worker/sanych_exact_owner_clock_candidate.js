/* Included only in a narrow, authenticated, immutable alias. */
function sanychIsolatedClockV1_(create,expectedProject){
  if(ScriptApp.getScriptId()!==expectedProject)throw Error('wrong_project');
  var guard=LockService.getScriptLock();
  if(!guard.tryLock(1200))return {state:'lease_busy'};
  try{
    var all=ScriptApp.getProjectTriggers();
    if(!Array.isArray(all))throw Error('unverified_trigger_list');
    var handler='sellmonitorGithubInnerFinanceTickSanych';
    var count=all.filter(function(t){return t.getHandlerFunction()===handler&&String(t.getEventType())==='CLOCK';}).length;
    var prop=PropertiesService.getScriptProperties(),now=Date.now();
    var heartbeat=Number(prop.getProperty('SMC_SANYCH_DRIVER_LAST_CLOCK_MS_V1')||0);
    var first=Number(prop.getProperty('SMC_SANYCH_ISOLATED_CLOCK_FIRST_OBSERVATION_V1')||0);
    var recent=heartbeat>0 && now-heartbeat<15*60000;
    if(count) return {state:count===1?'registered':'multiple_preserved',visible_count:count,heartbeat_recent:recent};
    if(recent) return {state:'other_owner_recent_clock_preserved',visible_count:0,heartbeat_recent:true};
    if(!create)return {state:'not_visible',visible_count:0,heartbeat_recent:false};
    if(!first || now-first>35*60000){
      prop.setProperty('SMC_SANYCH_ISOLATED_CLOCK_FIRST_OBSERVATION_V1',String(now));
      return {state:'missing_observed',visible_count:0,heartbeat_recent:false};
    }
    if(now-first<7*60000)return {state:'waiting_second_observation',visible_count:0,heartbeat_recent:false};
    ScriptApp.newTrigger(handler).timeBased().everyMinutes(1).create();
    var verified=ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()===handler&&String(t.getEventType())==='CLOCK';}).length;
    if(verified!==1)throw Error('creation_readback');
    prop.deleteProperty('SMC_SANYCH_ISOLATED_CLOCK_FIRST_OBSERVATION_V1');
    return {state:'created_one_sanych_clock',visible_count:1,heartbeat_recent:false};
  }finally{guard.releaseLock();}
}
