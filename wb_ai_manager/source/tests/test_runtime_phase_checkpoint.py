from __future__ import annotations

import importlib.util
from pathlib import Path
from datetime import datetime, timezone

from test_optimizer_acceptance import fixture
from wb_control_center.optimizer_acceptance import evaluate_optimizer_acceptance

spec = importlib.util.spec_from_file_location("runtime_phase", Path(__file__).resolve().parents[1] / "scripts/github_runtime.py")
runtime = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(runtime)


def row(seen=10, total=100, **kw):
    return {"sweep_id": 1, "campaign_product_pairs_seen": seen,
            "campaign_product_pairs_total": total, "catalog_complete": True,
            "catalog_changed": False, "scan_error_count": 0, "complete": False,
            "campaigns_total": 10, "campaigns_scanned": 2, **kw}


def health(ap=None, aa=None, pending=("ap", "aa"), blocked=(), economics=()):
    return {"optimizer_sweep_progress": {"ap": ap or row(), "aa": aa or row()},
            "acceptance_phase_checkpoint": {"sweep_pending_shops": list(pending),
                "source_blocked_shops": list(blocked), "economics_blocked_shops": list(economics)}}


def test_real_progress_continues_despite_independent_economics_blocker():
    old = health(ap=row(10), aa=row(15))
    new = health(ap=row(11), aa=row(15), economics=("aa",))
    assert runtime.should_continue_optimizer_sweep(old, new, 7)


def test_cursor_sweep_id_or_counts_without_actual_pairs_do_not_continue():
    old = health()
    new = health(ap=row(sweep_id=2, cursor_after=3, products_seen=55))
    assert not runtime.should_continue_optimizer_sweep(old, new, 7)
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=row(9)), 7)


def test_changed_catalog_needs_baseline_and_source_errors_do_not_block_healthy_peer():
    old = health()
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=row(11, catalog_changed=True)), 7)
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=row(11, total=101)), 7)
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=row(11, scan_error_count=1)), 7)
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=row(11), blocked=("ap",)), 7)
    assert runtime.should_continue_optimizer_sweep(old, health(ap=row(11), aa=row(12), blocked=("ap",)), 7)


def test_new_completion_is_real_but_repeated_completion_is_not():
    old = health(ap=row(90), aa=row())
    completed = row(100, complete=True, last_completed_at="2026-12-24T12:00:00+00:00")
    new = health(ap=completed, pending=("aa",))
    assert runtime.should_continue_optimizer_sweep(old, new, 7)
    assert not runtime.should_continue_optimizer_sweep(new, new, 7)
    assert not runtime.should_continue_optimizer_sweep(old, health(ap=completed, pending=()), 7)


def test_no_acceleration_for_economics_only_or_saved_recent_complete_sweep():
    assert not runtime.should_continue_optimizer_sweep(health(), health(ap=row(15), pending=(), economics=("ap",)), 7)
    assert not runtime.should_continue_optimizer_sweep(health(), health(ap=row(15)), 16)


def test_legacy_checkpoint_requires_real_same_sweep_pairs():
    legacy = {"sweep_id": 1, "campaign_product_pairs_seen": 11, "campaign_product_pairs_total": 100}
    old = {"optimizer_sweep_progress": health()["optimizer_sweep_progress"]}
    new = {"optimizer_sweep_progress": health(ap=legacy)["optimizer_sweep_progress"]}
    assert runtime.should_continue_optimizer_sweep(old, new, 7)
    new["optimizer_sweep_progress"]["ap"]["sweep_id"] = 2
    assert not runtime.should_continue_optimizer_sweep(old, new, 7)
    assert not runtime.should_continue_optimizer_sweep(health(), health(ap=legacy), 7)


def test_acceptance_keeps_hard_economics_distinct_without_marking_ready():
    args = fixture()
    args[0]["shops"]["yv"]["advertised_nm_ids"] = ["102", "999"]
    args[0]["shops"]["ap"]["sweep"]["sweep_complete"] = False
    result = evaluate_optimizer_acceptance(*args, now=datetime(2026, 11, 2, 8, tzinfo=timezone.utc))
    assert not result["ready"]
    assert result["phase_checkpoint"]["sweep_pending_shops"] == ["ap"]
    assert result["phase_checkpoint"]["economics_blocked_shops"] == ["yv"]
