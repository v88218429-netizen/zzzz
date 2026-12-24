'use strict';
const assert=require('node:assert/strict'),m=require('./project_deploy_serialization.js');
const x={requestId:'A',project:'WB_OS_BOUND_PROJECT',reviewedHead:'a'.repeat(40),expectedManifest:'1'.repeat(64),expectedNonTarget:'2'.repeat(64),candidateManifest:'3'.repeat(64),candidateCode:'4'.repeat(64),approved:true};
const args={requestId:'A',owner:'runner',observedManifest:x.expectedManifest,observedNonTarget:x.expectedNonTarget,externalIdle:true,now:1};
let n=0;function test(name,fn){fn();n++;console.log('PASS '+name);}
const claimed=()=>m.claim({ledger:m.enqueue([],x),...args});
const prepared=()=>m.prepare(claimed(),{owner:'runner',prospectiveManifest:x.candidateManifest,nonTarget:x.expectedNonTarget,code:x.candidateCode,syntax:true,namespace:true});
const started=()=>m.pushOnce(prepared(),{owner:'runner',immediateManifest:x.expectedManifest,immediateNonTarget:x.expectedNonTarget,externalIdle:true});
test('reviewed immutable request and duplicate refusal',()=>{assert.equal(m.enqueue([],x)[0].state,'WAITING');assert.throws(()=>m.enqueue(m.enqueue([],x),x),/DUPLICATE/);assert.throws(()=>m.enqueue([],{...x,approved:false}),/UNREVIEWED/);});
test('shared project active lease blocks central/K2 overlap',()=>{assert.throws(()=>m.claim({ledger:[m.request(x),{...m.request({...x,requestId:'B'}),state:'PUSH_STARTED'}],...args}),/LEASE_BUSY/);});
test('external mutation/manifest drift held',()=>{assert.equal(m.claim({ledger:m.enqueue([],x),...args,externalIdle:false}).state,'HELD_EXTERNAL_MUTATION');assert.equal(m.claim({ledger:m.enqueue([],x),...args,observedManifest:'drift'}).state,'HELD_MANIFEST_DRIFT');});
test('exact prospective target and non-target guard',()=>{assert.equal(prepared().state,'PREPARED');assert.equal(m.prepare(claimed(),{owner:'runner',prospectiveManifest:x.candidateManifest,nonTarget:'drift',code:x.candidateCode,syntax:true,namespace:true}).state,'HELD_PREFLIGHT');});
test('immediate prepush check and exactly one attempt',()=>{assert.equal(started().pushAttempts,1);assert.throws(()=>m.pushOnce(started(),{}),/REPEAT/);assert.equal(m.pushOnce(prepared(),{owner:'runner',immediateManifest:'drift',immediateNonTarget:x.expectedNonTarget,externalIdle:true}).state,'HELD_PREPUSH_DRIFT');});
test('independent verified readback exact; old/unknown no retry',()=>{assert.equal(m.readback(started(),{owner:'runner',manifest:x.candidateManifest,nonTarget:x.expectedNonTarget,code:x.candidateCode}).state,'VERIFIED');assert.equal(m.readback(started(),{owner:'runner',manifest:x.expectedManifest,nonTarget:x.expectedNonTarget}).state,'NOT_APPLIED_REVIEW_REQUIRED');assert.equal(m.readback(started(),{owner:'runner',manifest:'unknown',nonTarget:'unknown'}).state,'AMBIGUOUS_BLOCKED');});
test('pending cancellation explicit, active cancellation refused',()=>{assert.equal(m.pendingCancelled(m.request(x)).state,'PENDING_CANCELLED_REVIEW_REQUIRED');assert.throws(()=>m.pendingCancelled(started()),/CANCEL_ACTIVE/);});
console.log(n+' tests passed');