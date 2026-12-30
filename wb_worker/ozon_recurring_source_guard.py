"""Independent recurring accrual source-only owner fence, only after proven canary."""
import os,sys,datetime as dt
# Exact verified native source-only canary digest per cabinet; DOM added only after actual receipt.
PROVEN={"HOZYAYUSHKA":("52765016793","e622ab257e85135c51e48d6c367175a51a225911dfdfe003da8a06bf7bd629b4")}
def recurring_scope(env,store,now=None):
    if store not in PROVEN or env.get("GITHUB_EVENT_NAME")!="schedule" or env.get("GITHUB_REF")!="refs/heads/mainggg" or env.get("GITHUB_RUN_ATTEMPT")!="1":
        raise ValueError("RECURRING_SCOPE")
    run,digest=PROVEN[store]
    if env.get("OZON_FINANCE_RECURRING_SOURCE_ONLY")!="yes" or env.get("OZON_SELECTED_COMMIT_STORE")!=store or env.get("OZON_RECURRING_CANARY_RUN")!=run or env.get("OZON_RECURRING_CANARY_DIGEST")!=digest:
        raise ValueError("RECURRING_CANARY_PROOF")
    if env.get("OZON_RECURRING_CRON")!="0 */3 * * *" or env.get("OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT")!="yes" or env.get("OZON_SKU_ACCRUAL_TWO_DAY_READONLY")!="yes" or env.get("OZON_LISTING_STOCK_NATIVE_COMMIT")!="no" or env.get("OZON_FINANCE_LATEST_READONLY_PROBE")=="yes":
        raise ValueError("RECURRING_FLAGS")
    local=(now or dt.datetime.now(dt.timezone.utc)).astimezone(dt.timezone(dt.timedelta(hours=3)))
    if (local.hour%3)*60+local.minute>120:raise ValueError('RECURRING_SLOT_DELAY')
    return 0 # Existing exact source tabs only, never create/recreate in schedule.
if __name__=="__main__":
    try: recurring_scope(os.environ,os.environ.get("OZON_STORE",""))
    except Exception as e:
        print("OZON_RECURRING_SOURCE_BLOCKED class="+type(e).__name__);sys.exit(1)
    print("OZON_RECURRING_SOURCE_SCOPE_OK;expected_new_tabs=0")
