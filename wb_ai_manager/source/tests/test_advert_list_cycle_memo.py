from datetime import date
from types import SimpleNamespace
import pytest

from wb_control_center import mcp_client
from wb_control_center.mcp_client import WBMCPClient
from wb_control_center.engine import ControlCenter
from wb_control_center.agents.advertising import AdvertisingMonitorAgent, AdvertisingOptimizerAgent


def catalog(cid=101):
    return {"adverts":[{"id":cid,"status":9,"nm_ids":[1],"settings":{"name":"synthetic"}}]}


class EmptyDB:
    def latest_snapshot(self,*args,**kwargs):return None
    def recent_snapshots(self,*args,**kwargs):return []
    def last_run_started_at(self,*args,**kwargs):return None


def fake_client(account="own-A", responses=None, tick=None):
    client=WBMCPClient("synthetic-"+account,"/tmp/no-real-source",shop_id=account)
    client.session=object()
    calls=[]
    responses=list(responses or [])
    async def source(tool,args):
        calls.append((tool,dict(args or {})))
        if tool=="wb_advert_list":
            return responses.pop(0) if responses else catalog()
        if tool=="wb_advert_stats":
            if tick is not None and len([t for t,_ in calls if t=="wb_advert_stats"])==1:
                tick[0]=91.0
            return []
        return {}
    client._call_uncached=source
    return client,calls


async def actual_adjacent_agents(client, wrap=None):
    db=EmptyDB()
    policy=SimpleNamespace(thresholds={"advertising":{}},raw={},schedules={})
    ctx=SimpleNamespace(wb=client,db=db,policy=policy,llm=SimpleNamespace(enabled=False))
    monitor=AdvertisingMonitorAgent(ctx);optimizer=AdvertisingOptimizerAgent(ctx)
    center=object.__new__(ControlCenter)
    center.wb=client;center.db=db;center.policy=policy
    center.agents={"advertising_monitor":monitor,"advertising_optimizer":optimizer}
    observed={}
    async def run_agent(name):
        observed[name]=dict((await center.agents[name].run()).snapshots)
        return {"agent":name,"status":"ok"}
    center.run_agent=wrap(run_agent) if wrap else run_agent
    center.refresh_decisions=lambda:[]
    await center._run_due_once_locked({"advertising_optimizer":10})
    return observed


@pytest.mark.asyncio
async def test_real_adjacent_monitor_optimizer_share_one_complete_catalog_preserve_separate_stats(monkeypatch):
    tick=[0.0];monkeypatch.setattr(mcp_client,"_advert_clock",lambda:tick[0])
    client,calls=fake_client()
    result=await actual_adjacent_agents(client)
    list_calls=[args for tool,args in calls if tool=="wb_advert_list"]
    stats=[args for tool,args in calls if tool=="wb_advert_stats"]
    assert list_calls==[{"statuses":[9]}] # exact 2->1 catalog requests
    assert len(stats)==2
    assert { (date.fromisoformat(x["date_to"])-date.fromisoformat(x["date_from"])).days for x in stats }=={6,13}
    mon=result["advertising_monitor"]["active_campaigns_source"]
    opt=result["advertising_optimizer"]["deep_scan"]
    assert mon["catalog_reused"] is False
    assert opt["catalog_reused"] is True
    assert opt["catalog_source_calls"]==1 and opt["catalog_cache_hits"]==1
    assert mon["catalog_observed_at"]==opt["catalog_observed_at"]
    assert opt["catalog_complete"] is True and opt["sweep_complete"] is True
    assert client.advert_list_observation() is None # cycle closed
    await client.call("wb_advert_list",{"statuses":[9]})
    assert len([t for t,_ in calls if t=="wb_advert_list"])==2


@pytest.mark.asyncio
async def test_real_adjacent_agents_expired_catalog_reads_fresh_and_keeps_cursor(monkeypatch):
    tick=[0.0];monkeypatch.setattr(mcp_client,"_advert_clock",lambda:tick[0])
    client,calls=fake_client(tick=tick)
    result=await actual_adjacent_agents(client)
    opt=result["advertising_optimizer"]["deep_scan"]
    assert len([t for t,_ in calls if t=="wb_advert_list"])==2
    assert len([t for t,_ in calls if t=="wb_advert_stats"])==2
    assert opt["catalog_reused"] is False and opt["catalog_source_calls"]==2 and opt["catalog_cache_hits"]==0
    assert opt["sweep_complete"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad",[{"adverts":[]},{"adverts":[{"id":101,"status":9}],"partial":True},
    {"adverts":[{"id":101,"status":9}],"next":"cursor"},{"adverts":[{"id":101},{"id":101}]},
    {"adverts":[{"id":101,"status":7}]},{"_error":"synthetic"}])
