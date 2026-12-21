// Extracted from the existing Sanych RNP valuation code, worker v1.3.161.
function renderSanychVerifiedDailyV1(meta, header, factRows, plan){
  if(!plan||plan.store_id!=='sanych_wb'||plan.sheet_name!=='01_Дни'||plan.sheet_id!==625973470)
    throw Error('SANYCH_BOUNDED_RENDER_SCOPE');
  var built={metricHeaders:header.slice(10,40)}, metricIx={};
  built.metricHeaders.forEach(function(h,i){metricIx[h]=i+10;});
  var storeTrustIx_=40;
  var expectedHeaders=['Период','Начало','Конец','Дней с данными','Ожидаемо дней','Магазин ID','nmId'];
  if(header.length!==44||expectedHeaders.some(function(k,i){return header[i]!==k;})||
     header[40]!=='Статус источника'||header[41]!=='Источник'||header[43]!=='Ключ'||Object.keys(metricIx).length!==30)
    throw Error('SANYCH_DAY_ARCHIVE_SCHEMA');
  var days=plan.dates||[],group=Object.create(null),keys=Object.create(null),catalog=Object.create(null);
  if(!days.length||days.length>6||days.some(function(x,i){return !Number.isInteger(x)||x<46371||x>46376||(i>0&&days[i-1]<=x);}))
    throw Error('SANYCH_DATE_SCOPE');
  days.forEach(function(day){group[day]=[];});
  factRows.forEach(function(r){
    var day=Math.floor(Number(r[1]));if(!Object.prototype.hasOwnProperty.call(group,day))return;
    if(r[0]!=='ДЕНЬ'||r[5]!=='sanych_wb'||!String(r[6]||'').trim()||!r[43]||
       Math.floor(Number(r[2]))!==day||Number(r[3])!==1||Number(r[4])!==1||
       ['FACTUAL_INNER_ANALYTICS','PARTIAL_INNER_ANALYTICS'].indexOf(String(r[40]))<0||
       String(r[41])!==(String(r[40])==='FACTUAL_INNER_ANALYTICS'?'SELLMONITOR_INNER_MCP':'SELLMONITOR_INNER_MCP_PARTIAL')) throw Error('SANYCH_DAY_ARCHIVE_PROVENANCE');
    var k=day+'|'+String(r[6]);if(keys[k])throw Error('SANYCH_DAY_ARCHIVE_DUPLICATE');
    keys[k]=true;group[day].push(r);
  });
  meta.forEach(function(r){if(r[0]==='SKU'&&r[5]&&r[8])catalog[String(r[5])]=true;});
  function val(r,code){
    if(!r)return '';
    function g(n){var i=metricIx[n];if(i==null)return null;var v=r[i];return v===''||v==null||typeof v==='boolean'||!isFinite(Number(v))?null:Number(v);}
    function ratio(a,b){var x=g(a),y=g(b);return x==null||y==null||y===0?'':x/y;}
    var direct={
      fin_Profit:'profit_rub',fin_margin:'margin',fin_roi:'roi',
      pcs_ordersCount:'orders_qty',pcs_ordersSumRub:'orders_revenue_rub',
      fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',
      newfin_sales_qnt:'net_sales_qty',newfin_retail_price_withdisc:'revenue_rub',
      newfin_return_qnt:'returns_qty',newfin_retail_price_withdisc_return:'returns_revenue_rub',
      expAdCosts:'ad_rub',fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',
      fin_comis:'commission_rub',fin_logistics:'logistic_rub',
      storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',
      newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',
      newfin_deductions:'deduction_rub',newfin_delivery_sum:'delivery_logistic_rub',
      newfin_delivery_return_sum:'return_logistic_rub'
    };
    if(direct[code]){var x=g(direct[code]);return x==null?'':x;}
    if(code==='reductOrdToSale')return ratio('orders_qty','net_sales_qty');
    if(code==='fin_avgBillSPP')return ratio('customer_revenue_rub','net_sales_qty');
    if(code==='fin_avgBillnoSPP')return ratio('revenue_rub','net_sales_qty');
    if(code==='fin_SPP_Rate')return ratio('marketplace_discount_rub','revenue_rub');
    if(code==='drr_orders')return ratio('ad_rub','orders_revenue_rub');
    if(code==='fin_DRR')return ratio('ad_rub','revenue_rub');
    if(code==='expCostsByUnit')return ratio('expenses_total_rub','net_sales_qty');
    if(code==='ext_purchase_unit')return ratio('prime_cost_rub','net_sales_qty');
    if(code==='fin_logisticsByUnit')return ratio('logistic_rub','net_sales_qty');
    if(code==='fin_storagesByUnit')return ratio('storage_rub','net_sales_qty');
    if(code==='cr_sale_order')return ratio('paid_order_qty','orders_qty');
    return null;
  }
  var supportedCache=Object.create(null);
  function supported(code){var k=String(code||'');if(!Object.prototype.hasOwnProperty.call(supportedCache,k))supportedCache[k]=val({length:built.metricHeaders.length+10},k)!==null;return supportedCache[k];}
  function aggregate(list,code){
    if(!list||!list.length)return null;
    var directFields={
      fin_Profit:'profit_rub',pcs_ordersCount:'orders_qty',pcs_ordersSumRub:'orders_revenue_rub',
      fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',newfin_sales_qnt:'net_sales_qty',
      newfin_retail_price_withdisc:'revenue_rub',newfin_return_qnt:'returns_qty',
      newfin_retail_price_withdisc_return:'returns_revenue_rub',expAdCosts:'ad_rub',
      fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',fin_comis:'commission_rub',
      fin_logistics:'logistic_rub',storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',
      newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',newfin_deductions:'deduction_rub',
      newfin_delivery_sum:'delivery_logistic_rub',newfin_delivery_return_sum:'return_logistic_rub'
    };
    function sumField(field){var total=0,count=0;for(var i=0;i<list.length;i++){var q=metricIx[field],v=q==null?null:list[i][q];if(v===''||v==null||typeof v==='boolean'||!isFinite(Number(v)))continue;total+=Number(v);count++;}return count?total:null;}
    if(directFields[code])return sumField(directFields[code]);
    var n='',d='';
    if(code==='fin_margin'){n='profit_rub';d='revenue_rub';}
    else if(code==='fin_roi'){n='profit_rub';d='expenses_total_rub';}
    else if(code==='reductOrdToSale'){n='orders_qty';d='net_sales_qty';}
    else if(code==='fin_avgBillSPP'){n='customer_revenue_rub';d='net_sales_qty';}
    else if(code==='fin_avgBillnoSPP'){n='revenue_rub';d='net_sales_qty';}
    else if(code==='fin_SPP_Rate'){n='marketplace_discount_rub';d='revenue_rub';}
    else if(code==='drr_orders'){n='ad_rub';d='orders_revenue_rub';}
    else if(code==='fin_DRR'){n='ad_rub';d='revenue_rub';}
    else if(code==='expCostsByUnit'){n='expenses_total_rub';d='net_sales_qty';}
    else if(code==='ext_purchase_unit'){n='prime_cost_rub';d='net_sales_qty';}
    else if(code==='fin_logisticsByUnit'){n='logistic_rub';d='net_sales_qty';}
    else if(code==='fin_storagesByUnit'){n='storage_rub';d='net_sales_qty';}
    else if(code==='cr_sale_order'){n='paid_order_qty';d='orders_qty';}
    else return null;
    var a=sumField(n),b=sumField(d);return a==null||b==null||b===0?'':a/b;
  }
  /* WB_RNP_METRIC_COVERAGE_V1 */
  function metricCoverageMissing_(list,code){
    var dependencies={
      fin_Profit:['profit_rub'],
      fin_margin:['profit_rub','revenue_rub'],
      fin_roi:['profit_rub','expenses_total_rub'],
      fin_sales_total_sum:['revenue_rub'],
      newfin_retail_price_withdisc:['revenue_rub'],
      fin_avgBillSPP:['customer_revenue_rub'],
      fin_avgBillnoSPP:['revenue_rub'],
      fin_SPP_Rate:['marketplace_discount_rub','revenue_rub'],
      fin_DRR:['ad_rub','revenue_rub'],
      drr_orders:['ad_rub','orders_revenue_rub'],
      expAdCosts:['ad_rub'],
      fin_Costs:['expenses_total_rub'],
      fin_purchase:['prime_cost_rub'],
      fin_comis:['commission_rub'],
      fin_logistics:['logistic_rub'],
      storage_warehousePrice:['storage_rub'],
      acceptance_total:['paid_acceptance_rub'],
      newfin_penalty:['fines_rub'],
      fin_taxpay:['tax_rub'],
      newfin_deductions:['deduction_rub'],
      newfin_delivery_sum:['delivery_logistic_rub'],
      newfin_delivery_return_sum:['return_logistic_rub']
    };
    var required=dependencies[code];
    if(!required||!list||!list.length)return null;
    var q=metricIx.net_sales_qty,expected=0,missing=0;
    if(q==null)return {missing:list.length,expected:list.length,fields:required.slice()};
    for(var i=0;i<list.length;i++){
      var qv=list[i][q];
      if(qv===''||qv==null||typeof qv==='boolean'||!isFinite(Number(qv))||Number(qv)<=0)continue;
      expected++;
      for(var j=0;j<required.length;j++){
        var fi=metricIx[required[j]],v=fi==null?null:list[i][fi];
        if(fi==null||v===''||v==null||typeof v==='boolean'||!isFinite(Number(v))){missing++;break;}
      }
    }
    return missing?{missing:missing,expected:expected,fields:required.slice()}:null;
  }
  function rnpValue(list,code){
    if(!list||!list.length)return '';
    if(list.length===1)return val(list[0],code);
    var x=aggregate(list,code);return x==null?'':x;
  }
  /* WB_RNP_STORE_EXACT_DAILY_AGG_V1 */
  var storeAggregateDirectFields_={
    fin_Profit:'profit_rub',pcs_ordersCount:'orders_qty',pcs_ordersSumRub:'orders_revenue_rub',
    fin_sales_total_sum:'revenue_rub',fin_sales_total_qnt:'net_sales_qty',newfin_sales_qnt:'net_sales_qty',
    newfin_retail_price_withdisc:'revenue_rub',newfin_return_qnt:'returns_qty',
    newfin_retail_price_withdisc_return:'returns_revenue_rub',expAdCosts:'ad_rub',
    fin_Costs:'expenses_total_rub',fin_purchase:'prime_cost_rub',fin_comis:'commission_rub',
    fin_logistics:'logistic_rub',storage_warehousePrice:'storage_rub',acceptance_total:'paid_acceptance_rub',
    newfin_penalty:'fines_rub',fin_taxpay:'tax_rub',newfin_deductions:'deduction_rub',
    newfin_delivery_sum:'delivery_logistic_rub',newfin_delivery_return_sum:'return_logistic_rub'
  };
  var storeAggregateRatioFields_={
    fin_margin:['profit_rub','revenue_rub'],fin_roi:['profit_rub','expenses_total_rub'],
    reductOrdToSale:['orders_qty','net_sales_qty'],fin_avgBillSPP:['customer_revenue_rub','net_sales_qty'],
    fin_avgBillnoSPP:['revenue_rub','net_sales_qty'],fin_SPP_Rate:['marketplace_discount_rub','revenue_rub'],
    drr_orders:['ad_rub','orders_revenue_rub'],fin_DRR:['ad_rub','revenue_rub'],
    expCostsByUnit:['expenses_total_rub','net_sales_qty'],ext_purchase_unit:['prime_cost_rub','net_sales_qty'],
    fin_logisticsByUnit:['logistic_rub','net_sales_qty'],fin_storagesByUnit:['storage_rub','net_sales_qty'],
    cr_sale_order:['paid_order_qty','orders_qty']
  };
  function storeMetricValue_(row,field){
    var idx=metricIx[field],exact=String(row&&row[storeTrustIx_]||'')==='FACTUAL_INNER_ANALYTICS';
    if(idx==null||!row)return {known:false,exact:exact,value:null};
    var raw=row[idx];
    if(raw===''||raw==null||typeof raw==='boolean'||!isFinite(Number(raw))){
      var salesIx=metricIx.net_sales_qty,returnsIx=metricIx.returns_qty;
      var salesRaw=salesIx==null?null:row[salesIx],returnsRaw=returnsIx==null?null:row[returnsIx];
      var sold=salesRaw===''||salesRaw==null||typeof salesRaw==='boolean'||!isFinite(Number(salesRaw))?null:Number(salesRaw);
      var returned=returnsRaw===''||returnsRaw==null||typeof returnsRaw==='boolean'||!isFinite(Number(returnsRaw))?null:Number(returnsRaw);
      if(exact&&(field==='revenue_rub'||field==='customer_revenue_rub'||field==='marketplace_discount_rub')&&sold===0&&returned===0)raw=0;
      else if(exact&&field==='returns_revenue_rub'&&returned===0)raw=0;
      else return {known:false,exact:exact,value:null};
    }
    return {known:true,exact:exact,value:Number(raw)};
  }
  function storeStrictSum_(rows,field){
    if(!rows||!rows.length)return null;
    var total=0,count=0;
    for(var i=0;i<rows.length;i++){
      var item=storeMetricValue_(rows[i],field);
      if(!item.known)return null;
      total+=item.value;count++;
    }
    return count?total:null;
  }
  function storeAvailableSum_(rows,field){
    if(!rows||!rows.length)return null;
    var total=0,count=0;
    for(var i=0;i<rows.length;i++){
      var item=storeMetricValue_(rows[i],field);
      if(!item.known){if(item.exact)return null;continue;}
      total+=item.value;count++;
    }
    return count?total:null;
  }
  function storeAvailableRatio_(rows,numeratorField,denominatorField){
    if(!rows||!rows.length)return null;
    var numerator=0,denominator=0,count=0;
    for(var i=0;i<rows.length;i++){
      var n=storeMetricValue_(rows[i],numeratorField),d=storeMetricValue_(rows[i],denominatorField);
      if(!n.known||!d.known){if(n.exact||d.exact)return null;continue;}
      numerator+=n.value;denominator+=d.value;count++;
    }
    return count&&denominator!==0?numerator/denominator:null;
  }
  function storeAggregateCode_(code){
    return Object.prototype.hasOwnProperty.call(storeAggregateDirectFields_,String(code||''))||
      Object.prototype.hasOwnProperty.call(storeAggregateRatioFields_,String(code||''));
  }
  function storeAggregateValue_(rows,code,allowPartial){
    code=String(code||'');
    var direct=storeAggregateDirectFields_[code];
    if(direct){
      var total=allowPartial?storeAvailableSum_(rows,direct):storeStrictSum_(rows,direct);
      return total==null?'':total;
    }
    var ratio=storeAggregateRatioFields_[code];
    if(!ratio)return '';
    if(allowPartial){
      var partialRatio=storeAvailableRatio_(rows,ratio[0],ratio[1]);
      return partialRatio==null?'':partialRatio;
    }
    var n=storeStrictSum_(rows,ratio[0]),d=storeStrictSum_(rows,ratio[1]);
    return n==null||d==null||d===0?'':n/d;
  }

  return days.map(function(day){
    var rows=group[day],product=Object.create(null);
    if(rows.length!==plan.expected_skus)throw Error('SANYCH_DAY_ARCHIVE_COVERAGE');
    var partial=rows.some(function(r){return r[40]!=='FACTUAL_INNER_ANALYTICS';});
    rows.forEach(function(r){var nm=String(r[6]);if(!catalog[nm])throw Error('SANYCH_MATRIX_CATALOG_MISSING');product[nm]=r;});
    var checks=['fin_sales_total_sum','fin_Profit','fin_avgBillSPP','fin_SPP_Rate','fin_DRR'];
    var gaps=checks.some(function(code){return !!metricCoverageMissing_(rows,code);});
    var output=[partial||gaps?'🟡 ЧАСТИЧНО':'🟢 ФАКТ',day+0.5];
    var storeSeen=Object.create(null);
    meta.forEach(function(r){
      var level=String(r[0]||''),nm=String(r[5]||''),code=String(r[8]||''),value='';
      if(supported(code)){
        if(level==='МАГАЗИН'){
          if(storeAggregateCode_(code))value=storeAggregateValue_(rows,code,partial);
          else if(!metricCoverageMissing_(rows,code))value=rnpValue(rows,code);
          storeSeen[code]=true;
        }else if(nm&&product[nm])value=rnpValue([product[nm]],code);
      }
      output.push(value==null?'':value);
    });
    ['fin_Profit','pcs_ordersCount','fin_sales_total_sum'].forEach(function(c){
      if(!storeSeen[c])throw Error('SANYCH_STORE_KPI_CATALOG');
    });
    return {day:day,partial:partial,status:output[0],values:output};
  });
}


