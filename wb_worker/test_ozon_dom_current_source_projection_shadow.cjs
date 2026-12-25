const {planCurrentDom,verifyUnchangedPlan,verifyReadback,skuHeader,shopHeader}=require('./ozon_dom_current_source_projection_shadow.cjs');
function check(c,msg){if(!c)throw Error(msg)}
const day='2026-12-25',stamp='2026-12-25T17:00:00Z';
const makeRow=(d,level,sku,amt,units,orders,posts)=>{let r=Array(29).fill('');r[0]=d;r[1]=level;r[2]=sku;r[7]=amt;r[8]=units;r[9]=orders;r[28]=posts;r[10]=123.45;r[13]=87;r[26]='prior finance protected';return r};
function fixture(){const sk=[['2026-12-25','101','A','a',2,2,3,2,'CURRENT','A',stamp,90,3,2,'COMPLETE_RUB',stamp],['2026-12-25','102','B','b',1,1,1,1,'CURRENT','B',stamp,25,1,1,'COMPLETE_RUB',stamp]];
const shops=[[day,2,2,4,2,3,'CURRENT',stamp,115,4,3,'COMPLETE_RUB',stamp]];
const targetRows=[makeRow('2026-12-24','SKU','101',20,1,1,1),makeRow(day,'SKU','101',10,1,1,1),makeRow(day,'SKU','102',25,1,1,1),makeRow(day,'МАГАЗИН','',35,2,1,1)];
return {cabinet:'1',targetId:'synthetic',expectedTargetId:'synthetic',day,today:day,stamp,skuRows:[skuHeader,...sk],storeRows:[shopHeader,...shops],targetRows,targetFormulas:targetRows.map(()=>Array(29).fill('')),verifiedWitness:JSON.stringify(['1',day,stamp,shops,sk])}};
function refreshWitness(x){x.verifiedWitness=JSON.stringify([x.cabinet,x.day,x.stamp,x.storeRows.slice(1).filter(r=>r[0]===x.day),x.skuRows.slice(1).filter(r=>r[0]===x.day).sort((a,b)=>a[1].localeCompare(b[1]))])}
let passed=0;
function run(name,fn){fn();passed++}
function reject(name,mutate,error,refresh=true){run(name,()=>{let x=fixture();mutate(x);if(refresh)refreshWitness(x);let e;try{planCurrentDom(x)}catch(err){e=err.message}check(e===error,name+' got '+e)})}
run('sparse exact and protected',()=>{let x=fixture(),before=JSON.stringify(x.targetRows),p=planCurrentDom(x);check(p.blocks.length===8,'blocks');check(p.blocks.every(b=>b.row>=5&&[8,9,10,29].includes(b.col)),'scope');check(p.store[2]===2,'store unique not summed');check(JSON.stringify(x.targetRows)===before,'immutable');for(let b of p.blocks){x.targetRows[b.row-4][b.col-1]=b.after}check(planCurrentDom(x).blocks.length===0,'idempotent');check(x.targetRows[1][10]===123.45&&x.targetRows[1][26]==='prior finance protected','finance')});
reject('foreign cabinet',x=>x.cabinet='2','SCOPE');
reject('wrong target',x=>x.targetId='other','SCOPE');
reject('historical day',x=>x.today='2026-12-26','SCOPE');
reject('changed witness',x=>x.skuRows[1][11]++,'UNVERIFIED_WITNESS',false);
reject('source stamp mismatch',x=>x.skuRows[1][10]='older','SKU_WITNESS');
reject('partial price',x=>x.skuRows[1][14]='PARTIAL_RUB','SKU_WITNESS');
reject('duplicate source',x=>{x.skuRows.push(x.skuRows[1].slice());x.storeRows[1][4]++},'DUP_SKU');
reject('aggregate mismatch',x=>x.storeRows[1][8]++,'SKU_STORE_RECONCILE');
reject('protected formula',x=>x.targetFormulas[1][7]='=SUM(1)','TARGET_FORMULA');
reject('missing target',x=>{x.targetRows.pop();x.targetFormulas.pop()},'TARGET_MISSING');
reject('absent positive SKU',x=>{x.targetRows.push(makeRow(day,'SKU','999',10,1,1,1));x.targetFormulas.push(Array(29).fill(''))},'TARGET_ABSENCE');
reject('duplicate target',x=>{x.targetRows.push(x.targetRows[1].slice());x.targetFormulas.push(Array(29).fill(''))},'TARGET_DUPLICATE');
run('prewrite verifies exact changes',()=>{let x=fixture(),p=planCurrentDom(x);check(verifyUnchangedPlan(p,x),'prewrite');x.targetRows[1][7]=99;let e;try{verifyUnchangedPlan(p,x)}catch(z){e=z.message}check(e==='PREWRITE_CHANGED','prewrite changed')});
run('postwrite exact and all historical/other cells preserved',()=>{let x=fixture(),p=planCurrentDom(x),y=JSON.parse(JSON.stringify(x));p.blocks.forEach(b=>y.targetRows[b.row-4][b.col-1]=b.after);check(verifyReadback(x,p,y),'readback');y.targetRows[0][7]=999;let e;try{verifyReadback(x,p,y)}catch(z){e=z.message}check(e==='READBACK_PROTECTED_CHANGED','history corruption')});
console.log('PASS '+passed+' source-only native projection tests');