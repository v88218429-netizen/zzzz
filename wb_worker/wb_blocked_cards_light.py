"""Read-only WB blocked-listings snapshots, no private business data or credentials in logs.
Uses existing store secrets and owner-authenticated receiver, no extra paid runner.
"""
from __future__ import annotations
import argparse, base64, hashlib, hmac, json, os, re, sys, urllib.request, uuid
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
    d=json.loads(base64.urlsafe_b64decode(p[1]+"="*(-len(p[1])%4)))
    sid=str(uuid.UUID(str(d["sid"]))).lower()
    need(uuid.UUID(sid).version==4 and int(d["exp"])>datetime.now(timezone.utc).timestamp()+60,"TOKEN_ID_OR_EXPIRY")
    acc=int(d.get("acc",0))
    return sid, bool(int(d["s"])&(1<<2)) and d.get("t") is not True and acc in (1,3,4),acc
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
    need(isinstance(result,dict) and result.get("ok") is True and result.get("action")=="wb_blocked_publish_v1" and result.get("alias")==alias and result.get("checkedAt")==receipt["checkedAt"] and result.get("complete") is receipt["complete"] and result.get("readback") is True,"RECEIVER_NOT_VERIFIED")
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--skip-base",action="store_true",help="Respect hourly Base quota on the half-hour run")
    parser.add_argument("--stores",nargs="+",choices=list(SHOP),default=list(SHOP))
    args=parser.parse_args()
    secret=os.environ.get("WEBHOOK_SECRET",""); deployment=os.environ.get("WEBAPP_DEPLOYMENT_ID","")
    aliases=list(dict.fromkeys(args.stores)); failed=False
    def run(alias):
        sid,r=source(alias,os.environ.get(SHOP[alias],""),args.skip_base)
        if r is None:return "DEFERRED",False
        if args.apply:publish(alias,sid,r,secret,deployment)
        return ("VERIFIED" if r["complete"] else "UNKNOWN"),args.apply
    with ThreadPoolExecutor(max_workers=len(aliases)) as ex:
        futs={a:ex.submit(run,a) for a in aliases}
        for alias,f in futs.items():
            try:
                status,applied=f.result()
                print("WB_BLOCKED_"+alias.upper()+"_"+status+("_RECEIPT" if applied else "_PROBE"),flush=True)
                failed|=status not in ("VERIFIED","DEFERRED")
            except Exception:
                print("WB_BLOCKED_"+alias.upper()+"_NOT_VERIFIED",flush=True);failed=True
    return int(failed)
if __name__=="__main__":
    try:sys.exit(main())
    except Exception:print("WB_BLOCKED_SETUP_FAILED",flush=True);sys.exit(1)
