// Guarded projection planner for the six isolated DRR workbooks.
// Pure: no network, no credentials, no deployment, no Sheet IDs.
// The caller must pass a trusted, private allowlist and an independently verified snapshot.
const DAY=86400000, BLANK='';
const n=x=>typeof x==='number'&&Number.isFinite(x);
const val=x=>x==null||x===''?BLANK:x;
const eq=(a,b)=>a===b||(n(a)&&n(b)&&Math.abs(a-b)<1e-8);
const sum=(values,strict=false)=>{const a=values.filter(n);return a.length&&(!strict||a.length===values.length)?a.reduce((s,x)=>s+x,0):BLANK};
const ratio=(a,b)=>n(a)&&n(b)&&b>0?a/b:BLANK;
const dateNum=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('BAD_DATE');const t=Date.parse(s+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==s)throw Error('BAD_DATE');return Math.round(t/DAY)+25569};
const monday=x=>x-((new Date((x-25569)*DAY).getUTCDay()+6)%7);
const unique=(a,label)=>{if(!Array.isArray(a)||new Set(a.map(String)).size!==a.length)throw Error('DUPLICATE_'+label);return a.map(String)};
const field=(v,k)=>{if(v===null||v===undefined||v==='')return BLANK;if(!n(v)||v<0)throw Error('BAD_METRIC_'+k);return v};
const D=['spend','views','clicks','carts','orders','orderRub','units','coverage','assocCarts','assocOrders','assocRub'];
const dm={spend:'▾ Расход РК, ₽',views:'Показы РК',clicks:'Клики РК',ctr:'CTR РК',cpc:'CPC РК, ₽',carts:'Корзины РК',orders:'Заказы РК, шт',orderRub:'Сумма заказов РК, ₽',drr:'ДРР РК (от заказов)',units:'Товары РК (shks)',coverage:'Дней с фактом (охват)',assocCarts:'Ассоц. корзины (multicard)',assocOrders:'Ассоц. заказы (multicard)',assocRub:'Ассоц. сумма заказов, ₽'};
const tm={spend:'Затраты РК',units:'Заказы ЛК',orderRub:'Выручка ЛК',avg:'Ср. Цена',drr:'ДРР'};
function metric(kind,label){const s=String(label||'');if(kind==='ДРР'){
 if(/Расход РК/.test(s))return 'spend';if(s==='ДРР direct (от заказов)'||s==='ДРР РК (от заказов)')return 'drr';if(/\(охват\)/.test(s))return 'coverage';
 return Object.keys(dm).find(k=>dm[k]===s)||null;
}if(s.startsWith('Затраты РК'))return 'spend';if(s.startsWith('ДРР'))return 'drr';return Object.keys(tm).find(k=>tm[k]===s)||null}
function parseAxis(header){const groups=[];let g=null,last=null;
 for(let col=6;col<header.length;col++){const d=header[col];if(!Number.isInteger(d)||d<40000||d>80000)throw Error('BAD_DATE_AXIS');
 if(g===null||d<last){if(d!==monday(d)||g&&d>=g.week)throw Error('BAD_WEEK_AXIS');g={week:d,col,days:[]};groups.push(g)}
 else{if(d<g.week||d>g.week+6||g.days.some(x=>x.date>=d))throw Error('BAD_DAY_AXIS');g.days.push({date:d,col})}last=d}
 if(groups.some(g=>!g.days.length))throw Error('EMPTY_WEEK_AXIS');return groups}
