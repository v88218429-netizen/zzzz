"""Build the scoped patch for the already-installed Sanych RNP renderer.

Intended for a surgical release against a pulled, verified worker. This module
does not authenticate, access Sheets, or deploy anything.
"""
import argparse
from pathlib import Path

MARKER = 'WB_SANYCH_RNP_STORE_CANONICAL_DAILY_V1'
ANCHOR = "  var storeTrustIx_=10+built.metricHeaders.length;\n  built.day.forEach(function(r){"
REPLACEMENT = "  var storeTrustIx_=10+built.metricHeaders.length;\n  /* WB_SANYCH_RNP_STORE_CANONICAL_DAILY_V1 */\n  function verifiedSanychStoreDays_() {\n    var cfg = SMC_WB_INNER_SUMMARY_V1.stores.sanych_wb;\n    if (!cfg || ss.getId() !== cfg.id) throw new Error('WB_SANYCH_RNP_WRONG_TARGET');\n    var canonical = ss.getSheetByName('90_SM_Факт_Дни');\n    if (!canonical) throw new Error('WB_SANYCH_RNP_CANONICAL_DAY_MISSING');\n    var fields = ['Период','Начало','Конец','Дней с данными','Ожидаемо дней','Магазин ID','nmId',\n      'Артикул продавца','Группа','Подгруппа'].concat(built.metricHeaders,['Статус источника','Источник','Загружено','Ключ']);\n    var width=fields.length, actual=canonical.getRange(1,1,1,width).getValues()[0];\n    if(fields.some(function(name,i){return String(actual[i]||'')!==String(name);}))\n      throw new Error('WB_SANYCH_RNP_DAILY_SCHEMA');\n    var sourceMin=key(built.min),sourceMax=key(built.max);\n    if(!sourceMin||!sourceMax||sourceMin>sourceMax||!Number.isInteger(built.sourceRows)||built.sourceRows<1)\n      throw new Error('WB_SANYCH_RNP_DAILY_WINDOW_UNVERIFIED');\n    var last=canonical.getLastRow(), trustAt=10+built.metricHeaders.length, seen=Object.create(null), result=[];\n    if(last>35000) throw new Error('WB_SANYCH_RNP_DAILY_SCAN_LIMIT');\n    for(var at=2;at<=last;at+=1000){\n      canonical.getRange(at,1,Math.min(last-at+1,1000),width).getValues().forEach(function(r){\n        var day=key(r[1]),nm=String(r[6]||'').trim();\n        if(!day && r.every(function(value){return value===''||value===null;}))return;\n        if(!day||String(r[5]||'')!=='sanych_wb'||!nm||r[0]!=='ДЕНЬ')\n          throw new Error('WB_SANYCH_RNP_DAILY_IDENTITY');\n        if(day<sourceMin||day>sourceMax)return;\n        var id=day+'|'+nm, trust=String(r[trustAt]||'');\n        if(seen[id]||!r[width-1])throw new Error('WB_SANYCH_RNP_DAILY_DUPLICATE_OR_NO_KEY');\n        if(trust!=='FACTUAL_INNER_ANALYTICS'&&trust!=='PARTIAL_INNER_ANALYTICS')\n          throw new Error('WB_SANYCH_RNP_DAILY_TRUST');\n        seen[id]=true;\n        result.push(r);\n      });\n    }\n    // A summary-phase retry must not feed stale/missing daily cells into the storefront.\n    if(result.length!==built.sourceRows)\n      throw new Error('WB_SANYCH_RNP_DAILY_COVERAGE:'+result.length+':'+built.sourceRows);\n    return result;\n  }\n  var storeDailyInput_=(storeId==='sanych_wb'&&(onlyGrain==='week'||onlyGrain==='month'))\n    ? verifiedSanychStoreDays_() : built.day;\n  storeDailyInput_.forEach(function(r){"


def patch_worker(source: str) -> str:
    if MARKER in source:
        if source.count(MARKER) != 1 or source.count(REPLACEMENT) != 1:
            raise ValueError('incomplete or conflicting Sanych matrix source patch')
        return source
    if source.count(ANCHOR) != 1:
        raise ValueError('Sanych matrix daily-input anchor missing or ambiguous')
    result = source.replace(ANCHOR, REPLACEMENT, 1)
    if result.replace(REPLACEMENT, ANCHOR, 1) != source:
        raise ValueError('unexpected changes outside the matrix daily-input block')
    return result


