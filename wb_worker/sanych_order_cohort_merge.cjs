'use strict';
const DAY=86400000;
function ts(d){if(!/^\d{4}-\d{2}-\d{2}$/.test(d))throw Error("DATE_FORMAT");let n=Date.parse(d+"T00:00:00Z");if(!Number.isFinite(n)||iso(n)!==d)throw Error("DATE_VALUE");return n}
function iso(n){return new Date(n).toISOString().slice(0,10)}
function nat(v){if((typeof v!=="number"&&typeof v!=="string")||!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v)))throw Error("INVALID_COUNT");return Number(v)}
// WB completed order-date cohort: buyouts / (buyouts + cancels/returns).
// In-transit/pending orders are not denominator. Aggregate cancelCount already contains returns.
function completedRatio(buy,cancel){const completed=buy+cancel;return completed>0?buy/completed:""}
function validateProviderPercent(buy,cancel,pct){
  const ratio=completedRatio(buy,cancel),expected=ratio===""?0:100*ratio;
  if(Math.abs(pct-expected)>0.50000001)throw Error("BUYOUT_PERCENT_MISMATCH");
}
function csv(s){let rows=[],r=[],f="",q=false,ended=false;for(let i=0;i<s.length;i++){let c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else{q=false;ended=true}}else f+=c;}else if(c===','||c==='\n'||c==='\r'){r.push(f);f='';ended=false;if(c!==','){if(c==='\r'&&s[i+1]==='\n')i++;if(r.length>1||r[0])rows.push(r);r=[]}}else if(c==='"'&&!f&&!ended)q=true;else if(!ended&&c!=='"')f+=c;else throw Error("CSV_FORMAT");}if(q)throw Error("CSV_UNCLOSED");if(f||r.length||ended){r.push(f);rows.push(r)}return rows}
function refresh(previous,input,start,end,snapshot){
  let a=ts(start),b=ts(end),snap=Date.parse(snapshot);if(a>b||b-a>59*DAY||!Number.isFinite(snap))throw Error("BOUNDS");
  let day=(t)=>Math.floor(t/DAY)+25569, obs=new Map(),hist=new Map(),arr=csv(input.replace(/^\uFEFF/,''));
  let header=arr.shift()||[],cols=["dt","nmID","ordersCount","buyoutsCount","cancelCount","buyoutPercent"].map(n=>header.indexOf(n));if(cols.some(i=>i<0)||new Set(header).size!==header.length)throw Error("BAD_HEADER");
  function key(t,id){return t+"|"+id}
  function put(map,g){let k=key(g.t,g.id);if(map.has(k)||g.id<1||g.buy+g.cancel>g.orders)throw Error("INVALID_COHORT_KEY_OR_COUNTS");map.set(k,g)}
  for(let r of arr){if(r.length!==header.length)throw Error("BAD_ROW");let [date,id,orders,buy,cancel,pct]=cols.map(i=>r[i]),t=ts(date);if(t<a||t>b)throw Error("OUT_OF_SCOPE");const row={t,id:nat(id),orders:nat(orders),buy:nat(buy),cancel:nat(cancel),pct:nat(pct),stamp:snapshot};put(obs,row);validateProviderPercent(row.buy,row.cancel,row.pct)}
  for(let r of previous){if(r[0]!=="ДЕНЬ"||r[1]!=="АРТИКУЛ")continue;let t=(nat(r[2])-25569)*DAY,id=nat(r[4]),orders=nat(r[5]), buy=nat(r[6]),cancel=nat(r[7]),stamp=r[15];if(!Number.isFinite(Date.parse(stamp)))throw Error("BAD_PRIOR_SNAPSHOT");if(t>=a&&t<=b&&(!obs.has(key(t,id))||Date.parse(stamp)>snap))throw Error("UNSAFE_OVERLAP");put(hist,{t,id,orders,buy,cancel,pct:r[10],stamp})}
  let sourceDays=new Set([...obs.values()].map(g=>g.t));for(let t=a;t<=b;t+=DAY)if(!sourceDays.has(t))throw Error("MISSING_DATE");
  for(let [k,g] of obs)hist.set(k,g);
  let allDays=new Set([...hist.values()].map(g=>g.t)), map=new Map();
  function add(kind,t,end,id,g){let k=kind+"|"+iso(t)+"|"+id,o=map.get(k)||{k,kind,t,end,id,orders:0,buy:0,cancel:0,days:new Set(),min:g.stamp,max:g.stamp,pct:kind==="ДЕНЬ"&&id>0?g.pct:""};o.orders+=g.orders;o.buy+=g.buy;o.cancel+=g.cancel;o.days.add(g.t);if(Date.parse(g.stamp)<Date.parse(o.min))o.min=g.stamp;if(Date.parse(g.stamp)>Date.parse(o.max))o.max=g.stamp;map.set(k,o)}
  for(let g of hist.values()){let t=g.t,d=new Date(t),week=t-((d.getUTCDay()+6)%7)*DAY,m=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1),me=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-DAY;for(let id of [0,g.id]){add("ДЕНЬ",t,t,id,g);add("НЕДЕЛЯ",week,week+6*DAY,id,g);add("МЕСЯЦ",m,me,id,g)}}
  const out=[];for(let o of map.values()){let days=0;for(let t=o.t;t<=o.end;t+=DAY)days+=allDays.has(t);let exp=(o.end-o.t)/DAY+1,age=Math.max(0,Math.floor((snap-Math.max(...o.days))/DAY)),state=days<exp?"ЧАСТИЧНЫЙ ПЕРИОД":age<30?"СВЕЖАЯ КОГОРТА: МОЖЕТ ИЗМЕНИТЬСЯ":"ИСТОРИЧЕСКАЯ КОГОРТА: НЕ ГАРАНТИЯ ФИНАЛЬНОСТИ";out.push([o.kind,o.id?"АРТИКУЛ":"МАГАЗИН",day(o.t),day(o.end),o.id,o.orders,o.buy,o.cancel,o.orders-o.buy-o.cancel,completedRatio(o.buy,o.cancel),o.pct,o.days.size,days,exp,o.min,o.max,age,state,"WB_ANALYTICS_ORDER_DATE_COHORT",o.k])}return out.sort((x,y)=>x[19].localeCompare(y[19]));
}
module.exports={refresh};