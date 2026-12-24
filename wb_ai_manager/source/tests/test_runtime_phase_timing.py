import asyncio
import importlib.util
from pathlib import Path
import pytest

spec = importlib.util.spec_from_file_location("runtime_timing", Path(__file__).resolve().parents[1] / "scripts/github_runtime.py")
runtime = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(runtime)


def test_timing_uses_fixed_labels_and_counts_even_on_error():
    times = iter([1., 3., 4., 7., 8., 10.])
    metrics = runtime.RuntimePhaseMetrics(clock=lambda: next(times))
    with metrics.measure("portfolio_source"):
        pass
    with pytest.raises(ValueError):
        with metrics.measure("portfolio_source"):
            raise ValueError("private synthetic error")
    with metrics.measure("private-client-id"):
        pass
    assert metrics.summary() == {"portfolio_source": {"invocations": 2, "elapsed_seconds": 5.0}}


def test_async_wrapper_preserves_result_order_and_exception_without_new_calls():
    times = iter([1., 2., 3., 5., 6., 9.])
    metrics = runtime.RuntimePhaseMetrics(clock=lambda: next(times))
    called = []
    async def source(name, *args, **kwargs):
        called.append((name, args, kwargs))
        if name == "other-private-id":
            raise ValueError("synthetic")
        return {"result": name}
    wrapper = runtime.measure_runtime_agent(source, metrics)
    async def task():
        assert await wrapper("advertising_monitor", 3, x=4) == {"result": "advertising_monitor"}
        assert await wrapper("advertising_optimizer") == {"result": "advertising_optimizer"}
        with pytest.raises(ValueError):
            await wrapper("other-private-id")
    asyncio.run(task())
    assert len(called) == 3
    assert metrics.summary() == {
        "advertising_monitor": {"invocations": 1, "elapsed_seconds": 1.0},
        "advertising_optimizer": {"invocations": 1, "elapsed_seconds": 2.0},
        "other_agents": {"invocations": 1, "elapsed_seconds": 3.0},
    }
