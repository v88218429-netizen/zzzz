"""One current-date Ozon listing stock source payload. No raw stdout/artefacts; no visible writes."""
import hashlib,hmac,json,os,re,datetime as dt
from collections import Counter
from pathlib import Path
import urllib.request,urllib.error,urllib.parse
import ozon_sku_accrual_source as proof
from ozon_sku_accrual_catalog import own_roster
from ozon_current_stock_probe import stock_observe,summary
from ozon_sku_accrual_private_probe import OwnerBridgeRedirect

def compact(x):return json.dumps(x,ensure_ascii=False,separators=(",",":"))
def payload(store,roster,catalog,rows,diag,observed,secret):
    c="1" if store=="DOM" else "2"
    usable=[[pid,sku,scheme,val.get("present"),val.get("reserved"),val.get("available")] for (pid,sku,scheme),val in sorted(rows.items()) if val is not None]
    proof.require(usable and all(row[1] in roster for row in usable),"STOCK_PAYLOAD_ROSTER")
    stamp=observed.isoformat()
    date=observed.astimezone(dt.timezone(dt.timedelta(hours=3))).date().isoformat()
    stats=[int(catalog["catalog_products"]),len(roster),sum(x[2]=="FBO" for x in usable),sum(x[2]=="FBS" for x in usable),diag["product_stock_empty_array"],sum(diag[k] for k in ("invalid_stock_row","unknown_source_row","stock_row_no_confirmed_values","stock_row_duplicate_identity","product_stock_field_missing")),diag["stock_sku_identity_unconfirmed"]]
    canonical=["OZON_LISTING_STOCK_V1",c,date,stamp,sorted(roster),usable,stats]
    digest=hashlib.sha256(compact(canonical).encode()).hexdigest()
    sig=hmac.new(secret.encode(),(digest+"|"+stamp+"|PROBE").encode(),hashlib.sha256).hexdigest()
    return dict(action="publish_ozon_listing_stock",mode="PROBE",token=secret,source=canonical[0],target_cabinet=c,completed_accounts=[c],complete=True,observed_at=stamp,source_digest=digest,signature=sig,canonical=canonical)

def exact(r,b):
    return isinstance(r,dict) and r.get("ok") is True and r.get("action")==b["action"] and r.get("cabinet")==b["target_cabinet"] and r.get("source_digest")==b["source_digest"] and r.get("source_only") is True and r.get("movement_claimed") is False and r.get("physical_ff_claimed") is False and r.get("stats",{}).get("observed_rows")==len(b["canonical"][5])
