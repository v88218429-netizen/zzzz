from __future__ import annotations

import asyncio
import copy
import json
import os
import shutil
import traceback
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from wb_control_center.config import Settings, load_policy
from wb_control_center.engine import ControlCenter
from wb_control_center.portfolio import PortfolioService
from wb_control_center.query_manager import QueryManager, QueryManagerConfig
from wb_control_center.optimizer_acceptance import evaluate_optimizer_acceptance
from wb_control_center.optimizer_acceptance import merge_campaign_cache
from wb_control_center.public_wb import PublicWBClient

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("GITHUB_RUNTIME_OUTPUT", ROOT / "github_site")).resolve()
DATA_ROOT = Path(os.environ.get("DATA_DIR", ROOT / "data" / "github-runtime")).resolve()

CABINETS = (
    ("sanych", "Саныч", "WB_API_TOKEN_AP"),
    ("air", "AIR", "WB_API_TOKEN_AA"),
    ("hozyushka", "Хозяюшка", "WB_API_TOKEN_YV"),
)


class RuntimePhaseMetrics:
    """Aggregate elapsed time and invocation counts only; no request or SKU details."""
    PHASES = frozenset({
        "portfolio_source", "portfolio_fallback", "cabinet_connect",
        "advertising_monitor", "advertising_optimizer", "other_agents",
        "search_native_publish", "query_manager", "public_product_identity", "dashboard_native_publish",
        "cabinet_agent_cycle",
    })

    def __init__(self, clock=None):
        self.clock = clock or time.perf_counter
        self.values: dict[str, dict[str, float | int]] = {}

    @contextmanager
    def measure(self, phase: str):
        started = self.clock()
        try:
            yield
        finally:
            # Unknown labels never enter the telemetry. Counts are invocations,
            # not API requests; concurrent cabinet sums can exceed wall time.
            if phase in self.PHASES:
                row = self.values.setdefault(phase, {"invocations": 0, "elapsed_seconds": 0.0})
                row["invocations"] += 1
                row["elapsed_seconds"] += max(0.0, self.clock() - started)

    def summary(self) -> dict[str, dict[str, float | int]]:
        return {
            phase: {"invocations": row["invocations"], "elapsed_seconds": round(row["elapsed_seconds"], 3)}
            for phase, row in sorted(self.values.items())
        }


def measure_runtime_agent(original, metrics: RuntimePhaseMetrics):
    async def timed(name, *args, **kwargs):
        phase = {"advertising_monitor": "advertising_monitor", "advertising_optimizer": "advertising_optimizer"}.get(name, "other_agents")
        with metrics.measure(phase):
            return await original(name, *args, **kwargs)
    return timed


def dump(name: str, value: Any) -> None:
    path = OUT / "data" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str), encoding="utf-8")


def snapshots(center: ControlCenter) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for source in center.agents:
        rows: dict[str, Any] = {}
        for key in center.db.snapshot_keys(source):
            item = center.db.latest_snapshot(source, key)
            if item:
                rows[key] = item
        if rows:
            out[source] = rows
    return out


def query_manager(portfolio: dict[str, Any], snap: dict[str, Any]) -> dict[str, Any]:
    policy = load_policy()
    limits = policy.safety.get("limits", {}) if isinstance(policy.safety, dict) else {}
    return QueryManager(
        QueryManagerConfig(
            max_bid_change_pct=float(limits.get("max_bid_change_pct") or 10.0),
            absolute_bid_cap_rub=float(limits.get("absolute_bid_cap_rub") or 1000.0),
            auto_execute_bid_change_pct=0.0,
        )
    ).build(portfolio, snap)


