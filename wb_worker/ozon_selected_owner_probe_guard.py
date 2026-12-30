"""No-network scope and cooldown gate for selected owner source PROBE."""
import datetime as dt,os,sys
def require_scope(store,kind,observed,now,env):
    if store not in {"DOM","HOZYAYUSHKA"} or kind not in {"finance","listing_stock"}:
        raise ValueError("SELECTED_SCOPE")
    if env.get("GITHUB_REF")!="refs/heads/mainggg" or env.get("GITHUB_EVENT_NAME")!="workflow_dispatch":
        raise ValueError("SELECTED_REF")
    if env.get("OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT")!="no" or env.get("OZON_LISTING_STOCK_NATIVE_COMMIT")!="no":
        raise ValueError("COMMIT_DISABLED")
    t=dt.datetime.fromisoformat(observed.replace("Z","+00:00"))
    if t.tzinfo is None or now.tzinfo is None:raise ValueError("OBSERVATION_TIMEZONE")
    age=now-t
    if age<dt.timedelta(minutes=15) or age>dt.timedelta(hours=24):raise ValueError("SOURCE_COOLDOWN_OR_STALE_WITNESS")
    return True
if __name__=="__main__":
    try:require_scope(sys.argv[1],sys.argv[2],sys.argv[3],dt.datetime.now(dt.timezone.utc),os.environ)
    except Exception as e:
        print("OZON_SELECTED_PROBE_BLOCKED class="+type(e).__name__);sys.exit(1)
    print("OZON_SELECTED_PROBE_SCOPE_AND_COOLDOWN_OK")