def run():
    proof.require(os.environ.get("OZON_LISTING_STOCK_NATIVE_ARMED")=="yes","STOCK_NOT_ARMED")
    store=os.environ.get("OZON_STORE","")
    proof.require(store in proof.STORES,"STOCK_STORE")
    k="OZON_DOM_" if store=="DOM" else "OZON_HOZYAYUSHKA_"
    other="OZON_HOZYAYUSHKA_" if store=="DOM" else "OZON_DOM_"
    client=os.environ.get(k+"CLIENT_ID","");key=os.environ.get(k+"API_KEY","");secret=os.environ.get("GOOGLE_BRIDGE_KEY","")
    proof.require(bool(proof.IDENT.fullmatch(client)) and bool(key) and bool(secret) and not os.environ.get(other+"CLIENT_ID") and not os.environ.get(other+"API_KEY"),"STOCK_IDENTITY")
    rows={};diag=Counter();seen=set()
    def fetch(path,body):
        response=proof.safe_post(client,key,path,body)
        if path=="/v3/product/info/list":stock_observe(response,rows,diag,seen)
        return response
    started=dt.datetime.now(dt.timezone.utc)
    roster,catalog,*_=own_roster(fetch,include_archived=True)
    observed=dt.datetime.now(dt.timezone.utc);local=dt.timezone(dt.timedelta(hours=3))
    proof.require(started.astimezone(local).date()==observed.astimezone(local).date(),"STOCK_MIDNIGHT_RESTART")
    summary(rows,diag,roster)  # assert exact source roster, no raw print
    b=payload(store,roster,catalog,rows,diag,observed,secret)
    cfg=(Path(__file__).resolve().parents[1]/".github/workflows/wb-fbs-status-only-autonomous.yml").read_text()
    urls=re.findall(r"^\s+GOOGLE_BRIDGE_URL:\s*(https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec)\s*$",cfg,re.MULTILINE)
    proof.require(len(urls)==1,"STOCK_BRIDGE_CONFIG")
    def send(x):
        req=urllib.request.Request(urls[0],method="POST",data=compact(x).encode(),headers={"Content-Type":"application/json","Accept":"application/json"})
        try:
            with urllib.request.build_opener(OwnerBridgeRedirect()).open(req,timeout=355) as response:
                final=urllib.parse.urlparse(response.geturl())
                proof.require(final.scheme=="https" and final.hostname in {"script.google.com","script.googleusercontent.com"},"STOCK_BRIDGE_REDIRECT")
                return json.load(response)
        except urllib.error.HTTPError as ex:raise RuntimeError("OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_"+str(ex.code)) from None
        except (urllib.error.URLError,TimeoutError,OSError,ValueError):raise RuntimeError("OWN_FIN_SHAPE_STOCK_BRIDGE_NETWORK") from None
    r=send(b)
    def reject(r):
        code=re.search(r"\b(?:OZST_[A-Z0-9_]+|OZON_SUMMARY_WRITER_[A-Z0-9_]+|UNKNOWN_ACTION|UNAUTHORIZED)\b",str(r.get("error","")) if isinstance(r,dict) else "")
        raise RuntimeError(code.group(0) if code else "OWN_FIN_SHAPE_STOCK_BRIDGE_REJECTED")
    if not exact(r,b):reject(r)
    proof.require(r.get("probe") is True and r.get("native_writes")==0,"STOCK_PROBE_RECEIPT")
    plan=r.get("source_plan_key")
    proof.require(isinstance(plan,str) and re.fullmatch(r"[a-f0-9]{64}",plan) is not None,"STOCK_PLAN")
    print("OZON_LISTING_STOCK_NATIVE_PROBE="+compact(dict(store=store,date=b["canonical"][2],observed_at=b["observed_at"],source_digest=b["source_digest"],stats=r["stats"],native_writes=0,readback=r.get("existing_readback_verified"))),flush=True)
    if os.environ.get("OZON_LISTING_STOCK_NATIVE_COMMIT")!="yes":return
    commit=dict(b,mode="SOURCE_ONLY_COMMIT",expected_plan=plan,signature=hmac.new(secret.encode(),(b["source_digest"]+"|"+b["observed_at"]+"|SOURCE_ONLY_COMMIT|"+plan).encode(),hashlib.sha256).hexdigest())
    committed=None
    try:committed=send(commit)
    except RuntimeError as ex:
        if str(ex) not in {"OWN_FIN_SHAPE_STOCK_BRIDGE_NETWORK","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_408","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_425","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_429","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_500","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_502","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_503","OWN_FIN_SHAPE_STOCK_BRIDGE_HTTP_504"}:raise
    if not(exact(committed,b) and committed.get("probe") is False and committed.get("readback") is True and isinstance(committed.get("native_writes"),int)):
        # A generic error can occur after actual native mutation. HZ 29.12
        # proved exactly that (368 matching rows); do not infer failed write.
        # Only sanitized error classes; never raw provider response.
        reason="AMBIGUOUS_RESPONSE"
        if isinstance(committed,dict):
            m=re.search(r"\b(OZST_[A-Z0-9_]{1,60}|OZON_SUMMARY_WRITER_[A-Z0-9_]{1,60}|UNKNOWN_ACTION|UNAUTHORIZED)\b",str(committed.get("error","")))
            reason=m.group(1) if m else "REJECTED_OR_INVALID"
        if reason in {"UNAUTHORIZED","UNKNOWN_ACTION","OZST_AUTH","OZST_CABINET","OZST_TARGET"}:reject(committed)
        print("OZON_LISTING_STOCK_COMMIT_RECEIPT_CHECK=store="+store+";reason="+reason+";write_replayed=false",flush=True)
        receipt=send(b)  # only read-only verification, never replay a commit
        proof.require(exact(receipt,b) and receipt.get("probe") is True and receipt.get("idempotent") is True and receipt.get("existing_readback_verified") is True and receipt.get("native_writes")==0,"STOCK_COMMIT_RECEIPT")
        committed=receipt
    print("OZON_LISTING_STOCK_NATIVE_VERIFIED="+compact(dict(store=store,date=b["canonical"][2],observed_at=b["observed_at"],source_digest=b["source_digest"],stats=committed["stats"],native_writes=committed["native_writes"],idempotent=committed.get("idempotent"),source_only=True,readback=True,movement_claimed=False,physical_ff_claimed=False)),flush=True)

if __name__=="__main__":
    try:run()
    except Exception as e:
        msg=str(e)
        print(msg if re.fullmatch(r"(?:OWN_FIN_SHAPE|OZST|OZON_SUMMARY_WRITER)_[A-Z0-9_]+",msg) else "OWN_FIN_SHAPE_STOCK_FAILURE",flush=True)
        raise SystemExit(1)
