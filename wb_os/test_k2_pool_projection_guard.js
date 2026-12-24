'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'apps_script/K2_EVOLUTION_ENGINE.gs'),'utf8'),context);
const fixture={
  "k2": [
    {
      "sku": "000101",
      "stock": 200
    },
    {
      "sku": "000102",
      "stock": 12
    },
    {
      "sku": "000103",
      "stock": 18
    },
    {
      "sku": "000104",
      "stock": 7
    },
    {
      "sku": "000105",
      "stock": 9
    },
    {
      "sku": "000106",
      "stock": 15
    }
  ],
  "ivanovo": [
    {
      "guid": "iv1",
      "barcode": "I1",
      "available": 5
    }
  ],
  "rows": [
    {
      "row": 13,
      "article": "primary tray",
      "nmId": "101",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 200,
      "k2Stock": 200,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB13)",
      "pFormula": ""
    },
    {
      "row": 14,
      "article": "tray alias",
      "nmId": "",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 200,
      "k2Stock": 200,
      "ivanovoStock": 0,
      "oFormula": "",
      "pFormula": ""
    },
    {
      "row": 15,
      "article": "blue potty",
      "nmId": "102",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 12,
      "k2Stock": 12,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB15)",
      "pFormula": ""
    },
    {
      "row": 16,
      "article": "blue potty variant",
      "nmId": "103",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 12,
      "k2Stock": 12,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB16)",
      "pFormula": ""
    },
    {
      "row": 17,
      "article": "pink potty",
      "nmId": "104",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 18,
      "k2Stock": 18,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB17)",
      "pFormula": ""
    },
    {
      "row": 18,
      "article": "pink variant",
      "nmId": "105",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 18,
      "k2Stock": 18,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB18)",
      "pFormula": ""
    },
    {
      "row": 19,
      "article": "B2",
      "nmId": "106",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 7,
      "k2Stock": 7,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB19)",
      "pFormula": ""
    },
    {
      "row": 20,
      "article": "B3",
      "nmId": "107",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 9,
      "k2Stock": 9,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB20)",
      "pFormula": ""
    },
    {
      "row": 21,
      "article": "Santa",
      "nmId": "108",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 15,
      "k2Stock": 15,
      "ivanovoStock": 0,
      "oFormula": "=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB21)",
      "pFormula": ""
    },
    {
      "row": 22,
      "article": "aggregate",
      "nmId": "",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "",
      "physical": 200,
      "k2Stock": 200,
      "ivanovoStock": 0,
      "oFormula": "=SUM(O13)",
      "pFormula": ""
    },
    {
      "row": 23,
      "article": "Ivanovo",
      "nmId": "",
      "ozonId": "",
      "ozonArticle": "",
      "barcode": "I1",
      "physical": 0,
      "k2Stock": 0,
      "ivanovoStock": 5,
      "oFormula": "",
      "pFormula": ""
    }
  ],
  "candidates": {
    "78": [
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      },
      {
        "key": "not-a-key",
        "cabinet": ""
      }
    ],
    "80": [
      {
        "key": "000101",
        "cabinet": "1"
      },
      {
        "key": "K2_DUPLICATE_SKIP:000101",
        "cabinet": ""
      },
      {
        "key": "000102",
        "cabinet": "1"
      },
      {
        "key": "000102",
        "cabinet": "1"
      },
      {
        "key": "000103",
        "cabinet": "1"
      },
      {
        "key": "000103",
        "cabinet": "1"
      },
      {
        "key": "000104",
        "cabinet": "1"
      },
      {
        "key": "000105",
        "cabinet": "1"
      },
      {
        "key": "000106",
        "cabinet": "1"
      },
      {
        "key": "",
        "cabinet": ""
      },
      {
        "key": "",
        "cabinet": ""
      }
    ]
  },
  "activeCorrections": 0,
  "freeRows": 0,
  "cachedCards": [
    "WB|1|101",
    "WB|1|999"
  ],
  "k2Healthy": true,
  "ivanovoHealthy": true
};
const plan=x=>context.k2ProjectionPlan_(x);
const copy=()=>JSON.parse(JSON.stringify(fixture));
let n=0;
function test(name,fn){fn();n++;console.log('PASS '+name);}
test('unique physical stock and shifted helper, with explicit aggregate and skip',()=>{
 const r=plan(copy()); assert.equal(r.layout.column,80);assert.equal(r.stock.k2,261);assert.equal(r.stock.ivanovo,5);assert.equal(r.stock.physical,266);assert.equal(r.aliasCount,2);assert.equal(r.k2MappedCount,6);assert.equal(r.roles.filter(x=>x.role==='EXPLICIT_POOL_ALIAS').length,1);assert.equal(r.roles.filter(x=>x.role==='AGGREGATE_PARENT').length,1);assert.ok(r.stockReady);assert.ok(!r.applyEligible);
});
test('no free rows fail closed and growth surfaced',()=>{let r=plan(copy());assert.ok(r.reasons.includes('NO_SAFE_FREE_ROWS'));assert.ok(r.reasons.includes('NEW_CARD_LINKS_PENDING_REVIEW'));assert.equal(r.missingCards.length,1);});
test('safe growth capacity identified but linking awaits review',()=>{let x=copy();x.freeRows=5;let r=plan(x);assert.ok(!r.reasons.includes('NO_SAFE_FREE_ROWS'));assert.ok(!r.applyEligible);assert.ok(r.reasons.includes('NEW_CARD_LINKS_PENDING_REVIEW'));});
test('normal exact existing mapping eligible for reviewed apply',()=>{let x=copy();x.cachedCards=['WB|1|101'];let r=plan(x);assert.ok(r.applyEligible);assert.ok(r.ok);});
test('stable keys survive row order change',()=>{let x=copy(), before=plan(x);let rev=x.rows.map((v,i)=>[v,x.candidates['80'][i],x.candidates['78'][i]]).reverse();rev.forEach((v,i)=>{let r=v[0];r.row=13+i;if(v[1].key&&!v[1].key.startsWith('K2_DUPLICATE'))r.oFormula="=SUMIFS('Остатки к2'!$C:$C;'Остатки к2'!$A:$A;$CB"+r.row+")";});x.rows=rev.map(v=>v[0]);x.candidates['80']=rev.map(v=>v[1]);x.candidates['78']=rev.map(v=>v[2]);let after=plan(x);assert.equal(after.stock.physical,before.stock.physical);assert.equal(after.aliasCount,before.aliasCount);});
test('duplicate source and invalid values rejected',()=>{let x=copy();x.k2.push(x.k2[0]);assert.throws(()=>plan(x),/SOURCE_KEY_OR_VALUE_INVALID/);x=copy();x.k2[0].stock='200';assert.throws(()=>plan(x),/SOURCE_KEY_OR_VALUE_INVALID/);});
test('leading zero not guessed',()=>{let x=copy();x.candidates['80'][0].key=101;assert.throws(()=>plan(x),/LAYOUT_AMBIGUOUS/);});
test('active correction blocks formula proposal',()=>{let x=copy();x.activeCorrections=1;let r=plan(x);assert.ok(!r.stockReady);assert.equal(r.formulas,null);});
test('stale source blocks formula proposal',()=>{let x=copy();x.ivanovoHealthy=false;let r=plan(x);assert.ok(!r.stockReady);assert.equal(r.formulas,null);});
test('unmapped positive source not silently dropped',()=>{let x=copy();x.k2.push({sku:'000777',stock:1});let r=plan(x);assert.ok(!r.stockReady);assert.equal(r.missingK2.length,1);});
test('legacy catalog fails before any spreadsheet access',()=>{assert.throws(()=>context.k2EvolutionReconcileCatalogLegacyReviewed_([]),/REQUIRES_REVIEW/);});
test('legacy row exclusions cannot parse old O10',()=>{assert.throws(()=>context.k2EvolutionExcludedSummaryRows_({}),/STABLE_ROLES/);});
test('dynamic formula criterion and native totals proposal only',()=>{assert.match(context.k2EvolutionStableK2Formula_('C',13,{column:80}),/\$CB13/);assert.throws(()=>context.k2EvolutionStableK2Formula_('C',13),/REVIEW_REQUIRED/);assert.throws(()=>context.k2EvolutionRepairSummaryTotalFormula_({}),/REVIEW_REQUIRED/);let r=plan(copy());assert.throws(()=>context.k2EvolutionRepairSummaryTotalFormula_({},r),/REVIEW_REQUIRED/);});
test('effective corrections: superseded, pending and unknown are distinct',()=>{
 const source=[{sku:'000101',name:'A',sourceDate:46001},{sku:'000102',name:'B',sourceDate:46003}];
 const rows=[{date:46000,name:'A',kind:'receipt',quantity:7,origin:'test',flag:true,created:'a',contour:'K2'},
 {date:46004,name:'B',kind:'receipt',quantity:2,origin:'test',flag:true,created:'b',contour:'K2'},
 {date:46000,name:'unknown',kind:'receipt',quantity:3,origin:'test',flag:true,created:'c',contour:'K2'}];
 let r=context.k2ProjectionCorrectionState_(rows,source);
 assert.equal(r.superseded,1);assert.equal(r.pending,1);assert.equal(r.pendingDelta,2);assert.equal(r.unresolved,1);assert.equal(r.effectiveUnsafe,2);
 r=context.k2ProjectionCorrectionState_([rows[0],rows[0]],source);assert.equal(r.superseded,1);assert.equal(r.unresolved,1);assert.equal(r.effectiveUnsafe,1);
 r=context.k2ProjectionCorrectionState_([rows[0]],[...source,{sku:'000999',name:'A',sourceDate:46001}]);assert.equal(r.unresolved,1);
 r=context.k2ProjectionCorrectionState_([{...rows[0],flag:false,contour:'Ivanovo'}],source);assert.equal(r.effectiveUnsafe,0);
});
test('compact published snapshot rejects stale/changed source and correction fingerprint',()=>{
 const p=plan(copy());p.correctionState={superseded:2,pending:0,unresolved:0};
 const input={plan:p,k2Digest:'synthetic-k',ivanovoDigest:'synthetic-i',correctionFingerprint:'synthetic-c',k2ObservedAt:1000000000,ivanovoObservedAt:1000000000,checkedAt:1000000000+60000};
 const r=context.k2ProjectionSnapshotRecord_(input);
 assert.equal(r.state,'VALID');assert.equal(context.k2ProjectionValidateSnapshotRecord_(r,r).value,266);
 for(const changed of [{k2Digest:'other'},{correctionFingerprint:'other'},{k2ObservedAt:1000000001},{ivanovoSum:0},{k2Count:9}]){
  assert.equal(context.k2ProjectionValidateSnapshotRecord_(r,{...r,...changed}).value,null);
 }
 assert.equal(context.k2ProjectionSnapshotRecord_({...input,checkedAt:input.checkedAt+1800001}).state,'UNVERIFIED');
 p.correctionState.pending=1;assert.equal(context.k2ProjectionSnapshotRecord_(input).state,'UNVERIFIED');
});
console.log(n+' tests passed');
