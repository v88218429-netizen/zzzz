const COHORT_CONFIG_=Object.freeze({book:"__SANYCH_RNP_BOOK__",hash:"__SANYCH_RNP_HASH__"});
function cohortAuthorized_(secret){
  if(typeof secret!=="string"||! /^[A-Za-z0-9_-]{32,120}$/.test(secret))return false;
  const actual=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,secret,Utilities.Charset.UTF_8)
    .map(x=>("0"+(x&255).toString(16)).slice(-2)).join("");
  let diff=0;for(let i=0;i<64;i++) diff|=actual.charCodeAt(i)^COHORT_CONFIG_.hash.charCodeAt(i);
  return diff===0;
}
function doPost(e){
  const out=x=>ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);
  try{
    const raw=e?.postData?.contents;
    if(typeof raw!=="string"||raw.length>2200000)return out({ok:false,error:"BAD_REQUEST"});
    const p=JSON.parse(raw);
    if(!cohortAuthorized_(p?.token))return out({ok:false,error:"UNAUTHORIZED"});
    if(!["cohort_99_health","cohort_99_probe","cohort_99_refresh"].includes(p.action))return out({ok:false,error:"ACTION_NOT_ALLOWED"});
    const book=SpreadsheetApp.openById(COHORT_CONFIG_.book);
    if(p.action==="cohort_99_health"){
      const tab=book.getSheets().find(s=>s.getSheetId()===990029&&s.getName()==="99_Выкуп_по_заказам");
      if(!tab||tab.getLastColumn()!==20||tab.getLastRow()<2)throw Error("TAB_SCOPE");
      return out({ok:true,action:p.action,native:true});
    }
    const result=sanychCohort99_(book,p.payload,p.action==="cohort_99_probe");
    return out({ok:true,action:p.action,result});
  }catch(err){
    const reason=String(err?.message||"");
    return out({ok:false,error:/^[A-Z_]{1,60}$/.test(reason)?reason:"NATIVE_SCOPE_NOT_AUTHORIZED"});
  }
}