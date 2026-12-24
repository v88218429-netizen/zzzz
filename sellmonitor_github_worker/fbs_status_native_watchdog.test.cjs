const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const whole=fs.readFileSync(process.env.FBS_POLL_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const code=whole.split('// BEGIN FBS_STATUS_NATIVE_WATCHDOG_V1')[1].split('// END FBS_STATUS_NATIVE_WATCHDOG_V1')[0];
function fixture(reply,capacity=200,options={}){
 const props=new Map(),trig=[],calls=[],writes=[];
 const ids=options.ids||[['1234567'],['1234567'],['2345678'],['3456789']],grid=options.grid||5;
 const env={
  FBS_STATUS_POLL_SELLER:{complete:'Complete'},FBS_STATUS_POLL_WB:{sold:'Sold',waiting:'Waiting'},
  wbCurrentWatchdogToken_:alias=>{calls.push(['token',alias]);return 'synthetic-tok';},
  fbsPollMeta_:b=>{calls.push(['meta',b]);return {client:b.client,id:'synthetic',orders:{gridProperties:{rowCount:grid}},capacity_state:{fixture:true}};},
  FBS_STATUS_POLL_BOOKS:{SANYCH:'synthetic-canonical'},FBS_CAPACITY_INGEST_RESERVE_V1:10000,FBS_CAPACITY_PERFORMANCE_WARNING_V1:9950000,
  fbsCapacityRead_:(client,id)=>{assert.equal(client,'SANYCH');assert.equal(id,'synthetic-canonical');return {fixture:true,allocated:11000000-(capacity*20+10000),orderRows:50000,orderCols:80,historyRows:100000,historyCols:20,tail_proof:'CONSERVATIVE_FULL_GRID'};},
  fbsCapacityPlan_:state=>{assert.equal(state.fixture,true);return {headroom:capacity*20+10000,maxEvents:capacity,cellLimit:11000000,performance_warning:true};},
  Sheets:{Spreadsheets:{Values:{get:()=>({values:ids})}}},
  fbsPollCandidatePage_:(p,b)=>{calls.push(['scan',b]);if(options.page)return options.page(p,b);return {client:b.client,scanned:4,next_row:null,candidates:[{id:'1234567',row:2,checked:0},{id:'2345678',row:4,checked:1},{id:'3456789',row:5,checked:2}]};},
  UrlFetchApp:{fetch:(url,opt)=>{calls.push(['source',url,JSON.parse(opt.payload)]);let data=reply||{orders:[{id:2345678,supplierStatus:'complete',wbStatus:'sold'},{id:3456789,supplierStatus:'complete',wbStatus:'waiting'}]};return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(reply?data:{orders:data.orders.filter(r=>JSON.parse(opt.payload).orders.includes(r.id))})};}},
  fbsPollApply_:b=>{writes.push(b);return {ok:true,state_readback:true,history_readback:true,received:b.observations.length,checked:b.observations.length,changed:1};},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
  LockService:{getUserLock:()=>({tryLock:()=>true,releaseLock(){}})},Utilities:{getUuid:()=> 'synthetic-run'},
  ScriptApp:{getProjectTriggers:()=>trig.map(handler=>({getHandlerFunction:()=>handler})),newTrigger:handler=>({timeBased:()=>({everyMinutes:n=>({create:()=>{assert.equal(n,15);trig.push(handler);}})})})}
 };
 const api=new Function(...Object.keys(env),code+';return {config:fbsWdConfig_,dups:fbsWdDuplicates_,select:fbsWdSelect_,parse:fbsWdParse_,dispatch:fbsWdDispatch_,run:fbsWdRun_,scan:fbsWdScan_};')(...Object.values(env));
 return {api,props,trig,calls,writes};
}
test('exact source proof scoped per client and duplicate global exclusion; zero writes',()=>{
 let {api,calls,writes,trig,props}=fixture();let r=api.dispatch('fbs_status_watchdog_probe',{client:'AIR'});
 assert.equal(r.matched,2);assert.equal(r.native_writes,0);assert.equal(writes.length,0);assert.equal(trig.length,0);assert.equal(props.size,0);
 assert.deepEqual(calls.find(x=>x[0]==='token'),['token','aa']);
 assert.deepEqual(calls.find(x=>x[0]==='source')[2].orders,[2345678,3456789]);
 assert.throws(()=>api.dispatch('fbs_status_watchdog_probe',{client:'UNKNOWN'}),/FBS_WATCHDOG_CLIENT/);
});
test('reject foreign and duplicate status IDs; missing source never inferred',()=>{
 let {api}=fixture();const rows=[{id:'2345678',row:4},{id:'3456789',row:5}],stamp=new Date().toISOString();
 assert.throws(()=>api.parse(rows,{orders:[{id:9999999}]},stamp),/SOURCE_SCOPE/);
 assert.throws(()=>api.parse(rows,{orders:[{id:2345678},{id:2345678}]},stamp),/SOURCE_SCOPE/);
 let x=api.parse(rows,{orders:[{id:2345678,supplierStatus:'complete',wbStatus:'sold'},{id:3456789,supplierStatus:'complete',wbStatus:'unknown'}]},stamp);
 assert.equal(x.missing,1);assert.deepEqual(x.observations.map(o=>o.id),['2345678']);
});
test('run only enabled exact client, stale native W gate, shared lease and atomic writer',()=>{
 let {api,props,writes,calls}=fixture();
 api.run('SANYCH');assert.equal(writes.length,0);
 props.set('FBS_STATUS_WATCHDOG_ENABLED_SANYCH','1');
 props.set('GITHUB_FBS_INGEST_LEASE_SANYCH',JSON.stringify({expiresAt:Date.now()+60000}));
 let skipped=api.run('SANYCH');assert.equal(skipped.status,'SKIPPED_ACTIVE_LEASE');assert.equal(writes.length,0);
 props.delete('GITHUB_FBS_INGEST_LEASE_SANYCH');
 let r=api.run('SANYCH');assert.equal(r.status,'READBACK_PASS');assert.equal(r.checked,2);assert.equal(writes.length,1);
 assert.equal(writes[0].client,'SANYCH');assert.equal(writes[0].source,'wb_marketplace_status');
 assert.equal(calls.find(x=>x[0]==='scan')[1].stale_hours,0.75);
 assert.equal(props.get('FBS_STATUS_WATCHDOG_CURSOR_SANYCH'),'2');assert.equal(props.has('FBS_STATUS_WATCHDOG_RUN_LEASE_SANYCH'),false);
});
test('partial real source applies only confirmed observations and records missing',()=>{
 let {api,props,writes}=fixture({orders:[{id:2345678,supplierStatus:'complete',wbStatus:'sold'}]});
 props.set('FBS_STATUS_WATCHDOG_ENABLED_AIR','1');
 let r=api.run('AIR');assert.equal(r.status,'PARTIAL_SOURCE');assert.equal(r.missing,1);assert.equal(writes[0].observations.length,1);
 assert.equal(writes[0].observations[0].id,'2345678');
});
test('install explicit per-client confirm, re-prove source, exactly one handler, preserve others',()=>{
 let {api,trig,props,writes}=fixture();trig.push('unrelatedHandler');
 assert.throws(()=>api.dispatch('fbs_status_watchdog_install',{client:'HOZYAYUSHKA'}),/CONFIRM/);
 let b={client:'HOZYAYUSHKA',confirm:'FBS_STATUS_WATCHDOG_V1'};
 let r=api.dispatch('fbs_status_watchdog_install',b);assert.equal(r.trigger_count,1);assert.equal(r.interval_minutes,15);assert.equal(r.stale_minutes,45);
 api.dispatch('fbs_status_watchdog_install',b);assert.deepEqual(trig,['unrelatedHandler','fbsStatusWatchdogHozy_']);
 assert.equal(props.get('FBS_STATUS_WATCHDOG_ENABLED_HOZYAYUSHKA'),'1');assert.equal(writes.length,0);
});

