'use strict';
const assert=require('node:assert/strict');
const {roles,projectSupplierOrders,projectFbsDebt,purchaseNeed}=require('./ff_keyed_procurement.js');
const h=['','План, шт','Размещен','Принято ФФ факт, шт','1 приход','2 приход','3 приход','Долг поставщика','Факт принятия ФФ','Статус прихода','Комменты'];
const mapping=[{name:'A',poolKey:'0001'},{name:'B',poolKey:'0002'}];
const make=(rows)=>({orders:[{orderId:'ORDER_X',headers:h,rows,nativeLastRow:rows.length+2}],mapping});
let n=0;function test(name,fn){fn();n++;console.log('PASS '+name);}
test('unknown placement is not firm inbound, plan debt separate',()=>{let x=projectSupplierOrders(make([['A',50,'','','','','',50]]));assert.equal(x.lines[0].firmInbound,null);assert.equal(x.lines[0].reportedPlanDebt,50);assert.equal(x.lines[0].recordedAccepted,null);});
test('confirmed accepted closed line never counted twice',()=>{let x=projectSupplierOrders(make([['A',50,50,50,50,'','',0]]));assert.equal(x.lines[0].firmInbound,0);});
test('confirmed placement and partial receipt exact',()=>{let x=projectSupplierOrders(make([['A',50,40,20,20,'','',30]]));assert.equal(x.lines[0].firmInbound,20);});
test('tail coverage required',()=>{let x=make([['A',50]]);x.orders[0].nativeLastRow=5;assert.throws(()=>projectSupplierOrders(x),/TAIL_COVERAGE/);});
test('duplicate physical pool per supplier order unresolved',()=>{let x=projectSupplierOrders(make([['A',50],['A',50]]));assert.equal(x.ready,false);assert.equal(x.unresolved[0].reason,'DUPLICATE_POOL_ORDER_LINE');});
test('ambiguous name no fuzzy matching',()=>{let x=make([['A',50]]);x.mapping.push({name:'A',poolKey:'0002'});assert.equal(projectSupplierOrders(x).ready,false);});
test('role mapping uses exact headers, not hardcoded physical columns',()=>{let x=[...h];[x[2],x[3]]=[x[3],x[2]];assert.equal(roles(x).placed,3);assert.equal(roles(x).accepted,2);});
test('wrong debt formula quarantined',()=>{let x=projectSupplierOrders(make([['A',50,40,20,20,'','',0]]));assert.equal(x.ready,false);});
test('FBS duplicate current status same revision dedup, pack unit conversion and account scope',()=>{let m=new Map([[JSON.stringify(['WB','1','SKU']),{poolKey:'0001',coefficient:3}],[JSON.stringify(['WB','2','SKU']),{poolKey:'0001',coefficient:2}]]);let o={marketplace:'WB',account:'1',orderId:'same',sku:'SKU',status:'waiting',quantity:1};let r=projectFbsDebt({orders:[o,o,{...o,account:'2'},{...o,orderId:'closed',status:'complete'}],mapping:m,isPending:s=>s==='waiting'});assert.equal(r.byPool.get('0001'),5);});
test('unverified inbound suppresses purchase recommendation, reservation not deducted twice',()=>{assert.equal(purchaseNeed({availableAfterReserve:10,targetFutureDemand:30,pendingPhysicalFbs:8,reservedForThoseOrders:5,firmInbound:null,coverageComplete:true}),null);assert.equal(purchaseNeed({availableAfterReserve:10,targetFutureDemand:30,pendingPhysicalFbs:8,reservedForThoseOrders:5,firmInbound:4,coverageComplete:true}),19);});
console.log(n+' tests passed');