def optimizer_sweep_progress(optimizer_state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Expose aggregate progress only; campaign and product identifiers stay encrypted."""
    shops = optimizer_state.get("shops")
    if not isinstance(shops, dict):
        return {}
    progress: dict[str, dict[str, Any]] = {}
    for code, shop in shops.items():
        if not isinstance(shop, dict):
            continue
        sweep = shop.get("sweep")
        sweep = sweep if isinstance(sweep, dict) else {}
        progress[str(code)] = {
            "sweep_id": sweep.get("sweep_id"),
            "catalog_complete": sweep.get("catalog_complete"),
            "catalog_changed": sweep.get("catalog_changed"),
            "campaigns_seen": sweep.get("sweep_campaigns_seen", 0),
            "campaigns_total": sweep.get("sweep_campaigns_total", 0),
            "products_seen": sweep.get("sweep_products_seen", 0),
            "products_total": sweep.get("sweep_products_total", 0),
            "campaign_product_pairs_seen": sweep.get("sweep_pairs_seen", 0),
            "campaign_product_pairs_total": sweep.get("sweep_pairs_total", 0),
            "campaign_product_pairs_scanned": sum(
                len(scanned_ids)
                for campaign in (sweep.get("campaigns") or [])
                if isinstance(campaign, dict)
                for scanned_ids in [campaign.get("recommendation_nm_ids_scanned")]
                if isinstance(scanned_ids, list)
            ),
            "cursor_before": sweep.get("cursor_before"),
            "cursor_after": sweep.get("cursor_after"),
            "eligible_campaigns": sweep.get("eligible_campaigns", 0),
            "campaigns_scanned": sweep.get("campaigns_scanned", 0),
            "scan_error_count": len(sweep.get("scan_errors") or []),
            "last_completed_at": (sweep.get("last_completed_sweep") or {}).get("completed_at"),
            "complete": sweep.get("sweep_complete") is True,
        }
    return progress


def optimizer_run_interval_minutes(continuation_depth: Any = 0) -> int:
    """Use the normal ten-minute cadence, but let a progressing continuation run promptly."""
    try:
        depth = max(0, int(continuation_depth))
    except (TypeError, ValueError):
        depth = 0
    return 1 if depth > 0 else 10


def optimizer_sweep_continuation_limit(
    progress: dict[str, Any], maximum: int = 16, continuation_depth: int = 0
) -> int:
    """Estimate sweep windows from campaigns and campaign-product pairs with a hard ceiling."""
    cap = max(1, min(16, int(maximum)))
    incomplete = [
        row for row in progress.values()
        if isinstance(row, dict) and row.get("complete") is not True
    ]
    if not incomplete:
        return 0
    budgets: list[int] = []
    for row in incomplete:
        try:
            campaign_total = max(0, int(row.get("campaigns_total") or 0))
            campaigns_scanned = max(0, int(row.get("campaigns_scanned") or 0))
            pair_total = max(0, int(row.get("campaign_product_pairs_total") or 0))
            pairs_scanned = max(0, int(row.get("campaign_product_pairs_scanned") or 0))
        except (TypeError, ValueError):
            continue
        if campaign_total > 0 and campaigns_scanned > 0:
            budgets.append(max(0, (campaign_total + campaigns_scanned - 1) // campaigns_scanned - 1))
        if pair_total > 0 and pairs_scanned > 0:
            budgets.append(max(0, (pair_total + pairs_scanned - 1) // pairs_scanned - 1))
    try:
        depth = max(0, int(continuation_depth))
    except (TypeError, ValueError):
        depth = 0
    # The estimate can shrink as different campaign sizes are reached. Keep one
    # more allowed step for an incomplete, progressing sweep; the fixed ceiling
    # prevents an unbounded dispatch chain and the scheduled run resumes checkpoints.
    estimated = max(budgets) if budgets else cap
    return max(0, min(cap, max(estimated, depth + 1)))


def should_continue_optimizer_sweep(
    previous_health: dict[str, Any],
    current_health: dict[str, Any],
    continuation_depth: int = 0,
) -> bool:
    """Accelerate only a needed sweep with genuine pair coverage or new completion.

    Economics/source acceptance remains separately blocked; no cursor motion or
    new sweep ID is evidence of progress by itself. A catalog change waits for a
    scheduled baseline unless another cabinet genuinely advances independently.
    """
    current = current_health.get("optimizer_sweep_progress")
    if not isinstance(current, dict) or not current:
        return False
    previous = previous_health.get("optimizer_sweep_progress")
    previous = previous if isinstance(previous, dict) else {}
    phase = current_health.get("acceptance_phase_checkpoint")
    phase = phase if isinstance(phase, dict) and "sweep_pending_shops" in phase else None
    pending = set(phase["sweep_pending_shops"]) if phase is not None else {
        code for code, row in current.items()
        if isinstance(row, dict) and row.get("complete") is not True
    }
    source_blocked = set(phase.get("source_blocked_shops") or []) if phase is not None else set()
    if not pending or pending <= source_blocked:
        return False
    try:
        depth = max(0, int(continuation_depth))
    except (TypeError, ValueError):
        depth = 0
    if depth >= optimizer_sweep_continuation_limit(current, continuation_depth=depth):
        return False

    def coverage(row: dict[str, Any]) -> tuple[int, int] | None:
        try:
            seen = int(row["campaign_product_pairs_seen"])
            total = int(row["campaign_product_pairs_total"])
            return (seen, total) if 0 <= seen <= total else None
        except (KeyError, TypeError, ValueError):
            return None

    for code, row in current.items():
        if not isinstance(row, dict) or code in source_blocked:
            continue
        if (phase is not None and row.get("catalog_complete") is not True) or row.get("catalog_complete") is False or row.get("scan_error_count"):
            continue
        old = previous.get(code) if isinstance(previous.get(code), dict) else {}
        new_pairs = coverage(row)
        old_pairs = coverage(old)
        if new_pairs is None:
            continue
        if row.get("complete") is True:
            # Empty catalog may be a valid complete pass, but don't treat a
            # previously complete checkpoint as a fresh completion repeatedly.
            new_at, old_at = row.get("last_completed_at"), old.get("last_completed_at")
            if new_pairs[0] == new_pairs[1] and row.get("catalog_complete") is True and (
                (bool(new_at) and bool(old_at) and str(new_at) > str(old_at))
                or (old.get("complete") is not True and bool(new_at) and new_at != old_at)
            ):
                return True
            continue
        if code not in pending or row.get("catalog_changed") is True:
            continue
        if not old:
            if depth == 0 and row.get("catalog_complete") is True and new_pairs[0] > 0:
                return True
            continue
        if old_pairs is None or new_pairs[1] != old_pairs[1]:
            continue
        # Older health snapshots did not carry catalog_complete/changed. In
        # that case require the same sweep ID in addition to pair coverage.
        known_unchanged = row.get("catalog_complete") is True and row.get("catalog_changed") is False
        if not known_unchanged and row.get("sweep_id") != old.get("sweep_id"):
            continue
        if new_pairs[0] > old_pairs[0]:
            return True
    return False


def compact_decision(row: dict[str, Any], cabinet: str) -> dict[str, Any]:
    return {
        "cabinet": cabinet,
        "priority": row.get("priority"),
        "confidence": row.get("confidence"),
        "scope": row.get("scope"),
        "entity_id": row.get("entity_id"),
        "title": row.get("title"),
        "diagnosis": row.get("diagnosis"),
        "follow_up": row.get("follow_up"),
        "recommended_actions": (row.get("recommended_actions") or [])[:3],
        "blockers": row.get("blockers") or [],
    }


def owner_dashboard(payload: dict[str, Any]) -> dict[str, Any]:
    cabinets = payload.get("cabinets") or {}
    priority_rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    actions: list[dict[str, Any]] = []
    rows = []
    for slug, cab in cabinets.items():
        rows.append({
            "id": slug,
            "name": cab.get("name"),
            "wb_connected": cab.get("wb_connected"),
            "status": cab.get("status"),
            "decisions": len(cab.get("decisions") or []),
            "critical": cab.get("critical_events"),
            "warnings": cab.get("warning_events"),
            "agent_errors": cab.get("agent_errors"),
        })
        for d in cab.get("decisions") or []:
            if isinstance(d, dict):
                actions.append(compact_decision(d, str(cab.get("name") or slug)))
    actions.sort(key=lambda x: (priority_rank.get(str(x.get("priority")), 9), str(x.get("cabinet")), str(x.get("title"))))
    q = payload.get("query_manager") or {}
    return {
        "generated_at": payload.get("generated_at"),
        "overall_status": payload.get("health"),
        "acceptance_status": (payload.get("acceptance") or {}).get("status"),
        "acceptance_ready": (payload.get("acceptance") or {}).get("ready") is True,
        "acceptance_blocker_count": len((payload.get("acceptance") or {}).get("blockers") or []),
        "economics_diagnostics_by_shop": (payload.get("acceptance") or {}).get("economics_diagnostics_by_shop") or {},
        "cabinets": rows,
        "top_actions": actions,
        "query_summary": q.get("summary") or {},
        "query_tasks": (q.get("operator_brief") or {}).get("tasks") or [],
        "data_blockers": (q.get("operator_brief") or {}).get("data_blockers") or [],
        "source_errors": payload.get("source_errors") or [],
        "optimizer_sweep_errors_by_shop": payload.get("optimizer_sweep_errors_by_shop") or {},
        "note": "GitHub is the scheduler/runtime. Google Apps Script is only the authenticated Google Sheets adapter.",
    }


def publish_runtime_search(cabinet: str, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Publish factual WB search rows for cabinets whose Sheets search layer is otherwise empty."""
    url = (os.environ.get("GOOGLE_SHEETS_BRIDGE_URL") or "").strip()
    key = (os.environ.get("GOOGLE_SHEETS_BRIDGE_KEY") or "").strip()
    if not url or not key:
        return {"ok": False, "error": "search bridge not configured"}
    body = {
        "token": key,
        "action": "publish_search_positions",
        "cabinet": cabinet,
        "snapshot": snapshot or {},
    }
    with httpx.Client(timeout=httpx.Timeout(90.0, connect=10.0), follow_redirects=True) as client:
        resp = client.post(url, json=body)
        resp.raise_for_status()
        result = resp.json()
    return result if isinstance(result, dict) else {"ok": False, "error": "invalid search publish response"}


def publish_private_dashboard(dashboard: dict[str, Any]) -> dict[str, Any]:
    url = (os.environ.get("GOOGLE_SHEETS_BRIDGE_URL") or "").strip()
    key = (os.environ.get("GOOGLE_SHEETS_BRIDGE_KEY") or "").strip()
    if not url or not key:
        return {"ok": False, "error": "dashboard bridge not configured"}
    body = {"token": key, "action": "publish_dashboard", "dashboard": dashboard}
    with httpx.Client(timeout=httpx.Timeout(120.0, connect=10.0), follow_redirects=True) as client:
        resp = client.post(url, json=body)
        resp.raise_for_status()
        result = resp.json()
    return result if isinstance(result, dict) else {"ok": False, "error": "invalid dashboard response"}


async def run_cabinet(
    slug: str,
    name: str,
    token: str,
    portfolio_snapshot: dict[str, Any],
    shared_live_path: Path,
    metrics: RuntimePhaseMetrics | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    cab_dir = DATA_ROOT / "cabinets" / slug
    cab_dir.mkdir(parents=True, exist_ok=True)
    if isinstance(portfolio_snapshot, dict) and portfolio_snapshot:
        cabinet_portfolio = copy.deepcopy(portfolio_snapshot)
        own = cabinet_portfolio.setdefault("own_27", {})
        by_shop = own.get("unit_economics_by_shop_nm_id")
        by_shop = by_shop if isinstance(by_shop, dict) else {}
        shop_code = {"sanych": "ap", "air": "aa", "hozyushka": "yv"}.get(slug)
        exact = by_shop.get(shop_code) if shop_code else {}
        own["advertising_economics_by_nm_id"] = copy.deepcopy(exact) if isinstance(exact, dict) else {}
        (cab_dir / "portfolio_live.json").write_text(
            json.dumps(cabinet_portfolio, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
    elif shared_live_path.exists():
        shutil.copy2(shared_live_path, cab_dir / "portfolio_live.json")

    settings = Settings(
        data_dir=str(cab_dir),
        wb_mode="live",
        wb_api_token=token,
        startup_audit_enabled=False,
        auto_update_enabled=False,
        force_read_only=True,
        operation_mode="shadow",
    )
    center = ControlCenter(settings)
    metrics = metrics or RuntimePhaseMetrics()
    center.run_agent = measure_runtime_agent(center.run_agent, metrics)
    errors: list[dict[str, str]] = []
    wb_connected = False
    run_results: list[dict[str, Any]] = []
    snap: dict[str, Any] = {}
    try:
        try:
            with metrics.measure("cabinet_connect"):
                await center.wb.start()
            wb_connected = True
        except Exception as exc:
            errors.append({"stage": "wb.start", "error": str(exc)})
        # Continue the cursor-based ad scan every runtime cycle, while all other
        # agents follow their persisted policy cadence (prices: 30 min, finance: 6 h, etc.).
        continuation_depth = os.environ.get("OPTIMIZER_SWEEP_CONTINUATION_DEPTH", "0")
        with metrics.measure("cabinet_agent_cycle"):
            run_results = await center.run_due_once(
                interval_overrides={
                    "advertising_optimizer": optimizer_run_interval_minutes(continuation_depth)
                }
            )
        snap = snapshots(center)
        decisions = center.db.current_decisions(limit=500) or center.refresh_decisions()
        events = center.db.recent_events(hours=48, limit=500)
        critical = sum(1 for e in events if str(e.get("severity")) == "critical")
        warnings = sum(1 for e in events if str(e.get("severity")) == "warning")
        agent_errors = sum(1 for r in run_results if isinstance(r, dict) and r.get("status") == "error")
        payload = {
            "id": slug,
            "name": name,
            "status": "ok" if wb_connected and agent_errors == 0 else "degraded",
            "wb_connected": wb_connected,
            "errors": errors,
            "agent_errors": agent_errors,
            "critical_events": critical,
            "warning_events": warnings,
            "decisions": decisions,
            "events": events,
            "runs": run_results,
        }
        return payload, snap
    except Exception as exc:
        errors.append({"stage": "runtime", "error": str(exc)})
        return {
            "id": slug,
            "name": name,
            "status": "error",
            "wb_connected": wb_connected,
            "errors": errors,
            "agent_errors": 1,
            "critical_events": 0,
            "warning_events": 0,
            "decisions": [],
            "events": [],
            "runs": run_results,
            "traceback": traceback.format_exc(),
        }, snap
    finally:
        try:
            await center.wb.close()
        except Exception:
            pass


async def run() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    DATA_ROOT.mkdir(parents=True, exist_ok=True)
    generated_at = datetime.now(timezone.utc).isoformat()
    source_errors: list[dict[str, str]] = []
    metrics = RuntimePhaseMetrics()

    shared_dir = DATA_ROOT / "shared"
    shared_dir.mkdir(parents=True, exist_ok=True)
    shared_settings = Settings(
        data_dir=str(shared_dir),
        wb_mode="live",
        wb_api_token="",
        startup_audit_enabled=False,
        auto_update_enabled=False,
        force_read_only=True,
        operation_mode="shadow",
    )
    portfolio_service = PortfolioService(shared_settings)
    try:
        with metrics.measure("portfolio_source"):
            portfolio_snapshot = portfolio_service.refresh()
    except Exception as exc:
        with metrics.measure("portfolio_fallback"):
            portfolio_snapshot = portfolio_service.snapshot()
        source_errors.append({"stage": "portfolio.refresh", "error": str(exc)})
    for error in (portfolio_snapshot or {}).get("bridge_source_errors") or []:
        if isinstance(error, dict):
            source_errors.append({
                "stage": str(error.get("stage") or "portfolio.unknown"),
                "error": str(error.get("error") or "Google Sheets source read failed"),
            })

    cabinets: dict[str, Any] = {}
    cabinet_snapshots: dict[str, dict[str, Any]] = {}
    jobs: list[tuple[str, str, str, asyncio.Task]] = []
    for slug, name, env_name in CABINETS:
        token = (os.environ.get(env_name) or "").strip()
        if not token:
            cabinets[slug] = {
                "id": slug,
                "name": name,
                "status": "missing_token",
                "wb_connected": False,
                "errors": [{"stage": "config", "error": f"{env_name} is empty"}],
                "agent_errors": 0,
                "critical_events": 0,
                "warning_events": 0,
                "decisions": [],
                "events": [],
                "runs": [],
            }
            continue
        jobs.append((
            slug,
            name,
            env_name,
            asyncio.create_task(run_cabinet(
                slug,
                name,
                token,
                portfolio_snapshot,
                portfolio_service.live_path,
                metrics,
            )),
        ))
    if jobs:
        results = await asyncio.gather(*(x[3] for x in jobs), return_exceptions=True)
        for (slug, name, env_name, _task), result in zip(jobs, results):
            if isinstance(result, BaseException):
                cabinets[slug] = {
                    "id": slug,
                    "name": name,
                    "status": "error",
                    "wb_connected": False,
                    "errors": [{"stage": "cabinet_task", "error": str(result)}],
                    "agent_errors": 1,
                    "critical_events": 0,
                    "warning_events": 0,
                    "decisions": [],
                    "events": [],
                    "runs": [],
                }
                continue
            cab, snap = result
            cabinets[slug] = cab
            cabinet_snapshots[slug] = snap

    search_publish: dict[str, Any] = {}
    for slug in ("air", "hozyushka"):
        search_agent = (cabinet_snapshots.get(slug) or {}).get("search_positions") or {}
        position_snapshot = search_agent.get("positions") if isinstance(search_agent, dict) else None
        if not isinstance(position_snapshot, dict):
            search_publish[slug] = {"ok": True, "skipped": True, "reason": "no_search_positions_snapshot"}
            continue
        try:
            with metrics.measure("search_native_publish"):
                search_publish[slug] = publish_runtime_search(slug, position_snapshot)
        except Exception as exc:
            search_publish[slug] = {"ok": False, "error": str(exc)}
            source_errors.append({"stage": f"search.publish.{slug}", "error": str(exc)})

    generated_at = datetime.now(timezone.utc).isoformat()

    # The panel reads this cabinet-scoped, non-secret payload from a separate
    # encrypted GitHub state branch. It is never put into the public site or
    # sent through the Sheets bridge.
    shop_codes = {"sanych": "ap", "air": "aa", "hozyushka": "yv"}
    optimizer_state: dict[str, Any] = {
        "schema_version": 1,
        "generated_at": generated_at,
        "shops": {},
        # This archive is encrypted to the local panel's public key.
        # Preserve source timestamps; the panel re-applies its normal freshness gate.
        "portfolio": copy.deepcopy(portfolio_snapshot) if isinstance(portfolio_snapshot, dict) else {},
    }
    for slug, code in shop_codes.items():
        cabinet = cabinets.get(slug) or {}
        cabinet_snapshots_for_shop = cabinet_snapshots.get(slug) or {}
        agent_snapshots = cabinet_snapshots_for_shop.get("advertising_optimizer") or {}
        optimizer_snapshot = agent_snapshots.get("deep_scan") or {}
        deep_scan = copy.deepcopy(optimizer_snapshot.get("data") or {})
        cursor_snapshot = agent_snapshots.get("deep_scan_cursor") or {}
        cursor_data = cursor_snapshot.get("data") if isinstance(cursor_snapshot, dict) else {}
        if isinstance(cursor_data, dict):
            deep_scan.setdefault("campaign_nm_ids", cursor_data.get("campaign_nm_ids") or {})
            if "active_campaign_ids" not in deep_scan:
                deep_scan["active_campaign_ids"] = cursor_data.get("campaign_ids") or []
                deep_scan["catalog_complete"] = True
        cache_path = DATA_ROOT / "optimizer_campaign_cache" / f"{slug}.json"
        try:
            old_cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}
        except (OSError, json.JSONDecodeError):
            old_cache = {}
        cache = merge_campaign_cache(old_cache, deep_scan, optimizer_snapshot.get("created_at"))
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_tmp = cache_path.with_suffix(".json.tmp")
        cache_tmp.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
        cache_tmp.replace(cache_path)
        campaigns = copy.deepcopy(cache["campaigns"])
        for campaign in campaigns:
            if isinstance(campaign, dict):
                campaign["shop"] = code
        decisions = []
        for row in cabinet.get("decisions") or []:
            if isinstance(row, dict):
                scoped = copy.deepcopy(row)
                scoped["shop"] = code
                decisions.append(scoped)
        optimizer_state["shops"][code] = {
            "name": cabinet.get("name"),
            "status": cabinet.get("status", "missing"),
            "wb_connected": cabinet.get("wb_connected") is True,
            "observed_at": optimizer_snapshot.get("created_at"),
            "catalog_observed_at": deep_scan.get("catalog_observed_at"),
            "catalog_list_reused": deep_scan.get("catalog_reused") is True,
            "catalog_source_calls": deep_scan.get("catalog_source_calls"),
            "catalog_cache_hits": deep_scan.get("catalog_cache_hits"),
            "economics_observed_at": (portfolio_snapshot or {}).get("generated_at"),
            "campaigns": campaigns,
            "advertised_nm_ids": sorted({
                str(int(nm))
                for nm_ids in (deep_scan.get("campaign_nm_ids") or {}).values()
                if isinstance(nm_ids, list)
                for nm in nm_ids
                if str(nm).strip().isdigit() and int(nm) > 0
            }),
            "decisions": decisions,
            "sweep": {
                **cache["sweep"],
                "catalog_complete": deep_scan.get("catalog_complete"),
                "catalog_changed": deep_scan.get("catalog_changed"),
                "sweep_complete": cache["sweep_complete"],
                "last_completed_sweep": cache.get("last_completed_sweep"),
                "sweep_campaigns_seen": deep_scan.get("sweep_campaigns_seen", 0),
                "sweep_campaigns_total": deep_scan.get("sweep_campaigns_total", len(cache.get("campaign_ids") or [])),
                "sweep_products_seen": deep_scan.get("sweep_products_seen", 0),
                "sweep_products_total": deep_scan.get("sweep_products_total", 0),
                "sweep_pairs_seen": deep_scan.get("sweep_pairs_seen", 0),
                "sweep_pairs_total": deep_scan.get("sweep_pairs_total", 0),
                "campaign_cache_count": cache["campaign_cache_count"],
                "campaign_cache_total": cache["campaign_cache_total"],
                "campaign_cache_complete": cache["campaign_cache_complete"],
                "scan_errors": cache.get("scan_errors") or [],
            },
        }
    # Reuse the fresh live seller-card catalog to identify advertised nmIDs exactly.
    # Keep only products in each cabinet's ad set; this data stays in the encrypted optimizer state.
    for slug, code in shop_codes.items():
        shop_state = optimizer_state["shops"].get(code) or {}
        advertised = {str(nm).strip() for nm in shop_state.get("advertised_nm_ids") or []}
        card_agent_runs = (cabinets.get(slug) or {}).get("runs") or []
        cards_ran_ok = any(
            isinstance(row, dict) and row.get("agent") == "cards" and row.get("status") == "ok"
            for row in card_agent_runs
        )
        if not cards_ran_ok or not advertised:
            continue
        card_agent = (cabinet_snapshots.get(slug) or {}).get("cards") or {}
        card_snapshot = card_agent.get("card_catalog") or {}
        card_data = card_snapshot.get("data") if isinstance(card_snapshot, dict) else None
        if not isinstance(card_data, dict) or card_data.get("source") != "live_wb_cards":
            continue
        try:
            card_at = datetime.fromisoformat(str(card_snapshot.get("created_at") or "").replace("Z", "+00:00"))
            run_at = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
            if card_at.tzinfo is None:
                card_at = card_at.replace(tzinfo=timezone.utc)
            if run_at.tzinfo is None:
                run_at = run_at.replace(tzinfo=timezone.utc)
            if (card_at.astimezone(timezone.utc) - run_at.astimezone(timezone.utc)).total_seconds() < -120:
                continue
        except (TypeError, ValueError):
            continue
        live_details = {}
        for card in card_data.get("cards") or []:
            if not isinstance(card, dict):
                continue
            nm_id = str(card.get("nmID") or card.get("nmId") or card.get("nm_id") or "").strip()
            if not nm_id.isdigit() or nm_id not in advertised:
                continue
            seller_article = str(card.get("vendorCode") or card.get("supplierArticle") or "").strip()
            product_name = str(card.get("title") or card.get("name") or card.get("imtName") or "").strip()
            if not seller_article and not product_name:
                continue
            live_details[nm_id] = {
                "seller_article": seller_article or None,
                "product_name": product_name or None,
                "brand": str(card.get("brand") or "").strip() or None,
                "subject": str(card.get("subjectName") or "").strip() or None,
                "source": "live_wb_cards",
                "observed_at": card_snapshot.get("created_at"),
            }
        if live_details:
            shop_state["live_product_details_by_nm_id"] = live_details

    with metrics.measure("query_manager"):
        q = query_manager(portfolio_snapshot, cabinet_snapshots.get("sanych") or {})
    optimizer_state["query_manager"] = q
    # Enrich unmatched advertised nmIDs with public identity only. This never supplies price,
    # cost, profit, or any other input to a monetary decision.
    if shared_settings.enable_public_wb_search:
        own_portfolio = (portfolio_snapshot or {}).get("own_27") or {}
        known_nm_ids = {
            str(product.get("sku") or product.get("nm_id") or product.get("nmId") or "").strip()
            for product in own_portfolio.get("products") or []
            if isinstance(product, dict)
        }
        exact_by_shop = own_portfolio.get("unit_economics_by_shop_nm_id") or {}
        if isinstance(exact_by_shop, dict):
            for mapped in exact_by_shop.values():
                if isinstance(mapped, dict):
                    known_nm_ids.update(str(nm).strip() for nm in mapped)
        missing_by_shop = {}
        for code, shop in (optimizer_state.get("shops") or {}).items():
            if not isinstance(shop, dict):
                continue
            missing = sorted({
                str(nm).strip() for nm in shop.get("advertised_nm_ids") or []
                if str(nm).strip().isdigit() and str(nm).strip() not in known_nm_ids
            }, key=int)
            if missing:
                missing_by_shop[code] = missing
        unique_missing = sorted({nm for values in missing_by_shop.values() for nm in values}, key=int)
        if unique_missing:
            public_client = PublicWBClient(dest=shared_settings.public_wb_dest)
            try:
                looked_up = {}
                for nm_id in unique_missing:
                    try:
                        with metrics.measure("public_product_identity"):
                            card = await public_client.product_card_by_nm_id(nm_id)
                    except Exception:
                        card = None
                    if isinstance(card, dict):
                        looked_up[nm_id] = card
                for code, missing in missing_by_shop.items():
                    details = {nm_id: looked_up[nm_id] for nm_id in missing if nm_id in looked_up}
                    if details:
                        optimizer_state["shops"][code]["public_product_details_by_nm_id"] = details
            finally:
                await public_client.close()

    acceptance = evaluate_optimizer_acceptance(optimizer_state, portfolio_snapshot, q, cabinets, source_errors)
    optimizer_state["acceptance"] = acceptance
    dump("optimizer-state.json", optimizer_state)
    healthy_cabs = sum(1 for c in cabinets.values() if c.get("wb_connected"))
    clean_cabs = sum(1 for c in cabinets.values() if c.get("status") == "ok")
    health = "ok" if healthy_cabs == len(CABINETS) and clean_cabs == len(CABINETS) and not source_errors and acceptance["ready"] else "degraded"
    payload = {
        "generated_at": generated_at,
        "health": health,
        "read_only": True,
        "connected_cabinets": healthy_cabs,
        "clean_cabinets": clean_cabs,
        "expected_cabinets": len(CABINETS),
        "source_errors": source_errors,
        "acceptance": acceptance,
        "portfolio": portfolio_snapshot,
        "query_manager": q,
        "search_publish": search_publish,
        "optimizer_sweep_errors_by_shop": {
            code: (optimizer_state["shops"].get(code) or {}).get("sweep", {}).get("scan_errors") or []
            for code in ("ap", "aa", "yv")
        },
        "cabinets": cabinets,
    }
    dashboard = owner_dashboard(payload)
    try:
        with metrics.measure("dashboard_native_publish"):
            dashboard_publish = publish_private_dashboard(dashboard)
    except Exception as exc:
        dashboard_publish = {"ok": False, "error": str(exc)}
        source_errors.append({"stage": "dashboard.publish", "error": str(exc)})
        payload["health"] = "degraded"
        acceptance = evaluate_optimizer_acceptance(optimizer_state, portfolio_snapshot, q, cabinets, source_errors)
        optimizer_state["acceptance"] = acceptance
        payload["acceptance"] = acceptance
        dump("optimizer-state.json", optimizer_state)
    payload["dashboard_publish"] = dashboard_publish

    dump("latest.json", payload)
    dump("owner-dashboard.json", dashboard)
    dump("query-manager.json", q)
    dump("operator-brief.json", q.get("operator_brief") or {})
    for slug, cab in cabinets.items():
        dump(f"cabinets/{slug}.json", cab)

    public_health = {
        "generated_at": generated_at,
        "health": payload["health"],
        "acceptance_ready": bool(acceptance.get("ready")),
        "acceptance_status": acceptance.get("status"),
        "acceptance_blockers": acceptance.get("blockers") or [],
        "acceptance_phase_checkpoint": acceptance.get("phase_checkpoint") or {},
        "optional_data_warnings": acceptance.get("warnings") or [],
        "acceptance_economics": acceptance.get("economics") or {},
        "acceptance_query_facts": acceptance.get("query_facts") or {},
        "connected_cabinets": healthy_cabs,
        "clean_cabinets": clean_cabs,
        "expected_cabinets": len(CABINETS),
        "sheets_live": not any(x.get("stage") == "portfolio.refresh" for x in source_errors),
        "dashboard_published": bool(dashboard_publish.get("ok")),
        "optimizer_state_shops": sum(1 for x in optimizer_state["shops"].values() if x.get("observed_at")),
        "optimizer_sweeps_complete": sum(1 for x in optimizer_state["shops"].values() if x.get("sweep", {}).get("sweep_complete") is True),
        "optimizer_sweep_progress": optimizer_sweep_progress(optimizer_state),
        "optimizer_sweep_error_counts": {
            code: len(errors)
            for code, errors in (payload.get("optimizer_sweep_errors_by_shop") or {}).items()
        },
        "query_status": (q.get("summary") or {}).get("query_status"),
        "query_facts_status": (q.get("summary") or {}).get("facts_status"),
        "query_operational_ready": bool((q.get("summary") or {}).get("operational_ready")),
        "query_rows": (q.get("summary") or {}).get("query_rows"),
        "fresh_query_rows": (q.get("summary") or {}).get("fresh_query_rows"),
        "blocked_query_rows": (q.get("summary") or {}).get("blocked_query_rows"),
        "ready_query_actions": (q.get("summary") or {}).get("ready_query_actions"),
        "search_publish": search_publish,
        "source_error_stages": [x.get("stage") for x in source_errors],
        "phase_timing": metrics.summary(),
    }
    dump("health.json", public_health)
    print(json.dumps(public_health, ensure_ascii=False, indent=2))
    # Always let GitHub persist the partial checkpoint. The workflow has a
    # separate post-publish acceptance gate so degraded runs are still red.
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run()))
