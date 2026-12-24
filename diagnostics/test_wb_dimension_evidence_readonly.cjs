'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {collectEvidence,deadlineFromVerifiedPublication}=require('./wb_dimension_evidence_readonly.cjs');
const a='2026-01-01T00:00:00Z',b='2026-01-31T23:59:59Z',m='2026-01-05T00:00:00Z',p='2026-01-15T00:00:00Z';
const measurement=(id=11,nm=123)=>({nmId:nm,dimId:id,dt:m,width:10,length:20,height:30,volume:6,photoUrls:['https://example.invalid/synthetic']});
const penalty=(id=11,nm=123)=>({nmId:nm,dimId:id,dtBonus:p,dateStart:m,dateEnd:'2026-01-20T00:00:00Z',isValid:true,isValidDt:m,width:10,length:20,height:30,volume:6,widthSup:10,lengthSup:10,heightSup:30,volumeSup:3,prcOver:200,penaltyAmount:100,reversalAmount:0,photoUrls:['https://example.invalid/synthetic']});
function setup(ms=[],ps=[],custom){
 const calls=[],waits=[];
 const transport=async(url,opt)=>{const u=new URL(url);assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');assert.equal(opt.headers.Authorization,'synthetic-only');calls.push(u);const kind=u.pathname.endsWith('warehouse-measurements')?'m':'p';
 if(custom)return custom(kind,u);const all=kind==='m'?ms:ps;return {status:200,json:async()=>({data:{total:all.length,reports:all.slice(Number(u.searchParams.get('offset')),Number(u.searchParams.get('offset'))+Number(u.searchParams.get('limit')))}})}};
 const args={transport,token:'synthetic-only',verifiedAccount:'synthetic-account',targetAccount:'synthetic-account',nmId:123,dateFrom:a,dateTo:b,wait:async(ms)=>waits.push(ms),limit:1};
 return {calls,waits,args};
}
test('exact target, complete pages, private fields only, dimId relationship and separate dates',async()=>{
 const x=setup([measurement(),measurement(12,999)],[penalty(),penalty(15),penalty(25,999)]);
 const v=await collectEvidence(x.args);assert.equal(v.measurement.total,2);assert.equal(v.penalty.total,3);assert.equal(v.measurement.rows.length,1);assert.equal(v.penalty.rows.length,2);
 assert.equal(v.joined[0].exactDimIdMatch,true);assert.equal(v.joined[1].exactDimIdMatch,false);
 assert.equal(v.joined[0].penalty.cardAtAssessment.volume,3);assert.equal(v.joined[0].penalty.measured.volume,6);
 assert.equal(v.joined[0].penalty.dateStart,m);assert.equal(v.joined[0].penalty.dtBonus,p);
 assert.equal(v.joined[0].penalty.photoCount,1);assert.equal(v.reportPublicationAt,null);assert.equal(v.repeatMeasurementDeadline,null);
 assert(!JSON.stringify(v).includes('example.invalid'));assert(!JSON.stringify(v).includes('999'));
 assert.equal(x.calls.length,5);assert.equal(x.waits.length,4);assert(x.waits.every(x=>x>=61000));
});
test('unverified account rejected before network',async()=>{const x=setup();await assert.rejects(collectEvidence({...x.args,targetAccount:'different'}),/ACCOUNT_NOT_VERIFIED/);assert.equal(x.calls.length,0);});
test('402/403/429 fail without guessing/charging or retries',async()=>{for(const status of [402,403,429]){const x=setup([],[],async()=>({status}));await assert.rejects(collectEvidence(x.args),new RegExp('WB_HTTP_'+status));assert.equal(x.calls.length,1);}});
test('changing totals prevents partial result',async()=>{const x=setup([],[],async(_k,u)=>({status:200,json:async()=>({data:{total:Number(u.searchParams.get('offset'))===0?2:3,reports:[measurement(Number(u.searchParams.get('offset'))+1)]}})}));await assert.rejects(collectEvidence(x.args),/TOTAL_CHANGED/);});
test('invalid duplicates stop instead of deduplicating charge rows',async()=>{const x=setup([measurement(),measurement()],[]);await assert.rejects(collectEvidence(x.args),/AMBIGUOUS_DUPLICATE_TARGET_ROW/);});
test('missing period fields stay null and old measurement is not required',async()=>{const q=penalty(18);delete q.dateStart;delete q.dateEnd;delete q.photoUrls;const x=setup([],[q]);let v=await collectEvidence(x.args);assert.equal(v.penalty.rows[0].dateStart,null);assert.equal(v.penalty.rows[0].dateEnd,null);assert.equal(v.penalty.rows[0].photoCount,null);assert.equal(v.joined[0].exactDimIdMatch,false);});
test('pagination cannot return incomplete rows',async()=>{const x=setup([],[],async()=>({status:200,json:async()=>({data:{total:3,reports:[]}})}));await assert.rejects(collectEvidence(x.args),/INCOMPLETE_REPORT/);});
test('publication deadline only after actual date is provided',()=>{assert.equal(deadlineFromVerifiedPublication(null),null);assert.equal(deadlineFromVerifiedPublication('2026-12-24'),'2026-12-31');assert.throws(()=>deadlineFromVerifiedPublication('2026-02-31'),/INVALID_PUBLICATION_DATE/);});
