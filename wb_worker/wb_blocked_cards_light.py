"""Read-only WB blocked-listings snapshots, no private business data or credentials in logs.
Uses existing store secrets and owner-authenticated receiver, no extra paid runner.
"""
from __future__ import annotations
import argparse, base64, hashlib, hmac, json, os, re, sys, time, urllib.request, urllib.error, uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import httpx
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"sellmonitor_github_worker"))
from wb_closed_traffic_private_sender import GoogleResponseRedirect

SHOP={"ap":"WB_API_TOKEN_AP","aa":"WB_API_TOKEN_AA","yv":"WB_API_TOKEN_YV"}
URL="https://seller-analytics-api.wildberries.ru/api/v1/analytics/banned-products/blocked"
LIMIT=2_000_000

def need(ok,reason):
    if not ok: raise ValueError(reason)
def utcstamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
def account(token):
    need(bool(token),"TOKEN_MISSING")
    p=token.split(".")
    need(len(p)==3,"TOKEN_SCHEMA")
    try:
        d=json.loads(base64.urlsafe_b64decode(p[1]+"="*(-len(p[1])%4)))
    except (ValueError,TypeError):raise ValueError("TOKEN_PAYLOAD") from None
    try: sid=str(uuid.UUID(str(d["sid"]))).lower()
    except (ValueError,TypeError,KeyError):raise ValueError("TOKEN_SID") from None
    need(uuid.UUID(sid).version==4,"TOKEN_SID_VERSION")
    try: exp,acc,scope=int(d["exp"]),int(d.get("acc",0)),int(d["s"])
    except (ValueError,TypeError,KeyError):raise ValueError("TOKEN_META") from None
    need(exp>datetime.now(timezone.utc).timestamp()+60,"TOKEN_EXPIRY")
    return sid, bool(scope&(1<<2)) and d.get("t") is not True and acc in (1,3,4),acc
def canonical(x):
    return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False)
def proof(secret,alias,sid,receipt):
    digest=hashlib.sha256(canonical(receipt).encode("utf-8")).hexdigest()
    msg="WB_BLOCKED_V1|"+alias+"|"+sid+"|"+digest
    return hmac.new(secret.encode("utf-8"),msg.encode("utf-8"),hashlib.sha256).hexdigest()
def fail(alias,http,reason):
    return {"cabinet":alias.upper(),"checkedAt":utcstamp(),"http":http,"complete":False,"source":"WB_BANNED_PRODUCTS_BLOCKED","report":None,"reason":reason}
def normalize(raw):
    need(isinstance(raw,dict) and set(raw)=={"report"} and isinstance(raw["report"],list),"WB_SCHEMA_OR_PAGINATION")
    need(len(raw["report"])<=10000,"WB_REPORT_BOUNDS")
    results={}
    for x in raw["report"]:
        need(isinstance(x,dict),"WB_ROW_SCHEMA")
        n=x.get("nmId")
        need(type(n) is int and 0<n<2**53,"WB_ROW_SCHEMA")
        text={}
        for k in ("title","vendorCode","brand","reason"):
            v=x.get(k)
            need(isinstance(v,str) and len(v)<=4000 and (k!="reason" or bool(v.strip())),"WB_ROW_SCHEMA")
            text[k]=v
        entry={"nmId":n,**text}
        key=n,text["reason"]
        need(key not in results or results[key]==entry,"WB_ROW_DUP_CONFLICT")
        results[key]=entry
    return [results[k] for k in sorted(results)]
def source(alias,token,skip_base=False):
    sid,scope,acc=account(token)
    if acc==1 and skip_base:return sid,None
    if not scope: return sid, fail(alias,None,"WB_SCOPE_UNKNOWN")
    try:
        with httpx.Client(timeout=httpx.Timeout(18.0,connect=8.0),follow_redirects=False) as client:
            with client.stream("GET",URL,params={"sort":"nmId","order":"asc"},headers={"Authorization":token,"Accept":"application/json"}) as r:
                if r.status_code!=200: return sid,fail(alias,r.status_code,"WB_HTTP_"+str(r.status_code))
                pieces=[]; size=0
                for chunk in r.iter_bytes():
                    size+=len(chunk)
                    if size>LIMIT:return sid,fail(alias,200,"WB_REPORT_BOUNDS")
                    pieces.append(chunk)
                try: report=normalize(json.loads(b"".join(pieces)))
                except ValueError as exc:
                    code=str(exc)
                    return sid,fail(alias,200,code if re.fullmatch(r"WB_[A-Z_]{1,60}",code) else "WB_JSON")
        return sid,{"cabinet":alias.upper(),"checkedAt":utcstamp(),"http":200,"complete":True,"source":"WB_BANNED_PRODUCTS_BLOCKED","report":report}
    except httpx.TransportError:
        return sid,fail(alias,None,"WB_NETWORK")
