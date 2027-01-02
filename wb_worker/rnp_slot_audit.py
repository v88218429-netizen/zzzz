"""Read-only, fail-closed RNP slot receipt audit.

No network, spreadsheet mutations, triggers, credentials or inferred values.
The caller supplies an independently verified roster/metric authority contract and
normalized native receipts. A PASS only proves every declared cell for a slot.
Missing contracts or receipts never become an all-cabinet success.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, time
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from collections import Counter, defaultdict
from typing import Iterable, Mapping, Any
from zoneinfo import ZoneInfo

CABINETS = ("ap", "aa", "yv", "collar", "ozdom", "ozhz")
GRAINS = ("day", "week", "month")
SLOT_HOURS = tuple(range(0, 24, 3))
MSK = ZoneInfo("Europe/Moscow")


@dataclass(frozen=True)
class MetricRule:
    metric: str
    grain: str
    source_family: str
    # Some metrics use yesterday's closed source, never implicitly infer this.
    source_day_offset: int = 0
    due_delay_minutes: int = 0
    decimals: int | None = None
    value_kind: str = "number"
    # If omitted, every SKU in the independently verified roster is required.
    skus: tuple[str, ...] | None = None


@dataclass(frozen=True)
class CabinetContract:
    cabinet: str
    roster: tuple[str, ...]
    metrics: tuple[MetricRule, ...]
    roster_verified: bool
    metric_contract_verified: bool
    # Explicit approved version/digest of both roster and metric definitions.
    contract_key: str


@dataclass(frozen=True)
class CellKey:
    cabinet: str
    sku: str
    metric: str
    grain: str
    period_start: date


@dataclass(frozen=True)
class Receipt:
    """One exact source cell and its independently read visible target cell."""
    key: CellKey
    source_cabinet: str
    source_family: str
    source_day: date
    slot_day: date
    slot_hour: int
    source_at: datetime
    readback_at: datetime | None
    source_key: str
    readback_source_key: str
    receipt_id: str
    source_value: Any
    visible_value: Any
    source_complete: bool
    native_readback: bool
    # Explicit reason from source/owner (no business data in logs).
    error_code: str = ""


@dataclass(frozen=True)
class CellResult:
    key: CellKey
    state: str
    reason: str


def _aware(d: datetime) -> bool:
    return isinstance(d, datetime) and d.tzinfo is not None and d.utcoffset() is not None


def _period(day: date, grain: str) -> date:
    if grain == "day":
        return day
    if grain == "week":
        return day - timedelta(days=day.weekday())
    if grain == "month":
        return day.replace(day=1)
    raise ValueError("GRAIN_INVALID")


def _slot(day: date, hour: int) -> datetime:
    if hour not in SLOT_HOURS:
        raise ValueError("SLOT_INVALID")
    return datetime.combine(day, time(hour), MSK)


def _unknown(v: Any) -> bool:
    return v is None or v == "" or isinstance(v, bool)


def _number(v: Any) -> Decimal | None:
    if _unknown(v):
        return None
    try:
        # Native numeric readback only: strings like "23 ₽" or "1,2%" are not
        # parsed by this audit. Normalization belongs to a verified adapter.
        if not isinstance(v, (int, float, Decimal)):
            return None
        d = Decimal(str(v))
        return d if d.is_finite() else None
    except (InvalidOperation, ValueError):
        return None


def _same_value(a: Any, b: Any, decimals: int | None) -> bool:
    if _unknown(a) or _unknown(b):
        return False
    x, y = _number(a), _number(b)
    if x is not None or y is not None:
        if x is None or y is None:
            return False
        if decimals is not None:
            q = Decimal(1).scaleb(-decimals)
            try:
                x, y = x.quantize(q, rounding=ROUND_HALF_UP), y.quantize(q, rounding=ROUND_HALF_UP)
            except InvalidOperation:
                return False
        return x == y
    # Textual metrics (e.g. actual date values) are exact. Formulas must be
    # represented by effective native value, not formula text.
    return isinstance(a, str) and isinstance(b, str) and a == b and not a.startswith("=")


def _contract_errors(contracts: Iterable[CabinetContract]) -> tuple[dict[str, CabinetContract], list[str]]:
    by: dict[str, CabinetContract] = {}
    errors: list[str] = []
    for c in contracts:
        if c.cabinet not in CABINETS or c.cabinet in by:
            errors.append("CABINET_UNKNOWN_OR_DUPLICATE")
            continue
        by[c.cabinet] = c
        if (c.roster_verified is not True or c.metric_contract_verified is not True or
                not c.contract_key or not c.roster or len(set(c.roster)) != len(c.roster) or
                any(not isinstance(s, str) or not s for s in c.roster)):
            errors.append(c.cabinet + ":ROSTER_OR_METRIC_CONTRACT_UNVERIFIED")
        if not c.metrics or {r.grain for r in c.metrics} != set(GRAINS):
            errors.append(c.cabinet + ":GRAINS_MISSING")
        seen = set()
        for r in c.metrics:
            k = (r.grain, r.metric)
            if (k in seen or r.grain not in GRAINS or not r.metric or not r.source_family or
                    r.value_kind not in {"number", "text"} or (r.value_kind == "text" and r.decimals is not None) or
                    type(r.due_delay_minutes) is not int or not 0 <= r.due_delay_minutes < 180 or
                    type(r.source_day_offset) is not int or not -366 <= r.source_day_offset <= 0 or
                    (r.decimals is not None and (type(r.decimals) is not int or not 0 <= r.decimals <= 12)) or
                    (r.skus is not None and (not r.skus or len(set(r.skus)) != len(r.skus) or
                        not set(r.skus).issubset(c.roster)))):
                errors.append(c.cabinet + ":METRIC_RULE_INVALID")
            seen.add(k)
    for alias in CABINETS:
        if alias not in by:
            errors.append(alias + ":CONTRACT_MISSING")
    return by, errors


def _evaluate(key: CellKey, rule: MetricRule, candidates: list[Receipt],
              day: date, hour: int, start: datetime, deadline: datetime,
              as_of: datetime) -> CellResult:
    def result(state: str, reason: str) -> CellResult:
        return CellResult(key, state, reason)
    due = start + timedelta(minutes=rule.due_delay_minutes)
    if not candidates:
        return result("NOT_DUE", "SOURCE_NOT_DUE") if as_of < due else result("MISSING", "RECEIPT_ABSENT")
    # Newest source wins; readback time breaks ties only if the underlying
    # source identity/value matches. A later unknown/failed observation is not
    # silently replaced by an older success.
    if any(not _aware(r.source_at) or (r.readback_at is not None and not _aware(r.readback_at))
           for r in candidates):
        return result("ERROR", "TIMESTAMP_INVALID")
    latest = max(r.source_at for r in candidates)
    at_latest = [r for r in candidates if r.source_at == latest]
    first = at_latest[0]
    if any(r.source_key != first.source_key or r.source_cabinet != first.source_cabinet or
           r.source_family != first.source_family or r.source_day != first.source_day or
           r.source_complete is not first.source_complete or
           not (_same_value(r.source_value, first.source_value, None) or
                (_unknown(r.source_value) and _unknown(first.source_value)))
           for r in at_latest[1:]):
        return result("ERROR", "CONFLICTING_SAME_SOURCE_TIMESTAMP")
    r = max(at_latest, key=lambda x: x.readback_at or x.source_at)
    same_readback = [x for x in at_latest if x.readback_at == r.readback_at]
    if any(x.native_readback is not r.native_readback or x.readback_source_key != r.readback_source_key or
           (not _same_value(x.visible_value, r.visible_value, None) and not
            (_unknown(x.visible_value) and _unknown(r.visible_value))) for x in same_readback):
        return result("ERROR", "CONFLICTING_SAME_READBACK_TIMESTAMP")
    if r.source_cabinet != key.cabinet or r.source_family != rule.source_family:
        return result("MISMATCH", "SOURCE_AUTHORITY")
    if r.slot_day != day or r.slot_hour != hour:
        return result("MISMATCH", "SLOT_SCOPE")
    if r.source_day != day + timedelta(days=rule.source_day_offset):
        return result("MISMATCH", "SOURCE_DAY")
    # Next slot may not reuse a source collected before this slot; grace
    # extends only native readback, not collection into an adjacent slot.
    if not (start <= r.source_at < start + timedelta(hours=3)):
        return result("STALE", "SOURCE_OUTSIDE_SLOT")
    if r.source_at > as_of:
        return result("ERROR", "SOURCE_IN_FUTURE")
    if r.error_code:
        return result("ERROR", "OWNER_REPORTED_ERROR")
    if r.source_complete is not True or _unknown(r.source_value):
        return result("PARTIAL", "EXACT_SOURCE_NOT_AVAILABLE")
    if (rule.value_kind == "number" and _number(r.source_value) is None) or (rule.value_kind == "text" and not isinstance(r.source_value, str)):
        return result("ERROR", "SOURCE_VALUE_TYPE")
    if not r.source_key or not r.receipt_id:
        return result("ERROR", "SOURCE_PROVENANCE_MISSING")
    if r.native_readback is not True or r.readback_at is None:
        return result("PARTIAL", "NATIVE_READBACK_MISSING")
    if not (r.source_at <= r.readback_at <= deadline and r.readback_at <= as_of):
        return result("STALE", "READBACK_OUTSIDE_SLOT")
    if r.source_key != r.readback_source_key:
        return result("MISMATCH", "READBACK_PROVENANCE")
    if (rule.value_kind == "number" and _number(r.visible_value) is None) or (rule.value_kind == "text" and not isinstance(r.visible_value, str)):
        return result("MISMATCH", "NATIVE_VALUE_TYPE")
    if not _same_value(r.source_value, r.visible_value, rule.decimals):
        return result("MISMATCH", "NATIVE_VALUE")
    return result("VERIFIED", "EXACT_SOURCE_AND_NATIVE_READBACK")


def audit_day(day: date, as_of: datetime, contracts: Iterable[CabinetContract],
              receipts: Iterable[Receipt], grace_minutes: int = 15) -> dict[str, Any]:
    """Evaluate all eight MSK slots, returning counts and key-only gaps.
    
    No values included in results. Pending/current slots are never called
    missed, and complete current observations are not claims of closed finance.
    A contract must be independently verified before any overall PASS.
    """
    if not isinstance(day, date) or isinstance(day, datetime) or not _aware(as_of):
        raise ValueError("DAY_OR_ASOF_INVALID")
    if type(grace_minutes) is not int or not 0 <= grace_minutes < 180:
        raise ValueError("GRACE_INVALID")
    by, config_errors = _contract_errors(contracts)
    if config_errors:
        return {"day": day.isoformat(), "state": "CONFIG_BLOCKED", "errors": config_errors, "slots": []}
    index: dict[tuple[date, int, CellKey], list[Receipt]] = defaultdict(list)
    for r in receipts:
        # A foreign day/slot receipt cannot substitute for expected evidence.
        if r.slot_day == day and r.slot_hour in SLOT_HOURS:
            index[(r.slot_day, r.slot_hour, r.key)].append(r)
    slots = []
    for hour in SLOT_HOURS:
        start = _slot(day, hour)
        deadline = start + timedelta(hours=3, minutes=grace_minutes)
        per_cab = {}
        for alias in CABINETS:
            c = by[alias]
            cells = []
            expected_keys = set()
            for rule in c.metrics:
                for sku in rule.skus if rule.skus is not None else c.roster:
                    key = CellKey(alias, sku, rule.metric, rule.grain, _period(day, rule.grain))
                    expected_keys.add(key)
                    cells.append(_evaluate(key, rule, index.get((day, hour, key), []),
                                           day, hour, start, deadline, as_of))
            unexpected = sum(1 for (d, h, k) in index if d == day and h == hour and
                             k.cabinet == alias and k not in expected_keys)
            counts = dict(Counter(x.state for x in cells))
            exact = counts.get("VERIFIED", 0)
            if as_of < start:
                state = "PENDING"
            elif exact == len(cells) and unexpected == 0:
                state = "VERIFIED"
            elif as_of <= deadline:
                state = "IN_PROGRESS"
            else:
                state = "MISSED"
            per_cab[alias] = {"state": state, "expected": len(cells), "counts": counts,
                              "unexpected_keys": unexpected,
                              "gaps": [{"cabinet": x.key.cabinet, "sku": x.key.sku,
                                        "metric": x.key.metric, "grain": x.key.grain,
                                        "period_start": x.key.period_start.isoformat(),
                                        "state": x.state, "reason": x.reason}
                                       for x in cells if x.state != "VERIFIED"]}
        foreign_keys = sum(1 for (d, h, k) in index if d == day and h == hour and k.cabinet not in CABINETS)
        if as_of < start:
            state = "PENDING"
        elif all(v["state"] == "VERIFIED" for v in per_cab.values()) and foreign_keys == 0:
            state = "VERIFIED"
        elif as_of <= deadline:
            state = "IN_PROGRESS"
        else:
            state = "MISSED"
        slots.append({"hour": hour, "state": state, "foreign_keys": foreign_keys, "cabinets": per_cab})
    states = Counter(s["state"] for s in slots)
    day_state = ("VERIFIED" if states["VERIFIED"] == 8 else "INCOMPLETE" if states["MISSED"] else "IN_PROGRESS")
    return {"day": day.isoformat(), "state": day_state, "slot_counts": dict(states), "slots": slots}