test('Sanych low capacity pauses WB source before fetching, keeps cursor and no write',()=>{
 let {api,props,calls,writes}=fixture(undefined,0);
 props.set('FBS_STATUS_WATCHDOG_ENABLED_SANYCH','1');props.set('FBS_STATUS_WATCHDOG_CURSOR_SANYCH','2');
 let r=api.run('SANYCH');assert.equal(r.status,'FBS_WATCHDOG_GRID_CAPACITY');assert.equal(r.capacity_max_events,0);assert.equal(r.grid_capacity_warning,true);assert.equal(r.capacity_paused,true);
 let status=api.dispatch('fbs_status_watchdog_status',{client:'SANYCH'});assert.equal(status.capacity.paused,true);assert.equal(status.capacity.reserve_cells,10000);
 assert.equal(calls.some(x=>x[0]==='source'),false);assert.equal(writes.length,0);assert.equal(props.get('FBS_STATUS_WATCHDOG_CURSOR_SANYCH'),'2');
});

test('last full verified result is not erased by skipped active lease',()=>{
 let {api,props}=fixture();props.set('FBS_STATUS_WATCHDOG_ENABLED_SANYCH','1');let pass=api.run('SANYCH');assert.equal(pass.status,'READBACK_PASS');
 props.set('GITHUB_FBS_INGEST_LEASE_SANYCH',JSON.stringify({expiresAt:Date.now()+60000}));api.run('SANYCH');
 let status=api.dispatch('fbs_status_watchdog_status',{client:'SANYCH'});assert.equal(status.last.status,'SKIPPED_ACTIVE_LEASE');assert.equal(status.last_full_verified.status,'READBACK_PASS');assert.equal(status.last_full_verified.observed_at,pass.observed_at);
});

