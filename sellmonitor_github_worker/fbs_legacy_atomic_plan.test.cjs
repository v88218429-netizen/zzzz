'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {build,verify,classifyAmbiguous,nextBatchSize}=require('./fbs_legacy_atomic_plan.cjs');
const grid={allocated:100000,orderSheet:11,historySheet:12,orderRows:10,orderCols:59,orderLast:10,historyRows:20,historyCols:19,historyLast:20,cellLimit:11000000,reserve:10000,orderTailExact:true,historyTailExact:true,idIndexUnique:true};
const stamp=46000.5,created=45999;
const n={id:'123456789',row:4,created,seller:'complete',wb:'waiting',human:'Передан в доставку / WB ожидает заказ',article:'SYNTHETIC',v:46000,w:46000};
const o={id:n.id,created,seller:'complete',wb:'sold',article:n.article,observed:stamp,source:'WB_STATUS_API_OBSERVED',expectedPrior:{seller:n.seller,wb:n.wb}};
const input=(overrides={})=>({mode:'DRY_ONLY',client:'SANYCH',grid,native:[n],observations:[o],priorEvents:[],...overrides});
const newRow=()=>{const r=Array(45).fill('');r[0]='123456780';r[1]=created;r[4]='new';r[5]='waiting';r[6]='Новый / WB ожидает заказ';r[7]='SYNTHETIC NEW';r[21]=stamp;r[22]=stamp;r[32]='GITHUB_WB_FBS';return r;};
const ins={id:'123456780',created,seller:'new',wb:'waiting',observed:stamp,source:'GITHUB_WB_FBS',absentProven:true,insertRow:newRow()};
test('state changes and event in one batch; only exact mutable existing columns',()=>{
 const p=build(input());assert.equal(p.stats.nativeBatchCalls,1);assert.equal(p.stats.changed,1);assert.equal(p.stats.events,1);
 assert.deepEqual(p.requests.map(r=>Object.keys(r)[0]),['appendDimension','updateCells','updateCells','updateCells']);
 const updates=p.requests.filter(r=>r.updateCells).map(r=>r.updateCells.start);
 assert.deepEqual(updates,[{sheetId:11,rowIndex:3,columnIndex:4},{sheetId:11,rowIndex:3,columnIndex:21},{sheetId:12,rowIndex:20,columnIndex:0}]);
 assert.equal(p.events[0][10],'Передан в доставку / Продан · наблюдение API, не точная дата события');
 assert.equal(verify(p,{state:p.expected,history:p.events}).ok,true);
});
test('new order and history append with combined preflight, exact full insert readback',()=>{
 const p=build(input({observations:[o,ins]}));assert.equal(p.stats.inserted,1);assert.equal(p.stats.changed,1);assert.equal(p.stats.events,2);assert.equal(p.stats.addedCells,59+2*19);
 assert.equal(p.requests[0].appendDimension.sheetId,11);assert.equal(p.requests[1].appendDimension.sheetId,12);
 const e=p.expected.find(x=>x.id===ins.id);assert.equal(e.row,11);assert.equal(e.insertRow.length,45);
 assert.equal(verify(p,{state:p.expected,history:p.events}).ok,true);
 const wrong=p.expected.map(x=>x.id===ins.id?{...x,insertRow:x.insertRow.map((v,i)=>i===8?'bad':v)}:x);
 assert.throws(()=>verify(p,{state:wrong,history:p.events}),/READBACK_INSERT/);
});
test('capacity and exact native proof fail before any batch; zero growth permitted',()=>{
 assert.throws(()=>build(input({grid:{...grid,allocated:10999990}})),/CAPACITY/);
 assert.throws(()=>build(input({grid:{...grid,orderTailExact:false}})),/GRID/);
 assert.throws(()=>build(input({grid:{...grid,idIndexUnique:false}})),/GRID/);
 const p=build(input({grid:{...grid,allocated:11000001,historyRows:21}}));assert.equal(p.stats.addedCells,0);
 assert.throws(()=>build(input({observations:[{...ins,absentProven:false}]})),/INSERT_PROOF/);
});
test('unchanged and exact observed replay do not touch W or append history',()=>{
 const p=build(input({observations:[{...o,wb:n.wb,expectedPrior:undefined}]}));assert.equal(p.stats.unchanged,1);assert.equal(p.requests.length,0);
 const a=build(input()),native=[{...n,seller:o.seller,wb:o.wb,v:stamp,w:stamp}];
 const b=build(input({native,priorEvents:a.events}));assert.equal(b.stats.replay,1);assert.equal(b.stats.events,0);assert.equal(b.requests.length,0);
 assert.throws(()=>build(input({native})),/REPLAY_EVENT_MISSING/);
});
test('duplicate IDs, wrong order date, stale observation, terminal regression, history conflicts rejected',()=>{
 assert.throws(()=>build(input({observations:[o,o]})),/OBSERVATION/);
 assert.throws(()=>build(input({native:[n,{...n,row:5}]})),/NATIVE_STATE/);
 assert.throws(()=>build(input({observations:[{...o,created:created+1}]})),/NATIVE_ID_DATE/);
 assert.throws(()=>build(input({observations:[{...o,observed:45999.5}]})),/STALE/);
 assert.throws(()=>build(input({native:[{...n,wb:'sold'}],observations:[{...o,wb:'waiting'}]})),/TERMINAL_REGRESSION/);
 const p=build(input());assert.throws(()=>build(input({priorEvents:p.events})),/PREEXISTING_EVENT_WITH_OLD_STATE/);
 assert.throws(()=>verify(p,{state:p.expected,history:[...p.events,...p.events]}),/READBACK_HISTORY/);
});
test('ambiguous commit: exact success, exact unchanged, or halt; no blind retry',()=>{
 const p=build(input({observations:[o,ins]}));const before=[{...n},{row:11,blankVerified:true}],stable={sameLease:true,nativeSnapshotStable:true};
 assert.equal(classifyAmbiguous(p,{...stable,state:p.expected,history:p.events}),'COMMITTED_VERIFIED');
 assert.equal(classifyAmbiguous(p,{...stable,state:before,history:[]}),'NOT_COMMITTED_VERIFIED');
 assert.equal(classifyAmbiguous(p,{...stable,state:p.expected,history:[]}),'AMBIGUOUS_HALT');
 assert.equal(classifyAmbiguous(p,{...stable,state:before,history:p.events}),'AMBIGUOUS_HALT');
 assert.equal(classifyAmbiguous(p,{...stable,sameLease:false,state:before,history:[]}),'AMBIGUOUS_HALT');
 assert.equal(classifyAmbiguous(p,{...stable,state:[n,{row:11}],history:[]}),'AMBIGUOUS_HALT');
});
test('only measured successful actual canary telemetry permits larger batch',()=>{
 assert.equal(nextBatchSize(20,[]),20);
 assert.equal(nextBatchSize(20,[{ok:true,elapsedMs:1000}]),20);
 assert.equal(nextBatchSize(20,[1,2,3].map(()=>({ok:true,elapsedMs:50000}))),25);
 assert.equal(nextBatchSize(20,[{ok:false,elapsedMs:2000}]),10);
 assert.equal(nextBatchSize(20,[{ok:true,elapsedMs:180000}]),10);
});
