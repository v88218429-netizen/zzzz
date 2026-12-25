/* Build isolated Apps Script fragment only. No deploy. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const here=__dirname;
const model=fs.readFileSync(path.join(here,'ozon_dom_current_source_projection_shadow.cjs'),'utf8');
const adapter=fs.readFileSync(path.join(here,'ozon_dom_current_projection_native_adapter_shadow.cjs'),'utf8');
function build(model,adapter){
 return [
 '/* SHADOW ONLY — integrate only after explicit reviewer approval. */',
 'var OZDOM_CURRENT_SOURCE_V1 = (function(){',
 '  var model = (function(){var module={exports:{}};',model,'return module.exports;})();',
 '  return (function(require){var module={exports:{}};',adapter,'return module.exports;})(function(name){if(name!=="./ozon_dom_current_source_projection_shadow.cjs")throw Error("OZDOM_MODULE");return model;});',
 '})();',
 'function ozDomCurrentProjectionOnly_(body){',
 '  var cfg=SMC_OZON_LIGHT_V1["1"];',
 '  return OZDOM_CURRENT_SOURCE_V1.executeDomProjection(body,{',
 '    Sheets:Sheets,targetId:cfg.id,',
 '    today:function(){return Utilities.formatDate(new Date(),"Europe/Moscow","yyyy-MM-dd");},',
 '    now:function(){return Date.now();},digest:sellmonitorGithubSha256Hex_,',
 '    withLease:sellmonitorGithubWithOzonSummaryLock_',
 '  });',
 '}',
 '// Intended doPost registration, AFTER existing sellmonitorGithubWebAuth_:',
 '// if (action === "ozon_dom_current_projection_only") return sellmonitorGithubWebJson_(ozDomCurrentProjectionOnly_(body));',
 '// No new deployment or auth by this build.',
 ].join('\n');
}
if(require.main===module)process.stdout.write(build(model,adapter));
module.exports={build};
