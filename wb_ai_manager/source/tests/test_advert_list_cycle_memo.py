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
