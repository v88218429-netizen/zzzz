"""Diagnostic-only status classifier. No state publication or production writes.

Default mode reads an existing private status.json only. Explicit collect mode
runs the existing collector once using an isolated temporary DATA_DIR already
restored by the trusted runner, with no cluster, campaign-state, or publisher calls.
"""
from __future__ import annotations
import argparse, asyncio, contextlib, importlib, io, json, os, pathlib, re, sys, time
ALIASES=("aa","yv","ap")
STAGES=("promotion","funnel","campaign_scope")
def classify(value):
    if not isinstance(value,str):return "UNKNOWN"
    prefix=value.split(":",1)[0].strip()
    if prefix=="HTTPStatusError":
        match=re.search(r"(?:Client|Server) error '[ ]*([45][0-9]{2})\b",value)
        if not match:return "HTTP_ERROR"
        code=int(match.group(1))
        if code in (401,403):return "AUTH"
        if code==429:return "RATE_LIMIT"
        if code>=500:return "TRANSIENT_SERVER"
        return "CLIENT_ERROR"
    if prefix in {"TimeoutException","ReadTimeout","ConnectTimeout","WriteTimeout","PoolTimeout"}:return "TIMEOUT"
    if prefix in {"ConnectError","ReadError","WriteError","RemoteProtocolError","NetworkError"}:return "NETWORK"
    if prefix in {"ValueError","TypeError","KeyError","JSONDecodeError"}:return "SOURCE_SCHEMA"
    if value=="token not configured":return "TOKEN_UNCONFIGURED"
    return "UNKNOWN"
def summarize(status):
    if not isinstance(status,dict):raise ValueError("invalid status")
    shops=status.get("shops")
    if not isinstance(shops,dict):shops={}
    out={}
    for alias in ALIASES:
        source=shops.get(alias)
        if not isinstance(source,dict):
            out[alias]={"ok":False,"failures":{"collector":"MISSING_STATUS"}};continue
        failures={};errors=source.get("errors")
        if isinstance(errors,dict):
            for stage in STAGES:
                if stage in errors:
                    failures[stage]="SCOPE_CONFIG" if stage=="campaign_scope" else classify(errors[stage])
        if source.get("ok") is not True and not failures:failures["collector"]=classify(source.get("error"))
        out[alias]={"ok":source.get("ok") is True,"failures":failures}
    return {"ok":status.get("ok") is True,"complete":status.get("complete") is True,"source_health":out}
def checked_dir(path,runner_temp):
    root=pathlib.Path(runner_temp).resolve();p=pathlib.Path(path).resolve()
    if p==root or root not in p.parents or not p.name.startswith("wb-traffic-diagnostic-"):raise ValueError("unsafe diagnostic path")
    if not (p/"traffic").is_dir():raise ValueError("missing isolated archive")
    if (p/"traffic").is_symlink():raise ValueError("symlink not allowed")
    return p
def run(mode,path,runner_temp,loader=importlib.import_module):
    p=checked_dir(path,runner_temp)
    if mode=="status":
        return summarize(json.loads((p/"traffic"/"status.json").read_text()))
    if mode!="collect":raise ValueError("mode")
    if os.environ.get("WB_PRIVATE_DIAGNOSTIC_ALLOW_COLLECT")!="one-read-only-run":raise ValueError("collect disabled")
    os.environ["DATA_DIR"]=str(p)
    # No other collector entry points imported or called. Suppress every raw log.
    with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
        module=loader("traffic_sync")
        if module.DATA_DIR.resolve()!=(p/"traffic").resolve():raise ValueError("collector escaped temporary scope")
        status=asyncio.run(module.sync_once())
    return summarize(status)
def dry_probe(path,runner_temp,loader=importlib.import_module):
    p=checked_dir(path,runner_temp)
    root=p/"traffic"
    def read(name):
        leaf=(root/name).resolve()
        if root.resolve() not in leaf.parents or not leaf.is_file() or leaf.stat().st_size>90_000_000:
            raise ValueError("invalid private source")
        return json.loads(leaf.read_text(encoding="utf-8-sig"))
    status=read("status.json")
    if status.get("ok") is not True:
        raise ValueError("source unsuccessful")
    # Use exact already-reviewed V2 freshness, scope and raw count checks.
    sender=loader("wb_daily_private_sender")
    proof=sender.prepare(read)
    if set(proof)!=set(ALIASES):raise ValueError("scope")
    for alias in ALIASES:
        body=dict(proof[alias],sent_at=int(time.time()*1000))
        if body.get("alias")!=alias or body.get("operation")!="v2-probe":
            raise ValueError("scope")
        result=sender.transmit(os.environ["WB_RX_ENDPOINT"],os.environ["WB_RX_SECRET"],body)
        if result not in ("V2_PROBE_VERIFIED","V2_REPLAY_VERIFIED"):
            raise ValueError("dry not verified")
    print("WB_DAILY_V2_FRESH_ALL3_DRY_VERIFIED")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--mode",choices=("status","collect","probe"),default="status")
    parser.add_argument("--data-dir",required=True)
    args=parser.parse_args()
    try:
        if args.mode=="probe":
            dry_probe(args.data_dir,os.environ["RUNNER_TEMP"]);return 0
        safe=run(args.mode,args.data_dir,os.environ["RUNNER_TEMP"])
        print("WB_PRIVATE_DIAGNOSTIC "+json.dumps(safe,separators=(",",":"),sort_keys=True))
        return 0 if safe["ok"] else 2
    except Exception:
        print("WB_PRIVATE_DIAGNOSTIC_BLOCKED");return 1
if __name__=="__main__":sys.exit(main())
