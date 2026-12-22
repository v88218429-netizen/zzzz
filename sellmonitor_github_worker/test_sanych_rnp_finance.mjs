import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('./SANYCH_RNP_FINANCE.gs',import.meta.url), 'utf8');
const day='2026-12-22', serial=46377;
const input=[[0,1,1,140,120,110,100,15,3,4,2,51,8],[101,1,1,140,120,110,100,15,3,4,2,0,8]];
function make({badReadback=false,missingBasis=false,formula=false}={}) {
  const shdr=[];shdr[0]='Дата';shdr[1]='Уровень';shdr[28]='Ключ';shdr[49]='Изменение всех оценок';
  const chdr=[];chdr[13]='net_sales_qty';chdr[16]='revenue_rub';chdr[19]='prime_cost_rub';chdr[29]='tax_rub';
  const old=[];old[1]=serial-1;old[5]='sanych_wb';old[6]=101;old[13]=2;old[16]=100;old[19]=20;old[29]=5;old[40]='FACTUAL_INNER_ANALYTICS';
  const t0=[];t0[20]='=A2'; const t1=[];
  for(const i of [21,22,23,24,41,42]){t0[i]='=A2';t1[i]='=A3';}
  const keys=['Ключ',serial+'|STORE|0',serial+'|SKU|101'];
  const store=new Map([[2,[]],[3,[]]]);
  store.get(2)[28]=keys[1];store.get(3)[28]=keys[2];
  if(formula)store.get(3)[0]='=A5';
  let writes=0,releases=0;
  const rowOf=r=>Number(r.match(/A(\d+):/)[1]);
  const context={Utilities:{formatDate(){return day;}},
  SMC_WB_INNER_SUMMARY_V1:{stores:{sanych_wb:{id:'sanych-test'}}},
  SpreadsheetApp:{openById(id){assert.equal(id,'sanych-test');return {getSheetByName(name){assert.equal(name,'97_WB_Предварительно'); return {
    getSheetId:()=>2026122297,getMaxRows:()=>1000,getMaxColumns:()=>50};}};}},
  LockService:{getScriptLock(){return {tryLock:()=>true,releaseLock(){releases++;}};}},
  Sheets:{Spreadsheets:{
    Values:{
      get(_,r){return {values:r.includes('!A1:AX1')?[shdr]:r.includes('!A1:AO')?(missingBasis?[chdr]:[chdr,old]):
        r.includes('!AC1:AC')?keys.map(x=>[x]):r.includes('!A2:AQ3')?[t0,t1]:[]};},
      batchGet(_,{ranges,valueRenderOption}){
        return {valueRanges:ranges.map(r=>({values:[valueRenderOption==='UNFORMATTED_VALUE'&&badReadback?[]:(store.get(rowOf(r))||[])]}))};
      }},
    batchUpdate({requests}){
      writes++;
      requests.forEach(x=>{
        if(x.appendDimension)return;
        const u=x.updateCells;
        assert.equal(u.fields,'userEnteredValue');
        assert.equal(u.start.sheetId,2026122297);
        const row=store.get(u.start.rowIndex+1)||[];
        u.rows[0].values.forEach((v,j)=>row[u.start.columnIndex+j]=v.userEnteredValue?.numberValue??v.userEnteredValue?.stringValue??v.userEnteredValue?.formulaValue??'');
        store.set(u.start.rowIndex+1,row);
      });
    }
  }}};
  vm.createContext(context); vm.runInContext(source,context);
  const run=(rows=input,probe=false)=>context.sellmonitorGithubSanychRnpFinanceV1_({rows,probe,date:serial});
  return {run,store,get writes(){return writes;},get releases(){return releases;}};
}
test('probe is read-only',()=>{const t=make(); assert.equal(t.run(input,true).verified,2); assert.equal(t.writes,0); assert.equal(t.releases,1);});
test('historical cost/tax and separate deduction verified',()=>{const t=make(); assert.equal(t.run().verified,2); const get=[...t.store.get(3)];assert.equal(get[18],10);assert.equal(get[19],7);assert.equal(get[16],30);assert.equal(t.store.get(2)[14],51);});
test('missing basis remains blank',()=>{const t=make({missingBasis:true});assert.equal(t.run().verified,2);assert.equal(t.store.get(2)[18],'');assert.equal(t.store.get(3)[19],'');});
test('formula guards and readback fail closed',()=>{const t=make({formula:true});assert.throws(()=>t.run(),/FORMULA_GUARD/);assert.equal(t.writes,0);assert.throws(()=>make({badReadback:true}).run(),/READBACK_MISMATCH/);});