def publish(alias,sid,receipt,secret,deployment):
    need(bool(secret) and re.fullmatch(r"[A-Za-z0-9_-]+",deployment),"RECEIVER_CONFIG")
    payload={"token":secret,"action":"wb_blocked_publish_v1","alias":alias,"receipt":receipt,"accountProof":proof(secret,alias,sid,receipt)}
    request=urllib.request.Request("https://script.google.com/macros/s/"+deployment+"/exec",data=canonical(payload).encode("utf-8"),
        headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(request,timeout=60) as res:
        body=res.read(32769); need(len(body)<=32768,"RECEIVER_RESPONSE_BOUNDS")
        result=json.loads(body)
    receiver_codes={"WB_BLOCK_SCOPE","WB_BLOCK_STAMP","WB_BLOCK_STALE","WB_BLOCK_HTTP","WB_BLOCK_COMPLETE_SCHEMA","WB_BLOCK_ROW_SCHEMA","WB_BLOCK_UNKNOWN_SCHEMA","WB_BLOCK_OWNER_SCOPE","WB_BLOCK_ACCOUNT_PROOF","WB_BLOCK_BUSY","WB_BLOCK_READBACK","WB_BLOCK_RECEIPT_SCOPE","WB_BLOCK_TARGET","WB_BLOCK_SCHEMA","WB_BLOCK_CABINET","WB_BLOCK_HISTORY_CORRUPT","WB_BLOCK_BASELINE_DUP","WB_BLOCK_HISTORY_SCHEMA","WB_BLOCK_TRANSITION_CORRUPT","WB_BLOCK_HISTORY_ABSENT","WB_BLOCK_DUP_CONFLICT","WB_BLOCK_EVENT_REPLAY","WB_BLOCK_LEDGER_CORRUPT","WB_BLOCK_STATE_DIVERGENCE","WB_BLOCK_BOUNDS","WB_WATCHDOG_TOKEN_SCOPE","WB_WATCHDOG_TOKEN_MISSING"}
    if isinstance(result,dict) and result.get("ok") is not True:
        candidates=re.findall(r"\bWB_(?:BLOCK|WATCHDOG)_[A-Z_]{1,60}\b",str(result.get("error","")))
        raise ValueError(next((x for x in candidates if x in receiver_codes),"RECEIVER_REJECTED"))
    need(isinstance(result,dict) and result.get("ok") is True and result.get("action")=="wb_blocked_publish_v1" and result.get("alias")==alias and result.get("checkedAt")==receipt["checkedAt"] and result.get("complete") is receipt["complete"] and result.get("readback") is True,"RECEIVER_NOT_VERIFIED")
def publish_busy_retry(alias,sid,receipt,secret,deployment,delays=(2,5)):
    """Retry only the authenticated receiver's explicit pre-write BUSY reply.
    Never retry a timeout or unknown receipt, and never fetch WB again.
    """
    for attempt in range(len(delays)+1):
        try:
            return publish(alias,sid,receipt,secret,deployment)
        except ValueError as exc:
            if str(exc)!="WB_BLOCK_BUSY" or attempt==len(delays):
                raise
            time.sleep(delays[attempt])

def source_diagnostic(alias,receipt):
    """No card metadata, credentials, IDs, URL or payload in public CI logs."""
    if receipt is None:
        return "WB_BLOCKED_"+alias.upper()+"_SOURCE_DEFERRED_BASE"
    h=receipt.get("http")
    status=str(h) if type(h) is int and 100<=h<=599 else "NONE"
    complete=receipt.get("complete") is True
    if complete:
        return "WB_BLOCKED_"+alias.upper()+"_SOURCE_HTTP_"+status+"_COMPLETE_ROWS_"+str(len(receipt["report"]))
    reason=str(receipt.get("reason",""))
    if not re.fullmatch(r"WB_[A-Z0-9_]{1,60}",reason): reason="WB_SOURCE_UNKNOWN"
    return "WB_BLOCKED_"+alias.upper()+"_SOURCE_HTTP_"+status+"_UNKNOWN_"+reason

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--skip-base",action="store_true",help="Respect hourly Base quota on the half-hour run")
    parser.add_argument("--stores",nargs="+",choices=list(SHOP),default=list(SHOP))
    args=parser.parse_args()
    secret=os.environ.get("WEBHOOK_SECRET",""); deployment=os.environ.get("WEBAPP_DEPLOYMENT_ID","")
    aliases=list(dict.fromkeys(args.stores)); failed=False
    def run_source(alias):
        return source(alias,os.environ.get(SHOP[alias],""),args.skip_base)
    with ThreadPoolExecutor(max_workers=len(aliases)) as ex:
        futs={a:ex.submit(run_source,a) for a in aliases}
        # Fetch distinct accounts in parallel; serialize the shared GAS receiver.
        for alias,f in futs.items():
            try:
                sid,r=f.result()
                print(source_diagnostic(alias,r),flush=True)
                if r is None:
                    status,applied="DEFERRED",False
                else:
                    if args.apply: publish_busy_retry(alias,sid,r,secret,deployment)
                    status,applied=("VERIFIED" if r["complete"] else "UNKNOWN"),args.apply
                print("WB_BLOCKED_"+alias.upper()+"_"+status+("_RECEIPT" if applied else "_PROBE"),flush=True)
                failed|=status not in ("VERIFIED","DEFERRED")
            except Exception as exc:
                code="INTERNAL_OR_NETWORK"
                if isinstance(exc,urllib.error.HTTPError):code="RECEIVER_HTTP_"+str(exc.code)
                elif isinstance(exc,ValueError) and re.fullmatch(r"(?:TOKEN|RECEIVER|WB_BLOCK|WB_WATCHDOG)_[A-Z_]{1,60}",str(exc)):code=str(exc)
                print("WB_BLOCKED_"+alias.upper()+"_NOT_VERIFIED_"+code,flush=True);failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(main())
    except Exception:print("WB_BLOCKED_SETUP_FAILED",flush=True);sys.exit(1)
