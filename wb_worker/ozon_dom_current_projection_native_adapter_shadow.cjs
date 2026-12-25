/* Isolated native DOM current-date projection adapter draft.
 * Existing authenticated doPost must explicitly expose only PROBE/APPLY after
 * independent deployment review. Never call this file as a marketplace collector.
 * deps.Sheets is existing Advanced Sheets service; deps.withLease is the existing
 * sellmonitorGithubWithOzonSummaryLock_ helper. No alternate auth path.
 */
'use strict';
const {planCurrentDom,verifyUnchangedPlan,verifyReadback,skuHeader,shopHeader}=require('./ozon_dom_current_source_projection_shadow.cjs');
const header=['Период','Уровень','SKU','Артикул продавца','Категория','Товар','Покрытие','Сумма заказов, ₽','Заказано, шт.','Заказы уник.','Выручка, ₽','Выкупы, шт.','Возвраты, шт.','Себестоимость, ₽','Комиссия, ₽','Логистика, ₽','Налог, ₽','Расходы SKU, ₽','Прибыль SKU до общих, ₽','Реклама магазина, ₽ (~)','Прочие неразнесённые, ₽ (~)','Прибыль магазина, ₽ (~)','Маржа магазина','К выплате SKU, ₽','На складе (снимок)','В доставке (снимок)','Статус','Начисления Ozon ₽ (не прибыль)','Отправления, шт.'];
const ACTION='ozon_dom_current_projection_only';
const maxRows=6000,maxCurrentRows=400,maxBlocks=1200;
const tableSpecs=[['API_Заказы_SKU',skuHeader,1],['API_Заказы_магазин',shopHeader,1],['Дни',header,3]];
const err=x=>{throw Error('OZDOM_'+x)};
const equal=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
const pad=(r,w)=>Array.from({length:w},(_,i)=>r?.[i]??'');
const col=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
const a1=(n,a,b,w)=>"'"+n+"'!A"+a+":"+col(w)+b;
function rangesForIndices(index){let runs=[];for(let i of index){let p=runs.at(-1);if(p&&p[1]+1===i)p[1]=i;else runs.push([i,i]);}return runs}
function readCurrent({Sheets,targetId,day,digest,now,expectedStamp}){
 const meta=Sheets.Spreadsheets.get(targetId,{fields:'spreadsheetId,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)) )'});
 if(meta.spreadsheetId!==targetId)err('TARGET');
 const props=new Map(meta.sheets.map(s=>[s.properties.title,s.properties]));
 function fetch(ranges,render){
  const res=Sheets.Spreadsheets.Values.batchGet(targetId,{ranges,valueRenderOption:render,majorDimension:'ROWS'});
  if(!Array.isArray(res.valueRanges)||res.valueRanges.length!==ranges.length)err('READ_COUNT');
  return res.valueRanges.map(x=>x.values||[]);
 }
 const specs=tableSpecs.map(([name,head,start])=>{let p=props.get(name),g=p?.gridProperties;if(!p||g.rowCount>maxRows||g.rowCount<start||g.columnCount<head.length)err('GRID');return {name,head,start,p,g};});
 const dateArrays=fetch(specs.map(s=>a1(s.name,s.start,s.g.rowCount,1)),'UNFORMATTED_VALUE');
 let allRanges=[],map=[],total=0;
 specs.forEach((s,i)=>{
  let arr=dateArrays[i],idx=[];
  arr.forEach((x,j)=>{if(j>0&&x[0]===day)idx.push(s.start+j)});
  if(!idx.length)err('CURRENT_EMPTY');
  total+=idx.length;if(total>maxCurrentRows)err('CURRENT_CAP');
  const chunks=[[s.start,s.start],...rangesForIndices(idx)];
  chunks.forEach(([a,b])=>{allRanges.push(a1(s.name,a,b,s.head.length));map.push({s,a,b})});
 });
 const eff=fetch(allRanges,'UNFORMATTED_VALUE'),raw=fetch(allRanges,'FORMULA'),data=new Map();
 specs.forEach(s=>data.set(s.name,{head:null,rows:[],formulas:[],indices:[]}));
 map.forEach(({s,a,b},i)=>{
  let d=data.get(s.name),width=s.head.length;
  for(let n=0;n<=b-a;n++){
   const v=pad(eff[i][n],width),f=pad(raw[i][n],width);
   if(a===s.start){if(!equal(v,s.head)||!equal(f,s.head))err('HEADER');d.head=v;}
   else{
    if(v[0]!==day)err('DATE_SHIFT');
    if(s.name!=='Дни'&&f.some(x=>typeof x==='string'&&x.startsWith('=')))err('SOURCE_FORMULA');
    d.rows.push(v);d.formulas.push(f.map(x=>typeof x==='string'&&x.startsWith('=')?x:''));d.indices.push(a+n);
   }
  }
 });
 const sku=data.get('API_Заказы_SKU'),shop=data.get('API_Заказы_магазин'),dst=data.get('Дни');
 if(shop.rows.length!==1)err('STORE_ROWS');
 const stamp=shop.rows[0][7],ms=Date.parse(stamp);
 if(!Number.isFinite(ms)||ms>now+5*60*1000||now-ms>6*60*60*1000||expectedStamp&&stamp!==expectedStamp)err('STAMP');
 // Historical values are never read/written; maintain sparse positions so
 // planner emits actual physical row indices. Date index is separately checked.
 const last=Math.max(...dst.indices),targetRows=Array.from({length:last-3},()=>Array(29).fill('')),targetFormulas=targetRows.map(()=>Array(29).fill(''));
 dst.indices.forEach((n,i)=>{targetRows[n-4]=dst.rows[i];targetFormulas[n-4]=dst.formulas[i]});
 const witness=JSON.stringify(['1',day,stamp,shop.rows,sku.rows.slice().sort((a,b)=>String(a[1]).localeCompare(String(b[1])))]);
 const input={cabinet:'1',targetId,expectedTargetId:targetId,day,today:day,stamp,skuRows:[sku.head,...sku.rows],storeRows:[shop.head,...shop.rows],targetRows,targetFormulas,verifiedWitness:witness};
 return {input,sha:digest(witness),dateArrays,metaKey:specs.map(s=>[s.name,s.p.sheetId,s.g.rowCount,s.g.columnCount]),destSheetId:props.get('Дни').sheetId};
}
function executeDomProjection(body,deps){
 // body never selects file ID; target resolved from deployed private cabinet map.
 if(body?.action!==ACTION||body?.target_cabinet!=='1'||!['PROBE','APPLY'].includes(body.mode)||body.day!==deps.today()||!deps.targetId)err('SCOPE');
 const ctx={Sheets:deps.Sheets,targetId:deps.targetId,day:body.day,digest:deps.digest,now:deps.now()};
 function plan(expectedStamp){let z=readCurrent({...ctx,expectedStamp}),p=planCurrentDom(z.input);return {z,p}}
 function summary(z,p,mode,write){return {ok:true,action:ACTION,mode,cabinet:'1',day:body.day,stamp:z.input.stamp,source_sha:z.sha,source_rows:p.sourceRows,changed_cells:p.blocks.length,store:p.store,native_write:write,native_readback:true,projection_verified:write||p.blocks.length===0};}
 if(body.mode==='PROBE'){let {z,p}=plan();return summary(z,p,'PROBE',false)}
 if(typeof body.expected_source_sha!=='string'||!body.expected_source_sha||!body.expected_stamp)err('EXPECTED_WITNESS');
 return deps.withLease('1',ACTION,()=>{
  const {z,p}=plan(body.expected_stamp);
  if(z.sha!==body.expected_source_sha)err('SOURCE_WITNESS');
  const {z:latest,p:again}=plan(body.expected_stamp);
  if(!equal(z.dateArrays,latest.dateArrays)||!equal(z.metaKey,latest.metaKey)||latest.sha!==z.sha)err('PREWRITE_SCOPE');
  verifyUnchangedPlan(p,latest.input);
  if(!p.blocks.length)return summary(latest,again,'APPLY',false);
  if(p.blocks.length>maxBlocks)err('WRITE_CAP');
  // Typed atomic update: only exact H/I/J/AC current-date cells, no formats,
  // clearContents, row insert, archive or financial fields.
  const allowed=new Set([8,9,10,29]);
  const requests=p.blocks.map(b=>{
   if(!allowed.has(b.col)||latest.input.targetRows[b.row-4]?.[0]!==body.day||!Number.isFinite(b.after))err('WRITE_SCOPE');
   return {updateCells:{range:{sheetId:z.destSheetId,startRowIndex:b.row-1,endRowIndex:b.row,startColumnIndex:b.col-1,endColumnIndex:b.col},rows:[{values:[{userEnteredValue:{numberValue:b.after}}]}],fields:'userEnteredValue'}};
  });
  // Do not catch and replay an ambiguous transport failure. Next permitted
  // retry/probe sees current target and checks no-op under existing lease.
  deps.Sheets.Spreadsheets.batchUpdate({requests},deps.targetId);
  const post=readCurrent({...ctx,expectedStamp:body.expected_stamp});
  if(post.sha!==z.sha||!equal(post.dateArrays,z.dateArrays)||!equal(post.metaKey,z.metaKey))err('READBACK_SCOPE');
  verifyReadback(latest.input,p,post.input);
  return summary(post,p,'APPLY',true);
 });
}
module.exports={executeDomProjection,header,ACTION};
