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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('result')
    params = parser.parse_args()
    src, dst = Path(params.source), Path(params.result)
    if src.resolve() == dst.resolve():
        raise ValueError('write a separately reviewed release candidate, not an in-place replacement')
    with src.open(encoding='utf-8', newline='') as stream:
        original = stream.read()
    with dst.open('x', encoding='utf-8', newline='') as stream:
        stream.write(patch_worker(original))


if __name__ == '__main__':
    main()
