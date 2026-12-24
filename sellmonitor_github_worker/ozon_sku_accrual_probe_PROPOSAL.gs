/**
 * PROPOSAL ONLY: pure validation adapter for already authorized Apps Script
 * outer route. No SpreadsheetApp calls, no deployment, no native writes.
 * Expected ctx is constructed by owner-specific dispatcher from existing
 * exact target book mapping, not from caller body or public identifiers:
 * {cabinet:"1"|"2",nativeSkuRoster:[...],verifyDigest(canon,digest),
 * verifySignature(digest,observed,mode,sig),nowMs}
 */
function ozonSkuAccrualProbeProposal(body,ctx) {
  function need(v,k){if(!v)throw new Error("OZON_SKU_PROBE_"+k);}
  function count(v){need(Number.isSafeInteger(v)&&v>=0&&v<=10000000,"COUNT");return v;}
  function id(v){need(typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v),"ID");return v;}
  function money(v,nullable){if(nullable&&v===null)return null;need(typeof v==="string"&&/^-?(?:0|[1-9][0-9]{0,11})\.[0-9]{2}$/.test(v),"MONEY");let n=Number(v.replace(".",""));need(Number.isSafeInteger(n),"MONEY_SAFE");return n;}
  function day(v){need(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v),"DATE");let t=Date.parse(v+"T00:00:00Z");need(Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v,"DATE_REAL");return t;}
  function add(map,key,n){let next=(map.get(key)||0)+n;need(Number.isSafeInteger(next),"SUM_SAFE");map.set(key,next);}
  need(body&&ctx&&body.action==="publish_ozon_sku_accrual"&&body.mode==="PROBE","MODE");
  need(body.complete===true&&body.source==="OZON_SKU_ACCRUAL_V1"&&body.target_cabinet===ctx.cabinet&&["1","2"].includes(ctx.cabinet)&&Array.isArray(body.completed_accounts)&&body.completed_accounts.length===1&&body.completed_accounts[0]===ctx.cabinet,"CABINET");
  need(typeof body.observed_at==="string"&&/(?:Z|[+-]\d{2}:\d{2})$/.test(body.observed_at),"OBSERVED");
  let obs=Date.parse(body.observed_at);need(Number.isFinite(obs)&&Number.isFinite(ctx.nowMs)&&Math.abs(ctx.nowMs-obs)<=15*60*1000,"FRESHNESS");
  need(typeof body.source_digest==="string"&&/^[a-f0-9]{64}$/.test(body.source_digest)&&typeof body.signature==="string"&&/^[a-f0-9]{64}$/.test(body.signature),"SIGNATURE_SHAPE");
  need(typeof ctx.verifyDigest==="function"&&typeof ctx.verifySignature==="function","VERIFIER");
  need(ctx.verifyDigest(body.canonical,body.source_digest)===true&&ctx.verifySignature(body.source_digest,body.observed_at,"PROBE",body.signature)===true,"AUTH");
  let a=body.canonical;need(Array.isArray(a)&&a.length===8&&a[0]===body.source&&a[1]===ctx.cabinet,"CANONICAL");
  let start=day(a[2]),end=day(a[3]),today=new Date(obs+3*3600000).toISOString().slice(0,10),current=day(today),n=(end-start)/86400000+1;
  need(Number.isInteger(n)&&n>=1&&n<=31&&end<=current,"RANGE");
  let roster=a[4],days=a[5],rows=a[6],fees=a[7];
  need(Array.isArray(roster)&&roster.length>0&&roster.length<=20000&&Array.isArray(days)&&days.length===n&&Array.isArray(rows)&&rows.length<=12000&&Array.isArray(fees)&&fees.length<=60000,"BOUNDS");
  let own=new Set();for(let x of roster){id(x);need(!own.has(x),"DUP_ROSTER");own.add(x);}
  need(Array.isArray(ctx.nativeSkuRoster)&&ctx.nativeSkuRoster.length>0,"NATIVE_ROSTER_MISSING");
  let native=new Set();for(let x of ctx.nativeSkuRoster){x=id(String(x));need(!native.has(x)&&own.has(x),"NATIVE_ROSTER_MISMATCH");native.add(x);}
  let dmap=new Map(),dpost=new Map(),ditem=new Map(),dpc=new Map(),skuMap=new Map(),feeSum=new Map(),feeSeen=new Set(),sourceOnly=0,sourceRows=0;
  for(let i=0;i<days.length;i++){
    let r=days[i];need(Array.isArray(r)&&r.length===20&&day(r[0])===start+i*86400000,"DAY_ROW");
    let state=r[0]===today?"CURRENT_PARTIAL":"OBSERVED_CLOSED_NOT_FINAL";need(r[1]===state,"DAY_STATE");
    for(let j=2;j<=6;j++)count(r[j]);count(r[18]);count(r[19]);need(r[2]===r[3]+r[4]+r[5]+r[6]&&r[18]<=r[3]&&r[19]<=r[4],"DAY_COUNTS");
    let m=r.slice();for(let j=7;j<=17;j++)m[j]=money(r[j],false);
    need(m[7]===m[8]+m[9]+m[10]+m[11]&&m[8]===m[12]+m[13]&&m[9]===m[14]+m[15]&&m[10]===m[16]&&m[11]===m[17],"DAY_RECONCILE");
    dmap.set(r[0],m);sourceRows+=r[2];need(Number.isSafeInteger(sourceRows),"SOURCE_COUNT");
  }
  for(let r of rows){
    need(Array.isArray(r)&&r.length===23&&dmap.has(r[0])&&own.has(id(r[1])),"SKU_ROW");
    let key=r[0]+"|"+r[1];need(!skuMap.has(key),"DUP_SKU_DAY");if(!native.has(r[1]))sourceOnly++;
    for(let j of [2,3,4,11,12,13,14,15,16,17,18,19,20,21])count(r[j]);
    let pt=money(r[5],false),it=money(r[6],false),sa=money(r[7],true),co=money(r[8],true),de=money(r[9],true),re=money(r[10],false),st=money(r[22],false);
    need((r[11]===0)===(sa===null)&&(r[12]===0)===(co===null)&&(r[13]===0)===(de===null),"COMPONENT_COVERAGE");
    for(let j of [11,12,13,18,19,20,21])need(r[j]<=r[2],"POSTING_COUNT");
    need(r[3]<=r[4]&&pt===(sa||0)+(co||0)+(de||0)+re&&st===pt+it,"SKU_RECONCILE");
    skuMap.set(key,{item:it,leaves:r[4]});add(dpost,r[0],pt);add(ditem,r[0],it);add(dpc,r[0],r[2]);
  }
  for(let r of fees){
    need(Array.isArray(r)&&r.length===4&&dmap.has(r[0]),"FEE_ROW");id(r[1]);id(r[2]);
    let key=r[0]+"|"+r[1],fkey=key+"|"+r[2];need(skuMap.has(key)&&!feeSeen.has(fkey),"FEE_KEY");feeSeen.add(fkey);add(feeSum,key,money(r[3],false));
  }
  for(let [key,o] of skuMap){need((feeSum.get(key)||0)===o.item,"FEE_RECONCILE");if(o.leaves===0)need(!feeSum.has(key),"FEE_WITHOUT_LEAF");else need(feeSum.has(key),"FEE_MISSING");}
  for(let [d,m] of dmap){need((dpost.get(d)||0)===m[12]&&(ditem.get(d)||0)===m[14]&&(dpc.get(d)||0)+m[18]===m[3],"NATIVE_DAY_RECONCILE");}
  // PROBE deliberately returns only counts/digest over the existing protected
  // response. No phase can write any existing or new sheet.
  return {ok:true,action:body.action,cabinet:ctx.cabinet,source_digest:body.source_digest,probe:true,native_writes:0,source_rows:sourceRows,day_rows:days.length,sku_day_rows:rows.length,fee_rows:fees.length,source_only_sku_day_rows:sourceOnly,roster_verified:true,profit_claimed:false};
}
if(typeof module!=="undefined")module.exports={ozonSkuAccrualProbeProposal};
