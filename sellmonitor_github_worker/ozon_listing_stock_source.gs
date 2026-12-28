// Ozon authenticated source-only listing stock. No catalogue, order, or RNP mutation.
function ozListingStockValidate_(b,ctx){
  const need=(x,s)=>{if(!x)throw Error('OZST_'+s);};
  const action='publish_ozon_listing_stock', source='OZON_LISTING_STOCK_V1';
  const allowed=['action','mode','token','source','target_cabinet','complete','completed_accounts','observed_at','source_digest','signature','canonical','expected_plan'];
  need(b&&Object.keys(b).every(k=>allowed.includes(k))&&b.action===action&&['PROBE','SOURCE_ONLY_COMMIT'].includes(b.mode)&&typeof b.token==='string'&&b.token.length>0,'REQUEST');
  const c=b.target_cabinet, a=b.canonical, ts=Date.parse(b.observed_at), now=ctx.nowMs;
  need(['1','2'].includes(c)&&c===ctx.cabinet&&b.complete===true&&JSON.stringify(b.completed_accounts)===JSON.stringify([c]),'CABINET');
  need(typeof b.observed_at==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(b.observed_at)&&Number.isFinite(ts)&&ts<=now+60000&&now-ts<=15*60*1000&&new Date(ts+3*3600000).toISOString().slice(0,10)===ctx.today,'STAMP');
  need(Array.isArray(a)&&a.length===7&&a[0]===source&&b.source===source&&a[1]===c&&a[2]===ctx.today&&a[3]===b.observed_at,'DATE');
  need(JSON.stringify(a).length<=1024*1024&&ctx.digest(JSON.stringify(a))===b.source_digest,'DIGEST');
  const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
  need(hex(b.source_digest)&&hex(b.signature),'SIG');
  need((b.mode==='PROBE'&&!('expected_plan' in b))||(b.mode==='SOURCE_ONLY_COMMIT'&&hex(b.expected_plan)),'MODE');
  need(ctx.auth(b.source_digest+'|'+b.observed_at+'|'+b.mode+(b.mode==='SOURCE_ONLY_COMMIT'?'|'+b.expected_plan:''),b.signature),'AUTH');
  const id=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x);
  const roster=a[4],raw=a[5],diag=a[6];
  need(Array.isArray(roster)&&roster.length>0&&roster.length<=5000&&roster.every(id)&&new Set(roster).size===roster.length,'ROSTER');
  need(Array.isArray(raw)&&raw.length>0&&raw.length<=10000&&Array.isArray(diag)&&diag.every(x=>Number.isSafeInteger(x)&&x>=0)&&diag.length===7,'ROWS');
  let own=new Set(roster),seen=new Set(),owners=new Map(),cells=[];
  let native=new Set(ctx.nativeSkuRoster);
  need(native.size>0&&native.size<=1000&&Array.from(native).every(id),'NATIVE_ROSTER');
  for(const row of raw){
    need(Array.isArray(row)&&row.length===6&&id(row[0])&&id(row[1])&&own.has(row[1])&&['FBO','FBS'].includes(row[2]),'ROW_SCOPE');
    const [pid,sku,scheme,...values]=row,k=pid+'|'+sku+'|'+scheme;
    need(!owners.has(sku)||owners.get(sku)===pid,'SKU_OWNER');owners.set(sku,pid);
    need(!seen.has(k)&&values.some(v=>v!==null)&&values.every(v=>v===null||(Number.isSafeInteger(v)&&v>=0&&v<=1000000000)),'ROW_VALUES');seen.add(k);
    ['present','reserved','available'].forEach((m,i)=>{
      if(values[i]!==null)cells.push([a[2]+'|'+k+'|'+m,c,a[2],pid,sku,scheme,m,values[i],b.observed_at,b.source_digest,native.has(sku)?'NATIVE_RNP_SKU':'SOURCE_ACCOUNT_ONLY_NOT_MAIN_RNP']);
    });
  }
  need(cells.length>0&&diag[0]>=diag[4]&&diag[1]===roster.length&&diag[2]===raw.filter(r=>r[2]==='FBO').length&&diag[3]===raw.filter(r=>r[2]==='FBS').length,'COVERAGE');
  // Do not infer anything from missing rows. Each metric retains its own timestamp.
  return {cells:cells,stats:{roster:roster.length,nativeRoster:native.size,observedNative:(new Set(raw.filter(r=>native.has(r[1])).map(r=>r[1]))).size,observed_rows:raw.length,source_fields:cells.length,fbo:diag[2],fbs:diag[3],source_products:diag[0],empty_arrays:diag[4],invalid_or_unknown_rows:diag[5],unconfirmed_identity_rows:diag[6]}};
}
function ozListingStockPlan_(validated,old,ctx){
  const need=(x,s)=>{if(!x)throw Error('OZST_'+s);}, eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  let rows=old.map(r=>r.slice()),map=new Map(),changed=0;
  for(let i=0;i<rows.length;i++){
    const r=rows[i],k=r[0];
    need(Array.isArray(r)&&r.length===11&&typeof k==='string'&&k===r.slice(2,7).join('|')&&r[1]===ctx.cabinet&&r[2]===ctx.today&&/^[1-9][0-9]{0,19}$/.test(r[3])&&/^[1-9][0-9]{0,19}$/.test(r[4])&&['FBO','FBS'].includes(r[5])&&['present','reserved','available'].includes(r[6])&&Number.isSafeInteger(r[7])&&r[7]>=0&&r[7]<=1000000000&&Number.isFinite(Date.parse(r[8]))&&new Date(Date.parse(r[8])+3*3600000).toISOString().slice(0,10)===ctx.today&&/^[a-f0-9]{64}$/.test(r[9])&&['NATIVE_RNP_SKU','SOURCE_ACCOUNT_ONLY_NOT_MAIN_RNP'].includes(r[10])&&!map.has(k),'EXISTING_ROW');map.set(k,i);
  }
  for(const r of validated.cells){
    const i=map.get(r[0]);
    if(i===undefined){map.set(r[0],rows.length);rows.push(r);changed++;continue;}
    const v=rows[i];need(Date.parse(v[8])<=Date.parse(r[8]),'STALE_METRIC');
    if(Date.parse(v[8])===Date.parse(r[8])){need(eq(v,r),'SAME_STAMP_CONFLICT');continue;}
    rows[i]=r;changed++;
  }
  const plan=ctx.digest(JSON.stringify([ctx.cabinet,ctx.today,ctx.start,ctx.grid,ctx.sheetId,old,rows]));
  return {rows,plan,changed,existingReadback:changed===0};
}
function ozListingStockReceive_(b){
  const c=b.target_cabinet,action='publish_ozon_listing_stock', need=(x,s)=>{if(!x)throw Error('OZST_'+s);};
  need(typeof c==='string'&&['1','2'].includes(c)&&SMC_OZON_LIGHT_V1[c],'TARGET');
  if(b.mode==='SOURCE_ONLY_COMMIT')return sellmonitorGithubWithOzonSummaryLock_(c,action,()=>ozListingStockNative_(b));
  return ozListingStockNative_(b);
}
function ozListingStockNative_(b){
  const need=(x,s)=>{if(!x)throw Error('OZST_'+s);};
  const c=b.target_cabinet,cfg=SMC_OZON_LIGHT_V1[c],today=Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd');
  const digest=s=>sellmonitorGithubSha256Hex_(s),hex=a=>a.map(x=>('0'+((x+256)%256).toString(16)).slice(-2)).join('');
  function auth(s,val){const h=hex(Utilities.computeHmacSha256Signature(s,b.token));if(h.length!==val.length)return false;let d=0;for(let i=0;i<h.length;i++)d|=h.charCodeAt(i)^val.charCodeAt(i);return d===0;}
  // Validate request scope before any native read; roster verification follows.
  need(b&&b.canonical&&Array.isArray(b.canonical[4])&&b.canonical[4].length>0,'REQUEST');
  const base={cabinet:c,today,nowMs:Date.now(),digest,auth};
  ozListingStockValidate_(b,Object.assign({},base,{nativeSkuRoster:[b.canonical[4][0]]}));
  const title='API_Остатки_Ozon_срезы_v1',head=['Дата|product_id|SKU|Схема|Метрика','Кабинет','Дата МСК','Product ID','SKU','Схема Ozon','API поле','Значение шт','Наблюдение UTC','Срез SHA256','Привязка RNP'];
  const meta=Sheets.Spreadsheets.get(cfg.id,{fields:'spreadsheetId,sheets(properties(sheetId,title,hidden,gridProperties))'});need(meta&&meta.spreadsheetId===cfg.id,'NATIVE_TARGET');
  const props=new Map(meta.sheets.map(s=>[s.properties.title,s.properties])),main=props.get('01_Дни');
  need(main&&main.gridProperties.rowCount>=81&&main.gridProperties.rowCount<=20000,'ROSTER_GRID');
  const rr=Sheets.Spreadsheets.Values.get(cfg.id,"'01_Дни'!F3:I"+main.gridProperties.rowCount,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[],native=[];
  for(let i=79;i<rr.length;i+=79){const r=rr[i]||[],sku=String(r[0]===undefined?'':r[0]);if(!sku&&!r[3])continue;need(/^[1-9][0-9]{0,19}$/.test(sku)&&r[3]==='fin_Profit','NATIVE_ROSTER_ROW');native.push(sku);}
  const v=ozListingStockValidate_(b,Object.assign({},base,{nativeSkuRoster:native}));
  const prop=props.get(title),grid=Array.from(props.values()).reduce((a,p)=>a+(p.gridProperties?p.gridProperties.rowCount*p.gridProperties.columnCount:0),0);
  let id=prop?prop.sheetId:202612291,cap=prop?prop.gridProperties.rowCount:0,keys=[],first=1,old=[];
  if(prop){
    need(prop.hidden===true&&prop.gridProperties.columnCount===head.length&&cap<=250000,'SOURCE_GRID');
    const hdr=Sheets.Spreadsheets.Values.get(cfg.id,"'"+title+"'!A1:K1",{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
    need(JSON.stringify(hdr[0])===JSON.stringify(head),'HEADER');
    const rawKeys=Sheets.Spreadsheets.Values.get(cfg.id,"'"+title+"'!A2:A"+cap,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
    let ds='',seen=new Set(),start=-1;
    rawKeys.forEach((r,i)=>{const k=r&&r[0],d=typeof k==='string'?k.slice(0,10):'';need(/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>=ds&&d<=today&&!seen.has(k),'KEY_ORDER');seen.add(k);ds=d;if(d===today&&start<0)start=i;});
    if(start>=0){first=1+start;old=Sheets.Spreadsheets.Values.get(cfg.id,"'"+title+"'!A"+(first+1)+":K"+(rawKeys.length+1),{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];need(old.length===rawKeys.length-start&&old.every((r,i)=>r[0]===rawKeys[start+i][0]),'KEY_READBACK');}
    else first=1+rawKeys.length;
  }else need(!Array.from(props.values()).some(p=>p.sheetId===id),'SHEET_ID');
  const p=ozListingStockPlan_(v,old,{cabinet:c,today,start:first,grid:cap,sheetId:id,digest});
  const reply={ok:true,action:b.action,cabinet:c,source_digest:b.source_digest,source_only:true,probe:b.mode==='PROBE',native_writes:0,readback:p.existingReadback,idempotent:p.existingReadback,existing_readback_verified:p.existingReadback,source_plan_key:p.plan,stats:v.stats,movement_claimed:false,physical_ff_claimed:false};
  if(b.mode==='PROBE')return reply;
  need(b.expected_plan===p.plan,'PLAN_CHANGED');
  if(p.existingReadback)return reply;
  const end=first+p.rows.length,newCap=Math.max(cap,end+1,2),delta=(newCap-cap)*head.length;need(grid+delta<=9700000&&newCap<=250000&&p.rows.length<=30000,'GRID_CAP');
  const req=[];
  if(!prop)req.push({addSheet:{properties:{sheetId:id,title,hidden:true,gridProperties:{rowCount:newCap,columnCount:head.length}}}});
  else if(newCap>cap)req.push({appendDimension:{sheetId:id,dimension:'ROWS',length:newCap-cap}});
  function cells(data){return data.map(r=>({values:r.map(v=>({userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:String(v)}}))}));}
  if(!prop)req.push({updateCells:{start:{sheetId:id,rowIndex:0,columnIndex:0},rows:cells([head]),fields:'userEnteredValue'}});
  req.push({updateCells:{start:{sheetId:id,rowIndex:first,columnIndex:0},rows:cells(p.rows),fields:'userEnteredValue'}});
  Sheets.Spreadsheets.batchUpdate({requests:req},cfg.id);
  const read=Sheets.Spreadsheets.Values.get(cfg.id,"'"+title+"'!A"+(first+1)+":K"+end,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];
  need(JSON.stringify(read)===JSON.stringify(p.rows),'COMMIT_READBACK');
  return Object.assign(reply,{native_writes:p.changed,readback:true,idempotent:false,existing_readback_verified:true});
}
