"""Pure, non-mutating plan for a guarded native WB search snapshot receiver.

No provider calls, Sheets API, write or deployment. The owner adapter must
supply an exact native preflight, preserve backups privately, apply only the
planned fields under a lock, and independently read back before acceptance.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
from typing import Any

TRUST_SOURCE = {
    "FACTUAL_WB_ANALYTICS": "wb_search_report",
    "FACTUAL_PUBLIC_SERP": "wb_public_search",
}
SOURCE_FIELDS = ("cabinet", "period_end", "observed_at", "nm_id", "name",
                 "query", "position", "frequency", "source")
# Business-facing target schema must be independently identified by the adapter.
SCHEMA = "WB_SEARCH_DATE_CABINET_SKU_QUERY_V1"


class GuardError(ValueError):
    """Fixed diagnostic codes; no source rows or credentials in messages."""


def _stamp(value: str) -> dt.datetime:
    try:
        x = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if x.tzinfo is None:
            raise ValueError()
        return x
    except (AttributeError, TypeError, ValueError):
        raise GuardError("OBSERVATION_STAMP_INVALID") from None


def _day(value: str) -> str:
    try:
        x = dt.date.fromisoformat(value)
        if x.isoformat() != value:
            raise ValueError()
        return value
    except (TypeError, ValueError):
        raise GuardError("PERIOD_INVALID") from None


def _number(value: Any, *, allow_missing: bool, positive: bool) -> float | int | None:
    if allow_missing and value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise GuardError("NUMERIC_FIELD_INVALID")
    if not math.isfinite(value) or value < 0 or (positive and value == 0):
        raise GuardError("NUMERIC_FIELD_INVALID")
    return value


def _key(row: dict[str, Any]) -> tuple[str, str, int, str]:
    return (row["cabinet"], row["period_end"], row["nm_id"], row["query"].casefold())


def _digest(rows: list[dict[str, Any]]) -> str:
    data = json.dumps(sorted(rows, key=_key), ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def source_rows(*, cabinet: str, snapshot: dict[str, Any], expected_count: int,
                own_nm_ids: set[int], expected_period: str) -> list[dict[str, Any]]:
    if cabinet not in {"air", "hozyushka"}:
        raise GuardError("CABINET_INVALID")
    if snapshot.get("cabinet", cabinet) != cabinet:
        raise GuardError("FOREIGN_CABINET")
    if type(expected_count) is not int or expected_count <= 0:
        raise GuardError("SOURCE_COUNT_INVALID")
    if not own_nm_ids or any(type(nm) is not int or nm <= 0 for nm in own_nm_ids):
        raise GuardError("ROSTER_INVALID")
    if _day(snapshot.get("period_end")) != _day(expected_period):
        raise GuardError("PERIOD_MISMATCH")
    observed = snapshot.get("created_at")
    if _stamp(observed).date() < dt.date.fromisoformat(expected_period):
        raise GuardError("OBSERVATION_BEFORE_PERIOD")
    source = TRUST_SOURCE.get(snapshot.get("trust_status"))
    data = snapshot.get("data")
    if source is None or not isinstance(data, dict) or len(data) != expected_count:
        raise GuardError("SOURCE_INCOMPLETE")
    out = []
    for key, raw in data.items():
        if not isinstance(raw, dict) or raw.get("source") != source:
            raise GuardError("SOURCE_SCOPE_MISMATCH")
        nm = raw.get("nm_id")
        query = raw.get("query")
        name = raw.get("name")
        if type(nm) is not int or nm not in own_nm_ids:
            raise GuardError("FOREIGN_OR_INVALID_SKU")
        if not isinstance(query, str) or not query or query.strip() != query:
            raise GuardError("QUERY_INVALID")
        if key != f"{nm}|{query.casefold()}" or not isinstance(name, str):
            raise GuardError("SOURCE_KEY_MISMATCH")
        p = _number(raw.get("position"), allow_missing=False, positive=True)
        f = _number(raw.get("frequency"), allow_missing=True, positive=False)
        if source == "wb_public_search" and f is not None:
            raise GuardError("PUBLIC_FREQUENCY_UNAVAILABLE")
        out.append(dict(zip(SOURCE_FIELDS, (cabinet, expected_period, observed, nm,
                                          name, query, p, f, source))))
    if len({_key(r) for r in out}) != expected_count:
        raise GuardError("SOURCE_DUPLICATE_KEY")
    return sorted(out, key=_key)


def publication_plan(*, cabinet: str, snapshot: dict[str, Any], expected_count: int,
                     own_nm_ids: set[int], expected_period: str,
                     target_rows: list[dict[str, Any]], target_schema: str,
                     target_owner: str, preflight_revision: str) -> dict[str, Any]:
    """Plan exact source-field appends/upserts. Never clear historical or user fields."""
    if target_schema != SCHEMA or target_owner != cabinet or not preflight_revision:
        raise GuardError("TARGET_SCHEMA_OWNER_REVISION_MISMATCH")
    source = source_rows(cabinet=cabinet, snapshot=snapshot, expected_count=expected_count,
                         own_nm_ids=own_nm_ids, expected_period=expected_period)
    prior = {}
    for row in target_rows:
        try:
            k = _key(row)
            valid = row["cabinet"] == cabinet and set(SOURCE_FIELDS).issubset(row)
            _day(row["period_end"])
            _stamp(row["observed_at"])
        except (KeyError, AttributeError, TypeError, GuardError):
            raise GuardError("TARGET_ROW_SCHEMA_INVALID") from None
        if not valid or k in prior:
            raise GuardError("TARGET_FOREIGN_OR_DUPLICATE_KEY")
        prior[k] = row
    append, replace, noop, backup = [], [], [], []
    expected = dict(prior)
    for row in source:
        k = _key(row)
        old = prior.get(k)
        if old is None:
            append.append(row)
            expected[k] = row
            continue
        old_stamp, new_stamp = _stamp(old["observed_at"]), _stamp(row["observed_at"])
        if old_stamp > new_stamp:
            raise GuardError("SOURCE_STALE")
        if old_stamp == new_stamp:
            if any(old.get(f) != row[f] for f in SOURCE_FIELDS):
                raise GuardError("SAME_STAMP_CONFLICT")
            noop.append(k)
            continue
        # Backup exactly the original native row, including manual controls.
        backup.append(dict(old))
        replace.append({"key": k, "source_fields": row})
        expected[k] = {**old, **row}
    return {
        "schema": SCHEMA, "owner": cabinet, "preflight_revision": preflight_revision,
        "source_count": expected_count, "source_digest": _digest(source),
        "append": append, "replace": replace, "noop": noop, "backup": backup,
        "expected_rows": sorted(expected.values(), key=_key),
        "clear": False, "mutation_permitted": False,
    }


def verify_readback(plan: dict[str, Any], observed_rows: list[dict[str, Any]], *,
                    bound_preflight_revision: str, backup_verified: bool) -> dict[str, Any]:
    """Independent native effective readback only, not a write receipt by itself."""
    if plan.get("preflight_revision") != bound_preflight_revision:
        raise GuardError("PREFLIGHT_REVISION_MISMATCH")
    if plan.get("backup") and backup_verified is not True:
        raise GuardError("BACKUP_NOT_VERIFIED")
    try:
        rows = sorted(observed_rows, key=_key)
        if len({_key(r) for r in rows}) != len(rows):
            raise GuardError("READBACK_DUPLICATE_KEY")
    except (KeyError, AttributeError, TypeError):
        raise GuardError("READBACK_SCHEMA_INVALID") from None
    if rows != plan.get("expected_rows"):
        raise GuardError("NATIVE_READBACK_MISMATCH")
    return {"ok": True, "owner": plan["owner"], "source_count": plan["source_count"],
            "source_digest": plan["source_digest"], "native_readback": True}
