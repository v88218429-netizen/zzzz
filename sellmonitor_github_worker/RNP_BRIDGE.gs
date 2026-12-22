/** Dedicated owner deployment of the reviewed Sanych helpers; no generic Sheets bridge. */
const RNP_CONFIG_ = Object.freeze({
  book:'__SANYCH_RNP_BOOK__',
  hash:'__SANYCH_RNP_HASH__'
});
const SMC_WB_INNER_SUMMARY_V1 = Object.freeze({stores:{sanych_wb:{id:RNP_CONFIG_.book}}});
function sanychBridgeHash_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8)
    .map(x=>('0'+(x&255).toString(16)).slice(-2)).join('');
}
function sanychBridgeAuth_(token) {
  if(typeof token!=='string'||token.length<24||token.length>1024||!/[a-f0-9]{64}/.test(RNP_CONFIG_.hash))return false;
  const got=sanychBridgeHash_(token), desired=RNP_CONFIG_.hash;
  let dif=0;
  for(let i=0;i<64;i++)dif|=got.charCodeAt(i)^desired.charCodeAt(i);
  return dif===0;
}
function doPost(e) {
  function output(x){return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);}
  try{
    const raw=e?.postData?.contents;
    if(typeof raw!=='string'||raw.length>180000)return output({ok:false,error:'BAD_REQUEST'});
    const body=JSON.parse(raw);
    if(!body||!sanychBridgeAuth_(body.token))return output({ok:false,error:'UNAUTHORIZED'});
    if(body.action==='sanych_rnp_traffic_v1')return output(sellmonitorGithubSanychRnpTrafficV1_(body));
    if(body.action==='sanych_rnp_finance_v1')return output(sellmonitorGithubSanychRnpFinanceV1_(body));
    if(body.action==='sanych_rnp_health_v1')return output({ok:true,action:body.action,app:'SANYCH_RNP_BRIDGE_V1'});
    return output({ok:false,error:'ACTION_NOT_ALLOWED'});
  }catch(e){
    const reason=String(e?.message||'');
    return output({ok:false,error:/^SANYCH_RNP_[A-Z_]{1,80}$/.test(reason)?reason:'EXECUTION_FAILED'});
  }
}
