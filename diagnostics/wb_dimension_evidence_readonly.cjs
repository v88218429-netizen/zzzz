'use strict';
// Pure, read-only evidence adapter. This module has no CLI, secret access, publication,
// logging, persistence, or live workflow. An authorized private caller must provide
// its exact seller identity and target article; CI uses a synthetic transport only.
const HOST='https://seller-analytics-api.wildberries.ru';
const PATHS={measurement:'/api/analytics/v1/warehouse-measurements',penalty:'/api/analytics/v1/measurement-penalties'};
const stop=(code)=>{throw new Error(code);};
const id=(v)=>{if(!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v))||Number(v)<=0)stop('INVALID_ID');return String(v);};
const ts=(v,required=false)=>{if(v===null||v===undefined||v===''){if(required)stop('MISSING_TIMESTAMP');return null;}if(typeof v!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))stop('INVALID_TIMESTAMP');return v;};
const num=(v,required=false)=>{if(v===null||v===undefined||v===''){if(required)stop('MISSING_NUMBER');return null;}if(typeof v!=='number'||!Number.isFinite(v))stop('INVALID_NUMBER');return v;};
const stable=(v)=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(stable).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
function dims(row,suffix=''){return Object.fromEntries(['width','length','height','volume'].map(k=>{const x=num(row[k+suffix]);if(x!==null&&x<0)stop('NEGATIVE_DIMENSION');return [k,x];}));}
function photos(row){if(row.photoUrls===undefined||row.photoUrls===null)return null;if(!Array.isArray(row.photoUrls)||row.photoUrls.some(x=>typeof x!=='string'||!/^https:\/\//.test(x)))stop('INVALID_PHOTOS');return row.photoUrls.length;}
function shape(kind,row,target){
  if(id(row.nmId)!==target)stop('SCOPE_MISMATCH');
  const common={nmId:target,dimId:id(row.dimId),measured:dims(row),photoCount:photos(row)};
  if(kind==='measurement')return {...common,measuredAt:ts(row.dt,true)};
  const dateStart=ts(row.dateStart),dateEnd=ts(row.dateEnd);
  if(dateStart&&dateEnd&&Date.parse(dateStart)>Date.parse(dateEnd))stop('INVALID_COEFFICIENT_PERIOD');
  if(row.isValid!==undefined&&row.isValid!==null&&typeof row.isValid!=='boolean')stop('INVALID_VALIDITY');
  return {...common,cardAtAssessment:dims(row,'Sup'),percentOfCardVolume:num(row.prcOver),dtBonus:ts(row.dtBonus,true),isValid:row.isValid??null,decisionAt:ts(row.isValidDt),dateStart,dateEnd,penaltyAmount:num(row.penaltyAmount,true),reversalAmount:num(row.reversalAmount)};
}
async function collectOne(kind,{transport,token,target,dateFrom,dateTo,wait,limit,maxPages,pauseMs}){
  let offset=0,total=null,pages=0;const matches=[],seen=new Set();
  for(let i=0;i<maxPages;i++){
    if(i>0)await wait(pauseMs);
    const u=new URL(HOST+PATHS[kind]);
    u.searchParams.set('dateFrom',dateFrom);u.searchParams.set('dateTo',dateTo);
    u.searchParams.set('limit',String(limit));u.searchParams.set('offset',String(offset));
    let r;try{r=await transport(u.toString(),{method:'GET',headers:{Authorization:token},redirect:'error'});}catch{stop('TRANSPORT_FAILED');}
    if(!r||r.status!==200){if([400,401,402,403,429].includes(r?.status))stop('WB_HTTP_'+r.status);stop('WB_HTTP_ERROR');}
    let payload;try{payload=await r.json();}catch{stop('INVALID_JSON');}
    const data=payload?.data;
    if(!data||!Array.isArray(data.reports)||!Number.isSafeInteger(data.total)||data.total<0||data.reports.length>limit)stop('INVALID_REPORT_SHAPE');
    if(total!==null&&total!==data.total)stop('TOTAL_CHANGED');total=data.total;pages++;
    for(const raw of data.reports){
      if(!raw||typeof raw!=='object'||Array.isArray(raw))stop('INVALID_REPORT_ROW');
      // Keep other articles out of the result, regardless of report scope.
      if(id(raw.nmId)!==target)continue;
      const key=stable(raw);if(seen.has(key))stop('AMBIGUOUS_DUPLICATE_TARGET_ROW');seen.add(key);
      const item=shape(kind,raw,target);
      const stamp=kind==='measurement'?item.measuredAt:item.dtBonus;
      if(Date.parse(stamp)<Date.parse(dateFrom)||Date.parse(stamp)>Date.parse(dateTo))stop('TARGET_DATE_OUTSIDE_WINDOW');
      matches.push(item);
    }
    offset+=data.reports.length;
    if(offset===total)return {complete:true,total,pages,rows:matches};
    if(offset>total||data.reports.length===0)stop('INCOMPLETE_REPORT');
  }
  stop('PAGE_LIMIT_INCOMPLETE');
}
async function collectEvidence({transport,token,verifiedAccount,targetAccount,nmId,dateFrom,dateTo,wait,limit=1000,maxPages=8,pauseMs=61000}){
  if(typeof transport!=='function'||typeof wait!=='function'||typeof token!=='string'||!token)stop('MISSING_PRIVATE_TRANSPORT');
  // Identity must be independently verified by the authorized owner-side caller.
  // Never infer account identity from the article appearing in a report.
  if(typeof verifiedAccount!=='string'||!verifiedAccount||verifiedAccount!==targetAccount)stop('ACCOUNT_NOT_VERIFIED');
  const target=id(nmId);ts(dateFrom,true);ts(dateTo,true);if(Date.parse(dateFrom)>Date.parse(dateTo)||Date.parse(dateTo)-Date.parse(dateFrom)>92*86400000)stop('INVALID_WINDOW');
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>100||pauseMs<61000)stop('INVALID_PAGINATION');
  const args={transport,token,target,dateFrom,dateTo,wait,limit,maxPages,pauseMs};
  const measurement=await collectOne('measurement',args);
  await wait(pauseMs);const penalty=await collectOne('penalty',args);
  const known=new Map();for(const x of measurement.rows){let arr=known.get(x.dimId)||[];arr.push(x);known.set(x.dimId,arr);}
  return {complete:true,measurement,penalty,joined:penalty.rows.map(p=>({penalty:p,measurementCandidates:known.get(p.dimId)||[],exactDimIdMatch:(known.get(p.dimId)||[]).length===1})),reportPublicationAt:null,repeatMeasurementDeadline:null};
}
// The legal deadline is not derivable from API dt/dtBonus/isValidDt/dateStart/dateEnd.
// This helper only calculates a date after an independently verified report publication date.
function deadlineFromVerifiedPublication(date){if(date===null||date===undefined||date==='')return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))stop('INVALID_PUBLICATION_DATE');const t=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==date)stop('INVALID_PUBLICATION_DATE');return new Date(t+7*86400000).toISOString().slice(0,10);}
module.exports={collectEvidence,deadlineFromVerifiedPublication};
