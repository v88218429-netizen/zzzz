'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../apps_script/WB_PUBLIC_PRICE_V4.gs'), 'utf8');
const calls = [];
const sample = {id: 101, name: 'fixture', reviewRating: 4.8, feedbacks: 120, nmReviewRating: 4.6, nmFeedbacks: 17, totalQuantity: 3, sizes: [{price:{product:12345,basic:20000,logistics:0,total:12345},stocks:[{qty:3}]}]};
const ctx = vm.createContext({Logger:{log(){}}, UrlFetchApp:{fetchAll(requests) {
  calls.push(requests.length);
  if (calls.length === 1) return [{getResponseCode:()=>200,getContentText:()=>JSON.stringify({products:[sample,{id:999,reviewRating:5,feedbacks:3}]})}];
  return [{getResponseCode:()=>200,getContentText:()=>JSON.stringify({products:[{id:102,name:'fallback',reviewRating:4.7,feedbacks:3,nmReviewRating:4.5,nmFeedbacks:2,sizes:[{price:{product:11000,basic:15000,total:11000}}]}]})}];
}}});
vm.runInContext(source,ctx,{filename:'WB_PUBLIC_PRICE_V4.gs'});
const stamp = new Date('2026-01-05T00:00:00Z');
const raw = x => JSON.parse(JSON.stringify(x));
let v = ctx.wbPriceV4RatingObservation_(sample,['101'],stamp);
assert.equal(v.reviewRating,4.8); assert.equal(v.feedbacks,120);
assert.equal(v.nmReviewRating,4.6); assert.equal(v.nmFeedbacks,17);
assert.equal(v.status,'EXACT_ID_SCHEMA_CAPTURE'); assert.equal(v.observedAt,stamp);
assert.equal(ctx.wbPriceV4RatingObservation_(sample,['102'],stamp).status,'UNMATCHED_ID');
assert.equal(ctx.wbPriceV4RatingObservation_({...sample,nmId:105},['101'],stamp).status,'UNMATCHED_ID');
assert.equal(ctx.wbPriceV4RatingObservation_({nmId:101},['101'],stamp).status,'EXACT_ID_NO_RATING_FIELDS');
v=ctx.wbPriceV4RatingObservation_({id:101,reviewRating:6,feedbacks:2.5,nmReviewRating:'4.5',nmFeedbacks:-1},['101'],stamp);
assert.equal(v.status,'EXACT_ID_NO_RATING_FIELDS'); assert.equal(v.reviewRating,''); assert.equal(v.nmFeedbacks,'');
v=ctx.wbPriceV4RatingObservation_({id:101,reviewRating:0,feedbacks:0},['101'],stamp);
assert.equal(v.reviewRating,0); assert.equal(v.feedbacks,0); // raw only; do not publish zero as rating
const out=ctx.wbPriceV4FetchAll_(['101','102']);
assert.deepEqual(calls,[1,1]); // existing batch and one existing missing fallback only
assert.equal(out['101'].product,123.45); assert.equal(out['101'].quantity,3);
assert.equal(out['101'].ratingObservation.reviewRating,4.8);
assert.equal(out['102'].ratingObservation.reviewRating,4.7);
assert.equal(out['999'].ratingObservation.status,'UNMATCHED_ID'); // never rate unrelated result
let rows,formats=[],clearCount=0;
const sheet={getLastRow:()=>1,getMaxRows:()=>1000,getMaxColumns:()=>26,clearContents(){clearCount++},
  getRange(r,c,n,m){return {getDisplayValues:()=>[['timestamp','nmID']],setValues(value){rows=raw(value);},setNumberFormat(f){formats.push([c,f]);}};}};
const ss={getSheetByName:n=>{assert.equal(n,'_WB_PUBLIC_PRICE_V4'); return sheet}};
const s=Array(11).fill('');s[2]='101';s[9]=200;s[10]=123.45;
ctx.wbPriceV4WriteShadow_(ss,[s],out,{mode:'product',ok:true});
assert.equal(clearCount,1); assert.equal(rows[0].length,18);
assert.deepEqual(rows[0].slice(0,12),['timestamp','nmID','name','seller_price_J','existing_client_K','v4_product_min','v4_logistics_min','v4_product_plus_logistics_min','v4_total_field_min','selected_mode','selected_client_price','calibration_ok']);
assert.deepEqual(rows[0].slice(12),['public_raw_reviewRating','public_raw_feedbacks','public_raw_nmReviewRating','public_raw_nmFeedbacks','public_rating_observed_at','public_rating_schema_status']);
assert.deepEqual(rows[1].slice(12,16),[4.8,120,4.6,17]); assert.equal(rows[1][17],'EXACT_ID_SCHEMA_CAPTURE');
assert.deepEqual(formats.map(x=>x[0]),[1,17]);
console.log('PASS: exact ID, raw group vs variant separation, missing/zero/invalid fields, existing batch+fallback and A:L unchanged');
