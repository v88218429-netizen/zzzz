/* Exact closed-day Light finance projection. No legacy axis or estimates. */
function sanychLightPlanV1_(source, targets, dateKey, store) {
  function need(ok, msg) { if(!ok) throw Error(msg); }
  var exact = Object.create(null), seen = Object.create(null), mapped = Object.create(null);
  var direct = {fin_Profit:'profit_rub',fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',newfin_sales_qnt:'net_sales_qty',newfin_retail_price_withdisc:'revenue_rub',newfin_return_qnt:'returns_qty',newfin_retail_price_withdisc_return:'returns_revenue_rub',expAdCosts:'ad_rub',fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',fin_comis:'commission_rub',fin_logistics:'logistic_rub',storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',newfin_deductions:'deduction_rub',newfin_delivery_sum:'delivery_logistic_rub',newfin_delivery_return_sum:'return_logistic_rub'};
  var ratios = {fin_margin:['profit_rub','revenue_rub'],fin_roi:['profit_rub','expenses_total_rub'],fin_avgBillSPP:['customer_revenue_rub','net_sales_qty'],fin_avgBillnoSPP:['revenue_rub','net_sales_qty'],fin_SPP_Rate:['marketplace_discount_rub','revenue_rub'],fin_DRR:['ad_rub','revenue_rub'],expCostsByUnit:['expenses_total_rub','net_sales_qty'],ext_purchase_unit:['prime_cost_rub','net_sales_qty'],fin_logisticsByUnit:['logistic_rub','net_sales_qty'],fin_storagesByUnit:['storage_rub','net_sales_qty']};
  function known(v){return typeof v==='number'&&isFinite(v);}
  function blank(v){return v===''||v==null;}
  function same(a,b){return known(a)&&known(b)?Math.abs(a-b)<0.000001:a===b;}
  for(var i=0;i<source.length;i++){
    var s=source[i],nm=String(s.nmId||'');
    need(s.store_id===store&&s.day===dateKey&&/^[1-9]\d*$/.test(nm)&&s.days===1,'SOURCE_SCOPE');
    need(s.trust_status==='FACTUAL_INNER_ANALYTICS'&&s.source==='SELLMONITOR_INNER_MCP','SOURCE_NOT_EXACT');
    need(s.record_key===store+'|'+dateKey+'|'+s.nextDay+'|'+nm&&!seen[s.record_key]&&!exact[nm],'SOURCE_KEY');
    seen[s.record_key]=true;exact[nm]=s;
  }
  var skus=Object.keys(exact);need(skus.length>0,'SOURCE_EMPTY');
  var coverage=Object.create(null), targetKeys=Object.create(null), out=[], conflict=0, protectedCount=0, unknown=0, unchanged=0, unsupported=0;
  targets.forEach(function(t){
    if(t.level!=='SKU'&&t.level!=='МАГАЗИН')return;
    if(!direct[t.metric]&&!ratios[t.metric]){unsupported++;return;}
    var nm=t.level==='МАГАЗИН'?'SHOP':String(t.nmId||'');
    if(nm!=='SHOP'&&!exact[nm])return;
    var k=nm+'|'+t.metric;need(!targetKeys[k],'TARGET_DUPLICATE_KEY');targetKeys[k]=true;
    if(nm!=='SHOP')mapped[nm]=true;
    var c=coverage[t.metric]||(coverage[t.metric]={observed:0,unknown:0,conflict:0,protected:0,unchanged:0,planned:0});
    function field(name){
      if(nm!=='SHOP')return known(exact[nm][name])?exact[nm][name]:null;
      // Do not turn missing numeric fields into zero, even when a SKU has zero sales.
      var vals=skus.map(function(n){return exact[n][name];});
      return vals.every(known)?vals.reduce(function(a,b){return a+b;},0):null;
    }
    var value=null;
    if(direct[t.metric])value=field(direct[t.metric]);
    else{var a=field(ratios[t.metric][0]),b=field(ratios[t.metric][1]);if(known(a)&&known(b)&&b!==0)value=a/b;}
    if(!known(value)){unknown++;c.unknown++;return;} c.observed++;
    if(t.formula){protectedCount++;c.protected++;return;}
    if(same(t.value,value)){unchanged++;c.unchanged++;return;}
    // An existing numeric value, including zero, is not overwritten without per-cell authority.
    if(!blank(t.value)){conflict++;c.conflict++;return;} c.planned++;
    out.push({row:t.row,value:value});
  });
  need(skus.every(function(n){return mapped[n];}),'UNMAPPED_SOURCE_SKU');
  return {patch:out,sourceRows:skus.length,unknown:unknown,conflict:conflict,protected:protectedCount,unchanged:unchanged,unsupported:unsupported,coverage:coverage};
}

function sanychLightClosedDayV1_(body){
  const cfg=SMC_WB_INNER_SUMMARY_V1.stores.sanych_wb,store='sanych_wb',dateKey=String(body.date||''),tz='Europe/Moscow';
  function need(ok,msg){if(!ok)throw Error(msg);}
  need(body.store===store&&/^\d{4}-\d{2}-\d{2}$/.test(dateKey)&&dateKey>='2026-12-22'&&dateKey<Utilities.formatDate(new Date(),tz,'yyyy-MM-dd'),'SANYCH_LIGHT_SCOPE');
  var day=new Date(dateKey+'T12:00:00Z');need(!isNaN(day.getTime())&&Utilities.formatDate(day,'UTC','yyyy-MM-dd')===dateKey,'SANYCH_LIGHT_DATE');
  var nextDay=sellmonitorGithubWbInnerAddDays_(dateKey,1),month=dateKey.slice(0,7)+'-01';
  var props=PropertiesService.getScriptProperties(),lock=LockService.getUserLock(),leaseToken=Utilities.getUuid(),keys=['SMC_WB_INNER_PUBLISH_LEASE_V2_sanych_wb','WB_CURRENT_OPS_LEASE_ap'],claimed=false,started=Date.now();
  function assertLease(){
    need(Date.now()-started<8*60*1000,'LEASE_TIME');
    if(body.probe===true)return;
    keys.forEach(function(k){var p=JSON.parse(props.getProperty(k)||'null');need(p&&p.token===leaseToken&&p.expiresAt>Date.now(),'LEASE_LOST');});
  }
  try{
    if(body.probe!==true){
      need(lock.tryLock(5000),'LEASE_BUSY');
      try{
        ['SMC_WB_INNER_PUBLISH_LEASE_V1','SMC_WB_INNER_PUBLISH_LEASE_V2_ALL'].concat(keys).forEach(function(k){var p=JSON.parse(props.getProperty(k)||'null');need(!p||Number(p.expiresAt)<=Date.now(),'LEASE_BUSY');});
        keys.forEach(function(k){props.setProperty(k,JSON.stringify({token:leaseToken,expiresAt:started+10*60*1000,target:store}));});
        claimed=true;
      }finally{lock.releaseLock();}
    }
    function sourceReceipt(){
      var reg=SpreadsheetApp.openById(SMC_WB_INNER_SUMMARY_V1.registryId).getSheetByName(SMC_WB_INNER_SUMMARY_V1.registrySheet);
      need(reg&&reg.getLastRow()>1,'REGISTRY_MISSING');
      var entries=reg.getRange(2,1,reg.getLastRow()-1,27).getValues().filter(function(r){return String(r[1])==='WB'&&String(r[2])===store&&String(r[3])==='inner_finance'&&/inner_daily_rows$/.test(String(r[4]))&&String(r[20])==='OK'&&/PASS/.test(String(r[21]))&&r[9]&&sellmonitorGithubWbInnerDateKey_(r[5],tz)===month;});
      entries.sort(function(a,b){return new Date(b[14]).getTime()-new Date(a[14]).getTime();});
      if(!entries.length)return null;
      var r=entries[0];need(String(r[19]||'')&&Number(r[15])>0&&Number(r[16])===Number(r[15]),'BAD_REGISTRY_RECEIPT');
      return {id:String(r[9]),part:String(r[0]),rows:Number(r[15]),checksum:String(r[19]),stamp:String(r[14])};
    }
    var receipt=sourceReceipt();
    if(!receipt)return {ok:true,action:'sanych_light_closed_day_v1',date:dateKey,status:'NO_SOURCE_DATA',verified:false};
    var f=SpreadsheetApp.openById(receipt.id).getSheetByName('facts');
    need(f&&f.getLastRow()===receipt.rows+1,'PART_COUNT');
    var all=f.getRange(1,1,f.getLastRow(),46).getValues(),h=all.shift().map(String),seen=Object.create(null),source=[];
    ['store_id','period_from','period_to_exclusive','nmId','days','trust_status','source','record_key'].forEach(function(k){need(h.indexOf(k)>=0,'SOURCE_SCHEMA');});
    all.forEach(function(row){
      var rec={};h.forEach(function(k,i){rec[k]=row[i];});
      need(rec.record_key&&!seen[rec.record_key],'PART_KEY');seen[rec.record_key]=true;
      if(sellmonitorGithubWbInnerDateKey_(rec.period_from,tz)!==dateKey)return;
      rec.day=dateKey;rec.nextDay=nextDay;
      need(sellmonitorGithubWbInnerDateKey_(rec.period_to_exclusive,tz)===nextDay,'SOURCE_DATE_RANGE');source.push(rec);
    });
    if(!source.length||source.some(function(x){return x.trust_status!=='FACTUAL_INNER_ANALYTICS'||x.source!=='SELLMONITOR_INNER_MCP';}))return {ok:true,action:'sanych_light_closed_day_v1',date:dateKey,status:'NO_EXACT_SOURCE',sourceRows:source.length,verified:false};
    var ss=SpreadsheetApp.openById(cfg.id),sh=ss.getSheetByName('01_Дни'),last=sh.getLastRow(),width=sh.getLastColumn();
    need(last>=77&&width>=14,'LIGHT_GRID');
    var headers=sh.getRange(2,1,1,Math.max(14,width)).getValues()[0];
    need(headers[0]==='Уровень'&&headers[5]==='nmId'&&headers[8]==='parameter'&&headers[12]==='Текущий срез','LIGHT_SCHEMA');
    var cols=[];for(var c=13;c<headers.length;c++){if(sellmonitorGithubWbInnerDateKey_(headers[c],tz)===dateKey)cols.push(c+1);}
    need(cols.length===1,'LIGHT_DATE_AXIS');var col=cols[0],range=sh.getRange(1,col,last,1);
    var old=range.getValues().map(function(x){return x[0];}),form=range.getFormulas().map(function(x){return x[0];}),rows=sh.getRange(1,1,last,9).getValues(),targets=[];
    rows.forEach(function(r,i){if(i>1)targets.push({row:i+1,level:r[0],nmId:r[5],metric:r[8],value:old[i],formula:form[i]});});
    var plan=sanychLightPlanV1_(source,targets,dateKey,store);
    need(typeof Sheets!=='undefined'&&Sheets.Spreadsheets&&typeof Sheets.Spreadsheets.batchUpdate==='function','SHEETS_ADVANCED_SERVICE_UNAVAILABLE');
    if(body.probe===true)return {ok:true,action:'sanych_light_closed_day_v1',date:dateKey,status:'PROBE',sourceRows:plan.sourceRows,sourceStamp:receipt.stamp,planned:plan.patch.length,unknown:plan.unknown,conflict:plan.conflict,protected:plan.protected,coverage:plan.coverage,excluded:['FF stock quantity and cost - different source scope','orders/sales ratio - different source order count'],verified:false};
    assertLease();
    need(JSON.stringify(sourceReceipt())===JSON.stringify(receipt),'SOURCE_NEWER');
    need(sellmonitorGithubWbInnerDateKey_(sh.getRange(2,col).getValue(),tz)===dateKey&&sh.getLastRow()===last,'AXIS_MOVED');
    need(JSON.stringify(range.getValues().map(function(x){return x[0];}))===JSON.stringify(old)&&JSON.stringify(range.getFormulas().map(function(x){return x[0];}))===JSON.stringify(form),'TARGET_CHANGED');
    // One atomic sparse API batch; never replay an ambiguous transport failure in this invocation.
    if(plan.patch.length){
      var requests=plan.patch.map(function(p){return {updateCells:{start:{sheetId:sh.getSheetId(),rowIndex:p.row-1,columnIndex:col-1},rows:[{values:[{userEnteredValue:{numberValue:p.value}}]}],fields:'userEnteredValue'}};});
      Sheets.Spreadsheets.batchUpdate({requests:requests},ss.getId());
    }
    SpreadsheetApp.flush();assertLease();
    var check=SpreadsheetApp.openById(cfg.id).getSheetByName('01_Дни').getRange(1,col,last,1),after=check.getValues().map(function(x){return x[0];}),formulaAfter=check.getFormulas().map(function(x){return x[0];}),changed=Object.create(null);
    plan.patch.forEach(function(p){changed[p.row-1]=p.value;});
    for(var i=0;i<last;i++){var expect=Object.prototype.hasOwnProperty.call(changed,i)?changed[i]:old[i];need(formulaAfter[i]===form[i],'FORMULA_CHANGED');if(!form[i])need(typeof expect==='number'&&typeof after[i]==='number'?Math.abs(expect-after[i])<0.000001:JSON.stringify(expect)===JSON.stringify(after[i]),'NATIVE_READBACK');}
    return {ok:true,action:'sanych_light_closed_day_v1',date:dateKey,status:'EXACT_SPARSE_READBACK',sourceRows:plan.sourceRows,sourceStamp:receipt.stamp,verified:true,written:plan.patch.length,unknown:plan.unknown,conflict:plan.conflict,protected:plan.protected,unchanged:plan.unchanged,coverage:plan.coverage,excluded:['FF stock quantity and cost - different source scope','orders/sales ratio - different source order count'],fieldComplete:plan.conflict===0&&plan.unknown===0&&plan.protected===0};
  }finally{if(claimed&&lock.tryLock(5000)){try{keys.forEach(function(k){var p=JSON.parse(props.getProperty(k)||'null');if(p&&p.token===leaseToken)props.deleteProperty(k);});}finally{lock.releaseLock();}}}
}
