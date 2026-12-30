#!/usr/bin/env python3
"""Make Ozon article publishing incremental and recover stale writer leases."""
from pathlib import Path
import re
import sys

MARKER = "OZON_ARTICLE_APPEND_FAST_PATH_V1"


def replace_once(source, old, new, label):
    n = source.count(old)
    if n != 1:
        raise SystemExit(label + "_ANCHOR_MISMATCH:" + str(n))
    return source.replace(old, new, 1)


def patch_worker_text(source):
    original=source
    if MARKER not in source:
        source = replace_once(source, """if(current&&Number(current.expiresAt)>now){
        var retry=Math.max(1,Math.ceil((Number(current.expiresAt)-now)/1000)+2);
        return busy('OZON_SUMMARY_WRITER_LOCK_BUSY',Math.min(1800,retry));
      }""", """if(current&&Number(current.expiresAt)>now){
            /* OZON_SUMMARY_LEASE_RECOVERY_V1 */
            var currentStartedAt=Number(current.startedAt)||Number(current.expiresAt)-30*60*1000;
            var safeLeaseMs=8*60*1000;
            if(now-currentStartedAt<safeLeaseMs){
              var retry=Math.max(1,Math.ceil((currentStartedAt+safeLeaseMs-now)/1000)+2);
              return busy('OZON_SUMMARY_WRITER_LOCK_BUSY',Math.min(600,retry));
            }
            props.deleteProperty(conflictKeys[i]);
          }else if(current)props.deleteProperty(conflictKeys[i]);""", "OZON_LEASE_RECOVERY")
        source = replace_once(source,
            "props.setProperty(leaseKey,JSON.stringify({token:token,expiresAt:now+30*60*1000,target:targetCabinet}));",
            "props.setProperty(leaseKey,JSON.stringify({token:token,startedAt:now,expiresAt:now+8*60*1000,target:targetCabinet}));",
            "OZON_LEASE_TTL")
        source = replace_once(source, """var oldViewValues=view.getRange(1,1,oldLast,oldWidth).getValues(),oldViewFormulas=view.getRange(1,1,oldLast,oldWidth).getFormulas();
      var oldView=oldViewValues.map(function(row,rowIndex){return row.map(function(value,columnIndex){return {value:value,formula:oldViewFormulas[rowIndex][columnIndex]};});});
      var oldBody=oldLast>4?view.getRange(5,1,oldLast-4,12).getValues():[];""", """var oldViewValues=view.getRange(1,1,oldLast,oldWidth).getValues(),oldViewFormulas=view.getRange(1,1,oldLast,oldWidth).getFormulas();
          var oldView=oldViewValues.map(function(row,rowIndex){return row.map(function(value,columnIndex){return {value:value,formula:oldViewFormulas[rowIndex][columnIndex]};});});
          /* OZON_ARTICLE_APPEND_FAST_PATH_V1 */
          var oldBody=oldLast>4?oldViewValues.slice(4).map(function(row){return row.slice(0,12);}):[];""", "OZON_ARTICLE_BODY_READ")
        same_view_pattern = re.compile(r"var sameView=datesTyped&&.*?;", re.S)
        same_view_matches = same_view_pattern.findall(source)
        if len(same_view_matches) != 1:
            raise SystemExit("OZON_ARTICLE_PREFIX_ANCHOR_MISMATCH:" + str(len(same_view_matches)))
        source = same_view_pattern.sub("""var bodySame=datesTyped&&JSON.stringify(oldHeader)===JSON.stringify(viewHeader)&&
            JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows,true));
          var appendOnly=oldWidth===12&&datesTyped&&JSON.stringify(oldHeader)===JSON.stringify(viewHeader)&&oldBody.length<=viewRows.length&&
            JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows.slice(0,oldBody.length),true));
          var sameView=bodySame&&oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];""", source, count=1)
        source = replace_once(source, """if(!sameView){
        var viewArchiveId=archiveId;""", """if(!sameView&&appendOnly){
            /* OZON_ARTICLE_APPEND_FAST_PATH_V1 */
            var viewArchiveId=archiveId,appendStart=oldBody.length,appendRows=storedViewRows.slice(appendStart);
            if(oldMeta[0]!==viewTitle[0]||oldMeta[1]!==viewDescription[0]||oldMeta[2]!==viewCoverage[0])
              archived+=sellmonitorGithubOzonArchive_(archive,target.name,'A1:A3',oldMeta.map(function(value){return [value];}),sourceUpdated,viewArchiveId,ozonGridAudit,[1,2,3]);
            view.getRange(1,1,3,1).setValues([[viewTitle[0]],[viewDescription[0]],[viewCoverage[0]]]);
            if(appendRows.length){
              var appendFirstRow=5+appendStart;
              sellmonitorGithubOzonEnsureRows_(view,appendFirstRow+appendRows.length-1,{stage:'article_view_append',target_range:target.name+'!A'+appendFirstRow+':L'+(appendFirstRow+appendRows.length-1)},ozonGridAudit);
              view.getRange(appendFirstRow,1,appendRows.length,12).setValues(appendRows);
              view.getRange(appendFirstRow,2,appendRows.length,2).setNumberFormat('dd.mm.yyyy');
              view.getRange(appendFirstRow,7,appendRows.length,2).setNumberFormat('#,##0');
              view.getRange(appendFirstRow,9,appendRows.length,2).setNumberFormat('#,##0.###');
              var groupRanges=[];
              appendRows.forEach(function(row,index){if(String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')===0)groupRanges.push('A'+(appendFirstRow+index)+':L'+(appendFirstRow+index));});
              if(groupRanges.length)view.getRangeList(groupRanges).setBackground('#D9EAF7').setFontColor('#17365D').setFontWeight('bold');
            }
            view.setFrozenRows(4);view.setHiddenGridlines(true);
            if(view.getFilter())view.getFilter().remove();
            view.getRange(4,1,viewRows.length+1,12).createFilter();
          }
          if(!sameView&&!appendOnly){
            var viewArchiveId=archiveId;""", "OZON_ARTICLE_APPEND")
    ozon_tail_marker = "OZON_ARTICLE_OPEN_PERIOD_REPLACE_V1"
    if ozon_tail_marker not in source:
        source = replace_once(source,
            "var sameView=bodySame&&oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];",
            """function openPeriodIndex_(rows){
        var periodLabel=target.kind==='week'?'НЕДЕЛЯ':'МЕСЯЦ';
        for(var i=0;i<rows.length;i++){
          if(String(rows[i][0]||'')==='ИТОГО МАГАЗИНА · '+periodLabel&&String(rows[i][10]||'').indexOf('Предварительно')===0)return i;
        }
        return -1;
      }
      var oldOpenPeriod=openPeriodIndex_(oldBody),newOpenPeriod=openPeriodIndex_(viewRows);
      var replaceOpenPeriod=target.kind!=='day'&&oldWidth===12&&oldOpenPeriod>=0&&newOpenPeriod>=0&&oldOpenPeriod===newOpenPeriod&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody.slice(0,oldOpenPeriod),true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows.slice(0,newOpenPeriod),true));
      var sameView=bodySame&&oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];""",
            "OZON_ARTICLE_OPEN_PERIOD_DETECT")
        source = replace_once(source, """if(!sameView&&appendOnly){""", """if(!sameView&&replaceOpenPeriod){
        /* OZON_ARTICLE_OPEN_PERIOD_REPLACE_V1 */
        var tailFirstRow=5+oldOpenPeriod,oldTail=oldBody.slice(oldOpenPeriod),newTail=storedViewRows.slice(newOpenPeriod);
        if(oldTail.length){
          var tailOffsets=oldTail.map(function(row,index){return tailFirstRow+index;});
          var tailRanges=[],tailStart=null,tailEnd=null;
          tailOffsets.forEach(function(offset){if(tailStart===null){tailStart=offset;tailEnd=offset;return;}if(offset===tailEnd+1){tailEnd=offset;return;}tailRanges.push(tailStart===tailEnd?String(tailStart):String(tailStart)+'-'+String(tailEnd));tailStart=offset;tailEnd=offset;});
          if(tailStart!==null)tailRanges.push(tailStart===tailEnd?String(tailStart):String(tailStart)+'-'+String(tailEnd));
          archived+=sellmonitorGithubOzonArchive_(archive,target.name,'A1:L'+oldLast+';changed_rows='+tailRanges.join(','),oldView.slice(4+oldOpenPeriod),sourceUpdated,archiveId,ozonGridAudit,tailOffsets);
        }
        if(oldMeta[0]!==viewTitle[0]||oldMeta[1]!==viewDescription[0]||oldMeta[2]!==viewCoverage[0]){
          archived+=sellmonitorGithubOzonArchive_(archive,target.name,'A1:A3',oldMeta.map(function(value){return [value];}),sourceUpdated,archiveId,ozonGridAudit,[1,2,3]);
          view.getRange(1,1,3,1).setValues([[viewTitle[0]],[viewDescription[0]],[viewCoverage[0]]]);
        }
        var tailClear=Math.max(oldTail.length,newTail.length);
        if(tailClear)sellmonitorGithubOzonEnsureRows_(view,tailFirstRow+tailClear-1,{stage:'article_view_open_period',target_range:target.name+'!A'+tailFirstRow+':L'+(tailFirstRow+tailClear-1)},ozonGridAudit);
        if(tailClear)view.getRange(tailFirstRow,1,tailClear,12).clearContent();
        if(newTail.length){
          view.getRange(tailFirstRow,1,newTail.length,12).setValues(newTail);
          view.getRange(tailFirstRow,2,newTail.length,2).setNumberFormat('dd.mm.yyyy');
          view.getRange(tailFirstRow,7,newTail.length,2).setNumberFormat('#,##0');
          view.getRange(tailFirstRow,9,newTail.length,2).setNumberFormat('#,##0.###');
          var tailGroupRanges=[];
          newTail.forEach(function(row,index){if(String(row[0]||'').indexOf('ИТОГО МАГАЗИНА ·')===0)tailGroupRanges.push('A'+(tailFirstRow+index)+':L'+(tailFirstRow+index));});
          if(tailGroupRanges.length)view.getRangeList(tailGroupRanges).setBackground('#D9EAF7').setFontColor('#17365D').setFontWeight('bold');
        }
        view.setFrozenRows(4);view.setHiddenGridlines(true);
        if(view.getFilter())view.getFilter().remove();
        view.getRange(4,1,viewRows.length+1,12).createFilter();
      }
      if(!sameView&&appendOnly){""", "OZON_ARTICLE_OPEN_PERIOD_WRITE")
        source = replace_once(source, "if(!sameView&&!appendOnly){", "if(!sameView&&!appendOnly&&!replaceOpenPeriod){", "OZON_ARTICLE_OPEN_PERIOD_FULL_REBUILD")
        source = source.replace("function sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(", "/* " + ozon_tail_marker + " */\nfunction sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(", 1)
    wb_marker = "WB_INNER_RANGE_FILTER_V1"
    modern_summary = "var summaryMatch=phase.match(/^summary_(day|week|month)_" in source
    if modern_summary and wb_marker not in source:
        modern_build = "var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),summaryMatch?summaryMatch[1]:!!(dayMonthMatch||dayRangeMatch));"
        modern_required = [
            "if(summaryMatch&&onlyStore!=='sanych_wb')throw new Error('WB_INNER_SUMMARY_PHASE_SANYCH_ONLY:'+phase);",
            "allRows=allRows.filter(function(r){var d=sellmonitorGithubWbInnerDateKey_(r[summaryDateIx],Session.getScriptTimeZone());return d>=summaryPeriodStart&&d<=summaryPeriodEnd;});",
            "var periodRangeStart=weekRangeMatch?weekRangeStart:dayRangeStart;",
            "var periodRangeEnd=weekRangeMatch?weekRangeEnd:dayRangeEnd;",
            "sellmonitorGithubWbInnerWriteJournal_(ss,cfg,res,built,sourceIds,phase);",
        ]
        for anchor in modern_required:
            if source.count(anchor)!=1:
                raise SystemExit("WB modern range contract mismatch: "+anchor[:100])
        modern_replacement = """/* WB_INNER_RANGE_FILTER_V1 */
      var buildRows=allRows;
      if(!summaryMatch&&(dayRangeMatch||weekRangeMatch)){
        var sourceDayIx=headers.indexOf('period_from');
        if(sourceDayIx<0)throw new Error('WB_INNER_FACTS_SCHEMA_MISMATCH');
        buildRows=allRows.filter(function(row){var d=sellmonitorGithubWbInnerDateKey_(row[sourceDayIx],Session.getScriptTimeZone());return d&&d>=periodRangeStart&&d<=periodRangeEnd;});
      }
      var buildGrain=summaryMatch?summaryMatch[1]:((dayMonthMatch||dayRangeMatch)?'day':(weekRangeMatch||phase==='rnp_week'?'week':phase==='rnp_month'?'month':''));
      var built=sellmonitorGithubWbInnerBuildRows_(buildRows,headers,shop,Session.getScriptTimeZone(),buildGrain);"""
        source=replace_once(source,modern_build,modern_replacement,"WB_INNER_MODERN_RANGE_FILTER")
    elif not modern_summary and wb_marker not in source:
        wb_anchor = "var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),summaryGrainMatch?summaryGrainMatch[1]:!!(dayMonthMatch||dayRangeMatch));"
        if wb_anchor not in source:
            wb_anchor = "var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),!!(dayMonthMatch||dayRangeMatch));"
        wb_replacement = """var buildRows=allRows;
       var exactRangeStart=dayRangeMatch?dayRangeStart:(exactWeekStart||'');
       var exactRangeEnd=dayRangeMatch?dayRangeEnd:(exactWeekEnd||'');
       if(exactRangeStart){
         var sourceDayIx=headers.indexOf('period_from');
         if(sourceDayIx<0)throw new Error('WB_INNER_FACTS_SCHEMA_MISMATCH');
         buildRows=allRows.filter(function(row){var d=sellmonitorGithubWbInnerDateKey_(row[sourceDayIx],Session.getScriptTimeZone());return d&&d>=exactRangeStart&&d<=exactRangeEnd;});
       }
       var onlyGrain=summaryGrainMatch?summaryGrainMatch[1]:((dayMonthMatch||dayRangeMatch)?'day':(phase==='rnp_week'?'week':phase==='rnp_month'?'month':''));
       /* WB_INNER_RANGE_FILTER_V1 */
       var built=sellmonitorGithubWbInnerBuildRows_(buildRows,headers,shop,Session.getScriptTimeZone(),onlyGrain);"""
        source = replace_once(source, wb_anchor, wb_replacement, "WB_INNER_RANGE_FILTER")
        wb_marker = "WB_INNER_RANGE_FILTER_V1"
        source = source.replace("function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(", "/* " + wb_marker + " */\nfunction sellmonitorGithubPublishWbInnerPeriodsUnlocked_(", 1)
    stale_grain = "var onlyGrain=(dayMonthMatch||dayRangeMatch)?'day':(phase==='rnp_week'?'week':phase==='rnp_month'?'month':'');"
    fixed_grain = "var onlyGrain=summaryGrainMatch?summaryGrainMatch[1]:((dayMonthMatch||dayRangeMatch)?'day':(phase==='rnp_week'?'week':phase==='rnp_month'?'month':''));"
    if not modern_summary and stale_grain in source:
        source = replace_once(source, stale_grain, fixed_grain, "WB_INNER_SUMMARY_GRAIN_FILTER")
    week_upsert_marker = "WB_INNER_TARGETED_WEEK_UPSERT_V1"
    if not modern_summary and week_upsert_marker not in source:
        week_call = "res.week=sellmonitorGithubWbInnerUpsert_(ss,week,head,summaryWeekRows,cfg.name);"
        if week_call in source:
            targeted_call = "res.week=targetWeekStart?sellmonitorGithubWbInnerUpsertWeekApi_(cfg.id,head,summaryWeekRows,cfg.name,targetWeekStart):sellmonitorGithubWbInnerUpsert_(ss,week,head,summaryWeekRows,cfg.name);"
            source = replace_once(source, week_call, targeted_call, "WB_INNER_TARGETED_WEEK_CALL")
            helper_anchor = "function sellmonitorGithubWbInnerUpsert_("
            helper = r"""
/* WB_INNER_TARGETED_WEEK_UPSERT_V1 */
function sellmonitorGithubWbInnerUpsertWeek_(ss,sh,headers,rows,storeName,weekStart){
  var keyCol=headers.length,last=sh.getLastRow(),keyValues=last>1?sh.getRange(2,keyCol,last-1,1).getValues():[],rowByKey={},duplicates=0;
  keyValues.forEach(function(cell,i){var key=String(cell[0]||'');if(!key)return;if(rowByKey[key])duplicates++;rowByKey[key]=i+2;});
  if(duplicates)throw new Error('WB_INNER_TARGET_DUPLICATE_KEYS:'+sh.getName()+':'+duplicates);
  var indexes=[],appendRows=[],oldByKey={};
  rows.forEach(function(row){var key=String(row[keyCol-1]||''),at=rowByKey[key];if(at)indexes.push(at);else appendRows.push(row);});
  indexes.sort(function(a,b){return a-b;});
  var i=0;
  while(i<indexes.length){var j=i+1;while(j<indexes.length&&indexes[j]===indexes[j-1]+1)j++;var block=sh.getRange(indexes[i],1,j-i,keyCol).getValues();block.forEach(function(row,n){oldByKey[String(row[keyCol-1]||'')]=row;});i=j;}
  var changedRows=[],archiveRows=[],verifiedByKey={},archived=0,skippedIncomplete=0;
  rows.forEach(function(row){
    var key=String(row[keyCol-1]||''),prior=oldByKey[key];
    if(!prior){verifiedByKey[key]=row;return;}
    var priorStatus=String(prior[keyCol-4]||''),nextStatus=String(row[keyCol-4]||'');
    if(/^FACTUAL/.test(priorStatus)&&!/^FACTUAL/.test(nextStatus)){skippedIncomplete++;verifiedByKey[key]=prior;return;}
    var sameData=prior.slice(0,keyCol-2).concat(prior.slice(keyCol-1)).join('\u001f')===row.slice(0,keyCol-2).concat(row.slice(keyCol-1)).join('\u001f');
    if(!sameData){archiveRows.push([new Date(),sh.getName(),key,JSON.stringify(prior)]);changedRows.push({row:rowByKey[key],values:row});verifiedByKey[key]=row;}
    else verifiedByKey[key]=prior;
  });
  if(archiveRows.length){var archive=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.archive,['Время архива','Лист','record_key','Старая строка JSON']);var archiveAt=archive.getLastRow()+1;if(archiveAt+archiveRows.length-1>archive.getMaxRows())archive.insertRowsAfter(archive.getMaxRows(),Math.max(100,archiveAt+archiveRows.length-1-archive.getMaxRows()));archive.getRange(archiveAt,1,archiveRows.length,4).setValues(archiveRows);archived=archiveRows.length;}
  changedRows.sort(function(a,b){return a.row-b.row;});
  function applyFormats(start,count){var fmts=new Array(keyCol).fill('');fmts[1]='dd.mm.yyyy';fmts[2]='dd.mm.yyyy';headers.forEach(function(h,i){if(/_rub$/.test(String(h)))fmts[i]='#,##0.00';else if(/^(margin|roi|buyout)$/.test(String(h)))fmts[i]='0.0%';else if(/(_qty|_count)$/.test(String(h)))fmts[i]='#,##0.##';});var from=-1,current='';for(var c=0;c<=fmts.length;c++){var fmt=c<fmts.length?fmts[c]:'';if(fmt!==current){if(current)sh.getRange(start,from+1,count,c-from).setNumberFormat(current);current=fmt;from=c;}}}
  function writeGroups(list){var n=0;while(n<list.length){var m=n+1;while(m<list.length&&list[m].row===list[m-1].row+1)m++;sh.getRange(list[n].row,1,m-n,keyCol).setValues(list.slice(n,m).map(function(x){return x.values;}));applyFormats(list[n].row,m-n);n=m;}}
  writeGroups(changedRows);
  var firstAppend=0;
  if(appendRows.length){firstAppend=sh.getLastRow()+1;var at=firstAppend;for(var a=0;a<appendRows.length;a+=SMC_WB_INNER_SUMMARY_V1.chunk){var part=appendRows.slice(a,a+SMC_WB_INNER_SUMMARY_V1.chunk),need=at+part.length-1;if(need>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),Math.max(100,need-sh.getMaxRows()));sh.getRange(at,1,part.length,keyCol).setValues(part);applyFormats(at,part.length);at+=part.length;}}
  SpreadsheetApp.flush();
  var written=changedRows.map(function(x){return {row:x.row,values:x.values};});
  appendRows.forEach(function(row,index){written.push({row:firstAppend+index,values:row});});
  written.sort(function(a,b){return a.row-b.row;});
  var readbackByRow={},n=0;
  while(n<written.length){var m=n+1;while(m<written.length&&written[m].row===written[m-1].row+1)m++;var check=sh.getRange(written[n].row,1,m-n,keyCol).getValues();check.forEach(function(row,k){readbackByRow[written[n].row+k]=row;});n=m;}
  written.forEach(function(item){var check=readbackByRow[item.row];if(!check||check.join('|')!==item.values.join('|'))throw new Error('WB_INNER_READBACK_MISMATCH:'+sh.getName()+':'+weekStart+':'+item.row);});
  var finalLast=sh.getLastRow();if(finalLast>1&&!sh.getFilter())sh.getRange(1,1,finalLast,keyCol).createFilter();
  var verifiedRows=rows.map(function(row){return verifiedByKey[String(row[keyCol-1]||'')];});
  var digestRows=verifiedRows.slice().sort(function(a,b){return String(a[keyCol-1]||'').localeCompare(String(b[keyCol-1]||''));});
  var digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(digestRows),Utilities.Charset.UTF_8).map(function(b){var v=(b<0?b+256:b).toString(16);return v.length===1?'0'+v:v;}).join('');
  return {sheet:sh.getName(),rows:Math.max(0,finalLast-1),new_rows:appendRows.length,changed_rows:changedRows.length,archived_rows:archived,skipped_incomplete_rows:skippedIncomplete,min:weekStart,max:sellmonitorGithubWbInnerAddDays_(weekStart,6),verified:verifiedRows.length,sha256:digest};
}

"""
            if source.count(helper_anchor) != 1:
                raise SystemExit("WB_INNER_TARGETED_WEEK_HELPER_ANCHOR_MISMATCH")
            legacy_block = """var ss=SpreadsheetApp.openById(cfg.id);
      var day=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.day,head);
      var week=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.week,head);
      var month=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.month,head);"""
            fallback_block = """var ss=sellmonitorGithubWbInnerOpenSpreadsheet_(cfg.id,'destination:'+shop);
      var day=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.day,head);
      var week=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.week,head);
      var month=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.month,head);"""
            def targeted_week_block(open_expression):
                return """var exactWeekOnly=Boolean(exactWeekStart&&summaryGrainMatch&&summaryGrainMatch[1]==='week');
      var ss=exactWeekOnly?null:""" + open_expression + """;
      var day=exactWeekOnly?null:sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.day,head);
      var week=exactWeekOnly?null:sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.week,head);
      var month=exactWeekOnly?null:sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.month,head);"""
            replacements = [
                (legacy_block, "SpreadsheetApp.openById(cfg.id)"),
                (fallback_block, "sellmonitorGithubWbInnerOpenSpreadsheet_(cfg.id,'destination:'+shop)"),
            ]
            patched_open = False
            for old_block, open_expression in replacements:
                if old_block in source:
                    source = replace_once(source, old_block, targeted_week_block(open_expression),
                                          "WB_INNER_TARGETED_WEEK_SKIP_SPREADSHEETAPP_OPEN")
                    patched_open = True
                    break
            if not patched_open and week_upsert_marker not in source:
                raise SystemExit("WB_INNER_TARGETED_WEEK_SKIP_SPREADSHEETAPP_OPEN_ANCHOR_MISMATCH")
            api_marker = "WB_INNER_TARGETED_WEEK_SHEETS_API_V1"
            api_helper = r"""
/* WB_INNER_TARGETED_WEEK_SHEETS_API_V1 */
/* WB_INNER_TARGETED_WEEK_SMALL_READ_V1 */
function sellmonitorGithubWbInnerUpsertWeekApi_(spreadsheetId,headers,rows,storeName,weekStart){
  var tab=SMC_WB_INNER_SUMMARY_V1.tabs.week,archiveTab=SMC_WB_INNER_SUMMARY_V1.tabs.archive,width=headers.length;
  var meta=Sheets.Spreadsheets.get(spreadsheetId,{fields:'sheets(properties(title,sheetId,gridProperties(rowCount,columnCount)))'});
  var sheets=meta.sheets||[],target=null,archive=null;
  sheets.forEach(function(item){var p=item.properties||{};if(p.title===tab)target=p;if(p.title===archiveTab)archive=p;});
  if(!target)throw new Error('WB_INNER_TARGET_TAB_MISSING:'+tab);
  if(!archive)throw new Error('WB_INNER_ARCHIVE_TAB_MISSING:'+archiveTab);
  var rowCount=Number(target.gridProperties&&target.gridProperties.rowCount)||1000;
  if(Number(target.gridProperties&&target.gridProperties.columnCount)<width)throw new Error('WB_INNER_TARGET_WIDTH_MISMATCH:'+tab);
  var q="'"+tab.replace(/'/g,"''")+"'",aq="'"+archiveTab.replace(/'/g,"''")+"'";
  var fallbackSheet=null,readFallbacks=0;
  /* WB_INNER_SHEETS_API_READ_FALLBACK_V1 */
  function readValues_(range,startRow,startColumn,numRows,numColumns,label){
    try{return Sheets.Spreadsheets.Values.get(spreadsheetId,range,{valueRenderOption:'UNFORMATTED_VALUE'}).values||[];}
    catch(apiError){
      try{
        if(!fallbackSheet){var fallbackBook=SpreadsheetApp.openById(spreadsheetId);fallbackSheet=fallbackBook.getSheetByName(tab);if(!fallbackSheet)throw new Error('WB_INNER_TARGET_TAB_MISSING:'+tab);}
        var values=fallbackSheet.getRange(startRow,startColumn,numRows,numColumns).getValues();
        readFallbacks++;
        console.log('WB_INNER_SHEETS_API_READ_FALLBACK=tab:'+tab+';label:'+label+';reason:'+String(apiError).slice(0,240));
        return values;
      }catch(fallbackError){throw new Error('WB_INNER_READ_FAILED:'+label+';sheets_api='+String(apiError).slice(0,240)+';spreadsheet_app='+String(fallbackError).slice(0,240));}
    }
  }
  var hr=readValues_(q+'!A1:AR1',1,1,1,width,'HEADER');
  if(!hr.length||headers.some(function(h,i){return String(hr[0][i]||'')!==String(h);}))throw new Error('WB_INNER_TARGET_SCHEMA_MISMATCH:'+tab);
  var rawKeys=readValues_(q+'!AR2:AR'+rowCount,2,width,Math.max(0,rowCount-1),1,'KEYS');
  function serial(v){return v instanceof Date?v.getTime()/86400000+25569:v;}
  function norm(v){return v.map(function(x){return x==null?'':serial(x);});}
  var rowByKey=Object.create(null),lastDataRow=1,existingCount=0,dups=0;
  rawKeys.forEach(function(r,i){var key=String((r&&r[0])||'').trim();if(!key)return;existingCount++;var row=i+2;if(rowByKey[key])dups++;rowByKey[key]=row;lastDataRow=row;});
  if(dups)throw new Error('WB_INNER_TARGET_DUPLICATE_KEYS:'+tab+':'+dups);
  var existing=Object.create(null),changed=[],archiveRows=[],appendRows=[],verified=Object.create(null),skipped=0;
  function readRows_(refs,label){
    var sorted=refs.slice().sort(function(a,b){return a.row-b.row;}),out=Object.create(null),n=0;
    while(n<sorted.length){
      var m=n+1;while(m<sorted.length&&sorted[m].row===sorted[m-1].row+1)m++;
      var firstRow=sorted[n].row,lastRow=sorted[m-1].row;
      var got=readValues_(q+'!A'+firstRow+':AR'+lastRow,firstRow,1,lastRow-firstRow+1,width,label);
      if(got.length!==lastRow-firstRow+1)throw new Error('WB_INNER_'+label+'_ROW_COUNT_MISMATCH:'+tab+':'+firstRow+':'+lastRow+':'+got.length);
      for(var j=0;j<got.length;j++){var row=got[j].slice(0,width);while(row.length<width)row.push('');var key=String(row[width-1]||'');if(!key)throw new Error('WB_INNER_'+label+'_EMPTY_KEY:'+tab+':'+(firstRow+j));out[key]=row;}
      n=m;
    }
    return out;
  }
  var wanted=rows.map(function(r){var k=String(r[width-1]||''),at=rowByKey[k];return at?{key:k,row:at}:null;}).filter(function(x){return !!x;});
  var priorRows=readRows_(wanted,'TARGET');
  Object.keys(priorRows).forEach(function(k){existing[k]=priorRows[k];});
  rows.forEach(function(r){
    var k=String(r[width-1]||''),at=rowByKey[k],prior=existing[k];
    if(!at){appendRows.push(r);verified[k]=r;return;}
    if(!prior)throw new Error('WB_INNER_TARGET_ROW_MISSING:'+tab+':'+k);
    var ps=String(prior[width-4]||''),ns=String(r[width-4]||'');
    if(/^FACTUAL/.test(ps)&&!/^FACTUAL/.test(ns)){skipped++;verified[k]=prior;return;}
    var a=norm(prior),b=norm(r),same=a.slice(0,width-2).concat(a.slice(width-1)).join(String.fromCharCode(31))===b.slice(0,width-2).concat(b.slice(width-1)).join(String.fromCharCode(31));
    if(!same){archiveRows.push([serial(new Date()),tab,k,JSON.stringify(prior)]);changed.push({row:at,values:r});verified[k]=r;}else verified[k]=prior;
  });
  if(archiveRows.length){
    var ar=Sheets.Spreadsheets.Values.append({values:archiveRows},spreadsheetId,aq+'!A:D',{valueInputOption:'RAW',insertDataOption:'INSERT_ROWS',includeValuesInResponse:true});
    var av=ar&&ar.updates&&ar.updates.updatedData&&ar.updates.updatedData.values||[];
    if(av.length!==archiveRows.length)throw new Error('WB_INNER_ARCHIVE_READBACK_MISMATCH:'+archiveRows.length+':'+av.length);
  }
  var firstAppend=lastDataRow+1;
  changed.sort(function(a,b){return a.row-b.row;});
  var items=changed.map(function(x){return {row:x.row,values:x.values};});
  appendRows.forEach(function(r,i){items.push({row:firstAppend+i,values:r});});
  items.sort(function(a,b){return a.row-b.row;});
  var data=[],i=0;
  while(i<items.length){var j=i+1;while(j<items.length&&items[j].row===items[j-1].row+1)j++;data.push({range:q+'!A'+items[i].row+':AR'+items[j-1].row,values:items.slice(i,j).map(function(x){return norm(x.values);})});i=j;}
  if(data.length){
    var need=items[items.length-1].row,requests=[];
    if(need>rowCount)requests.push({appendDimension:{sheetId:target.sheetId,dimension:'ROWS',length:need-rowCount}});
    if(requests.length)Sheets.Spreadsheets.batchUpdate({requests:requests},spreadsheetId);
    Sheets.Spreadsheets.Values.batchUpdate({valueInputOption:'RAW',data:data},spreadsheetId);
  }
  var endRow=Math.max(lastDataRow,firstAppend+appendRows.length-1);
  var verifyRefs=items.map(function(x){return {key:String(x.values[width-1]||''),row:x.row};}),check=readRows_(verifyRefs,'READBACK');
  items.forEach(function(x){var k=String(x.values[width-1]||''),rb=check[k];if(!rb)throw new Error('WB_INNER_READBACK_MISSING:'+tab+':'+x.row);var a=norm(rb),b=norm(x.values);if(a.some(function(v,k){return v!==b[k];}))throw new Error('WB_INNER_READBACK_MISMATCH:'+tab+':'+weekStart+':'+x.row);});
  var targetRows=existingCount+appendRows.length;
  var rowsForDigest=rows.map(function(r){return verified[String(r[width-1]||'')];});
  var dig=rowsForDigest.slice().sort(function(a,b){return String(a[width-1]||'').localeCompare(String(b[width-1]||''));});
  var hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(dig.map(norm)),Utilities.Charset.UTF_8).map(function(x){var h=(x<0?x+256:x).toString(16);return h.length===1?'0'+h:h;}).join('');
  return {sheet:tab,rows:targetRows,new_rows:appendRows.length,changed_rows:changed.length,archived_rows:archiveRows.length,skipped_incomplete_rows:skipped,verified:rowsForDigest.length,min:weekStart,max:sellmonitorGithubWbInnerAddDays_(weekStart,6),sha256:hash,writer:readFallbacks?'SpreadsheetApp.read+Sheets.Values.batchUpdate':'Sheets.Values.batchUpdate',read_fallbacks:readFallbacks};
}
"""
            if api_marker not in source:
                source = source.replace(helper_anchor, api_helper + helper + helper_anchor, 1)
            source = source.replace("function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(", "/* " + week_upsert_marker + " */\nfunction sellmonitorGithubPublishWbInnerPeriodsUnlocked_(", 1)
    if source != original:
        versions = re.findall(r"VERSION:\s*'github-worker-1\.3\.(\d+)'", source)
        if len(versions) != 1:
            raise SystemExit("OZON_ARTICLE_WORKER_VERSION_MISMATCH")
        source = re.sub(r"VERSION:\s*'github-worker-1\.3\.(\d+)'",
                        lambda m: "VERSION: 'github-worker-1.3." + str(int(m.group(1))+1) + "'",
                        source, count=1)
    return source

def main():
    if len(sys.argv) != 2:
        raise SystemExit("usage: patch_ozon_article_append.py <apps-script-source-root>")
    worker = Path(sys.argv[1]).resolve() / "SELLMONITOR_GITHUB_WORKER.gs"
    if not worker.exists():
        raise SystemExit("OZON_ARTICLE_WORKER_MISSING")
    before = worker.read_text(encoding="utf-8")
    after = patch_worker_text(before)
    if after != before:
        worker.write_text(after, encoding="utf-8")
        print("OZON_ARTICLE_APPEND_FAST_PATH=patched")
    if MARKER not in after:
        raise SystemExit("OZON_ARTICLE_APPEND_FAST_PATH_READBACK_FAILED")


if __name__ == "__main__":
    main()