test('capacity-limited status batch preserves cursor before remaining candidates',()=>{
 let {api,props,calls,writes}=fixture(undefined,1);props.set('FBS_STATUS_WATCHDOG_ENABLED_SANYCH','1');props.set('FBS_STATUS_WATCHDOG_CURSOR_SANYCH','3');
 let r=api.run('SANYCH');assert.equal(r.status,'READBACK_PASS');assert.equal(r.capacity_limited,true);assert.equal(r.selected,1);assert.equal(r.checked,1);
 assert.equal(props.get('FBS_STATUS_WATCHDOG_CURSOR_SANYCH'),'3');assert.equal(writes.length,1);assert.equal(calls.find(x=>x[0]==='source')[2].orders.length,1);
});

test('one metadata lookup, skip only proven blank pages/tail; exact complete cycle',()=>{
 let ids=Array.from({length:6001},()=>[]);ids[0]=['1234567'];ids[6000]=['2345678'];
 let {api,calls}=fixture(undefined,200,{ids,grid:12000,page:(p,b)=>({client:p.client,scanned:b.page_rows,next_row:b.start_row+b.page_rows<=12000?b.start_row+b.page_rows:null,candidates:[]})});
 let out=api.scan(api.config('AIR'),2,4,200,.75,Date.now());
 assert.equal(calls.filter(x=>x[0]==='meta').length,1);assert.deepEqual(calls.filter(x=>x[0]==='scan').map(x=>[x[1].start_row,x[1].page_rows]),[[2,3000],[6002,1]]);
 assert.equal(out.complete_cycle,true);assert.equal(out.scanned,3001);assert.equal(out.blank_rows_skipped,8998);assert.equal(out.eligible_in_scanned_pages,0);
});
test('candidate cap or duplicates never proves global no stale backlog',()=>{
 let {api,props}=fixture();props.set('FBS_STATUS_WATCHDOG_ENABLED_AIR','1');let out=api.run('AIR');
 assert.equal(out.complete_cycle,true);assert.equal(out.no_stale_backlog,false);assert.equal(out.duplicate_ids,1);assert.equal(out.source_requests,1);assert.ok(out.elapsed_ms>=0);assert.equal(out.page_reads,1);
});

test('dedicated capacity proof exact Sanych metadata and existing trigger only, no source/poll/write',()=>{
 let {api,props,calls,writes,trig}=fixture();trig.push('fbsStatusWatchdogSanych_');props.set('FBS_STATUS_WATCHDOG_ENABLED_SANYCH','1');let before=JSON.stringify([...props.entries()]);
 let p=api.dispatch('fbs_status_capacity_probe',{client:'SANYCH'});
 assert.equal(p.ok,true);assert.equal(p.native_writes,0);assert.equal(p.source_requests,0);assert.equal(p.allocated_cells,10986000);assert.equal(p.soft_cap,11000000);assert.equal(p.performance_warning,true);assert.equal(p.performance_warning_threshold,9950000);assert.equal(p.trigger_count,1);assert.equal(p.enabled,true);assert.equal(p.tail_proof,'CONSERVATIVE_FULL_GRID');
 assert.equal(calls.length,0);assert.equal(writes.length,0);assert.equal(JSON.stringify([...props.entries()]),before);
 assert.throws(()=>api.dispatch('fbs_status_capacity_probe',{client:'AIR'}),/CAPACITY_SCOPE/);
});
