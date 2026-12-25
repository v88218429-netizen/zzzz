// DORMANT sparse current DOM planner/receiver. No doPost registration.
// Reuse actual PR305 plan/authoritative full v3 parse/lease and typed batch.
function ozaLoadCurrentSparse_(p,emit){
 if(p.c!=='1'||p.kind!=='orders'||p.orderVersion!==3||p.from!==p.to||p.to!==Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd'))ozaFail_('SPARSE_SCOPE');
 const started=Date.now(),id=p.cfg.id,meta=Sheets.Spreadsheets.get(id,{fields:'spreadsheetId,sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)))'});
 if(meta.spreadsheetId!==id||!Array.isArray(meta.sheets))ozaFail_('TARGET');
 let by=new Map(),ids=new Set();meta.sheets.forEach(x=>{let q=x.properties;if(!q||by.has(q.title)||ids.has(q.sheetId))ozaFail_('META');by.set(q.title,q);ids.add(q.sheetId);});
 const logicalHead=['Период','Уровень','SKU','Артикул продавца','Категория','Товар','Покрытие','Сумма заказов, ₽','Заказано, шт.','Заказы уник.','Выручка, ₽','Выкупы, шт.','Возвраты, шт.','Себестоимость, ₽','Комиссия, ₽','Логистика, ₽','Налог, ₽','Расходы SKU, ₽','Прибыль SKU до общих, ₽','Реклама магазина, ₽ (~)','Прочие неразнесённые, ₽ (~)','Прибыль магазина, ₽ (~)','Маржа магазина','К выплате SKU, ₽','На складе (снимок)','В доставке (снимок)','Статус','Начисления Ozon ₽ (не прибыль)','Отправления, шт.'];
 let specs=p.tables.map(t=>({name:t[0],head:t[1],width:t[1].length,keyWidth:t[3],headRow:1,tech:true})).concat([{name:'Дни',head:logicalHead,width:29,keyWidth:6,headRow:3,tech:false}]);
 const ctl=by.get(OZA_V1.control);
 if(ctl)specs.push({name:OZA_V1.control,head:OZA_V1.head,width:7,keyWidth:7,headRow:1,control:true});
 let tables=new Map(),cells=0;
 function prop(s){let q=by.get(s.name),g=q&&q.gridProperties;if(!g||!Number.isInteger(g.rowCount)||g.rowCount<s.headRow||g.rowCount>OZA_V1.maxRows||g.columnCount<s.width)ozaFail_('GRID_BOUNDS');return q}
 function range(n,a,b,w){return "'"+n.replace(/'/g,"''")+"'!A"+a+":"+ozaCol_(w)+b;}
 specs.forEach(s=>{s.meta=prop(s);cells+=s.meta.gridProperties.rowCount*s.keyWidth;});
 if(cells>OZA_V1.maxReadCells)ozaFail_('SPARSE_INDEX_CAP');
 function get(ranges,render){let z=Sheets.Spreadsheets.Values.batchGet(id,{ranges,valueRenderOption:render,majorDimension:'ROWS'});if(!Array.isArray(z.valueRanges)||z.valueRanges.length!==ranges.length)ozaFail_('NATIVE_READ');return z.valueRanges.map(x=>x.values||[]);}
 function stage(n,fn){return emit?emit(n,fn):fn();}
 const indexRanges=specs.map(s=>range(s.name,1,s.meta.gridProperties.rowCount,s.keyWidth));
 let effective=stage('INDEX_VALUES',()=>get(indexRanges,'UNFORMATTED_VALUE')),formulas=stage('INDEX_FORMULAS',()=>get(indexRanges,'FORMULA'));
 let blocks=[],currentRows=0;
 specs.forEach((s,i)=>{
  let n=Math.max(effective[i].length,formulas[i].length);
  if(n<s.headRow||n>s.meta.gridProperties.rowCount)ozaFail_('SPARSE_INDEX_BOUNDS');
  let rows=Array.from({length:n},(_,j)=>ozaPad_(effective[i][j],s.width)),raw=Array.from({length:n},(_,j)=>ozaPad_(formulas[i][j],s.width));
  tables.set(s.name,{name:s.name,meta:s.meta,width:s.width,rows,raw});
  if(s.control)return; // full 7-column control index is already complete.
  if(!ozaRowEq_(rows[s.headRow-1].slice(0,s.keyWidth),s.head.slice(0,s.keyWidth),s.keyWidth))ozaFail_('SPARSE_HEADER_INDEX');
  blocks.push({s,start:s.headRow,end:s.headRow});
  let run=null;
  for(let j=s.headRow;j<n;j++){
   if(String(rows[j][0])!==p.to){run=null;continue;}
   currentRows++;if(run&&run.end===j)run.end=j+1;else{run={s,start:j+1,end:j+1};blocks.push(run);}
  }
 });
 if(currentRows>1200)ozaFail_('SPARSE_CURRENT_CAP');
 let wanted=blocks.map(b=>range(b.s.name,b.start,b.end,b.s.width));
 cells+=blocks.reduce((sum,b)=>sum+(b.end-b.start+1)*b.s.width,0);
 if(cells>OZA_V1.maxReadCells)ozaFail_('SPARSE_TOTAL_CAP');
 let ev=stage('CURRENT_VALUES',()=>get(wanted,'UNFORMATTED_VALUE')),fw=stage('CURRENT_FORMULAS',()=>get(wanted,'FORMULA'));
 blocks.forEach((b,i)=>{
  let t=tables.get(b.s.name),s=b.s;
  for(let j=b.start;j<=b.end;j++){
   let e=ozaPad_(ev[i][j-b.start],s.width),f=ozaPad_(fw[i][j-b.start],s.width);
   if(!ozaRowEq_(e.slice(0,s.keyWidth),t.rows[j-1].slice(0,s.keyWidth),s.keyWidth)||!ozaRowEq_(f.slice(0,s.keyWidth),t.raw[j-1].slice(0,s.keyWidth),s.keyWidth))ozaFail_('SPARSE_INDEX_CHANGED');
   if(j===s.headRow&&(!ozaRowEq_(e,s.head,s.width)||!ozaRowEq_(f,s.head,s.width)))ozaFail_('SPARSE_HEADER');
   t.rows[j-1]=e;t.raw[j-1]=f;
  }
 });
 // Current-only business planner never touches closed periods. Supply exact
 // synthetic empty headers for its mandatory table API, using real native
 // grid metadata. No read of or write to Недели/Месяцы contents.
 ['Недели','Месяцы'].forEach(name=>{
  let q=prop({name,width:29,headRow:3});
  tables.set(name,{name,meta:q,width:29,rows:[Array(29).fill(''),Array(29).fill(''),logicalHead.slice()],raw:[Array(29).fill(''),Array(29).fill(''),logicalHead.slice()]});
 });
 return {id,by,ids,tables,readMs:Date.now()-started,sparseReadCells:cells,currentRows};
}
// Coalesce postread witnesses into one envelope per physical current row,
// then adjacent envelopes with equal widths. Gaps are READ only and no
// unrequested values are interpreted as expected. Keep every original
// changed-cell and critical-store witness, including hidden control.
function ozaSparseReadback_(plan,loaded){
 const rows=new Map(),resolve=n=>n===OZA_V1.control?plan.controlId:loaded.tables.get(n).meta.sheetId;
 for(const b of plan.readBlocks.concat(plan.criticalProof)){
  const sid=resolve(b.name);
  b.values.forEach((v,i)=>{const at=b.row+i-1,k=sid+'|'+at;let row=rows.get(k)||{sid,at,expected:new Map()};
   v.forEach((value,j)=>{let c=b.col+j-1;if(row.expected.has(c)&&!ozaEq_(row.expected.get(c),value))ozaFail_('SPARSE_READBACK_CONFLICT');row.expected.set(c,value);});rows.set(k,row);
  });
 }
 let envelopes=[];
 for(const row of Array.from(rows.values()).sort((a,b)=>a.sid-b.sid||a.at-b.at)){
  let cols=Array.from(row.expected.keys()),start=Math.min(...cols),end=Math.max(...cols)+1,prev=envelopes[envelopes.length-1];
  if(prev&&prev.sid===row.sid&&prev.endRow===row.at&&prev.startCol===start&&prev.endCol===end){prev.rows.push(row);prev.endRow++;}
  else envelopes.push({sid:row.sid,startRow:row.at,endRow:row.at+1,startCol:start,endCol:end,rows:[row]});
 }
 if(envelopes.length>OZA_V1.maxRequests)ozaFail_('SPARSE_READBACK_CAP');
 let cells=envelopes.reduce((sum,z)=>sum+(z.endRow-z.startRow)*(z.endCol-z.startCol),0);
 if(cells>OZA_V1.maxReadCells)ozaFail_('SPARSE_READBACK_CELL_CAP');
 const key=g=>JSON.stringify([g.sheetId,g.startRowIndex||0,g.endRowIndex,g.startColumnIndex||0,g.endColumnIndex]);
 for(let off=0;off<envelopes.length;off+=80){
  let part=envelopes.slice(off,off+80),filters=part.map(z=>({gridRange:{sheetId:z.sid,startRowIndex:z.startRow,endRowIndex:z.endRow,startColumnIndex:z.startCol,endColumnIndex:z.endCol}}));
  let out=Sheets.Spreadsheets.Values.batchGetByDataFilter({dataFilters:filters,valueRenderOption:'UNFORMATTED_VALUE',majorDimension:'ROWS'},plan.id);
  if(!Array.isArray(out?.valueRanges)||out.valueRanges.length!==part.length)ozaFail_('SPARSE_READBACK_COUNT');
  let seen=new Map();out.valueRanges.forEach(x=>{if(x.dataFilters?.length!==1||!x.dataFilters[0].gridRange)ozaFail_('SPARSE_READBACK_SCOPE');let k=key(x.dataFilters[0].gridRange);if(seen.has(k))ozaFail_('SPARSE_READBACK_DUP');seen.set(k,x.valueRange?.values||[]);});
  part.forEach((z,i)=>{let data=seen.get(key(filters[i].gridRange));if(!data)ozaFail_('SPARSE_READBACK_SCOPE');z.rows.forEach(row=>row.expected.forEach((value,c)=>{let cell=data[row.at-z.startRow]?.[c-z.startCol]??'';if(!ozaEq_(cell,value??''))ozaFail_('SPARSE_READBACK_VALUE');}));});
 }
 return {verified:true,readback_ranges:envelopes.length,readback_cells:cells,original_witness_blocks:plan.readBlocks.length+plan.criticalProof.length};
}

function ozDomCurrentAtomicSparseShadow_(body,logger){
 let stage='SCOPE',started=Date.now(),marks=[];
 function emit(name,fn){stage=name;let s=Date.now();let start={stage:name,state:'START'};marks.push(start);if(logger)logger(start);try{let v=fn();let end={stage:name,state:'OK',elapsed_ms:Date.now()-s};marks.push(end);if(logger)logger(end);return v;}catch(e){let code=String(e&&e.message||'').split(' ')[0];if(!/^(OZA_|OZP_|OZDOM_|OZON_LIGHT_)[A-Z_]+$/.test(code))code='NATIVE_STAGE_FAILED';let end={stage:name,state:'ERROR',elapsed_ms:Date.now()-s,error:code};marks.push(end);if(logger)logger(end);throw e;}}
 const p=emit('PARSE_COMPLETE',()=>ozDomCurrentAtomicPayload_(body));
 function plan(){let loaded=emit('SPARSE_LOAD',()=>ozaLoadCurrentSparse_(p,emit)),z=emit('CURRENT_PLAN',()=>ozaOrdersPreflight_(p,loaded));if(z.closedDays.length||!z.currentDay||z.readBlocks.some(b=>['Недели','Месяцы'].includes(b.name)))ozaFail_('SPARSE_CLOSED_WRITE');return {loaded,z};}
 function status(loaded,z,write,verified){return {ok:true,action:body.action,cabinet:'1',day:p.to,source_key:p.source,source_rows:p.n,full_source_sha256:p.fullSourceDigest,current_source_sha256:p.currentDigest,native_write:write,current_day_readback:verified,historical_readback:false,finance_readback:false,requests:z.requests.length,changed_cells:z.cells,sparse_read_cells:loaded.sparseReadCells,current_rows:loaded.currentRows,elapsed_ms:Date.now()-started};}
 if(body.mode==='PLAN_ONLY'){let {loaded,z}=plan();return status(loaded,z,false,false);}
 if(body.mode!=='ATOMIC_PILOT'||body.pilot_cabinet!=='1'||body.expected_source_key!==p.source)ozaFail_('PILOT_SCOPE');
 return emit('LEASE',()=>sellmonitorGithubWithOzonSummaryLock_(p.c,body.action,function(){
  let {loaded,z}=plan();
  if(z.witnessMatch){let v=emit('NATIVE_READBACK_NOOP',()=>ozaSparseReadback_(z,loaded));return {...status(loaded,z,false,true),...v};}
  emit('PREWRITE',()=>ozaPrewrite_(z,loaded));
  emit('ATOMIC_BATCH',()=>Sheets.Spreadsheets.batchUpdate({requests:z.requests},z.id));
  let v=emit('NATIVE_READBACK',()=>ozaSparseReadback_(z,loaded));
  return {...status(loaded,z,true,true),...v};
 }));
}