async def test_empty_partial_duplicate_error_wrong_status_never_reused(bad,monkeypatch):
    monkeypatch.setattr(mcp_client,"_advert_clock",lambda:0.0)
    client,calls=fake_client(responses=[bad,catalog()])
    token=client.begin_advert_list_cycle()
    try:
        assert await client.call("wb_advert_list",{"statuses":[9]})==bad
        assert await client.call("wb_advert_list",{"statuses":[9]})==catalog()
        assert len(calls)==2 and client.advert_list_observation()["cache_hits"]==0
    finally:client.end_advert_list_cycle(token)


@pytest.mark.asyncio
async def test_cross_account_run_auth_mutation_and_copy_fences(monkeypatch):
    monkeypatch.setattr(mcp_client,"_advert_clock",lambda:0.0)
    a,ac=fake_client("A");b,bc=fake_client("B")
    token=a.begin_advert_list_cycle()
    try:
        first=await a.call("wb_advert_list",{"statuses":[9]})
        first["adverts"][0]["id"]=999
        assert (await a.call("wb_advert_list",{"statuses":[9]}))["adverts"][0]["id"]==101
        await b.call("wb_advert_list",{"statuses":[9]});await b.call("wb_advert_list",{"statuses":[9]})
        assert len(bc)==2 # different account cannot use A scope
        await a.call("wb_advert_bid_set",{"synthetic":True}) # fake local call, no actual mutation
        await a.call("wb_advert_list",{"statuses":[9]})
        a.token="new-synthetic-auth"
        await a.call("wb_advert_list",{"statuses":[9]})
        a.session=object()
        await a.call("wb_advert_list",{"statuses":[9]})
        assert len([t for t,_ in ac if t=="wb_advert_list"])==4
    finally:a.end_advert_list_cycle(token)
    token=a.begin_advert_list_cycle()
    try:
        await a.call("wb_advert_list",{"statuses":[9]})
        assert len([t for t,_ in ac if t=="wb_advert_list"])==5
    finally:a.end_advert_list_cycle(token)


