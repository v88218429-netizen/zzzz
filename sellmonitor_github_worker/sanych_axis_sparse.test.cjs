'use strict';
const fs=require("node:fs");
const path=require("node:path");
const test=require("node:test");
const assert=require("node:assert/strict");
const owner=fs.readFileSync(path.join(__dirname,"SELLMONITOR_GITHUB_WORKER.gs"),"utf8");
const h=owner.slice(owner.indexOf("  function sanychAxisSame_("),owner.indexOf("  var supportedCache=",owner.indexOf("  function sanychAxisSame_(")));
const support=k=>["fin_Profit","fin_DRR","drr_orders","expAdCosts","cr_sale_order"].includes(k);
const lib=new Function("supported",h+"\nreturn {plan:sanychAxisSparsePlan_, requests:sanychAxisSparseRequests_};")(support);
const mk=code=>Array.from({length:13},(_,i)=>i===8?code:"");
const curr=["🟢 ФАКТ",46365.5,1200.01,123,5,0.25,99], next=["🟢 ФАКТ",46365.5,1200.02,156,3,5,300],
      formulas=["","","","=IFERROR(VLOOKUP(INT(AA$2)&\"|\"&VALUE($F4),'96_RNP_Агрегаты'!$A$700:$P$4200,8,FALSE),\"\")","=IFERROR(LET(x,AA36,y,AA10,IF(AND(ISNUMBER(x),ISNUMBER(y),y<>0),x/y,\"\")),\"\")","='99_Выкуп_по_заказам'!G1","=INDEX('96_RNP_Агрегаты'!P:P,2)"],
      meta=["fin_Profit","expAdCosts","fin_DRR","cr_sale_order","stocks_Store_2"].map(mk);
test("correct cents and preserve every nonowned date-axis formula",()=>{
 const res=lib.plan(curr,next,formulas,meta,"2026-12-09");
 assert.deepEqual(res.cells,[{row:2,raw:1200.02}]);
 assert.equal(res.managedFormulaRowsPreserved,2);
 assert.deepEqual(lib.requests(625973470,27,res.cells),[{updateCells:{start:{sheetId:625973470,rowIndex:2,columnIndex:26},rows:[{values:[{userEnteredValue:{numberValue:1200.02}}]}],fields:"userEnteredValue"}}]);
});
test("formula in a changed owned cell stops before writes, but stable cells are left intact",()=>{
 const bad=formulas.slice();
 bad[2]="=2*600";
 assert.throws(()=>lib.plan(curr,next,bad,meta,"2026-12-09"),/OWNED_CELL_FORMULA_PRESENT:01_Дни:2026-12-09:row_3:fin_Profit/);
 assert.equal(lib.plan(curr,curr,bad,meta,"2026-12-09").cells.length,0);
});
test("non-advertising expression cannot bypass the target formula guard",()=>{
 const bad=formulas.slice();
 bad[3]="=156";
 assert.throws(()=>lib.plan(curr,next,bad,meta,"2026-12-09"),/row_4:expAdCosts/);
});