TRIGGER_MARKER = 'WB_SANYCH_RNP_STORE_HEAD_FOLLOWUP_V1'
TRIGGER_ANCHOR = "function sellmonitorGithubInnerFinanceTickSanych() { return sellmonitorGithubInnerFinanceTick('sanych_wb'); }"
TRIGGER_REPLACEMENT = "/* WB_SANYCH_RNP_STORE_HEAD_FOLLOWUP_V1 */\nfunction sellmonitorGithubInnerFinanceTickSanych() {\n  var started=Date.now();\n  var result=sellmonitorGithubInnerFinanceTick('sanych_wb');\n  // Do not spend the remaining trigger allowance after a slow source request.\n  if(Date.now()-started<45000){\n    try{sellmonitorGithubSanychVisualFollowupV1_();}\n    catch(ignored){\n      PropertiesService.getScriptProperties().setProperty('SMC_SANYCH_VISUAL_FOLLOWUP_STATUS_V1','VISUAL_CHECK_FAILED');\n    }\n  }\n  return result;\n}\nfunction sellmonitorGithubSanychVisualFollowupV1_(){\n  var props=PropertiesService.getScriptProperties(),lock=LockService.getUserLock();\n  var cooldown='SMC_SANYCH_VISUAL_FOLLOWUP_NEXT_CHECK_V1',state='SMC_SANYCH_VISUAL_FOLLOWUP_STATUS_V1';\n  if(!lock.tryLock(1000))return 'lease_busy';\n  var now=Date.now();\n  try{\n    if(Number(props.getProperty(cooldown)||0)>now)return 'checked';\n    props.setProperty(cooldown,String(now+7*60*1000));\n  }finally{lock.releaseLock();}\n  var cfg=SMC_WB_INNER_SUMMARY_V1.stores.sanych_wb;\n  if(!cfg||!cfg.id)throw new Error('WB_SANYCH_VISUAL_SETTINGS_MISSING');\n  var ss=SpreadsheetApp.openById(cfg.id);\n  if(!ss||ss.getId()!==cfg.id)throw new Error('WB_SANYCH_VISUAL_INVALID_SHEET');\n  function day(raw){\n    var match=String(raw==null?'':raw).match(/^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})$/);\n    if(match)return match[3]+'-'+('0'+match[2]).slice(-2)+'-'+('0'+match[1]).slice(-2);\n    return sellmonitorGithubWbInnerDateKey_(raw,ss.getSpreadsheetTimeZone());\n  }\n  var days=ss.getSheetByName('01_Дни');\n  if(!days)throw new Error('WB_SANYCH_VISUAL_DAY_VIEW_MISSING');\n  var verified=day(days.getRange('H1').getValue());\n  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(verified))return 'no_verified_daily_source';\n  var week=sellmonitorGithubWbInnerWeekStart_(verified),month=verified.slice(0,7)+'-01';\n  function ready(tab,period){\n    var sheet=ss.getSheetByName(tab);\n    if(!sheet)throw new Error('WB_SANYCH_VISUAL_PERIOD_VIEW_MISSING');\n    var note=String(sheet.getRange('M1').getDisplayValue()||'');\n    if(note.indexOf('daily до '+verified+' ·')<0)return false;\n    var width=sheet.getLastColumn()-13;\n    if(width<1||width>250)return false;\n    var heads=sheet.getRange(2,14,1,width).getValues()[0],at=-1,matched=0;\n    heads.forEach(function(value,i){if(day(value)===period){at=i+14;matched++;}});\n    if(at<14||matched!==1)return false;\n    var limit=Math.min(Math.max(0,sheet.getLastRow()-2),90);\n    if(!limit)return false;\n    var meta=sheet.getRange(3,1,limit,9).getValues(),need={fin_Profit:true,pcs_ordersCount:true,fin_sales_total_sum:true};\n    for(var i=0;i<meta.length&&meta[i][0]==='МАГАЗИН';i++){\n      var code=String(meta[i][8]||'');\n      if(!need[code])continue;\n      var amount=sheet.getRange(i+3,at).getValue();\n      if(typeof amount==='number'&&isFinite(amount))delete need[code];\n    }\n    return Object.keys(need).length===0;\n  }\n  var weekReady=ready('02_Недели',week),monthReady=ready('03_Месяцы',month);\n  if(weekReady&&monthReady){\n    props.setProperty(state,'VERIFIED');\n    return 'already_verified';\n  }\n  // Alternate while both are missing, so one blocked grain cannot starve the\n  // other. The reused publisher acquires the same Sanych writer lease as CI.\n  var last=String(props.getProperty(state)||'');\n  var target=!weekReady&&!monthReady?(last.indexOf('WEEK_')===0?'month':'week'):(weekReady?'month':'week');\n  var tag=target.toUpperCase()+'_';\n  props.setProperty(state,tag+'ATTEMPT');\n  var response=sellmonitorGithubPublishWbInnerPeriods_('sanych_wb','rnp_'+target);\n  var returned=response&&response.stores&&response.stores[0];\n  if(response&&response.ok===true&&returned&&returned.rnp&&returned.rnp.readback===true\n      &&ready(target==='week'?'02_Недели':'03_Месяцы',target==='week'?week:month)){\n    props.setProperty(state,tag+'VERIFIED');\n    if(!weekReady&&!monthReady)props.setProperty(cooldown,String(Date.now()+60000));\n    return tag+'VERIFIED';\n  }\n  props.setProperty(state,tag+'SOURCE_OR_WRITER_WAIT');\n  return tag+'SOURCE_OR_WRITER_WAIT';\n}\n"


def patch_trigger_worker(source: str) -> str:
    """Add the Sanych-only trigger follow-up and scoped weekly/monthly reader."""
    matrix = patch_worker(source)
    if TRIGGER_MARKER in matrix:
        if matrix.count(TRIGGER_MARKER) != 1 or matrix.count(TRIGGER_REPLACEMENT) != 1:
            raise ValueError('incomplete or conflicting Sanych trigger follow-up')
        return matrix
    if matrix.count(TRIGGER_ANCHOR) != 1:
        raise ValueError('Sanych trigger anchor missing or ambiguous')
    changed = matrix.replace(TRIGGER_ANCHOR, TRIGGER_REPLACEMENT, 1)
    if changed.replace(TRIGGER_REPLACEMENT, TRIGGER_ANCHOR, 1) != matrix:
        raise ValueError('unexpected changes outside the Sanych trigger block')
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('result')
    parser.add_argument('--include-head-followup',action='store_true')
    params = parser.parse_args()
    src, dst = Path(params.source), Path(params.result)
    if src.resolve() == dst.resolve():
        raise ValueError('write a separately reviewed release candidate, not an in-place replacement')
    with src.open(encoding='utf-8', newline='') as stream:
        original = stream.read()
    with dst.open('x', encoding='utf-8', newline='') as stream:
        stream.write(patch_trigger_worker(original) if params.include_head_followup else patch_worker(original))


if __name__ == '__main__':
    main()
