// Pure date planning for the existing Sanych daily descending axis.
// Do not change data, formulas, dates, range order in other reports, or workbook grid.
function sanychExactDailyAxisPlanV1(scope,axisDates,targetDates,startCol){
  var enabled=scope&&scope.storeId==='sanych_wb'&&scope.sheetName==='01_Дни'&&startCol===15;
  if(!enabled)return {enabled:false};
  var max='';
  var map=Object.create(null),unique=[];
  function strictDate(s){
    if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
    var d=new Date(s+'T00:00:00.000Z');
    return isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
  }
  var firstEnd=0;
  axisDates.forEach(function(day,i){
    if(!day)return;
    if(!strictDate(day)||map[day])throw Error('UNVERIFIED_SANYCH_DATE_AXIS');
    var col=startCol+i;
    map[day]=col;
    unique.push({date:day,col:col});
    if(day>max)max=day;
  });
  if(!unique.length)return {enabled:true,inserts:targetDates.map(function(p){if(!strictDate(p))throw Error('INVALID_SANYCH_TARGET_DATE');return {date:p,beforeCol:startCol};}),relocations:[],preserveOutsideAxis:true};
  while(firstEnd+1<unique.length&&unique[firstEnd].date>unique[firstEnd+1].date)firstEnd++;
  var prefix=unique.slice(0,firstEnd+1),tail=unique.slice(firstEnd+1);
  // Only accept the proven historical layout anomaly: newer dates appended at the far right.
  if(tail.some(function(x){return x.date<prefix[0].date;}))throw Error('UNVERIFIED_SANYCH_DESCENDING_LAYOUT');
  var requested=[],seen=Object.create(null);
  targetDates.forEach(function(p){if(!strictDate(p)||seen[p])throw Error('INVALID_SANYCH_TARGET_DATE');seen[p]=true;requested.push(p);});
  var moves=tail.filter(function(x){return !!seen[x.date];}).sort(function(a,b){return b.date.localeCompare(a.date);});
  var additions=requested.filter(function(p){return !map[p];}).sort(function(a,b){return b.localeCompare(a);}).map(function(day){
    var before=prefix.filter(function(x){return x.date<day;})[0];
    return {date:day,beforeCol:before?before.col:prefix[prefix.length-1].col+1};
  });
  return {enabled:true,inserts:additions,relocations:moves,preserveOutsideAxis:true,newestExistingDate:max};
}

// Translate only an already-proven, single authoritative full-column relocation.
// Return a Sheets v4 request description; this helper does not perform I/O.
function sanychExactDailyMoveRequestV1(input){
  if(!input||input.storeId!=='sanych_wb'||input.sheetName!=='01_Дни'||input.sheetId!==625973470)
    throw Error('SANYCH_MOVE_SCOPE');
  var axis=sanychExactDailyAxisPlanV1(input,input.heads,[input.day],15);
  if(axis.relocations.length!==1||axis.inserts.length!==0||axis.newestExistingDate!==input.day)
    throw Error('SANYCH_MOVE_UNVERIFIED_AXIS');
  if(input.sourceStatus!=='FACTUAL_INNER_ANALYTICS'||input.displayStatus!=='🟢 ФАКТ'||
    input.sourceNumericCompared<1||input.sourceNumericMismatch!==0||input.absentCatalog!==0||
    input.sourceBlankMismatch!==0||input.formulasInRelocatedColumn!==0)
    throw Error('SANYCH_MOVE_UNVERIFIED_VALUES');
  if(!input.exactBackupVerified)throw Error('SANYCH_MOVE_BACKUP_REQUIRED');
  var from=axis.relocations[0].col-1;
  if(from<=14)throw Error('SANYCH_MOVE_UNEXPECTED_POSITION');
  return {moveDimension:{
    source:{sheetId:625973470,dimension:'COLUMNS',startIndex:from,endIndex:from+1},
    destinationIndex:14
  }};
}
