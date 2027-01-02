"""Read-only dedicated DRR coverage/format audit.

This is separate from RNP. It does not collect V3/V4, call ad APIs, write Sheets,
or use CPC-only SKU data to claim all-campaign/query coverage.
"""
from __future__ import annotations
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
import re
from collections import Counter
from typing import Any, Iterable
from rnp_slot_audit import CABINETS, _number, _same_value

LEVELS=("store","campaign","sku","query")
UNITS=("currency","percent","count","date")
DENOMINATORS={"CTR":"impressions","CPC":"clicks","DRR":"all_orders_rub","ACoS":"attributed_orders_rub"}


@dataclass(frozen=True)
class DrrKey:
    cabinet:str
    day:date
    level:str
    entity:str
    metric:str


@dataclass(frozen=True)
class DrrContractCell:
    key:DrrKey
    source_family:str
    source_scope:str
    unit:str
    target_ref:str
    # Canonical existing plan/fact color only if independently established;
    # no global yellow/green/red rewrite and no invented historical format.
    expected_foreground:str|None=None
    expected_background:str|None=None
    format_reference_verified:bool=False
    min_decimals:int=0
    denominator:str=""
    # True for completed local date where source declared full closed coverage.
    require_closed:bool=True


@dataclass(frozen=True)
class DrrCell:
    key:DrrKey
    source_cabinet:str
    source_day:date
    source_family:str
    source_scope:str
    source_key:str
    source_at:datetime
    source_complete:bool
    source_closed:bool
    source_value:Any
    target_ref:str
    native_value:Any
    native_at:datetime
    native_source_key:str
    native_verified:bool
    number_type:str
    number_pattern:str
    foreground:str=""
    background:str=""
    denominator:str=""
    denominator_source_key:str=""
    denominator_at:datetime|None=None
    denominator_day:date|None=None
    denominator_cabinet:str=""
    ratio_numerator:Any=None
    ratio_denominator_value:Any=None


def _aware(d):
    return isinstance(d,datetime) and d.tzinfo is not None and d.utcoffset() is not None


def _decimal_count(pattern):
    # First positive number-format section, with literal quoted strings removed.
    p=re.sub(r'"[^"]*"',"",pattern.split(";")[0])
    m=re.search(r"\.([0#]+)",p)
    return len(m.group(1)) if m else 0


def _format(rule,c):
    if not rule.format_reference_verified:
        return "FORMAT_REFERENCE_UNVERIFIED"
    types={"currency":"CURRENCY","percent":"PERCENT","count":"NUMBER","date":"DATE"}
    if c.number_type!=types[rule.unit]:
        return "NATIVE_NUMBER_TYPE"
    if _decimal_count(c.number_pattern)<rule.min_decimals:
        return "NATIVE_PRECISION"
    if rule.unit=="percent" and "%" not in c.number_pattern:
        return "NATIVE_PERCENT_PATTERN"
    if rule.unit=="currency" and "₽" not in c.number_pattern and "RUB" not in c.number_pattern:
        return "NATIVE_RUBLE_PATTERN"
    if rule.expected_foreground is not None and c.foreground!=rule.expected_foreground:
        return "NATIVE_FOREGROUND"
    if rule.expected_background is not None and c.background!=rule.expected_background:
        return "NATIVE_BACKGROUND"
    return ""


