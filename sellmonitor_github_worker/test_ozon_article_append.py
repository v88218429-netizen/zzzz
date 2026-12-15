import unittest

from patch_ozon_article_append import MARKER, patch_worker_text


class OzonArticleAppendPatchTests(unittest.TestCase):
    def test_patch_adds_fast_path_and_short_lease(self):
        source = """function sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(payload){
if(current&&Number(current.expiresAt)>now){
        var retry=Math.max(1,Math.ceil((Number(current.expiresAt)-now)/1000)+2);
        return busy('OZON_SUMMARY_WRITER_LOCK_BUSY',Math.min(1800,retry));
      }
props.setProperty(leaseKey,JSON.stringify({token:token,expiresAt:now+30*60*1000,target:targetCabinet}));
var oldViewValues=view.getRange(1,1,oldLast,oldWidth).getValues(),oldViewFormulas=view.getRange(1,1,oldLast,oldWidth).getFormulas();
      var oldView=oldViewValues.map(function(row,rowIndex){return row.map(function(value,columnIndex){return {value:value,formula:oldViewFormulas[rowIndex][columnIndex]};});});
      var oldBody=oldLast>4?view.getRange(5,1,oldLast-4,12).getValues():[];
var sameView=datesTyped&&JSON.stringify(oldHeader)===JSON.stringify(viewHeader)&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows,true))&&
        oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];
if(!sameView){
        var viewArchiveId=archiveId;
function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(onlyStore,requestedPhase){
var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),!!(dayMonthMatch||dayRangeMatch));
VERSION: 'github-worker-1.3.156'
"""
        patched = patch_worker_text(source)
        self.assertIn(MARKER, patched)
        self.assertIn('WB_INNER_RANGE_FILTER_V1', patched)
        self.assertIn('OZON_ARTICLE_OPEN_PERIOD_REPLACE_V1', patched)
        self.assertIn("row[sourceDayIx]", patched)
        self.assertIn("var onlyGrain=summaryGrainMatch?summaryGrainMatch[1]", patched)
        stale_grain = "var onlyGrain=(dayMonthMatch||dayRangeMatch)?'day':(phase==='rnp_week'?'week':phase==='rnp_month'?'month':'');"
        installed = patched.replace("var onlyGrain=summaryGrainMatch?summaryGrainMatch[1]:((dayMonthMatch||dayRangeMatch)?'day':(phase==='rnp_week'?'week':phase==='rnp_month'?'month':''));", stale_grain, 1)
        repaired = patch_worker_text(installed)
        self.assertIn("var onlyGrain=summaryGrainMatch?summaryGrainMatch[1]", repaired)
        self.assertIn("VERSION: 'github-worker-1.3.158'", repaired)
        self.assertIn("expiresAt:now+8*60*1000", patched)
        self.assertIn("startedAt:now", patched)
        self.assertIn("var appendOnly=oldWidth===12", patched)
        self.assertIn("if(!sameView&&!appendOnly&&!replaceOpenPeriod)", patched)
        self.assertIn("VERSION: 'github-worker-1.3.157'", patched)
        targeted_source = patched.replace(
            "function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(onlyStore,requestedPhase){",
            "function sellmonitorGithubWbInnerUpsert_(){}\nfunction sellmonitorGithubPublishWbInnerPeriodsUnlocked_(onlyStore,requestedPhase){\nvar ss=SpreadsheetApp.openById(cfg.id);\n      var day=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.day,head);\n      var week=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.week,head);\n      var month=sellmonitorGithubWbInnerEnsureSheet_(ss,SMC_WB_INNER_SUMMARY_V1.tabs.month,head);\nres.week=sellmonitorGithubWbInnerUpsert_(ss,week,head,summaryWeekRows,cfg.name);",
            1,
        )
        targeted = patch_worker_text(targeted_source)
        self.assertIn("WB_INNER_TARGETED_WEEK_UPSERT_V1", targeted)
        self.assertIn("res.week=targetWeekStart?sellmonitorGithubWbInnerUpsertWeekApi_", targeted)
        self.assertIn("WB_INNER_TARGETED_WEEK_SHEETS_API_V1", targeted)
        self.assertIn("Sheets.Spreadsheets.Values.batchUpdate", targeted)
        self.assertIn("WB_INNER_TARGETED_WEEK_SMALL_READ_V1", targeted)
        self.assertIn("WB_INNER_SHEETS_API_READ_FALLBACK_V1", targeted)
        self.assertIn("function readValues_", targeted)
        self.assertIn("WB_INNER_READ_FAILED:", targeted)
        self.assertIn("q+'!AR2:AR'+rowCount", targeted)
        self.assertIn("function readRows_(refs,label)", targeted)
        self.assertIn("readRows_(verifyRefs,'READBACK')", targeted)
        self.assertNotIn("q+'!A2:AR'+rowCount", targeted)
        self.assertNotIn("q+'!A2:AR'+Math.max(2,endRow)", targeted)

    def test_patch_is_idempotent(self):
        source = """function sellmonitorGithubPublishOzonSummaryOrdersUnlocked_(payload){
if(current&&Number(current.expiresAt)>now){
        var retry=Math.max(1,Math.ceil((Number(current.expiresAt)-now)/1000)+2);
        return busy('OZON_SUMMARY_WRITER_LOCK_BUSY',Math.min(1800,retry));
      }
props.setProperty(leaseKey,JSON.stringify({token:token,expiresAt:now+30*60*1000,target:targetCabinet}));
var oldViewValues=view.getRange(1,1,oldLast,oldWidth).getValues(),oldViewFormulas=view.getRange(1,1,oldLast,oldWidth).getFormulas();
      var oldView=oldViewValues.map(function(row,rowIndex){return row.map(function(value,columnIndex){return {value:value,formula:oldViewFormulas[rowIndex][columnIndex]};});});
      var oldBody=oldLast>4?view.getRange(5,1,oldLast-4,12).getValues():[];
var sameView=datesTyped&&JSON.stringify(oldHeader)===JSON.stringify(viewHeader)&&
        JSON.stringify(sellmonitorGithubOzonNormalizeRows_(oldBody,true))===JSON.stringify(sellmonitorGithubOzonNormalizeRows_(viewRows,true))&&
        oldMeta[0]===viewTitle[0]&&oldMeta[1]===viewDescription[0]&&oldMeta[2]===viewCoverage[0];
if(!sameView){
        var viewArchiveId=archiveId;
function sellmonitorGithubPublishWbInnerPeriodsUnlocked_(onlyStore,requestedPhase){
var built=sellmonitorGithubWbInnerBuildRows_(allRows,headers,shop,Session.getScriptTimeZone(),!!(dayMonthMatch||dayRangeMatch));
VERSION: 'github-worker-1.3.156'
"""
        patched = patch_worker_text(source)
        self.assertEqual(patch_worker_text(patched), patched)


if __name__ == "__main__":
    unittest.main()
