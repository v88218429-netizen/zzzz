"""Read-only normalization of exact owner evidence. No live APIs or writes.

Source headers and receipt flags correspond to the existing owner evidence;
callers provide independently captured native grid cells/target bindings, not an
aggregate or a terminal workflow success. Adapter issues must be passed to
audit_owner_day, which refuses a false complete slot even with older successes.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
import hashlib
import json
from typing import Any, Iterable, Mapping, Sequence
import re

from rnp_slot_audit import (CABINETS, MSK, SLOT_HOURS, CellKey, Receipt, audit_day)

WB = ("ap", "aa", "yv")
WB119_HEADER = ("Дата", "Кабинет", "nmId", "Артикул WB", "Название WB",
                "Заказы ВБ, шт", "Заказы ВБ, ₽", "Переходы", "Корзины",
                "Последнее наблюдение МСК", "Проверка МСК",
                "Каталог цен ожидает SKU", "Воронка вернула SKU",
                "Свежие показатели", "Есть в РНП", "Покрытие", "Источник")
WB_METRICS = {"orders_units": 5, "orders_rub": 6, "opens": 7, "carts": 8}
WB_AUTHORITIES = {"WB_ANALYTICS_PRODUCTS_PERIOD_V1":"WB119_121",
                  "WB_ANALYTICS_PRODUCTS_HISTORY_V3_ARCHIVE":"WB119_121_ARCHIVE_V3"}
COLLAR_HEADER = ("date_nm", "date_msk", "nmId", "fbs_new_waiting",
                 "fbs_not_shipped_waiting", "feedback_rating", "five_star_total",
                 "four_star_total", "three_star_total", "two_star_total",
                 "one_star_total", "fbs_source_at", "rating_source_at",
                 "ad_direct_spend", "ad_orders_rub_direct", "ad_orders_rub_associated",
                 "ad_orders_rub_multicard", "ad_orders_rub_all", "ad_source_at",
                 "ad_charged_campaigns_covered", "last_source")
COLLAR_METRICS = {
    # Direct observed spend is not full all-campaign spend, and neither is organic.
    "ad_direct_spend_observed": (13, 18, False),
    "ad_direct_orders_rub_observed": (14, 18, False),
    "ad_orders_rub_full": (17, 18, True),
    "fbs_new_waiting": (3, 11, False),
    "fbs_not_shipped_waiting": (4, 11, False),
    "rating": (5, 12, False),
    "five_star_total": (6, 12, False),
    "four_star_total": (7, 12, False),
    "three_star_total": (8, 12, False),
    "two_star_total": (9, 12, False),
    "one_star_total": (10, 12, False),
}


@dataclass(frozen=True)
class NativeCell:
    key: CellKey
    # Must be established by independent native workbook/axis/row lookup.
    target_ref: str
    native_value: Any
    readback_at: datetime
    readback_verified: bool
    # The source identity was recomputed from the exact raw+projection row
    # or the official atomic native receipt. It is not a caller-supplied guess.
    source_key: str
    receipt_id: str
    workbook_ref: str = ""


@dataclass(frozen=True)
class Batch:
    cabinet: str
    day: date
    slot_hour: int
    receipts: tuple[Receipt, ...]
    issues: tuple[str, ...] = ()


def _identity(x: Any) -> str:
    return json.dumps(x, ensure_ascii=False, sort_keys=True, default=str,
                      separators=(",", ":"), allow_nan=False)


def _digest(x: Any) -> str:
    return hashlib.sha256(_identity(x).encode()).hexdigest()


def _date(x: Any) -> date:
    if isinstance(x, datetime):
        return x.astimezone(MSK).date() if x.tzinfo else x.date()
    if isinstance(x, date):
        return x
    if isinstance(x, (int, float)) and not isinstance(x, bool) and int(x) == x:
        return date(1899, 12, 30) + timedelta(days=int(x))
    if isinstance(x, str):
        try:
            return date.fromisoformat(x)
        except ValueError:
            return datetime.strptime(x, "%d.%m.%Y").date()
    raise ValueError("DATE_INVALID")


def _stamp(x: Any) -> datetime:
    if isinstance(x, datetime):
        return x if x.tzinfo is not None else x.replace(tzinfo=MSK)
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return datetime(1899,12,30,tzinfo=MSK)+timedelta(days=x)
    if isinstance(x, str):
        try:
            d = datetime.fromisoformat(x.replace("Z", "+00:00"))
        except ValueError:
            d = datetime.strptime(x, "%d.%m.%Y %H:%M:%S")
        return d if d.tzinfo is not None else d.replace(tzinfo=MSK)
    raise ValueError("STAMP_INVALID")


def _true(x: Any) -> bool:
    # Google effective booleans only; no truthiness of "FALSE".
    return x is True


def _sku(x: Any) -> str:
    if isinstance(x, str) and x and x.isdigit():
        return x
    if type(x) is int and x > 0:
        return str(x)
    raise ValueError("SKU_INVALID")


def _numeric(x: Any) -> bool:
    return isinstance(x, (int, float, Decimal)) and not isinstance(x, bool) and Decimal(str(x)).is_finite()


def wb_row_source_key(alias: str, day: date, row: Sequence[Any]) -> str:
    return "wb119|"+alias+"|"+day.isoformat()+"|"+_sku(row[2])+"|"+_digest(tuple(row))


def collar_row_source_key(day: date, row: Sequence[Any], metric: str) -> str:
    return "collar-slice|"+day.isoformat()+"|"+_sku(row[2])+"|"+metric+"|"+_digest(tuple(row))


def _target_map(cabinet: str, cells: Iterable[NativeCell],
                bindings: Mapping[CellKey, str], expected_book_ref: str) -> tuple[dict[CellKey,NativeCell], list[str]]:
    index = {}
    issues = []
    used_refs = set()
    for c in cells:
        if c.key.cabinet != cabinet:
            issues.append("FOREIGN_NATIVE_CABINET")
        elif not expected_book_ref or c.workbook_ref != expected_book_ref:
            issues.append("FOREIGN_OR_UNVERIFIED_NATIVE_WORKBOOK")
        elif c.key in index or c.target_ref in used_refs:
            issues.append("DUPLICATE_NATIVE_KEY_OR_TARGET")
        elif not c.target_ref or bindings.get(c.key) != c.target_ref:
            issues.append("NATIVE_TARGET_BINDING_MISMATCH")
        else:
            index[c.key] = c
            used_refs.add(c.target_ref)
    return index, issues


def _receipt(key: CellKey, family: str, day: date, hour: int, stamp: datetime,
             source_key: str, value: Any, complete: bool,
             native: NativeCell | None, owner_failure: str = "") -> Receipt:
    exact_native = (native is not None and native.readback_verified is True and
                    native.source_key == source_key and bool(native.receipt_id))
    # A timeout/failure after a proven native commit is not a failed cell.
    # A timeout without an exact new source-linked native receipt remains error.
    # No attempt to backdate a write; actual stamp must fall in the slot.
    return Receipt(key, key.cabinet, family, day, day, hour, stamp,
                   native.readback_at if native else None, source_key,
                   native.source_key if native else "", native.receipt_id if native else "",
                   value, native.native_value if native else None,
                   complete, native is not None and native.readback_verified is True,
                   "" if exact_native and complete else owner_failure)


def wb119_receipts(alias: str, day: date, hour: int, raw_header: Sequence[Any],
                   raw_rows: Iterable[Sequence[Any]], projection_header: Sequence[Any],
                   projection_rows: Iterable[Sequence[Any]], native: Iterable[NativeCell],
                   bindings: Mapping[CellKey,str], owner_failure: str = "",
                   source_book_ref: str = "", expected_book_ref: str = "",
                   expected_source_authority: str = "WB_ANALYTICS_PRODUCTS_PERIOD_V1") -> Batch:
    issues: list[str] = []
    if expected_source_authority not in WB_AUTHORITIES:
        return Batch(alias,day,hour,(),("WB_SOURCE_AUTHORITY_UNVERIFIED",))
    if not expected_book_ref or source_book_ref != expected_book_ref:
        return Batch(alias,day,hour,(),("WB_SOURCE_WORKBOOK_UNVERIFIED",))
    if alias not in WB or hour not in SLOT_HOURS or tuple(raw_header) != WB119_HEADER or tuple(projection_header) != WB119_HEADER:
        return Batch(alias, day, hour, (), ("WB119_SCHEMA_OR_SCOPE",))
    def rows_index(rows: Iterable[Sequence[Any]]) -> dict[str, Sequence[Any]]:
        result = {}
        for row in rows:
            try:
                if len(row) != 17: raise ValueError()
                if _date(row[0]) != day: continue
                sku = _sku(row[2])
                if row[1] != alias:
                    issues.append("FOREIGN_WB_SOURCE_CABINET")
                    continue
                if row[16] != expected_source_authority:
                    issues.append("WB_SOURCE_AUTHORITY_MISMATCH")
                    continue
                if sku in result:
                    issues.append("DUPLICATE_WB_DATE_CABINET_SKU")
                    continue
                result[sku] = row
            except (TypeError, ValueError, OverflowError):
                issues.append("WB_SOURCE_ROW_INVALID")
        return result
    raw, proj = rows_index(raw_rows), rows_index(projection_rows)
    targets, more = _target_map(alias, native, bindings, expected_book_ref)
    issues.extend(more)
    out = []
    for sku, row in raw.items():
        try:
            # K is the check time; J is the actual observation. They must
            # remain distinct. A fresh row requires BOTH and returned=true.
            observed, check = _stamp(row[9]), _stamp(row[10])
            fresh = _true(row[11]) and _true(row[12]) and _true(row[13]) and _true(row[14])
            exact_proj = sku in proj and _identity(tuple(row)) == _identity(tuple(proj[sku]))
            if not exact_proj:
                issues.append("WB121_KEY_OR_FIELD_MISMATCH")
            # A fresh-looking row from prior day must not be used as today.
            if observed.astimezone(MSK).date() != day or observed > check:
                fresh = False
            source_key = wb_row_source_key(alias, day, row)
            for metric, col in WB_METRICS.items():
                key = CellKey(alias, sku, metric, "day", day)
                out.append(_receipt(key,WB_AUTHORITIES[expected_source_authority],day,hour,observed,source_key,row[col],
                                    fresh and exact_proj and _numeric(row[col]),targets.get(key),owner_failure))
        except (TypeError, ValueError, OverflowError):
            issues.append("WB_OBSERVATION_INVALID")
    if set(proj) - set(raw):
        issues.append("WB121_EXTRA_KEYS")
    # These are per-SKU current-day metrics only. No week/month, finances,
    # store TOTAL, offers absent in the raw rows, or false zeros are invented.
    return Batch(alias,day,hour,tuple(out),tuple(sorted(set(issues))))


def collar_receipts(day: date, hour: int, header: Sequence[Any],
                    rows: Iterable[Sequence[Any]], native: Iterable[NativeCell],
                    bindings: Mapping[CellKey,str], owner_failure: str = "",
                    source_book_ref: str = "", expected_book_ref: str = "") -> Batch:
    alias = "collar"
    if not expected_book_ref or source_book_ref != expected_book_ref:
        return Batch(alias,day,hour,(),("COLLAR_SOURCE_WORKBOOK_UNVERIFIED",))
    if hour not in SLOT_HOURS or tuple(header) != COLLAR_HEADER:
        return Batch(alias,day,hour,(),("COLLAR_SCHEMA_OR_SCOPE",))
    targets, issues = _target_map(alias,native,bindings,expected_book_ref)
    seen = set(); out = []
    for row in rows:
        try:
            if len(row)!=21: raise ValueError()
            if _date(row[1]) != day: continue
            sku = _sku(row[2])
            if row[0] != day.isoformat()+"|"+sku: raise ValueError()
            if sku in seen:
                issues.append("DUPLICATE_COLLAR_DATE_SKU")
                continue
            seen.add(sku)
            for metric,(col,ts_col,needs_all) in COLLAR_METRICS.items():
                if row[ts_col] in (None,""): continue
                stamp = _stamp(row[ts_col])
                key = CellKey(alias,sku,metric,"day",day)
                complete = _numeric(row[col]) and (not needs_all or row[19] is True)
                source_key = collar_row_source_key(day,row,metric)
                out.append(_receipt(key,"COLLAR_WB_EXTRA_SLICES",day,hour,stamp,source_key,
                                    row[col],complete,targets.get(key),owner_failure))
        except (TypeError, ValueError, OverflowError):
            issues.append("COLLAR_SOURCE_ROW_INVALID")
    return Batch(alias,day,hour,tuple(out),tuple(sorted(set(issues))))



OZON_ID = {"ozdom": "1", "ozhz": "2"}
OZON_METRICS = {"orders_units", "orders_rub", "unique_orders", "postings", "price_coverage"}


@dataclass(frozen=True)
class OzonSourceCell:
    key: CellKey
    value: Any
    exact_coverage: bool


def ozon_cell_source_key(receipt_source_key: str, key: CellKey) -> str:
    return receipt_source_key+"|"+key.sku+"|"+key.metric+"|"+key.period_start.isoformat()


def ozon_current_receipts(alias: str, day: date, hour: int, source_stamp: datetime,
                          owner_receipt: Mapping[str,Any],
                          independent_source_key: str,
                          independent_current_sha256: str,
                          source_cells: Iterable[OzonSourceCell],
                          native: Iterable[NativeCell],
                          bindings: Mapping[CellKey,str], request_mode: str = "READBACK_ONLY",
                          expected_book_ref: str = "") -> Batch:
    """Adapter for the existing Ozon atomic current-day order receiver.

    The native response proves only its declared current-day orders scope.
    A primary job summary or latest finance READONLY_PROBE is not accepted.
    """
    oid = OZON_ID.get(alias)
    if oid is None or hour not in SLOT_HOURS or not expected_book_ref:
        return Batch(alias,day,hour,(),("OZON_CABINET_OR_SLOT",))
    r = owner_receipt
    source_key = r.get("source_key","")
    pattern = r"^ozon-current-v1\|cabinet="+oid+r"\|parent_sha256=[0-9a-f]{64}\|day="+day.isoformat()+r"\|scope_sha256=[0-9a-f]{64}$"
    digests = (r.get("full_source_sha256"),r.get("current_source_sha256"))
    # Primary response has no mode/projection hash; the actual request mode
    # must be known, and source+native per-cell evidence remains mandatory.
    receipt_only = (request_mode=="READBACK_ONLY" and r.get("action")=="ozon_current_atomic_orders_receipt" and
                    r.get("mode","READBACK_ONLY")=="READBACK_ONLY" and
                    r.get("receipt_only") is True and r.get("native_write") is False and
                    type(r.get("verified_day_rows")) is int and r["verified_day_rows"]>=2)
    atomic = (request_mode=="ATOMIC_PILOT" and r.get("action")=="ozon_current_atomic_orders" and
              r.get("native_write") in (True,False) and type(r.get("native_write")) is bool and
              type(r.get("requests")) is int and type(r.get("changed_cells")) is int)
    if receipt_only: digests += (r.get("projection_sha256"),)
    if (r.get("ok") is not True or not (receipt_only or atomic) or
        str(r.get("cabinet"))!=oid or r.get("day")!=day.isoformat() or
        r.get("current_day_readback") is not True or
        r.get("historical_readback") is not False or r.get("finance_readback") is not False or
        not isinstance(source_key,str) or not re.fullmatch(pattern,source_key) or
        source_key!=independent_source_key or r.get("current_source_sha256")!=independent_current_sha256 or
        f'parent_sha256={r.get("full_source_sha256")}' not in source_key or
        f'scope_sha256={r.get("current_source_sha256")}' not in source_key or
        any(not isinstance(v,str) or not re.fullmatch(r"[0-9a-f]{64}",v) for v in digests) or
        type(r.get("source_rows")) is not int or r["source_rows"]<=0):
        return Batch(alias,day,hour,(),("OZON_CURRENT_ATOMIC_RECEIPT_UNVERIFIED",))
    targets, issues = _target_map(alias,native,bindings,expected_book_ref)
    seen=set();out=[]
    for src in source_cells:
        key=src.key
        if key in seen:
            issues.append("DUPLICATE_OZON_CURRENT_SOURCE_KEY");continue
        seen.add(key)
        if key.cabinet!=alias or key.grain!="day" or key.period_start!=day or key.metric not in OZON_METRICS:
            issues.append("OZON_SOURCE_SCOPE_MISMATCH");continue
        out.append(_receipt(key,"OZON_CURRENT_ATOMIC_ORDERS",day,hour,source_stamp,
                            ozon_cell_source_key(source_key,key),src.value,
                            src.exact_coverage is True and _numeric(src.value),targets.get(key)))
    if not out:
        issues.append("OZON_CURRENT_CELLS_MISSING")
    return Batch(alias,day,hour,tuple(out),tuple(sorted(set(issues))))

def audit_owner_day(day: date, as_of: datetime, contracts: Iterable[Any],
                    batches: Iterable[Batch], grace_minutes: int = 15) -> dict[str,Any]:
    b = tuple(batches)
    x = audit_day(day,as_of,contracts,(r for z in b for r in z.receipts),grace_minutes)
    if x["state"] == "CONFIG_BLOCKED": return x
    for z in b:
        if z.day != day or z.slot_hour not in SLOT_HOURS or not z.issues: continue
        slot = x["slots"][z.slot_hour//3]
        if z.cabinet not in CABINETS:
            slot["adapter_foreign_issues"] = sorted(set(slot.get("adapter_foreign_issues",[])+list(z.issues)))
        else:
            c = slot["cabinets"][z.cabinet]
            c["adapter_issues"] = sorted(set(c.get("adapter_issues",[])+list(z.issues)))
    counts = {}
    for slot in x["slots"]:
        hour = slot["hour"]
        end = datetime.combine(day,datetime.min.time(),MSK)+timedelta(hours=hour+3,minutes=grace_minutes)
        for c in slot["cabinets"].values():
            if c.get("adapter_issues") and c["state"]=="VERIFIED":
                c["state"] = "MISSED" if as_of>end else "IN_PROGRESS"
        if slot["state"]=="VERIFIED" and (slot.get("adapter_foreign_issues") or
            any(c["state"]!="VERIFIED" for c in slot["cabinets"].values())):
            slot["state"] = "MISSED" if as_of>end else "IN_PROGRESS"
        counts[slot["state"]]=counts.get(slot["state"],0)+1
    x["slot_counts"]=counts
    x["state"]="VERIFIED" if counts.get("VERIFIED")==8 else "INCOMPLETE" if counts.get("MISSED") else "IN_PROGRESS"
    return x


@dataclass(frozen=True)
class OwnerTrigger:
    cabinet: str
    project: str
    trigger_uid: str
    handler: str
    started_at: datetime


def check_owner_triggers(expected: Mapping[str,tuple[str,str,str]],
                         observed: Iterable[OwnerTrigger]) -> tuple[str,...]:
    """Schedule evidence only; never returns cell publication receipts.

    Foreign owner executions and duplicate minute triggers are separate from
    duplicated business data rows. IDs are verified by the existing owner
    config, not guessed from a successful terminal run.
    """
    issues=[];seen=set()
    for r in observed:
        if expected.get(r.cabinet)!=(r.project,r.trigger_uid,r.handler):
            issues.append("FOREIGN_OWNER_TRIGGER")
        if not isinstance(r.started_at,datetime) or r.started_at.tzinfo is None:
            issues.append("TRIGGER_TIME_INVALID");continue
        minute=r.started_at.astimezone(MSK).replace(second=0,microsecond=0)
        key=(r.cabinet,r.handler,minute)
        if key in seen: issues.append("DUPLICATE_OWNER_MINUTE_TRIGGER")
        seen.add(key)
    return tuple(sorted(set(issues)))


@dataclass(frozen=True)
class Finance90Key:
    alias: str
    day: date
    nm_id: str
    canonical_ar: str
    legacy_ao: str = ""


def validate_ap_finance90(rows: Iterable[Finance90Key]) -> tuple[str,...]:
    """Legacy duplicate shadow finance rows are not foreign owner triggers.

    Only the exact existing AO marker is quarantined. No row deletion, no
    amount change, no silent duplicate acceptance outside this retained marker.
    """
    issues=[];active=set();shadows=[]
    for r in rows:
        wanted=f"day|{r.day.isoformat()}|sanych_wb|{r.nm_id}"
        if r.alias!="ap" or not r.nm_id.isdigit() or r.canonical_ar!=wanted:
            issues.append("FINANCE90_FOREIGN_OR_INVALID_KEY")
            continue
        if r.legacy_ao=="LEGACY_DUPLICATE_SHADOW":
            shadows.append(wanted)
        elif wanted in active:
            issues.append("FINANCE90_ACTIVE_DUPLICATE_KEY")
        else:
            active.add(wanted)
    if any(k not in active for k in shadows):
        issues.append("FINANCE90_SHADOW_ORPHAN")
    return tuple(sorted(set(issues)))


# Exact current-row formula shape independently observed in AA native workbook.
# Other owners/metrics are not accepted until their native formula and metric
# code match an explicitly verified contract. Do not regex-guess arbitrary
# spreadsheet formulas or use formatted strings as effective values.
WB_NATIVE_METRIC_CODES = {"orders_units": ("pcs_ordersCount","F"),
                          "orders_rub": ("pcs_ordersSumRub","G")}


def wb_current_formula(alias: str, row_number: int, source_col: str) -> str:
    if alias not in WB or type(row_number) is not int or row_number<1 or source_col not in ("F","G","H","I"):
        raise ValueError("WB_NATIVE_FORMULA_SCOPE")
    tab="'121_WB_Текущий_Подбор'!"
    return (f'=IFERROR(LET(i;MATCH($F{row_number};{tab}$C$2:$C$500;0);'
            f'd;INDEX({tab}$A$2:$A$500;i);cab;INDEX({tab}$B$2:$B$500;i);'
            f'ok;INDEX({tab}$N$2:$N$500;i);v;INDEX({tab}${source_col}$2:${source_col}$500;i);'
            f'IF(AND(INT(d)=INT(NOW()+3/24);cab="{alias}";ok=TRUE;ISNUMBER(v);'
            'LEN(TO_TEXT(v))>0);v;""));"")')


def wb_native_formula_cell(alias: str, day: date, metric: str,
                           row_number: int, row_metadata: Sequence[Any],
                           raw_row: Sequence[Any], projection_row: Sequence[Any],
                           source_book_ref: str, target_book_ref: str,
                           independently_bound_book_ref: str,
                           target_sheet_id: str, target_a1: str,
                           independently_bound_target: str,
                           visible_day: Any, spreadsheet_timezone: str, visible_formula: str,
                           visible_effective_value: Any, readback_at: datetime,
                           receipt_id: str, expected_source_authority: str = "WB_ANALYTICS_PRODUCTS_PERIOD_V1") -> NativeCell:
    """Bind exact raw119/121 and native effective cell, not a workflow log.

    row_metadata is native F:I. visible_day is the native M2 current-slice label;
    Etc/GMT workbook timezone plus explicit formula +3h and native readback
    timestamp bind the current day. No stale adjacent N/O date is substituted.
    The read plan independently resolves the owner workbook, sheet and row.
    """
    if alias not in WB or metric not in WB_NATIVE_METRIC_CODES:
        raise ValueError("WB_NATIVE_METRIC_UNVERIFIED")
    code,col=WB_NATIVE_METRIC_CODES[metric]
    if (not independently_bound_book_ref or source_book_ref!=independently_bound_book_ref or
        target_book_ref!=independently_bound_book_ref):
        raise ValueError("WB_NATIVE_BOOK_MISMATCH")
    if target_a1!=f"M{row_number}" or not target_sheet_id or independently_bound_target!=target_sheet_id+"|"+target_a1:
        raise ValueError("WB_NATIVE_TARGET_MISMATCH")
    if (len(row_metadata)!=4 or row_metadata[3]!=code or len(raw_row)!=17 or len(projection_row)!=17 or
        _identity(tuple(raw_row))!=_identity(tuple(projection_row)) or raw_row[1]!=alias or
        _date(raw_row[0])!=day or visible_day!="Текущий срез" or spreadsheet_timezone!="Etc/GMT" or
        not isinstance(readback_at,datetime) or readback_at.tzinfo is None or readback_at.astimezone(MSK).date()!=day or
        _sku(row_metadata[0])!=_sku(raw_row[2]) or row_metadata[1]!=raw_row[3] or
        row_metadata[2]!=raw_row[4] or expected_source_authority not in WB_AUTHORITIES or raw_row[16]!=expected_source_authority or
        raw_row[13] is not True):
        raise ValueError("WB_NATIVE_SOURCE_OR_ROW_MISMATCH")
    if visible_formula!=wb_current_formula(alias,row_number,col):
        raise ValueError("WB_NATIVE_FORMULA_MISMATCH")
    if not _numeric(visible_effective_value) or not receipt_id:
        raise ValueError("WB_NATIVE_EFFECTIVE_VALUE_UNVERIFIED")
    key=CellKey(alias,_sku(raw_row[2]),metric,"day",day)
    return NativeCell(key,independently_bound_target,visible_effective_value,readback_at,
                      True,wb_row_source_key(alias,day,raw_row),receipt_id,target_book_ref)
