"""PROBE-only sender, gated by exact post-deploy marker and arm flag.
No native writes, no data artifacts.
"""
import os,json,re,hashlib,hmac,datetime as dt
from pathlib import Path
import urllib.request,urllib.error,urllib.parse
import ozon_sku_accrual_source as proof
from ozon_sku_accrual_catalog import own_roster,accrual_day
from ozon_sku_accrual_aggregate import aggregate
from ozon_sku_accrual_payload import make_payload
class OwnerBridgeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        target=urllib.parse.urlparse(newurl)
        proof.require(target.scheme=="https" and target.hostname in {"script.google.com","script.googleusercontent.com"} and target.port in (None,443),"BRIDGE_REDIRECT")
        return super().redirect_request(req,fp,code,msg,headers,newurl)
def main():
    proof.require(os.environ.get("OZON_SKU_ACCRUAL_PROBE_ARMED")=="yes","NOT_ARMED")
    store=os.environ.get("OZON_STORE","")
    proof.require(store in proof.STORES,"STORE")
    k="OZON_DOM_" if store=="DOM" else "OZON_HOZYAYUSHKA_"
    other="OZON_HOZYAYUSHKA_" if store=="DOM" else "OZON_DOM_"
    client=os.environ.get(k+"CLIENT_ID","");key=os.environ.get(k+"API_KEY","");secret=os.environ.get("GOOGLE_BRIDGE_KEY","")
    proof.require(bool(proof.IDENT.fullmatch(client)) and bool(key) and bool(secret) and not os.environ.get(other+"CLIENT_ID") and not os.environ.get(other+"API_KEY"),"IDENTITY")
    def fetch(path,body):return proof.safe_post(client,key,path,body)
    two_days=os.environ.get('OZON_SKU_ACCRUAL_TWO_DAY_READONLY')=='yes'
    source_commit=os.environ.get('OZON_SKU_ACCRUAL_SOURCE_ONLY_COMMIT')=='yes'
    proof.require(not source_commit or two_days,'COMMIT_SCOPE')
    latest_readonly=os.environ.get('OZON_FINANCE_LATEST_READONLY_PROBE')=='yes'
    if latest_readonly:proof.require(two_days and not source_commit,'LATEST_READONLY_SCOPE')
    if source_commit:
        if os.environ.get("OZON_FINANCE_RECURRING_SOURCE_ONLY")=="yes":
            from ozon_recurring_source_guard import recurring_scope
            expected_tabs=recurring_scope(os.environ,store,dt.datetime.now(dt.timezone.utc))
        else:
            from ozon_selected_source_commit_guard import scope as selected_scope, cooldown as selected_cooldown
            expected_tabs,source_observation=selected_scope(os.environ,store)
            selected_cooldown(source_observation,dt.datetime.now(dt.timezone.utc))
    roster,catalog_counts,*_=own_roster(fetch,include_archived=two_days)
    now=dt.datetime.now(dt.timezone.utc);today=now.astimezone(dt.timezone(dt.timedelta(hours=3))).date()
    first=today-dt.timedelta(days=1) if two_days else max(dt.date(2026,12,1),today-dt.timedelta(days=30));last=today
    proof.require(first<=last and (last-first).days<31,"DATE_RANGE")
    daily=[];seen_accrual_ids=set()
    for i in range((last-first).days+1):
        day=(first+dt.timedelta(days=i)).isoformat()
        rows=accrual_day(fetch,day)
        for row in rows:
            aid=str(row.get("accrual_id") or "") if isinstance(row,dict) else ""
            proof.require(bool(aid) and aid not in seen_accrual_ids,"ACCRUAL_ID_CROSS_DAY");seen_accrual_ids.add(aid)
        daily.append(aggregate(day,rows,roster))
    finished=dt.datetime.now(dt.timezone.utc)
    proof.require(finished.astimezone(dt.timezone(dt.timedelta(hours=3))).date()==today,"SOURCE_MIDNIGHT_RESTART")
    payload=make_payload(store,roster,daily,secret,observed=finished)
    proof.require(payload["mode"]=="PROBE","MODE")
    if two_days:
        for report in daily:
            products=report["sku_rows"]
            fields={k:sum(1 for x in products if x.get(k) is not None) for k in ("sale_amount","commission","delivery")}
            counts={k:sum(int(x.get(k,0)) for x in products) for k in ("posting_rows","sale_amount_rows","commission_rows","delivery_rows","positive_sale_qty_missing","negative_sale_qty_missing","partial_component_rows","delivery_only_rows","commission_only_rows","residual_rows","item_groups","item_leaves")}
            print("OZON_FINANCE_CURRENT_SOURCE_READONLY="+json.dumps({"store":store,"date":report["date"],"preliminary_today":report["date"]==today.isoformat(),"source_rows":report["source_rows"],"unallocated_reasons":report["unallocated_reasons"],"sku_rows":len(products),"sku_fields_present":fields,"component_coverage":counts,"own_roster_verified":True,"source_catalog_skus":len(roster),"source_catalog_archived_products":catalog_counts.get("catalog_archived_products",0),"native_roster_verified":False,"native_writes":0,"profit_claimed":False,"retained_buyout_claimed":False},sort_keys=True),flush=True)
    # Use only the already-established protected bridge configuration, not
    # a caller-provided arbitrary destination or a new published locator.
    source=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",source,re.MULTILINE)
    proof.require(len(urls)==1,"BRIDGE_CONFIG")
    def send_payload(send):
        req=urllib.request.Request(urls[0],method="POST",data=json.dumps(send,ensure_ascii=False,separators=(",",":")).encode(),headers={"Content-Type":"application/json","Accept":"application/json"})
        try:
            with urllib.request.build_opener(OwnerBridgeRedirect()).open(req,timeout=355) as response:
                final=urllib.parse.urlparse(response.geturl())
                proof.require(final.scheme=="https" and final.hostname in {"script.google.com","script.googleusercontent.com"},"BRIDGE_REDIRECT")
                result=json.load(response)
        except urllib.error.HTTPError as ex:raise RuntimeError("OWN_FIN_SHAPE_BRIDGE_HTTP_"+str(ex.code)) from None
        except (urllib.error.URLError,TimeoutError,OSError,ValueError):raise RuntimeError("OWN_FIN_SHAPE_BRIDGE_NETWORK") from None
        return result
    result=send_payload(payload)
    if not isinstance(result,dict) or result.get("ok") is not True:
        err=str(result.get("error","")) if isinstance(result,dict) else ""
        code=re.search(r"\b(?:OZON_SKU_PROBE_[A-Z0-9_]+|UNAUTHORIZED|UNKNOWN_ACTION)\b",err)
        raise RuntimeError(code.group(0) if code else "OWN_FIN_SHAPE_BRIDGE_REJECTED") from None
    a=payload["canonical"]
    proof.require(result.get("action")==payload["action"] and result.get("cabinet")==payload["target_cabinet"] and result.get("source_digest")==payload["source_digest"] and result.get("probe") is True and result.get("native_writes")==0 and result.get("roster_verified") is True and result.get("day_rows")==len(a[5]) and result.get("sku_day_rows")==len(a[6]) and result.get("fee_rows")==len(a[7]),"PROBE_RECEIPT")
    if latest_readonly:
        proof.require(result.get("latest_by_date") is True,"LATEST_RECEIVER_REQUIRED_NO_WRITE")
        proof.require(result.get("planned_only") is True or (result.get("idempotent") is True and result.get("existing_readback_verified") is True),"LATEST_RECEIVER_PLAN_REQUIRED_NO_WRITE")
        print("OZON_LATEST_OWNER_READONLY_PROBE="+json.dumps({"store":store,"cabinet":result["cabinet"],"latest_by_date":True,"native_writes":0,"new_tabs":result.get("new_tabs"),"idempotent":result.get("idempotent"),"days":result["day_rows"],"sku_day_rows":result["sku_day_rows"],"fee_rows":result["fee_rows"]},sort_keys=True),flush=True)
    print("OZON_SKU_ACCRUAL_PRIVATE_PROBE="+json.dumps({"store":store,"scope_verified":True,"days":result["day_rows"],"sku_day_rows":result["sku_day_rows"],"fee_rows":result["fee_rows"],"source_only_sku_day_rows":result.get("source_only_sku_day_rows"),"native_writes":0},sort_keys=True),flush=True)
    if source_commit:
        from ozon_selected_source_commit_guard import plan_guard
        state=plan_guard(result,expected_tabs)
        if state=="ALREADY_VERIFIED":
            print("OZON_FINANCE_SOURCE_ALREADY_VERIFIED=store="+store+";from="+a[2]+";to="+a[3]+";native_writes=0;readback=true",flush=True)
            return
        plan_key=result.get("source_plan_key")
        proof.require(isinstance(plan_key,str) and re.fullmatch(r"[a-f0-9]{64}",plan_key) is not None,"COMMIT_PLAN_KEY")
        commit=dict(payload,mode="SOURCE_ONLY_COMMIT",expected_probe_key=plan_key,signature=hmac.new(secret.encode(),(payload["source_digest"]+"|"+payload["observed_at"]+"|SOURCE_ONLY_COMMIT|"+plan_key).encode(),hashlib.sha256).hexdigest())
        committed=None
        try:
            committed=send_payload(commit)
        except RuntimeError as ex:
            if str(ex) not in {"OWN_FIN_SHAPE_BRIDGE_NETWORK","OWN_FIN_SHAPE_BRIDGE_HTTP_408","OWN_FIN_SHAPE_BRIDGE_HTTP_425","OWN_FIN_SHAPE_BRIDGE_HTTP_429","OWN_FIN_SHAPE_BRIDGE_HTTP_500","OWN_FIN_SHAPE_BRIDGE_HTTP_502","OWN_FIN_SHAPE_BRIDGE_HTTP_503","OWN_FIN_SHAPE_BRIDGE_HTTP_504"}:raise
        def exact(result):
            return isinstance(result,dict) and result.get("ok") is True and result.get("action")==payload["action"] and result.get("cabinet")==payload["target_cabinet"] and result.get("source_digest")==payload["source_digest"] and result.get("roster_verified") is True and result.get("day_rows")==len(a[5]) and result.get("sku_day_rows")==len(a[6]) and result.get("fee_rows")==len(a[7]) and result.get("profit_claimed") is False and result.get("latest_by_date") is True
        if not (exact(committed) and committed.get("probe") is False and committed.get("source_only") is True and committed.get("readback") is True and committed.get("retained_buyout_claimed") is False and (committed.get("native_writes")==sum(len(a[i]) for i in (5,6,7)) or (committed.get("idempotent") is True and committed.get("native_writes")==0))):
            # One exact read-only receipt on ambiguous response; never replay a write.
            # Even an explicit rejection may be reported after a native commit.
            # Log only an allow-listed class, never response body/finance data.
            reason="AMBIGUOUS_RESPONSE"
            if isinstance(committed,dict):
                m=re.search(r"\b(OZON_SKU_PROBE_[A-Z0-9_]{1,60}|OZON_SUMMARY_WRITER_LOCK_BUSY|UNAUTHORIZED|UNKNOWN_ACTION)\b",str(committed.get("error","")))
                reason=m.group(1) if m else "REJECTED_OR_INVALID"
            print("OZON_FINANCE_COMMIT_RECEIPT_CHECK=store="+store+";reason="+reason+";write_replayed=false",flush=True)
            receipt=send_payload(payload)
            if exact(receipt) and receipt.get("probe") is True and receipt.get("planned_only") is True and receipt.get("native_writes")==0 and receipt.get("idempotent") is False:
                raise RuntimeError("OWN_FIN_SHAPE_SNAPSHOT_NOT_CONFIRMED:"+reason)
            proof.require(exact(receipt) and receipt.get("probe") is True and receipt.get("idempotent") is True and receipt.get("existing_readback_verified") is True and receipt.get("native_writes")==0,"COMMIT_RECEIPT_REQUIRED")
            committed=receipt
        for report in daily:
            amounts=report["amounts"]
            print("OZON_FINANCE_SOURCE_DAY_RECONCILED="+json.dumps({"store":store,"date":report["date"],"source_rows":report["source_rows"]["source_rows"],"sku_rows":len(report["sku_rows"]),"store_accrual":amounts.get("store_top","0"),"posting_attributed":amounts.get("POSTING_attributed","0"),"item_attributed":amounts.get("ITEM_attributed","0"),"non_item_unallocated":amounts.get("NON_ITEM_unallocated","0"),"other_unallocated":amounts.get("OTHER_unallocated","0"),"posting_unallocated":amounts.get("POSTING_unallocated","0"),"item_unallocated":amounts.get("ITEM_unallocated","0"),"source_readback":True,"profit_claimed":False,"retained_buyout_claimed":False},sort_keys=True),flush=True)
        print("OZON_FINANCE_SOURCE_COMMIT_VERIFIED="+json.dumps({"store":store,"source_digest":payload["source_digest"],"from":a[2],"to":a[3],"day_rows":len(a[5]),"sku_day_rows":len(a[6]),"fee_rows":len(a[7]),"source_only_sku_day_rows":committed.get("source_only_sku_day_rows"),"native_writes":committed.get("native_writes"),"idempotent":committed.get("idempotent"),"source_only":True,"readback":True,"profit_claimed":False,"retained_buyout_claimed":False},sort_keys=True),flush=True)

if __name__=="__main__":
    try:main()
    except Exception as ex:
        c=str(ex);print(c if re.fullmatch(r"(?:OWN_FIN_SHAPE|OZON_SKU_PROBE|OZON_SKU_ACCRUAL)_[A-Z0-9_]+",c) else "OWN_FIN_SHAPE_FAILURE",flush=True);raise SystemExit(1)
