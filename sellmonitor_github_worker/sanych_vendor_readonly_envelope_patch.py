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
    scope='const SANYCH_DIAGNOSTIC_PROJECT_V1='+json.dumps(expected_script)+';'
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
    return sellmonitorGithubWebJson_({ok:false,error:/^(PROJECT|SCOPE|BUSY|AUTH|INITIALIZE|RPC|HTTP[0-9]{3})$/.test(code)?code:'request_refused'});
  }
}
'''.replace('sanychReadonlyOwnerClockProbeV1_','sanychReadonlyOwnerClockProbeV1')
if __name__=='__main__':
    import sys
    a,b=map(Path,sys.argv[1:3])
    b.write_text(patch(a.read_text(),sys.argv[3]))