// Native request plan only; private backup and live guard must be verified before sending.
function sanychBoundedDailyNativeRequestsV1(scope, rendered, nativeAxis, backupVerified) {
  if(!scope||scope.store_id!=='sanych_wb'||scope.sheet_name!=='01_Дни'||scope.sheet_id!==625973470||!backupVerified)
    throw Error('SANYCH_NATIVE_BATCH_SCOPE_OR_BACKUP');
  const want=[46376,46375,46374,46373,46372];
  if(!Array.isArray(rendered)||rendered.length!==want.length||
     rendered.some((x,i)=>x.day!==want[i]||x.values.length!==8455||
       x.values[1]!==want[i]+0.5||(Boolean(x.partial)!==(i<2))||
       x.values[0]!==((i<2)?'🟡 ЧАСТИЧНО':'🟢 ФАКТ')))
    throw Error('SANYCH_NATIVE_DATA_SHAPE');
  if(!nativeAxis||nativeAxis[0][7]!=='15.12.2026'||nativeAxis[1][14]!==46371.5||nativeAxis[1][15]!==46370.5||
     want.some(k=>nativeAxis[1].some(v=>Math.floor(v)===k)))
    throw Error('SANYCH_NATIVE_AXIS_ALREADY_CHANGED');
  const id=scope.sheet_id, n=rendered[0].values.length;
  const rows=Array.from({length:n},(_,i)=>({values:rendered.map(col=>{
    const v=col.values[i];
    if(v===''||v==null)return {};
    if(typeof v==='number'&&Number.isFinite(v))return {userEnteredValue:{numberValue:v}};
    if(i===0&&(v==='🟢 ФАКТ'||v==='🟡 ЧАСТИЧНО'))return {userEnteredValue:{stringValue:v}};
    throw Error('SANYCH_NATIVE_UNEXPECTED_FORMULA_OR_TEXT');
  })}));
  return {requests:[
    {insertDimension:{range:{sheetId:id,dimension:'COLUMNS',startIndex:14,endIndex:19},inheritFromBefore:false}},
    {copyPaste:{source:{sheetId:id,startRowIndex:0,endRowIndex:n,startColumnIndex:19,endColumnIndex:20},
      destination:{sheetId:id,startRowIndex:0,endRowIndex:n,startColumnIndex:14,endColumnIndex:19},pasteType:'PASTE_FORMAT',pasteOrientation:'NORMAL'}},
    {updateCells:{start:{sheetId:id,rowIndex:0,columnIndex:14},rows:rows,fields:'userEnteredValue'}}
  ], inverse:{deleteDimension:{range:{sheetId:id,dimension:'COLUMNS',startIndex:14,endIndex:19}}}};
}
