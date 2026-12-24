'use strict';
// Pure design for the shared bound Apps Script project. No GitHub/clasp/API calls.
// All code-mutating workflows must join one non-canceling running group; a
// separate explicit reviewed request ledger prevents silent pending replacement.
const HEX=/^[a-f0-9]{64}$/,SHA=/^[a-f0-9]{40}$/;
function fail(x){throw new Error(x);}
function request(x){
 if(!x||!x.requestId||x.project!=='WB_OS_BOUND_PROJECT'||!SHA.test(x.reviewedHead)||
    !HEX.test(x.expectedManifest)||!HEX.test(x.expectedNonTarget)||!HEX.test(x.candidateManifest)||
    !HEX.test(x.candidateCode)||x.approved!==true)fail('UNREVIEWED_DEPLOY_REQUEST');
 return {...x,state:'WAITING',pushAttempts:0};
}
function enqueue(ledger,x){
 if(ledger.some(r=>r.requestId===x.requestId))fail('DUPLICATE_REQUEST');
 return [...ledger,request(x)];
}
function claim({ledger,requestId,owner,observedManifest,observedNonTarget,externalIdle,now}){
 let r=ledger.find(x=>x.requestId===requestId);
 if(!r||r.state!=='WAITING'||!owner||!Number.isFinite(now))fail('CLAIM_INVALID');
 if(ledger.some(x=>['CLAIMED','PREPARED','PUSH_STARTED','AMBIGUOUS_BLOCKED'].includes(x.state)))fail('PROJECT_LEASE_BUSY');
 if(externalIdle!==true)return {...r,state:'HELD_EXTERNAL_MUTATION'};
 if(observedManifest!==r.expectedManifest||observedNonTarget!==r.expectedNonTarget)return {...r,state:'HELD_MANIFEST_DRIFT'};
 return {...r,state:'CLAIMED',owner,claimedAt:now};
}
function prepare(r,{owner,prospectiveManifest,nonTarget,code,syntax,namespace}){
 if(r.state!=='CLAIMED'||r.owner!==owner)fail('DEPLOY_LEASE_FENCE');
 if(prospectiveManifest!==r.candidateManifest||nonTarget!==r.expectedNonTarget||code!==r.candidateCode||syntax!==true||namespace!==true)
  return {...r,state:'HELD_PREFLIGHT'};
 return {...r,state:'PREPARED'};
}
function pushOnce(r,{owner,immediateManifest,immediateNonTarget,externalIdle}){
 if(r.state!=='PREPARED'||r.owner!==owner||r.pushAttempts!==0)fail('PUSH_REPEAT_REFUSED');
 if(externalIdle!==true||immediateManifest!==r.expectedManifest||immediateNonTarget!==r.expectedNonTarget)
  return {...r,state:'HELD_PREPUSH_DRIFT'};
 return {...r,state:'PUSH_STARTED',pushAttempts:1};
}
function readback(r,{owner,manifest,nonTarget,code}){
 if(r.state!=='PUSH_STARTED'||r.owner!==owner||r.pushAttempts!==1)fail('READBACK_INVALID');
 if(manifest===r.candidateManifest&&nonTarget===r.expectedNonTarget&&code===r.candidateCode)
  return {...r,state:'VERIFIED'};
 if(manifest===r.expectedManifest&&nonTarget===r.expectedNonTarget)
  return {...r,state:'NOT_APPLIED_REVIEW_REQUIRED'};
 return {...r,state:'AMBIGUOUS_BLOCKED'}; // never blind retry or auto-rollback
}
function pendingCancelled(r){
 if(r.state!=='WAITING')fail('CANCEL_ACTIVE_REFUSED');
 return {...r,state:'PENDING_CANCELLED_REVIEW_REQUIRED'};
}
module.exports={request,enqueue,claim,prepare,pushOnce,readback,pendingCancelled};