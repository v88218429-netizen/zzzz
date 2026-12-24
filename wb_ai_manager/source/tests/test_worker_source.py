from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path

from wb_control_center.worker_source import WorkerSource


def test_worker_stream_meta_fresh():
    now = datetime.now(timezone.utc)
    meta = WorkerSource.stream_meta({"updatedAt": now.isoformat()}, 120)
    assert meta["status"] == "FRESH"
    assert meta["age_minutes"] is not None


def test_worker_stream_meta_stale():
    old = datetime.now(timezone.utc) - timedelta(hours=5)
    meta = WorkerSource.stream_meta({"updatedAt": old.isoformat()}, 120)
    assert meta["status"] == "STALE"


def test_worker_stream_meta_partial_when_one_shop_failed():
    now = datetime.now(timezone.utc)
    meta = WorkerSource.stream_meta({
        "finishedAt": now.isoformat(),
        "phase": "done",
        "shops": {"AP": {"ok": True}, "AA": {"ok": False}},
    }, 480)
    assert meta["status"] == "PARTIAL"


def test_worker_stream_meta_unreliable_without_fact_time():
    meta = WorkerSource.stream_meta({"phase": "done"}, 120)
    assert meta["status"] == "UNRELIABLE"


def test_optimizer_bundle_uses_separate_encrypted_github_state_branch():
    import inspect
    source = inspect.getsource(WorkerSource.optimizer_bundle)
    source += inspect.getsource(WorkerSource._optimizer_bundle_view)
    assert "_github_state_root" in source
    assert '"optimizer-state"' in source
    assert "optimizer-dashboard.tar.gz.enc" in source
    assert "optimizer-dashboard.key.enc" in source
    assert "schema_version" in source


def test_optimizer_bundle_preserves_acceptance_for_the_panel():
    acceptance = {"ready": False, "status": "not_ready", "blockers": ["sweep incomplete"]}
    result = WorkerSource._optimizer_bundle_view({
        "schema_version": 1,
        "generated_at": "2026-11-03T12:00:00+00:00",
        "shops": {"ap": {}, "other": {}},
        "acceptance": acceptance,
    }, retrieved_at="2026-11-03T12:01:00+00:00")
    assert result["acceptance"] == acceptance
    assert set(result["shops"]) == {"ap"}
    assert result["retrieved_at"] == "2026-11-03T12:01:00+00:00"


def test_optimizer_sweep_progress_contains_aggregate_counts_only():
    runtime_path = Path(__file__).resolve().parents[1] / "scripts" / "github_runtime.py"
    spec = importlib.util.spec_from_file_location("github_runtime_test", runtime_path)
    runtime = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runtime)
    optimizer_sweep_progress = runtime.optimizer_sweep_progress

    result = optimizer_sweep_progress({"shops": {
        "ap": {"sweep": {"sweep_id": 2, "sweep_campaigns_seen": 8, "sweep_campaigns_total": 45,
                         "sweep_products_seen": 9, "sweep_products_total": 52, "sweep_complete": False,
                         "sweep_pairs_seen": 20, "sweep_pairs_total": 329,
                         "cursor_before": 4, "cursor_after": 16, "eligible_campaigns": 45,
                         "campaigns_scanned": 12,
                         "campaigns": [{"recommendation_nm_ids_scanned": [501, 502]},
                                       {"recommendation_nm_ids_scanned": [503]}],
                         "campaign_ids": [123], "product_ids": [456]}},
        "aa": {"sweep": {"sweep_id": 1, "sweep_campaigns_seen": 10, "sweep_campaigns_total": 10,
                         "sweep_products_seen": 10, "sweep_products_total": 10, "sweep_complete": True}},
    }})
    assert result["ap"]["campaign_product_pairs_seen"] == 20
    assert result["ap"]["campaign_product_pairs_total"] == 329
    assert result["ap"]["campaign_product_pairs_scanned"] == 3
    assert result["ap"]["cursor_before"] == 4
    assert result["ap"]["cursor_after"] == 16
    assert result["aa"]["complete"] is True
    assert "campaign_ids" not in result["ap"]
    assert "product_ids" not in result["ap"]


def test_runtime_continues_only_when_incomplete_sweep_makes_progress():
    runtime_path = Path(__file__).resolve().parents[1] / "scripts" / "github_runtime.py"
    spec = importlib.util.spec_from_file_location("github_runtime_continuation_test", runtime_path)
    runtime = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runtime)
    previous = {"optimizer_sweep_progress": {
        "ap": {"sweep_id": 4, "campaigns_seen": 8, "campaign_product_pairs_seen": 20, "campaign_product_pairs_total": 24, "complete": False},
    }}
    advanced = {"optimizer_sweep_progress": {
        "ap": {"sweep_id": 4, "campaigns_seen": 9, "campaign_product_pairs_seen": 24, "campaign_product_pairs_total": 24, "complete": False},
    }}
    stalled = {"optimizer_sweep_progress": {
        "ap": {"sweep_id": 4, "campaigns_seen": 8, "campaign_product_pairs_seen": 20, "campaign_product_pairs_total": 24, "complete": False},
    }}
    complete = {"optimizer_sweep_progress": {
        "ap": {"sweep_id": 4, "campaigns_seen": 9, "campaign_product_pairs_seen": 24, "campaign_product_pairs_total": 24, "complete": True},
    }}
    assert runtime.should_continue_optimizer_sweep(previous, advanced)
    assert not runtime.should_continue_optimizer_sweep(previous, stalled)
    assert not runtime.should_continue_optimizer_sweep(advanced, complete)


def test_github_state_root_pins_and_caches_verified_commit(monkeypatch, tmp_path):
    import asyncio
    import wb_control_center.worker_source as worker_source_module

    calls = []

    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {"commit": {"sha": "a" * 40}}

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, **kwargs):
            calls.append(url)
            return Response()

    monkeypatch.setattr(worker_source_module.httpx, "AsyncClient", Client)
    source = WorkerSource(
        traffic_github_repo="v88218429-netizen/zzzz",
        traffic_private_key_path=str(tmp_path / "private.pem"),
    )

    async def run():
        optimizer = await source._github_state_root("optimizer-state")
        optimizer_again = await source._github_state_root("optimizer-state")
        traffic = await source._github_state_root("traffic-state")
        return optimizer, optimizer_again, traffic

    optimizer, optimizer_again, traffic = asyncio.run(run())
    expected = "https://raw.githubusercontent.com/v88218429-netizen/zzzz/" + "a" * 40 + "/state"
    assert optimizer == expected
    assert optimizer_again == expected
    assert traffic == expected
    assert len(calls) == 2
    assert calls[0].endswith("/branches/optimizer-state")
    assert calls[1].endswith("/branches/traffic-state")


def test_github_state_root_fails_closed_when_branch_cannot_be_verified(monkeypatch, tmp_path):
    import asyncio
    import wb_control_center.worker_source as worker_source_module
    from wb_control_center.worker_source import WorkerSourceError

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, **kwargs):
            raise OSError("network unavailable")

    monkeypatch.setattr(worker_source_module.httpx, "AsyncClient", Client)
    source = WorkerSource(
        traffic_github_repo="v88218429-netizen/zzzz",
        traffic_private_key_path=str(tmp_path / "private.pem"),
    )
    try:
        asyncio.run(source._github_state_root("optimizer-state"))
    except WorkerSourceError as exc:
        assert "could not be verified" in str(exc)
    else:
        raise AssertionError("unverified GitHub state must never fall back to a mutable raw URL")
