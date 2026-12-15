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
    if wb_marker not in source:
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
    if stale_grain in source:
        source = replace_once(source, stale_grain, fixed_grain, "WB_INNER_SUMMARY_GRAIN_FILTER")
    week_upsert_marker = "WB_INNER_TARGETED_WEEK_UPSERT_V1"
    if week_upsert_marker not in source:
        week_call = "res.week=sellmonitorGithubWbInnerUpsert_(ss,week,head,summaryWeekRows,cfg.name);"
        if week_call in source:
            targeted_call = "res.week=targetWeekStart?sellmonitorGithubWbInnerUpsertWeek_(ss,week,head,summaryWeekRows,cfg.name,targetWeekStart):sellmonitorGithubWbInnerUpsert_(ss,week,head,summaryWeekRows,cfg.name);"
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
            source = source.replace(helper_anchor, helper + helper_anchor, 1)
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