@pytest.mark.asyncio
async def test_dual_replay_same_source_keeps_all_business_outputs_and_numerical_decisions(monkeypatch):
    """Actual agents and decision engine; only synthetic read-only transport is substituted."""
    import asyncio
    import copy
    import json
    from dataclasses import asdict
    from datetime import datetime, timezone
    from wb_control_center import models
    from wb_control_center.agents import advertising, base
    from wb_control_center.config import load_policy
    from wb_control_center.decision_engine import DecisionEngine
    from wb_control_center import decision_engine

    fixed = datetime.now(timezone.utc).replace(microsecond=0)
    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed.astimezone(tz) if tz else fixed.replace(tzinfo=None)
    for module in (advertising, base, models, decision_engine, mcp_client):
        monkeypatch.setattr(module, "datetime", FixedClock)
    monkeypatch.setattr(mcp_client, "_advert_clock", lambda: 0.0)

    async def replay(account, cid, nm, use_memo):
        client = WBMCPClient("synthetic-auth-"+account, "/tmp/no-real-source", shop_id=account)
        client.session = object()
        calls = []
        campaign = {"advertId": cid, "status": 9, "nmIds": [nm], "bidKopecks": 5000,
                    "settings": {"name": "synthetic-"+account}}
        stats = {"advertId": cid, "sum": 2200, "orders": 8, "sum_price": 8000, "clicks": 420, "views": 9000}
        fake_responses = {
            "wb_advert_list": {"adverts": [campaign], "count": 1},
            "wb_advert_stats": [stats],
            "wb_advert_budget": {"total": 5000},
            "wb_advert_bids_recommendations": {"synthetic_recommendations": [{"nmId": nm, "bidKopecks": 7500}]},
            "wb_advert_clusters": {"synthetic_clusters": [{"nmId": nm, "normQuery": "synthetic query"}]},
            "wb_advert_clusters_stats": {"synthetic_stats": [{"nmId": nm, "clicks": 23, "views": 1000}]},
            "wb_advert_cluster_bids_get": {"synthetic_bids": [{"nmId": nm, "bidKopecks": 5000}]},
        }
        async def source(tool, args):
            assert tool in fake_responses, "non-read-only or unexpected call"
            calls.append((tool, copy.deepcopy(args)))
            return copy.deepcopy(fake_responses[tool])
        client._call_uncached = source
        if not use_memo:
            # Same actual candidate code and exact same immutable fixture; only
            # catalog reuse is disabled to replay the prior two-read semantics.
            client._complete_advert_list = lambda response: False

        db = EmptyDB()
        policy = SimpleNamespace(thresholds={"advertising": {}}, raw={}, schedules={})
        ctx = SimpleNamespace(wb=client, db=db, policy=policy, llm=SimpleNamespace(enabled=False))
        center = object.__new__(ControlCenter)
        center.wb=client; center.db=db; center.policy=policy
        center.agents = {"advertising_monitor": AdvertisingMonitorAgent(ctx),
                         "advertising_optimizer": AdvertisingOptimizerAgent(ctx)}
        result = {}
        async def run_agent(name):
            result[name] = asdict(await center.agents[name].run())
            return {"agent": name, "status": "ok"}
        center.run_agent = run_agent
        center.refresh_decisions = lambda: []
        await center._run_due_once_locked({"advertising_optimizer": 10})
        assert client.advert_list_observation() is None
        assert all(not x["actions"] for x in result.values()), "read-only agents must not propose writes"
        assert result["advertising_monitor"]["events"], "exercise real monitor decision evidence"
        snapshots = {name: dict(value["snapshots"]) for name, value in result.items()}
        deep = snapshots["advertising_optimizer"]["deep_scan"]
        assert deep["sweep_complete"] is True and deep["sweep_pairs_seen"] == 1
        assert deep["campaigns"][0]["recommendations"][str(nm)] == fake_responses["wb_advert_bids_recommendations"]
        assert deep["campaigns"][0]["campaign_id"] == cid
        economics = {"sku": str(nm), "nm_id": str(nm), "shop_code": account,
            "seller_article": "SYNTH-"+account, "name": "Synthetic product",
            "cost_rub": 400, "price_rub": 1000, "price_client_rub": 1000, "profit_rub": 200,
            "unit_economics_source": "synthetic exact shop + nmID crosswalk",
            "unit_economics_mapping_validation_ok": True, "unit_economics_decision_ready": True,
            "unit_economics_read_at": fixed.isoformat()}
        portfolio = {"current_data": False, "data_origin": "live_google_sheets",
                     "own_27": {"advertising_economics_by_nm_id": {str(nm): economics}}}
        cards = [asdict(card) for card in DecisionEngine(load_policy()).build(portfolio, snapshots)]
        assert any(c["decision_key"] == f"advert:{cid}:{nm}:numeric_control" for c in cards), "exercise actual numerical control"
        observed = {
            "monitor": snapshots["advertising_monitor"]["active_campaigns_source"],
            "optimizer": {k: deep[k] for k in ("catalog_observed_at","catalog_reused","catalog_source_calls","catalog_cache_hits")},
        }
        # Compare *all* business snapshots/events/actions, including exact
        # cursor, catalog, statistics and both raw and calculated recommendations.
        # Only the explicit memo observation counters/flag differ by design.
        semantic = copy.deepcopy(result)
        for name, value in semantic.items():
            for idx, (key, payload) in enumerate(value["snapshots"]):
                if key == "active_campaigns_source" or key == "deep_scan":
                    for field in ("catalog_reused", "catalog_source_calls", "catalog_cache_hits"):
                        payload.pop(field, None)
        return calls, semantic, cards, observed

    # Concurrent same-cycle cabinet scopes have different facts and identities.
    cases = [("ap", 701, 501), ("aa", 702, 502)]
    for (account, cid, nm), pair in zip(cases, await asyncio.gather(*(
        asyncio.gather(replay(a,c,n,False), replay(a,c,n,True)) for a,c,n in cases
    ))):
        baseline, optimized = pair
        bc, bs, bd, bo = baseline
        oc, os, od, oo = optimized
        assert [args for tool,args in bc if tool=="wb_advert_list"] == [{"statuses":[9]}]*2
        assert [args for tool,args in oc if tool=="wb_advert_list"] == [{"statuses":[9]}]
        other = lambda calls: sorted(json.dumps([tool,args],sort_keys=True) for tool,args in calls if tool!="wb_advert_list")
        assert other(bc) == other(oc), "all non-catalog source calls must be exactly unchanged"
        stats = [args for tool,args in oc if tool=="wb_advert_stats"]
        assert len(stats) == 2
        assert {(date.fromisoformat(x["date_to"])-date.fromisoformat(x["date_from"])).days for x in stats} == {6,13}
        assert all(x["advert_ids"] == [cid] for x in stats)
        assert bs == os, "business snapshot/event/action parity, excluding only explicit cache counters"
        assert bd == od, "numerical decisions and recommendations parity"
        assert bo["optimizer"]["catalog_reused"] is False
        assert oo["optimizer"]["catalog_reused"] is True
        assert bo["optimizer"]["catalog_source_calls"] == 2 and oo["optimizer"]["catalog_source_calls"] == 1
        assert bo["optimizer"]["catalog_cache_hits"] == 0 and oo["optimizer"]["catalog_cache_hits"] == 1
        assert bo["optimizer"]["catalog_observed_at"] == oo["optimizer"]["catalog_observed_at"]
