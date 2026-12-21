/** For an already-authenticated exact Sanych-only Google owner probe; no writes. */
function sanychReadonlyOwnerClockProbeV1(expectedScript, nowMs){
  var now=Number(nowMs);
  if(!expectedScript||ScriptApp.getScriptId()!==expectedScript||!isFinite(now)||now<1)
    throw Error('SANYCH_READONLY_PROBE_SCOPE');
  var known=ScriptApp.getProjectTriggers();
  if(!Array.isArray(known))throw Error('SANYCH_READONLY_PROBE_UNCERTAIN');
  var isClock=function(t,name){return t.getHandlerFunction()===name&&String(t.getEventType())==='CLOCK';};
  var p=PropertiesService.getScriptProperties();
  var stamp=function(name){
    var v=Number(p.getProperty(name)||0);
    return isFinite(v)&&v>0?v:0;
  };
  var until=stamp('SMC_INNER_FINANCE_ACTIVE_UNTIL_MS_sanych_wb');
  var heartbeat=stamp('SMC_SANYCH_DRIVER_LAST_CLOCK_MS_V1');
  return {
    scope:'sanych_wb',
    owner_sanych_clock_count:known.filter(function(t){return isClock(t,'sellmonitorGithubInnerFinanceTickSanych');}).length,
    owner_master_clock_count:known.filter(function(t){return isClock(t,'sellmonitorGithubTick');}).length,
    sanych_native_heartbeat_at:heartbeat&&heartbeat<=now?new Date(heartbeat).toISOString():null,
    sanych_source_lease_active:until>now,
    sanych_source_lease_remaining_ms:until>now&&until-now<=8*60000?until-now:null
  };
}
