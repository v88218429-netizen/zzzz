const adapter=require('./ozon_dom_current_projection_native_adapter_shadow.cjs');
const {skuHeader,shopHeader}=require('./ozon_dom_current_source_projection_shadow.cjs');
const assert=(v,msg)=>{if(!v)throw Error(msg)};
const {executeDomProjection,header,ACTION}=adapter;
const day='2026-12-25',now=Date.parse('2026-12-25T18:12:00Z'),stamp='2026-12-25T17:08:35Z';
function fixture(){
 const sk=[day,'101','A','a',2,2,3,2,'CURRENT','A',stamp,90,3,2,'COMPLETE_RUB',stamp];
 const sh=[day,2,2,3,1,2,'CURRENT',stamp,90,3,2,'COMPLETE_RUB',stamp];
 let old=Array(29).fill('');old[0]='2026-12-24';old[1]='SKU';old[2]='101';old[10]=123;
 let r=old.slice();r[0]=day;r[7]=30;r[8]=1;r[9]=1;r[28]=1;r[13]=88;
 let store=r.slice();store[1]='МАГАЗИН';store[2]='';store[27]=8;
 let tables={'API_Заказы_SKU':[skuHeader,sk], 'API_Заказы_магазин':[shopHeader,sh], 'Дни':[[],[],header,old,r,store]};
 let calls=[],lease=0,writeCount=0,formula={},onGet=null,afterWrite=null;
 const idMap=new Map(Object.keys(tables).map((n,i)=>[n,i+10]));
 const coln=x=>Array.from(x).reduce((a,c)=>a*26+c.charCodeAt(0)-64,0);
 const Sheets={Spreadsheets:{
  get(id,opts){calls.push(['meta',id]);return {spreadsheetId:id,sheets:Object.keys(tables).map(n=>({properties:{title:n,sheetId:idMap.get(n),gridProperties:{rowCount:100,columnCount:n==='Дни'?29:n==='API_Заказы_SKU'?16:13}}}))}},
  Values:{batchGet(id,{ranges,valueRenderOption}){calls.push(['get',ranges,valueRenderOption]);if(onGet)onGet(ranges,valueRenderOption);return {valueRanges:ranges.map(q=>{const m=q.match(/^'(.+)'!A(\d+):([A-Z]+)(\d+)$/);assert(m,'range');const [,n,a,w,b]=m;return {values:Array.from({length:Number(b)-Number(a)+1},(_,i)=>Array.from({length:coln(w)},(_,j)=>valueRenderOption==='FORMULA'&&formula[n+'|'+(Number(a)+i)+'|'+j]||tables[n][Number(a)+i-1]?.[j]||''))}})}}},
  batchUpdate({requests},id){calls.push(['batch',requests]);writeCount++;for(let req of requests){const u=req.updateCells,g=u.range;assert(g.sheetId===idMap.get('Дни'),'target');assert(lease===1,'lease');tables['Дни'][g.startRowIndex][g.startColumnIndex]=u.rows[0].values[0].userEnteredValue.numberValue;}if(afterWrite)afterWrite()}
 }};
 const deps={Sheets,targetId:'SYNTHETIC_DOM',today:()=>day,now:()=>now,digest:s=>'synthetic:'+s,withLease:(cabinet,action,cb)=>{assert(cabinet==='1'&&action===ACTION,'lease scope');lease++;try{return cb()}finally{lease--}}};
 return {tables,calls,deps,formula,writeCount:()=>writeCount,setOnGet:fn=>onGet=fn,setAfterWrite:fn=>afterWrite=fn};
}
const req={action:ACTION,target_cabinet:'1',day,mode:'PROBE'};
const apply=q=>({...req,mode:'APPLY',expected_stamp:q.stamp,expected_source_sha:q.source_sha});
let passed=0;
function run(name,fn){fn();passed++}
function reject(name,fn,expected){run(name,()=>{let e;try{fn()}catch(z){e=z.message}assert(e===expected,name+' got '+e)})}
run('actual sparse native adapter probe, apply, readback, no-op',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);assert(q.changed_cells===8&&!q.native_write&&!q.projection_verified,'probe');assert(x.writeCount()===0,'no write');let old=x.tables['Дни'][3].slice();let r=executeDomProjection(apply(q),x.deps);assert(r.native_write&&r.projection_verified&&x.writeCount()===1,'apply');assert(JSON.stringify(old)===JSON.stringify(x.tables['Дни'][3]),'unchanged history');assert(x.tables['Дни'][4][13]===88&&x.tables['Дни'][5][27]===8,'finance');let m=executeDomProjection(apply(q),x.deps);assert(!m.native_write&&m.projection_verified&&x.writeCount()===1,'noop');assert(x.calls.filter(c=>c[0]==='get').every(c=>c[1].every(z=>z.includes('!A')&&(z.endsWith('A100')||!/!A4:AC100$/.test(z)))),'no whole history read')});
reject('foreign cabinet before reading',()=>executeDomProjection({...req,target_cabinet:'2'},fixture().deps),'OZDOM_SCOPE');
reject('date elsewhere',()=>executeDomProjection({...req,day:'2026-12-24'},fixture().deps),'OZDOM_SCOPE');
reject('unverified source digest',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);executeDomProjection({...apply(q),expected_source_sha:'fake'},x.deps)},'OZDOM_SOURCE_WITNESS');
reject('stale stamp',()=>{let x=fixture();x.tables['API_Заказы_магазин'][1][7]='2026-12-25T02:00:00Z';executeDomProjection(req,x.deps)},'OZDOM_STAMP');
reject('source formula',()=>{let x=fixture();x.formula['API_Заказы_SKU|2|11']='=123';executeDomProjection(req,x.deps)},'OZDOM_SOURCE_FORMULA');
reject('target formula',()=>{let x=fixture();x.formula['Дни|5|7']='=123';executeDomProjection(req,x.deps)},'TARGET_FORMULA');
reject('blocked lease fails without write',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);x.deps.withLease=()=>{throw Error('OZON_SUMMARY_WRITER_LOCK_BUSY')};executeDomProjection(apply(q),x.deps)},'OZON_SUMMARY_WRITER_LOCK_BUSY');
reject('changed target between reads',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);let n=0;x.setOnGet((rr,v)=>{if(v==='UNFORMATTED_VALUE'&&rr.some(z=>z.endsWith('A100'))&&++n===2)x.tables['Дни'][4][7]=99});executeDomProjection(apply(q),x.deps)},'PREWRITE_CHANGED');
reject('mutation after write readback',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);x.setAfterWrite(()=>x.tables['Дни'][4][13]=999);executeDomProjection(apply(q),x.deps)},'READBACK_PROTECTED_CHANGED');
run('ambiguous atomic write not auto-replayed',()=>{let x=fixture(),q=executeDomProjection(req,x.deps);x.setAfterWrite(()=>{throw Error('transport ambiguous')});let e;try{executeDomProjection(apply(q),x.deps)}catch(z){e=z.message}assert(e==='transport ambiguous'&&x.writeCount()===1,'one write');x.setAfterWrite(null);let n=executeDomProjection(apply(q),x.deps);assert(!n.native_write&&n.projection_verified&&x.writeCount()===1,'native no-op retry')});
console.log('PASS '+passed+' native adapter mock tests');