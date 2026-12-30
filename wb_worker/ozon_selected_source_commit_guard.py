"""Explicit selected source-only canary fence. No network or secrets."""
import datetime as dt,os,sys
CASES={"DOM":("52762314385",3,"2026-12-30T13:43:39.8368247Z"),"HOZYAYUSHKA":("52762322594",0,"2026-12-30T13:43:53.8240488Z")}
def scope(env,store):
    if store not in CASES or env.get("GITHUB_EVENT_NAME")!="workflow_dispatch" or env.get("GITHUB_REF")!="refs/heads/mainggg":
        raise ValueError("SELECTED_SOURCE_SCOPE")
    run,tabs,expected_observation=CASES[store]
    if env.get("OZON_FINANCE_SELECTED_SOURCE_COMMIT")!="yes" or env.get("OZON_SELECTED_COMMIT_STORE")!=store or env.get("OZON_SELECTED_COMMIT_PROBE_RUN")!=run:
        raise ValueError("SELECTED_PROBE_REQUIRED")
    if env.get("OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT")!="yes" or env.get("OZON_SKU_ACCRUAL_TWO_DAY_READONLY")!="yes" or env.get("OZON_FINANCE_LATEST_READONLY_PROBE")=="yes" or env.get("OZON_LISTING_STOCK_NATIVE_COMMIT")!="no":
        raise ValueError("SELECTED_COMMIT_FLAGS")
    if env.get("OZON_SELECTED_SOURCE_OBSERVED_AT")!=expected_observation:raise ValueError("SELECTED_SOURCE_WITNESS")
    observed=dt.datetime.fromisoformat(expected_observation.replace("Z","+00:00"))
    if observed.tzinfo is None:raise ValueError("SOURCE_ZONE")
    return tabs,observed
def cooldown(observed,now):
    if now.tzinfo is None or now-observed<dt.timedelta(minutes=15) or now-observed>dt.timedelta(hours=6):
        raise ValueError("SOURCE_COOLDOWN_OR_STALE")
    if now.astimezone(dt.timezone(dt.timedelta(hours=3))).date()!=dt.date(2026,12,30):
        raise ValueError("CANARY_DATE")
def plan_guard(result,expected_tabs):
    if not isinstance(result,dict) or result.get("ok") is not True or result.get("probe") is not True or result.get("native_writes")!=0 or result.get("latest_by_date") is not True:
        raise ValueError("STABLE_RECEIVER_REQUIRED_NO_WRITE")
    if result.get("idempotent") is True:
        if result.get("readback") is not True or result.get("existing_readback_verified") is not True:
            raise ValueError("EXISTING_RECEIPT_REQUIRED_NO_WRITE")
        return "ALREADY_VERIFIED"
    if result.get("idempotent") is not False or result.get("planned_only") is not True or result.get("new_tabs")!=expected_tabs:
        raise ValueError("SOURCE_TAB_PLAN_REQUIRED_NO_WRITE")
    return "PLANNED"
def main():
    tabs,obs=scope(os.environ,os.environ.get("OZON_STORE",""))
    cooldown(obs,dt.datetime.now(dt.timezone.utc))
    print("OZON_SELECTED_SOURCE_CANARY_SCOPE_OK;expected_new_tabs="+str(tabs))
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("OZON_SELECTED_SOURCE_CANARY_BLOCKED class="+type(e).__name__);sys.exit(1)

def public_day_receipt(store,report):
    """Public GH log allowlist after existing signed native readback only."""
    return {"store":store,"date":report["date"],"source_rows":report["source_rows"]["source_rows"],"sku_rows":len(report["sku_rows"]),"component_reconciled":True,"monetary_values_logged":False,"source_readback":True,"profit_claimed":False,"retained_buyout_claimed":False}