function makeAxis(header,day){const groups=parseAxis(header);const w=monday(day);let g=groups.find(g=>g.week===w),dayCol=g?.days.find(x=>x.date===day)?.col;
 if(dayCol!==undefined)return {insert:null,groups,dayCol,weekCol:g.col,days:g.days};
 let index,count,dates;if(g){const next=g.days.find(x=>x.date>day);index=next?.col??g.days.at(-1).col+1;count=1;dates=[day]}else{const next=groups.find(x=>x.week<w);index=next?.col??header.length;count=2;dates=[w,day]}
 const h=header.slice();h.splice(index,0,...dates);const ng=parseAxis(h).find(x=>x.week===w);
 return {insert:{index,count,dates},groups:parseAxis(h),dayCol:ng.days.find(x=>x.date===day).col,weekCol:ng.col,days:ng.days};
}
function normalized(snapshot,guard){if(!snapshot||snapshot.store!==guard.store||snapshot.targetId!==guard.targetId)throw Error('SCOPE_MISMATCH');
 if(!snapshot.verified||!snapshot.coverageComplete||!['CLOSED','CURRENT'].includes(snapshot.status)||typeof snapshot.sourceFingerprint!=='string'||!snapshot.sourceFingerprint.trim()||!Number.isFinite(Date.parse(snapshot.observedAt||'')))throw Error('SOURCE_NOT_VERIFIED');
 if(guard.lastObservedAt&&Date.parse(snapshot.observedAt)<Date.parse(guard.lastObservedAt))throw Error('SOURCE_STALE');
 const date=dateNum(snapshot.date),expected=unique(snapshot.expectedCampaignIds,'EXPECTED'),checked=unique(snapshot.checkedCampaignIds,'CHECKED');
 if(expected.some(x=>!/^\d+$/.test(x))||checked.some(x=>!/^\d+$/.test(x)))throw Error('BAD_CAMPAIGN_ID');
 if(expected.length===0||expected.length!==checked.length||expected.some(x=>!checked.includes(x)))throw Error('CAMPAIGN_COVERAGE_INCOMPLETE');
 const campaigns=new Map;for(const x of snapshot.campaigns||[]){const id=String(x.id);if(x.store!==guard.store||x.date!==snapshot.date||!expected.includes(id)||campaigns.has(id))throw Error('CAMPAIGN_KEY_SCOPE_OR_DUPLICATE');
 const a={};for(const k of D)a[k]=k==='coverage'?1:field(x[k],k);if(!n(a.spend))throw Error('SPEND_UNKNOWN');campaigns.set(id,a)}
 if(!campaigns.size)throw Error('NO_OBSERVED_ROWS_PRESERVE');
 const store={};for(const k of D)store[k]=sum([...campaigns.values()].map(x=>x[k]),true);
 const skuAd=new Map,skuKey=new Set,skuOrders=new Map;
 if((snapshot.skuAd||[]).length&&!['OBSERVED_CPC','DIRECT_WB'].includes(snapshot.skuAdScope))throw Error('SKU_AD_SCOPE_UNKNOWN');
 for(const x of snapshot.skuAd||[]){const id=String(x.sku),key=String(x.campaignId)+'|'+id;if(!/^\d+$/.test(id)||x.store!==guard.store||x.date!==snapshot.date||!campaigns.has(String(x.campaignId))||skuKey.has(key))throw Error('SKU_AD_KEY_SCOPE_OR_DUPLICATE');skuKey.add(key);const a=field(x.spend,'skuAd.spend');if(n(a))skuAd.set(id,(skuAd.get(id)||0)+a)}
 const ord=snapshot.orders;if(ord&&ord.complete===true){if(ord.store!==guard.store||ord.date!==snapshot.date)throw Error('ORDER_SCOPE');
 for(const x of ord.skus||[]){const id=String(x.sku);if(!/^\d+$/.test(id)||skuOrders.has(id))throw Error('SKU_ORDER_DUPLICATE');skuOrders.set(id,{units:field(x.units,'units'),orderRub:field(x.orderRub,'orderRub')})}
 if(ord.skuComplete===true&&(!eq(sum([...skuOrders.values()].map(x=>x.units),true),field(ord.units,'units'))||!eq(sum([...skuOrders.values()].map(x=>x.orderRub),true),field(ord.orderRub,'orderRub'))))throw Error('ORDER_SKU_STORE_MISMATCH')}
 return {date,campaigns,store,skuAd,skuOrders,orderStore:ord?.complete===true?{units:field(ord.units,'units'),orderRub:field(ord.orderRub,'orderRub')}:null};
}
function scan(kind,rows,store){if(!Array.isArray(rows)||!rows[0]||rows[0].length<8)throw Error('BAD_MATRIX');
 const own=kind==='ДРР'?0:1,id=kind==='ДРР'?1:2,idx=new Map;
 for(let i=1;i<rows.length;i++){const r=rows[i]||[];if(!r[own])continue;if(r[own]!==store)throw Error('FOREIGN_ACCOUNT');
 const m=metric(kind,r[5]);if(!m)continue;const k=String(r[id])+'|'+m;if(idx.has(k))throw Error('DUPLICATE_TARGET_METRIC');idx.set(k,i)}
 return idx}
