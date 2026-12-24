const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{test}=require('node:test');
const whole=fs.readFileSync(process.env.FBS_POLL_WORKER||path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const poll=whole.split('// BEGIN FBS_STATUS_ONLY_POLL_V1')[1].split('// END FBS_STATUS_ONLY_POLL_V1')[0];
const wal=whole.split('// BEGIN FBS_STATUS_WAL_PLAN_V1')[1].split('// END FBS_STATUS_WAL_PLAN_V1')[0];
const now=Date.now(),stamp=new Date(now).toISOString(),serial=ms=>(ms+3*3600000)/86400000+25569;
const row=(id,wb)=>{let r=Array(23).fill('');r[0]=id;r[1]=serial(now-3*86400000);r[4]='complete';r[5]=wb;r[6]='old';r[7]='sample article';r[21]=serial(now-86400000);r[22]=serial(now-3600000);return r;};
const obs=(id,row,wb)=>({id,row,supplierStatus:'complete',wbStatus:wb,observedAt:stamp});
function fixture(){
 const sha=s=>crypto.createHash('sha256').update(s).digest('hex'),props=new Map(),table={},id='private-synthetic-ledger-0000000000000000';
 const canonical=poll.match(/SANYCH:'([^']+)'/)[1];
 const env={sellmonitorGithubSha256Hex_:sha,PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)})},
  Sheets:{Spreadsheets:{get:x=>({spreadsheetId:x,properties:{title:'WB FBS — Саныч — приватное продолжение истории · 2026-12'},sheets:Object.keys(table).map(title=>({properties:{title,gridProperties:{rowCount:100,columnCount:table[title][0].length}}}))}),Values:{batchGet:(x,o)=>({valueRanges:o.ranges.map(r=>({values:table[r.match(/^'([^']+)'/)[1]]}))})}}}};
 const api=new Function(...Object.keys(env),poll+wal+';return {plan:fbsWalPlan_,recover:fbsWalRecovery_,verify:fbsWalVerifyReadback_,probe:fbsWalNativeTargetProbe_,headers:FBS_WAL_HEADERS_V1};')(...Object.values(env));
 Object.entries(api.headers).forEach(([name,header])=>table[name]=[header]);table['Манифест'].push(['FBS_STATUS_LEDGER_WAL_V1','SANYCH','2026-12',canonical,'private_observed_status_continuation','Europe/Moscow',true]);
 props.set('FBS_STATUS_WAL_SANYCH_202612_BOOK_ID',id);
 return {api,table,props,canonical};
}
test('WAL immutable intent only for actual status transitions; unchanged W not history',()=>{
 let {api}=fixture(),native={2:row('1234567','waiting'),3:row('2345678','ready_for_pickup')};
 let observations=[obs('1234567',2,'sold'),obs('2345678',3,'ready_for_pickup')],p=api.plan(observations,native,now);
 assert.equal(p.rows.length,1);assert.equal(p.patch.length,2);assert.equal(p.rows[0][7],'sold');assert.equal(p.rows[0][11],'WB_STATUS_API_OBSERVED');assert.equal(p.rows[0][0],serial(now));assert.equal(p.rows[0][14],stamp);
 let replay=api.plan(observations,native,now+1000);assert.equal(replay.rows[0][12],p.rows[0][12]);assert.equal(replay.rows[0][19],p.rows[0][19]);assert.equal(replay.planDigest,p.planDigest);
 assert.equal(api.verify(p.rows,replay.rows),true);assert.throws(()=>api.verify(p.rows,[]),/NATIVE_WAL_READBACK/);
 assert.throws(()=>api.verify(p.rows,[p.rows[0],p.rows[0]]),/DUPLICATE_NATIVE_KEY/);
 let tampered=p.rows[0].slice();tampered[7]='waiting';assert.throws(()=>api.verify(p.rows,[tampered]),/EVENT_DIGEST/);
});
test('recovery exact predecessor only, committed replay, superseded or stale never backdates',()=>{
 let {api}=fixture(),old=row('1234567','waiting'),p=api.plan([obs('1234567',2,'sold')],{2:old},now),e=p.rows[0];
 assert.equal(api.recover(e,old,now).action,'APPLY_PENDING');
 let committed=old.slice();committed[5]='sold';committed[21]=serial(now);committed[22]=serial(now);assert.equal(api.recover(e,committed,now+1000).action,'COMMITTED');
 let newer=committed.slice();newer[22]=serial(now+10000);assert.equal(api.recover(e,newer,now+10000).action,'SUPERSEDED');
 assert.equal(api.recover(e,old,now+61*60000).action,'REOBSERVE_REQUIRED');
 let mismatch=old.slice();mismatch[5]='sorted';assert.equal(api.recover(e,mismatch,now).reason,'PREDECESSOR_CHANGED');
 let sameStamp=old.slice();sameStamp[22]=serial(now);assert.equal(api.recover(e,sameStamp,now).reason,'SAME_STAMP_STATE_MISMATCH');
 assert.equal(api.recover(e,row('9999999','waiting'),now).action,'BLOCKED');
});
test('private month/source manifest probe only and no dispatcher activation',()=>{
 let {api,table,props,canonical}=fixture();assert.deepEqual(api.probe('SANYCH','2026-12'),{ok:true,client:'SANYCH',month:'2026-12',private_target_verified:true,native_writes:0});
 assert.throws(()=>api.probe('AIR','2026-12'),/SCOPE/);table['Манифест'][1][3]='wrong';assert.throws(()=>api.probe('SANYCH','2026-12'),/PRIVATE_MANIFEST/);
 props.set('FBS_STATUS_WAL_SANYCH_202612_BOOK_ID',canonical);assert.throws(()=>api.probe('SANYCH','2026-12'),/PRIVATE_REGISTRY/);
 assert.equal(whole.includes('sellmonitorGithubWebJson_(fbsWalNativeTargetProbe_'),false);
});
