"""Immutable read-only Sanych caller/clock/lease snapshot wrapper."""
from pathlib import Path
import json
import re
def patch(text, expected_script):
    if not re.fullmatch(r'[A-Za-z0-9_-]{20,100}', expected_script):
        raise ValueError('scope script id unverified')
    if 'WB_SANYCH_DRIVER_SELF_CHECK_V1' not in text:raise ValueError('unexpected worker')
    for old,new in (('function doGet(e) {','function sanychDiagnosticsLegacyGet_(e) {'),('function doPost(e) {','function sanychDiagnosticsLegacyPost_(e) {')):
        if text.count(old)!=1:raise ValueError('exact entrypoint anchor unavailable')
        text=text.replace(old,new,1)
    logic=Path(__file__).with_name('sanych_vendor_readonly_envelope.js').read_text()
    start='function sellmonitorGithubEnsureClientAuth_(spreadsheetId) {'
    end='function sellmonitorGithubSetControl_('
    configured=re.search(r"sanych_wb:\s*\{spreadsheetId:'([A-Za-z0-9_-]+)',storeId:'sanych_wb',shopKey:'ap',storeName:'[^']+',accountId:(\d+)\}",text)
    if not configured or text.count(start)!=1 or text.count(end)!=1:
        raise ValueError('existing_exact_scoped_oauth_resolver_unverified')
    legacy_marker="legacyKeysByClient["+repr(configured.group(1))+"] = ["
    if text.count(legacy_marker)!=1:
        raise ValueError('existing_scoped_legacy_allowlist_unverified')
    legacy_scope=text.split(legacy_marker,1)[1].split('];',1)[0]
    if not all(repr('SM_INNER_MCP_'+key) in legacy_scope for key in ('ACCESS_TOKEN','REFRESH_TOKEN','CLIENT_ID','EXPIRES_AT','TOKEN_ENDPOINT')):
        raise ValueError('existing_scoped_legacy_allowlist_unverified')
    scope_bind=json.dumps({'spreadsheetId':configured.group(1),'accountId':int(configured.group(2))})
    source=text.split(start,1)[1].split(end,1)[0].strip()
    unrelated="    legacy_alias: Boolean(props.getProperty('SM_MCP_ACCESS_TOKEN')),\n"
    if source.count(unrelated)!=1 or source.count("'grant_type=refresh_token&refresh_token='")!=1:
        raise ValueError('expected_existing_refresh_body_unverified')
    source=source.replace(unrelated,'')
    logic+='\nfunction sanychScopedExistingOAuthRefreshV1_(spreadsheetId) {'+source+'\n'

    scope='const SANYCH_DIAGNOSTIC_PROJECT_V1='+json.dumps(expected_script)+';const SANYCH_DIAGNOSTIC_STORE_V1='+scope_bind+';'
    return text+'\n'+logic+'\n'+scope+'''
function sanychReadonlyDiagnosticSurfaceV1_(){
  try{
    var url=String(ScriptApp.getService().getUrl()||'');
    if(/^https:\\/\\/script\\.google\\.com\\//.test(url)&&/\\/dev$/.test(url))return 'legacy_dev';
    if(/^https:\\/\\/script\\.google\\.com\\//.test(url)&&/\\/exec$/.test(url))return 'diagnostic_exec';
  }catch(ignored){}
  return 'unknown';
}
function doGet(e){
  if(sanychReadonlyDiagnosticSurfaceV1_()==='legacy_dev')return sanychDiagnosticsLegacyGet_(e);
  return sellmonitorGithubWebJson_({ok:false,error:'unsupported'});
}
function doPost(e){
  var surface=sanychReadonlyDiagnosticSurfaceV1_();
  if(surface==='legacy_dev')return sanychDiagnosticsLegacyPost_(e);
  if(surface!=='diagnostic_exec')return sellmonitorGithubWebJson_({ok:false,error:'unsupported'});
  try{
    var t=e&&e.postData&&String(e.postData.contents||'');
    if(!t||t.length>1200)return sellmonitorGithubWebJson_({ok:false,error:'invalid_request'});
    var b=JSON.parse(t);
    sellmonitorGithubWebAuth_(b.token,'sanych_vendor_readonly_envelope_v1');
    if(Object.keys(b).some(function(k){return ['token','action'].indexOf(k)<0;}))
      return sellmonitorGithubWebJson_({ok:false,error:'invalid_request'});
    if(b.action==='sanych_readonly_ping')return sellmonitorGithubWebJson_({ok:true,scope:'sanych_wb',read_only:true});
    if(b.action!=='sanych_vendor_envelope_once')return sellmonitorGithubWebJson_({ok:false,error:'invalid_scope'});
    var result=sanychVendorEnvelopeReadV1_();
    return sellmonitorGithubWebJson_({ok:true,result:result,read_only:true});
  }catch(err){
    var code=String(err&&err.message||'');
    return sellmonitorGithubWebJson_({ok:false,error:/^(PROJECT|SCOPE|BUSY|BUSY_AFTER_REFRESH|AUTH|AUTH_REFRESH|OWNER|INITIALIZE|RPC|HTTP[0-9]{3})$/.test(code)?code:'request_refused'});
  }
}
'''.replace('sanychReadonlyOwnerClockProbeV1_','sanychReadonlyOwnerClockProbeV1')
if __name__=='__main__':
    import sys
    a,b=map(Path,sys.argv[1:3])
    b.write_text(patch(a.read_text(),sys.argv[3]))