def drr_audit_day(keys:Iterable[DrrContractCell], observed:Iterable[DrrCell],
                  day:date,as_of:datetime, roster_verified:bool,
                  max_current_age_minutes:int=180,
                  max_ratio_skew_minutes:int=30) -> dict[str,Any]:
    """Fail closed for missing history/scope/value/native format. Key-only gaps."""
    if not _aware(as_of) or not isinstance(day,date) or isinstance(day,datetime):
        raise ValueError("DATE_OR_ASOF_INVALID")
    rules=tuple(keys); seen=set();refs=set();errors=[]
    if roster_verified is not True:
        errors.append("SCOPE_ROSTER_UNVERIFIED")
    for r in rules:
        k=r.key
        if (k.cabinet not in CABINETS or k.day!=day or k.level not in LEVELS or not k.entity or not k.metric or
            not r.source_family or not r.source_scope or r.unit not in UNITS or not r.target_ref or
            type(r.min_decimals) is not int or not 0<=r.min_decimals<=12 or k in seen or
            (k.cabinet,r.target_ref) in refs or
            (k.metric in DENOMINATORS and r.denominator!=DENOMINATORS[k.metric])):
            errors.append("CONTRACT_KEY_OR_FORMAT_INVALID")
        seen.add(k); refs.add((k.cabinet,r.target_ref))
    # A complete six-cabinet check requires all four granularities per cabinet.
    # A scope not provided/unsupported is missing, never a zero or complete audit.
    for a in CABINETS:
        if {r.key.level for r in rules if r.key.cabinet==a}!=set(LEVELS):
            errors.append(a+":LEVEL_CONTRACT_INCOMPLETE")
    if errors:
        return {"state":"CONFIG_BLOCKED","errors":sorted(set(errors)),"counts":{},"gaps":[]}
    by={}; duplicates=set();extra=[]
    for c in observed:
        if c.key not in seen:
            extra.append(c.key);continue
        if c.key in by:
            duplicates.add(c.key)
        else:
            by[c.key]=c
    gaps=[];counts=Counter()
    for r in rules:
        k=r.key;c=by.get(k)
        reason=""
        if k in duplicates:
            reason="DUPLICATE_SCOPE_KEY"
        elif c is None:
            reason="RECEIPT_ABSENT"
        elif (c.source_cabinet!=k.cabinet or c.source_day!=k.day or c.source_family!=r.source_family
              or c.source_scope!=r.source_scope):
            reason="SOURCE_SCOPE_MISMATCH"
        elif not _aware(c.source_at) or not _aware(c.native_at) or not c.source_at<=c.native_at<=as_of:
            reason="TIMESTAMP_INVALID"
        elif r.require_closed and not c.source_closed:
            reason="CLOSED_HISTORY_NOT_VERIFIED"
        elif not r.require_closed and as_of-c.source_at>timedelta(minutes=max_current_age_minutes):
            reason="CURRENT_SOURCE_STALE"
        elif c.source_complete is not True:
            reason="SOURCE_COVERAGE_PARTIAL"
        elif not c.source_key or c.native_source_key!=c.source_key:
            reason="NATIVE_PROVENANCE_MISMATCH"
        elif c.native_verified is not True or c.target_ref!=r.target_ref:
            reason="NATIVE_READBACK_OR_TARGET_MISMATCH"
        elif r.unit!="date" and (_number(c.source_value) is None or _number(c.native_value) is None):
            reason="NATIVE_NUMERIC_TYPE"
        elif r.unit=="date":
            # Native Sheets date effective values are numeric serials, not text;
            # exact source date serial must be normalized by the owner adapter.
            if _number(c.source_value) is None or _number(c.native_value) is None:
                reason="NATIVE_DATE_TYPE"
            elif not _same_value(c.source_value,c.native_value,0):
                reason="NATIVE_VALUE_MISMATCH"
        if not reason and not _same_value(c.source_value,c.native_value,None):
            reason="NATIVE_VALUE_MISMATCH"
        if not reason and r.denominator:
            if (c.denominator!=r.denominator or c.denominator_cabinet!=k.cabinet or
                c.denominator_day!=k.day or not c.denominator_source_key or not _aware(c.denominator_at)):
                reason="RATIO_DENOMINATOR_SCOPE"
            elif abs(c.source_at-c.denominator_at)>timedelta(minutes=max_ratio_skew_minutes):
                reason="RATIO_SOURCE_TIMES_UNSYNCHRONIZED"
            else:
                num,den=_number(c.ratio_numerator),_number(c.ratio_denominator_value)
                if num is None or den is None or den<=0:
                    reason="RATIO_DENOMINATOR_NOT_POSITIVE_OR_UNVERIFIED"
                elif not _same_value(c.source_value,num/den,10):
                    reason="RATIO_VALUE_MISMATCH"
        if not reason:
            reason=_format(r,c)
        if reason:
            counts[reason]+=1
            gaps.append({"cabinet":k.cabinet,"day":k.day.isoformat(),"level":k.level,
                         "entity":k.entity,"metric":k.metric,"reason":reason})
        else: counts["VERIFIED"]+=1
    if extra: counts["UNEXPECTED_SCOPE_KEY"]+=len(extra)
    return {"state":"VERIFIED" if len(gaps)==0 and not extra else "INCOMPLETE",
            "expected":len(rules),"counts":dict(counts),"gaps":gaps}
