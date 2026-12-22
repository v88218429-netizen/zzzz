import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('./SANYCH_RNP_TRAFFIC.gs',import.meta.url), 'utf8');
const day='2026-12-22', serial=46378;
const input=[serial+'|321',serial,321,40,4,0,1,1.5,20,22,10,3,200,18,'DERIVED_COMPLETE','EXACT_CAMPAIGN_NM_DAY'];
function make({existing=[], formula=false, breakReadback=false}={}) {
  const values = [['date|nmId'], ...existing.map(x=>[x[0]])];
  const store=new Map(existing.map((x,i)=>[700+i,x]));
  let writes=0, releases=0;
  const readRow=r=>Number(r.match(/A(\d+):/)[1]);
  const context={Date:class extends Date {
    constructor(...args){super(...(args.length?args:[day+'T11:00:00+03:00']));}
  },Utilities:{formatDate(){return day;}},
  SMC_WB_INNER_SUMMARY_V1:{stores:{sanych_wb:{id:'sanych-test'}}},
  SpreadsheetApp:{openById(id){assert.equal(id,'sanych-test');return {getSheetByName(name){assert.equal(name,'96_RNP_Агрегаты'); return {
    getSheetId:()=>1862212026,getMaxRows:()=>700,getMaxColumns:()=>20};}};}},
  LockService:{getScriptLock(){return {tryLock:()=>true,releaseLock(){releases++;}};}},
  Sheets:{Spreadsheets:{
    Values:{
      get(){return {values};},
      batchGet(_,{ranges,valueRenderOption}){
        return {valueRanges:ranges.map(r=>{
          const old=store.get(readRow(r))??[];
          if(valueRenderOption==='FORMULA'&&formula)return {values:[[old[0],'=1+1']]};
          if(valueRenderOption==='UNFORMATTED_VALUE'&&breakReadback)return {values:[]};
          return {values:[old]};
        })};
      }},
    batchUpdate({requests}){
      writes++;
      requests.forEach(x=>{
        if(x.appendDimension)return;
        const u=x.updateCells;
        assert.equal(u.fields,'userEnteredValue');
        assert.equal(u.start.sheetId,1862212026);
        assert.equal(u.start.columnIndex,0);
        const row=u.rows[0].values.map(v=>v.userEnteredValue?.numberValue??v.userEnteredValue?.stringValue??'');
        store.set(u.start.rowIndex+1,row);
      });
    }
  }}};
  vm.createContext(context); vm.runInContext(source,context);
  const run=(rows,probe=false)=>context.sellmonitorGithubSanychRnpTrafficV1_({rows,probe,observedAt:day+'T09:00:00+03:00'});
  return {run,store,get writes(){return writes;},get releases(){return releases;}};
}
test('probe is read-only',()=>{const t=make(); assert.equal(t.run([input],true).verified,1); assert.equal(t.writes,0); assert.equal(t.releases,1);});
test('native readback verifies an update and append',()=>{const t=make({existing:[input]}); const second=[...input];second[0]=serial+'|322';second[2]=322; assert.equal(t.run([input,second]).verified,2); assert.equal(t.store.get(701)[0],second[0]);});
test('formula guard blocks untouched formulas',()=>{const t=make({existing:[input],formula:true});assert.throws(()=>t.run([input]),/FORMULA_GUARD/);assert.equal(t.writes,0);});
test('duplicate and bad keys rejected',()=>{const t=make();assert.throws(()=>t.run([input,input]),/BAD_ROW/);assert.equal(t.writes,0);});
test('native readback failure cannot claim verified',()=>{const t=make({breakReadback:true});assert.throws(()=>t.run([input]),/READBACK_MISMATCH/);assert.equal(t.releases,1);});
