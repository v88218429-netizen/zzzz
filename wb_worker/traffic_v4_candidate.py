"""Offline WB V4 flat statistics normalization candidate (no API calls or writes).
Source: official promotion API docs /api/advert/v4/fullstats, checked 2026-12-30.
This parser does not infer unavailable campaign IDs, placements, impressions or zeros.
Production receiver migration and same-slice comparison remain separate release gates.
"""
from __future__ import annotations
from datetime import date
from decimal import Decimal
from collections import defaultdict

SOURCE = "WB /api/advert/v4/fullstats"
PLACEMENTS = {"search", "recommendations"}
CONVERSIONS = {"direct", "multicard", "associated"}
COUNT_FIELDS = ("views", "clicks", "atbs", "orders", "shks", "canceled")
MONEY_FIELDS = ("sum", "sumPrice")

def _require(ok, reason):
    if not ok:
        raise ValueError(reason)

def _id(v):
    _require(type(v) is int and v > 0, "INVALID_ID")
    return v

def _metric(row, name, integral):
    v = row.get(name)
    if v is None or v == "":
        return None
    _require(type(v) in (int,float,Decimal), "INVALID_METRIC:"+name)
    n = Decimal(str(v))
    _require(n.is_finite() and n >= 0 and (not integral or n == n.to_integral_value()), "INVALID_METRIC:"+name)
    return int(n) if integral else n

def _sum_exact(values):
    return None if any(v is None for v in values) else sum(values)

def normalize_v4(payload, requested, begin, end, alias, currency="RUB"):
    """Return canonical full-grain rows, separate legacy rollup and missing campaign coverage."""
    _require(alias in ("ap","aa","yv","collars"), "INVALID_ALIAS")
    _require(isinstance(requested,(list,tuple,set)) and 1 <= len(requested) <= 50, "REQUEST_SCOPE")
    req = {_id(x) for x in requested}
    _require(len(req)==len(requested), "REQUEST_DUPLICATE")
    d0,d1=date.fromisoformat(begin),date.fromisoformat(end)
    _require(0 <= (d1-d0).days <= 30, "REQUEST_DATE_RANGE")
    _require(isinstance(payload,dict) and isinstance(payload.get("rows"),list), "INVALID_PAYLOAD")
    seen=set(); returned=set(); raw=[]; groups=defaultdict(list); zones=defaultdict(list)
    for row in payload["rows"]:
        _require(isinstance(row,dict),"INVALID_ROW")
        ad,nm=_id(row.get("advertId")),_id(row.get("nmId"))
        _require(ad in req,"UNEXPECTED_CAMPAIGN")
        d=date.fromisoformat(row.get("date",""))
        _require(d0<=d<=d1 and row.get("date")==d.isoformat(),"UNEXPECTED_DATE")
        placement,conversion=row.get("placement"),row.get("conversionType")
        # Live V4 emits singular recommendation; canonical legacy placement remains recommendations.
        if placement == "recommendation":
            placement = "recommendations"
        _require(placement in PLACEMENTS and conversion in CONVERSIONS,"UNKNOWN_GRAIN")
        _require(row.get("currency")==currency,"CURRENCY_MISMATCH")
        key=(alias,d.isoformat(),ad,nm,placement,conversion)
        _require(key not in seen,"DUPLICATE_RAW_KEY");seen.add(key);returned.add(ad)
        metrics={k:_metric(row,k,True) for k in COUNT_FIELDS}
        metrics.update({k:_metric(row,k,False) for k in MONEY_FIELDS})
        if conversion!="direct":
            _require(all(metrics[k] in (None,0) for k in ("views","clicks","sum")),"NON_DIRECT_SPEND_OR_TRAFFIC")
        pos=_metric(row,"avgPos",False)
        _require(pos is None or (conversion=="direct" and placement=="search"),"AVG_POS_WRONG_GRAIN")
        anomaly=metrics["clicks"] is not None and metrics["views"] is not None and metrics["clicks"]>metrics["views"]
        n={"key":key, "source":SOURCE, "metrics":metrics,"avgPos":pos,
           "quality":"WB_CLICK_GT_VIEW" if anomaly else "OBSERVED_V4_EXACT_GRAIN"}
        raw.append(n);groups[key[:4]].append(n)
        if conversion=="direct":
            zones[key[:4]+(placement,)].append(n)
    roll=[]
    for key,items in sorted(groups.items()):
        direct=[x for x in items if x["key"][5]=="direct"]
        # Conversions are separate WB attribution types; do not infer direct traffic for associated target SKU.
        paid={k:_sum_exact([x["metrics"][k] for x in direct]) if direct else None for k in ("views","clicks","sum")}
        conv={k:_sum_exact([x["metrics"][k] for x in items]) for k in ("atbs","orders","sumPrice","shks","canceled")}
        roll.append({"key":key,"source":SOURCE,"paid":paid,"attribution":conv,
                     "quality":"OBSERVED_V4_ROLLUP","coverage_complete":False})
    zone_rows=[]
    for key,items in sorted(zones.items()):
        views=_sum_exact([x["metrics"]["views"] for x in items])
        clicks=_sum_exact([x["metrics"]["clicks"] for x in items])
        spend=_sum_exact([x["metrics"]["sum"] for x in items])
        ctr=Decimal(clicks)/Decimal(views) if views not in (0,None) and clicks is not None and clicks<=views else None
        zone_rows.append({"key":key,"views":views,"clicks":clicks,"spend":spend,"ctr":ctr,
                          "quality":"WB_CLICK_GT_VIEW" if views is not None and clicks is not None and clicks>views else "OBSERVED_V4_ZONE"})
    missing=sorted(req-returned)
    return {"raw":sorted(raw,key=lambda x:x["key"]),"rollup":roll,"zones":zone_rows,
            "requested":sorted(req),"returned":sorted(returned),"missing_unconfirmed":missing,
            "confirmed_empty":[],"campaign_response_complete":not missing,
            "fact_coverage_complete":False}
