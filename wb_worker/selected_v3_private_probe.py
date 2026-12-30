"""Selected WB campaign V3 private PROBE; never native write or automatic fallback."""
from __future__ import annotations
import argparse,asyncio,json,os,sys,time
from datetime import datetime,timezone
import httpx
import campaign_v3_probe as probe
import campaign_v3_private_probe as private

CAPS={(probe.PRICES,"/api/v2/list/goods/filter"):6,
      (probe.PROMO,"/api/advert/v2/adverts"):1,
      (probe.PROMO,"/api/advert/v3/adverts"):12,
      (probe.PROMO,"/adv/v1/promotion/count"):1}
def source_age(stamp,now=None):
    try:
        dt=datetime.fromisoformat(stamp.replace("Z","+00:00"))
        if dt.tzinfo is None or dt.utcoffset().total_seconds()!=0:raise ValueError
        age=((now or datetime.now(timezone.utc))-dt).total_seconds()
    except (ValueError,TypeError,AttributeError):raise ValueError("SOURCE_TIMESTAMP")
    if age<900:raise ValueError("SOURCE_COOLDOWN")
    return age
class StrictRead:
    def __init__(self):self.counts={};self.last={}
    async def __call__(self,client,token,host,path,params):
        key=host,path
        probe.need(key in CAPS,"SCOPE_ENDPOINT")
        n=self.counts.get(key,0)+1
        probe.need(n<=CAPS[key],"REQUEST_CAP")
        interval=.3
        wait=interval-(time.monotonic()-self.last.get(key,0))
        if wait>0:await asyncio.sleep(wait)
        self.counts[key]=n;self.last[key]=time.monotonic()
        try:r=await client.get(host+path,headers={"Authorization":token},params=params)
        except httpx.TransportError:raise ValueError("NETWORK")
        if not r.is_success:raise ValueError("HTTP_"+str(r.status_code))
        try:return r.json()
        except ValueError:raise ValueError("JSON")
async def selected(alias,stamp,*,env=None,now=None,client_factory=httpx.AsyncClient,prepare=private.prepare,call=private.call):
    if alias not in probe.SHOPS:raise ValueError("STORE")
    source_age(stamp,now)
    environment=os.environ if env is None else env
    token=environment.get(probe.SHOPS[alias],"").strip()
    probe.need(bool(token),"TOKEN_MISSING")
    reader=StrictRead();prior=probe.read
    try:
        probe.read=reader
        async with client_factory(timeout=45,follow_redirects=False) as client:
            payload,price,ids=await prepare(client,alias,token)
        probe.need(payload.get("alias")==alias and payload.get("mode")=="PROBE" and payload.get("action")=="wb_campaign_settings_v3_candidate_probe","SELECTED_PAYLOAD_SCOPE")
        result=await asyncio.to_thread(call,payload)
        probe.need(type(result.get("retention_preflight_ready")) is bool,"BRIDGE_FLAGS")
        # Selected mode does not imply the old all-account disjoint campaign-ID proof
        # or a production migration/commit. Native receiver independently checks own catalog.
        return {"alias":alias,"receiver_probe":True,"native_write":False,"migration_ready":False,
                "cross_account_campaign_ids_tested":False,"counts":result,
                "requests":{path:n for (_,path),n in reader.counts.items()}}
    finally:probe.read=prior
def main(argv=None):
    parser=argparse.ArgumentParser()
    parser.add_argument("--store",required=True,choices=tuple(probe.SHOPS))
    parser.add_argument("--source-observed-at-utc",required=True)
    arg=parser.parse_args(argv)
    try:
        result=asyncio.run(selected(arg.store,arg.source_observed_at_utc))
        print("WB_V3_SELECTED_PRIVATE_PROBE="+json.dumps(result,sort_keys=True,separators=(",",":")),flush=True);return 0 if result["counts"]["retention_preflight_ready"] else 1
    except Exception as e:
        code=str(e) if isinstance(e,ValueError) and str(e) in {"SOURCE_TIMESTAMP","SOURCE_COOLDOWN","STORE","SCOPE_ENDPOINT","REQUEST_CAP","SELECTED_PAYLOAD_SCOPE","RETENTION_NOT_READY"} else private.safe_error(e)
        print("WB_V3_SELECTED_PRIVATE_BLOCKED="+code,flush=True);return 1
if __name__=="__main__":sys.exit(main())
