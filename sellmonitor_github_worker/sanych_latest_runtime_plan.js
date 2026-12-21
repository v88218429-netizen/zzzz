/** Pure bounded native writer planner, only for the existing verified owner clock.
 * No Spreadsheet, trigger, HTTP or property writes are performed here.
 */
function sanychLatestRuntimePlanV1(input) {
  const cfg=input&&input.scope;
  if(!cfg||cfg.storeId!=='sanych_wb'||cfg.sheetName!=='01_Дни'||cfg.sheetId!==625973470||cfg.authenticatedOwnerClock!==true)
    throw Error('SANYCH_LATEST_SCOPE');
  const day=Number(input.day), today=Number(input.todayMskSerial);
  if(!Number.isInteger(day)||!Number.isInteger(today)||day>=today||day<today-7)
    throw Error('SANYCH_LATEST_DAY_OUTSIDE_CLOSED_WINDOW');
  if(!Array.isArray(input.axis)||input.axis.length!==2||!Array.isArray(input.axis[1]))
    throw Error('SANYCH_LATEST_AXIS');
  const headers=input.axis[1].slice(14), axisDates=[];
  let prior=Infinity,seen=new Set(),noMoreDates=false;
  for(let i=0;i<headers.length;i++){
    const v=headers[i];
    if(v===''||v==null){noMoreDates=true;continue;}
    const current=Math.floor(v);
    if(noMoreDates||typeof v!=='number'||!Number.isInteger(current)||current>=prior||seen.has(current))
      throw Error('SANYCH_LATEST_AXIS_NOT_DESCENDING');
    prior=current;seen.add(current);axisDates.push(current);
  }
  if(!axisDates.length)throw Error('SANYCH_LATEST_AXIS_EMPTY');
  const rendered=input.rendered;
  if(!rendered||rendered.day!==day||!Array.isArray(rendered.values)||rendered.values.length<70||rendered.values.length>12000||
      rendered.values[1]!==day+0.5||!['🟢 ФАКТ','🟡 ЧАСТИЧНО'].includes(rendered.values[0]))
    throw Error('SANYCH_LATEST_RENDER_SHAPE');
  const trust=input.trust;
  if(trust!=='FACTUAL_INNER_ANALYTICS'&&trust!=='PARTIAL_INNER_ANALYTICS')
    throw Error('SANYCH_LATEST_TRUST');
  if(trust==='PARTIAL_INNER_ANALYTICS'&&(rendered.values[0]!=='🟡 ЧАСТИЧНО'||!['',null].includes(rendered.values[2])||!['',null].includes(rendered.values[9])))
    throw Error('SANYCH_LATEST_PARTIAL_FINANCE_MUST_STAY_BLANK');
  const watermark=Number(input.currentExactSerial);
  if(!Number.isInteger(watermark)||watermark<1||watermark>today||!seen.has(watermark))
    throw Error('SANYCH_LATEST_WATERMARK_NOT_IN_AXIS');
  const found=axisDates.indexOf(day), before=found>=0?found:axisDates.findIndex(x=>x<day);
  if(found>=0){
    if(!Array.isArray(input.existingValues)||!Array.isArray(input.existingFormulas)||input.existingValues[1]!==day+0.5)
      throw Error('SANYCH_LATEST_OLD_TYPED_READBACK_REQUIRED');
    if(input.existingFormulas.some(x=>typeof x==='string'&&x[0]==='='))
      throw Error('SANYCH_LATEST_FORMULA_IN_TARGET');
    if(input.existingValues[0]==='🟢 ФАКТ'&&trust==='PARTIAL_INNER_ANALYTICS')
      return {state:'preserve_existing_factual',requests:[]};
    function norm(x){return x==null?'':x;}
    if(rendered.values.every((x,i)=>norm(x)===norm(input.existingValues[i])))
      return {state:'same_verified_content',requests:[]};
  }
  if(input.backupVerified!==true)throw Error('SANYCH_LATEST_ROLLBACK_NOT_VERIFIED');
  const id=cfg.sheetId,col=14+(before<0?axisDates.length:before),n=rendered.values.length;
  const rows=rendered.values.map((v,i)=>{
    if(v===''||v==null)return {values:[{}]};
    if(typeof v==='number'&&Number.isFinite(v))return {values:[{userEnteredValue:{numberValue:v}}]};
    if(i===0&&['🟢 ФАКТ','🟡 ЧАСТИЧНО'].includes(v))return {values:[{userEnteredValue:{stringValue:v}}]};
    throw Error('SANYCH_LATEST_UNEXPECTED_FORMULA_OR_TEXT');
  });
  const requests=[];
  if(found<0){
    requests.push({insertDimension:{range:{sheetId:id,dimension:'COLUMNS',startIndex:col,endIndex:col+1},inheritFromBefore:before<0}});
    const styleCol=before<0?col-1:col+1;
    requests.push({copyPaste:{source:{sheetId:id,startRowIndex:0,endRowIndex:n,startColumnIndex:styleCol,endColumnIndex:styleCol+1},destination:{sheetId:id,startRowIndex:0,endRowIndex:n,startColumnIndex:col,endColumnIndex:col+1},pasteType:'PASTE_FORMAT',pasteOrientation:'NORMAL'}});
  }
  requests.push({updateCells:{start:{sheetId:id,rowIndex:0,columnIndex:col},rows:rows,fields:'userEnteredValue'}});
  return {state:found>=0?'replace_exact_date_only':'insert_exact_date_only',zeroBasedColumn:col,verifyDay:day,canAdvanceWatermark:day>watermark&&trust==='FACTUAL_INNER_ANALYTICS'&&rendered.values[0]==='🟢 ФАКТ',requests};
}