function appendBlock(kind,rows,idx,id,store,scope,details,assoc){
 const labels=kind==='ДРР'?dm:tm,keys=Object.keys(labels).filter(k=>assoc||!k.startsWith('assoc'));
 let first=-1;for(const k of keys){if(idx.has(id+'|'+k))continue;
 const display=kind==='Total'&&id!=='ИТОГО'&&scope==='OBSERVED_CPC'&&(k==='spend'||k==='drr')?labels[k]+' · CPC наблюд.':labels[k];
 const r=kind==='ДРР'?[store,id,'SKU н/д',details?.title||('Кампания '+id),details?.type||'Наблюдаемое',display]:['',store,id,details?.article||'',details?.group||'Группа н/д',display];
 if(first<0)first=rows.length;idx.set(id+'|'+k,rows.length);rows.push(r)}
 return first<0?null:{start:first,end:rows.length};
}
function mapRows(kind,rows,day,store){const idx=scan(kind,rows,store);if(!idx.has('ИТОГО|spend'))throw Error('MISSING_STORE_TOTAL');return idx}
function rollPair(a,b,dates){const pa=dates.map(c=>n(a(c))),pb=dates.map(c=>n(b(c)));return pa.every((x,i)=>x===pb[i])&&pa.some(Boolean)?ratio(sum(dates.map(a)),sum(dates.map(b))):BLANK}
export function planDrrDay(config,book,snapshot){if(!config||!book||book.id!==config.targetId||book.store!==config.store||!Array.isArray(book.sheets)||book.sheets.length!==2||!book.sheets.includes('Total')||!book.sheets.includes('ДРР'))throw Error('BOOK_SCOPE');
 const s=normalized(snapshot,config);const result={store:config.store,date:snapshot.date,observedAt:snapshot.observedAt,sourceFingerprint:snapshot.sourceFingerprint,status:snapshot.status,scope:snapshot.skuAdScope||'UNKNOWN',tabs:{},alerts:[]};
 for(const kind of ['ДРР','Total']){
  const original=book.values[kind],rows=original.map(r=>r.map(val)),axis=makeAxis(rows[0],s.date),idx=mapRows(kind,rows,s.date,config.store),blocks=[],groupData=new Map;
  if(kind==='ДРР'){groupData.set('ИТОГО',s.store);for(const [id,m] of s.campaigns)groupData.set(id,m)}else{
   groupData.set('ИТОГО',{spend:s.store.spend,...(s.orderStore||{})});
   const ids=new Set([...s.skuAd.keys(),...s.skuOrders.keys()]);for(const id of ids)groupData.set(id,{...(s.skuAd.has(id)?{spend:s.skuAd.get(id)}:{}),...(s.skuOrders.get(id)||{})});}
  // Existing prior observations must not vanish if an API revision returns no rows.
  if(!axis.insert&&kind==='ДРР')for(const [k,r] of idx){const [id,m]=k.split('|');if(m==='spend'&&id!=='ИТОГО'&&n(rows[r][axis.dayCol])&&!s.campaigns.has(id))throw Error('COVERAGE_REGRESSION_CAMPAIGN')}
  for(const [id,data] of groupData)if(!idx.has(id+'|spend')&&id!=='ИТОГО'){
   const b=appendBlock(kind,rows,idx,id,config.store,snapshot.skuAdScope,snapshot.details?.[id],snapshot.assocSupported===true);
   if(b)blocks.push(b)}
  if(axis.insert)for(const r of rows){while(r.length<axis.insert.index)r.push(BLANK);r.splice(axis.insert.index,0,...Array(axis.insert.count).fill(BLANK))}
  const ops=[],read=(row,col)=>val(rows[row]?.[col]);
  function set(row,col,value){value=val(value);const old=read(row,col);if(!eq(old,value)){while(rows[row].length<=col)rows[row].push(BLANK);rows[row][col]=value;ops.push({row,col,before:old,value})}}
  if(axis.insert)for(let i=0;i<axis.insert.count;i++)set(0,axis.insert.index+i,axis.insert.dates[i]);
  for(const [id,data] of groupData){const at=k=>idx.get(id+'|'+k);
   // Distinct campaign-attribution and seller-order denominators. Unobserved SKU and incomplete seller facts never become zeros.
   for(const [k,value] of Object.entries(data)){const r=at(k);if(!n(value)){if(r!==undefined&&n(read(r,axis.dayCol)))throw Error('METRIC_COVERAGE_REGRESSION');continue;}if(r===undefined&&kind==='ДРР'&&['spend','views','clicks','orders','orderRub'].includes(k))throw Error('TARGET_METRIC_MISSING');if(r!==undefined)set(r,axis.dayCol,value)}
   const get=(k,c)=>{const r=at(k);return r===undefined?BLANK:read(r,c)};
   const pairs=kind==='ДРР'?{ctr:['clicks','views'],cpc:['spend','clicks'],drr:['spend','orderRub']}:{avg:['orderRub','units'],drr:['spend','orderRub']};
   for(const [k,[a,b]] of Object.entries(pairs)){const r=at(k);if(r!==undefined)set(r,axis.dayCol,ratio(get(a,axis.dayCol),get(b,axis.dayCol)))}
   const days=axis.days.map(x=>x.col),add=kind==='ДРР'?D:['spend','units','orderRub'];
   for(const k of add){const r=at(k);if(r!==undefined)set(r,axis.weekCol,sum(days.map(c=>get(k,c))))}
   for(const [k,[a,b]] of Object.entries(pairs)){const r=at(k);if(r!==undefined)set(r,axis.weekCol,rollPair(c=>get(a,c),c=>get(b,c),days))}
  }
  result.tabs[kind]={insertColumns:axis.insert,appendedRows:blocks.map(b=>({start:b.start,values:rows.slice(b.start,b.end).map(r=>r.slice(0,6)),group:{start:b.start+1,end:b.end}})),cells:ops,expectedOldRows:original.length,expectedOldHeader:original[0].slice(),weekCol:axis.weekCol,dayCol:axis.dayCol,groupDays:axis.days.map(x=>x.col),nextValues:rows};
 }
 result.noop=Object.values(result.tabs).every(x=>!x.insertColumns&&!x.appendedRows.length&&!x.cells.length);
 return result;
}
