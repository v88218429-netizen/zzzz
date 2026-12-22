/** Authenticated server-side calculation; does not write canonical Sellmonitor facts. */
function sellmonitorGithubSanychRnpFinanceV1_(body) {
  const action = 'sanych_rnp_finance_v1';
  const sid = SMC_WB_INNER_SUMMARY_V1.stores.sanych_wb.id;
  const tab = '97_WB_Предварительно', sheetId = 2026122297;
  const today = Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd');
  const current = (Date.parse(today+'T00:00:00Z') - Date.UTC(1899,11,30)) / 86400000;
  const day = body.date, rows = body.rows;
  if (!Number.isInteger(day) || day < current - 4 || day >= current ||
      !Array.isArray(rows) || !rows.length || rows.length > 200 ||
      typeof body.probe !== 'boolean') throw Error('SANYCH_RNP_FINANCE_BAD_ENVELOPE');
  const seen = new Set();
  rows.forEach(function(r) {
    if (!Array.isArray(r)||r.length!==13||!Number.isSafeInteger(r[0])||r[0]<0||seen.has(r[0])||
        r.slice(1).some(v => v !== null && (typeof v !== 'number' || !Number.isFinite(v))))
      throw Error('SANYCH_RNP_FINANCE_BAD_ROW');
    seen.add(r[0]);
  });
  if (!seen.has(0)) throw Error('SANYCH_RNP_FINANCE_MISSING_STORE');
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw Error('SANYCH_RNP_FINANCE_BUSY');
  try {
    const ss=SpreadsheetApp.openById(sid), sheet=ss.getSheetByName(tab);
    if (!sheet || sheet.getSheetId()!==sheetId || sheet.getMaxColumns()<50)
      throw Error('SANYCH_RNP_FINANCE_SCHEMA');
    const qa="'"+tab+"'!";
    function get(a1, option) {
      return Sheets.Spreadsheets.Values.get(sid,a1,{valueRenderOption:option||'UNFORMATTED_VALUE'}).values||[];
    }
    const header=get(qa+'A1:AX1')[0]||[];
    if (header[0]!=='Дата'||header[1]!=='Уровень'||header[28]!=='Ключ'||header[49]!=='Изменение всех оценок')
      throw Error('SANYCH_RNP_FINANCE_HEADER');
    const canonical=get("'90_SM_Факт_Дни'!A1:AO");
    if (canonical[0][13]!=='net_sales_qty'||canonical[0][16]!=='revenue_rub'||
        canonical[0][19]!=='prime_cost_rub'||canonical[0][29]!=='tax_rub')
      throw Error('SANYCH_RNP_FINANCE_CANONICAL_SCHEMA');
    const basis=new Map();
    function numeric(v) { return typeof v==='number' && Number.isFinite(v); }
    canonical.slice(1).forEach(function(r) {
      if (!numeric(r[1]) || r[1]>=day || r[5]!=='sanych_wb' || r[40]!=='FACTUAL_INNER_ANALYTICS') return;
      const nm=Number(r[6]);
      if (!seen.has(nm)) return;
      const b=basis.get(nm)||{};
      if (numeric(r[13])&&r[13]>0&&numeric(r[19])&&r[19]>0&&(!b.costDate||b.costDate<r[1]))
        { b.cost=r[19]/r[13]; b.costDate=r[1]; }
      if (numeric(r[16])&&r[16]>0&&numeric(r[29])&&r[29]>=0&&(!b.taxDate||b.taxDate<r[1]))
        { b.tax=r[29]/r[16]; b.taxDate=r[1]; }
      basis.set(nm,b);
    });
    let storeCost=0,storeTax=0;
    const project=new Map();
    rows.filter(r=>r[0]!==0).forEach(function(r) {
      const b=basis.get(r[0])||{};
      const cost=r[1]===0?0:numeric(r[1])&&numeric(b.cost)?r[1]*b.cost:null;
      const tax=r[3]===0?0:numeric(r[3])&&numeric(b.tax)?r[3]*b.tax:null;
      storeCost=cost===null||storeCost===null?null:storeCost+cost;
      storeTax=tax===null||storeTax===null?null:storeTax+tax;
      project.set(r[0],[cost,tax,b.costDate||null,b.taxDate||null]);
    });
    project.set(0,[storeCost,storeTax,null,null]);
    const oldKeys=get(qa+'AC1:AC').map(r=>r[0]), idx=new Map();
    oldKeys.slice(1).forEach(function(key,i){
      if (!key) return;
      if (!/^\d{5}\|(STORE|SKU)\|\d+$/.test(key)||idx.has(key))throw Error('SANYCH_RNP_FINANCE_KEYS');
      idx.set(key,i+2);
    });
    let cursor=oldKeys.length;
    const maxRows=sheet.getMaxRows();
    const templates=get(qa+'A2:AQ3','FORMULA');
    const formulaCols=[21,22,23,24,41,42];
    const fmRegex=/\b([A-Z]+)([23])\b/g;
    function formulaAt(nm, col, row) {
      const ti=nm===0?0:1, raw=(templates[ti]||[])[col];
      if (typeof raw!=='string'||raw[0]!=='=')throw Error('SANYCH_RNP_FINANCE_FORMULA_TEMPLATE');
      return raw.replace(fmRegex,(m,letters,base)=>Number(base)===ti+2?letters+row:m);
    }
    const entries=rows.map(function(r){
      const nm=r[0], type=nm?'SKU':'STORE', key=day+'|'+type+'|'+nm;
      const existing=idx.has(key), row=existing?idx.get(key):++cursor;
      const v=[day,type,nm,r[1],r[2],r[3],r[4],r[5],r[6],r[7],null,r[8],r[9],r[10],r[11],r[12],
        numeric(r[3])&&numeric(r[5])?r[3]-r[5]:null,numeric(r[3])&&numeric(r[4])?r[3]-r[4]:null,
        ...project.get(nm).slice(0,2)];
      return {nm:nm,row:row,key:key,existing:existing,v:v,meta:[...project.get(nm).slice(2),'WB_API_DAILY_ESTIMATE',key]};
    });
    const bounded=entries.filter(e=>e.row<=maxRows);
    function nativeRead_(list, end, option) {
      const result=[];
      for(let i=0;i<list.length;i+=15) {
        const batch=Sheets.Spreadsheets.Values.batchGet(sid,{
          ranges:list.slice(i,i+15).map(e=>qa+'A'+e.row+':'+end+e.row),valueRenderOption:option
        }).valueRanges||[];
        if(batch.length!==list.slice(i,i+15).length)throw Error('SANYCH_RNP_FINANCE_NATIVE_RANGE_COUNT');
        result.push(...batch);
      }
      return result;
    }
    const old=nativeRead_(bounded,'AQ','FORMULA');
    if(old.length!==bounded.length)throw Error('SANYCH_RNP_FINANCE_PRECHECK');
    old.forEach(function(item,i){
      const row=(item.values||[[]])[0], e=bounded[i];
      if((!e.existing&&row.some(v=>v!==''&&v!=null))||(e.existing&&row[28]!==e.key))
        throw Error('SANYCH_RNP_FINANCE_OCCUPIED');
      if([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,25,26,27,28].some(j=>typeof row[j]==='string'&&row[j][0]==='='))
        throw Error('SANYCH_RNP_FINANCE_FORMULA_GUARD');
    });
    const groups=[];
    let writes=[];
    if(cursor>maxRows)writes.push({appendDimension:{sheetId:sheetId,dimension:'ROWS',length:cursor-maxRows}});
    if(writes.length)groups.push(writes);
    function put(row,col,vals,formulas) {
      writes.push({updateCells:{start:{sheetId:sheetId,rowIndex:row-1,columnIndex:col},
        rows:[{values:vals.map(v=>v===null?{}:{userEnteredValue:formulas?{formulaValue:v}:
          typeof v==='number'?{numberValue:v}:{stringValue:v}})}],fields:'userEnteredValue'}});
    }
    entries.forEach(function(e) {
      writes=[];
      if(e.existing) {
        put(e.row,0,e.v);
        put(e.row,25,e.meta);
      } else {
        const one=Array.from({length:43},()=>({}));
        function place(col,value,type){
          if(value!==null)one[col]={userEnteredValue:{[type|| (typeof value==='number'?'numberValue':'stringValue')]:value}};
        }
        e.v.forEach((v,j)=>place(j,v));
        e.meta.forEach((v,j)=>place(25+j,v));
        const u=e.nm===0?formulaAt(0,20,e.row):
          '=IFERROR(IF(ISNUMBER(VLOOKUP(A'+e.row+'&"|"&C'+e.row+',\'96_RNP_Агрегаты\'!$A$700:$P,8,FALSE)),VLOOKUP(A'+e.row+'&"|"&C'+e.row+',\'96_RNP_Агрегаты\'!$A$700:$P,8,FALSE),""),"")';
        place(20,u,'formulaValue');
        formulaCols.forEach(j=>place(j,formulaAt(e.nm,j,e.row),'formulaValue'));
        writes.push({updateCells:{start:{sheetId:sheetId,rowIndex:e.row-1,columnIndex:0},
          rows:[{values:one}],fields:'userEnteredValue'}});
      }
      groups.push(writes);
    });
    if(body.probe)return {ok:true,action:action,probe:true,verified:entries.length};
    // Each legacy-compatible native request stays small; retry derives exact keys again.
    let requestGroup=[];
    groups.forEach(function(group) {
      if(requestGroup.length+group.length>30) {
        Sheets.Spreadsheets.batchUpdate({requests:requestGroup},sid);
        requestGroup=[];
      }
      requestGroup.push(...group);
    });
    if(requestGroup.length)Sheets.Spreadsheets.batchUpdate({requests:requestGroup},sid);
    const fresh=nativeRead_(entries,'AC','UNFORMATTED_VALUE');
    function eq(x,y){return x===null?y===''||y==null:typeof x==='number'?numeric(y)&&Math.abs(x-y)<0.00001:x===y;}
    if(fresh.length!==entries.length||!entries.every((e,i)=>{
      const got=(fresh[i].values||[[]])[0];
      return e.v.every((v,j)=>eq(v,got[j]))&&e.meta.every((v,j)=>eq(v,got[25+j]));
    }))throw Error('SANYCH_RNP_FINANCE_READBACK_MISMATCH');
    return {ok:true,action:action,probe:false,verified:entries.length};
  } finally {lock.releaseLock();}
}
