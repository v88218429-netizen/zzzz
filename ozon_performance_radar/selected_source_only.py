"""Selected own one-day Ozon ads source; existing encryption, no native write."""
import datetime as dt, hashlib, json, os, re
from pathlib import Path
import worker

def require(ok,code):
    if not ok: raise ValueError(code)

def selected_scope(env,now):
    store=env.get('OZON_STORE');day=env.get('OZON_SOURCE_DAY')
    today=now.astimezone(dt.timezone(dt.timedelta(hours=3))).date()
    require(env.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and env.get('GITHUB_REF')=='refs/heads/mainggg' and env.get('GITHUB_RUN_ATTEMPT')=='1' and env.get('OZON_SELECTED_SOURCE_ONLY')=='yes','SCOPE')
    require(store in {'DOM','HOZYAIKA'} and day in {today.isoformat(),(today-dt.timedelta(days=1)).isoformat()},'STORE_DAY')
    require(env.get('OZON_PROVIDER_LEASE_READY')=='yes','LEASE')
    return store,dt.date.fromisoformat(day)

def exact_client(store,config):
    matches=re.findall(r'^\s+- store: (DOM|HOZYAIKA)\s*\n\s+client_id: "([^"\n]+)"',config,re.M)
    require(len(matches)==2 and len({s for s,_ in matches})==2,'CLIENT_CONFIG')
    return dict(matches)[store]

def prepare(bundle,store,day,observed):
    require(bundle.get('store')==store and bundle.get('period_start')==day and bundle.get('period_end')==day and bundle.get('sku_date')==day,'RECEIPT_SCOPE')
    require(not bundle.get('errors') and not bundle.get('sku_errors') and bundle.get('sku_complete') is True and (bundle.get('sku_campaign_diagnostic') or {}).get('complete') is True,'SOURCE_INCOMPLETE')
    daily=worker.perf_rows(bundle,'daily'); periods=worker.perf_rows(bundle,'campaign_product');sku=bundle.get('sku_rows') or []
    req=list(map(str,bundle.get('sku_requested_campaign_ids') or []));conf=list(map(str,bundle.get('sku_confirmed_campaign_ids') or []))
    require(len(req)==len(set(req)) and len(conf)==len(set(conf)) and set(req)==set(conf),'CPC_SCOPE')
    def unique(rows,fields,scope):
        keys=[tuple(str(r.get(f,'')) for f in fields) for r in rows]
        require(len(keys)==len(set(keys)) and all(scope(k) for k in keys),'ROW_SCOPE')
    num=lambda s:re.fullmatch(r'\d+',s) is not None
    unique(daily,('date','id'),lambda k:k[0]==day and num(k[1]))
    unique(periods,('from','to','id'),lambda k:k[:2]==(day,day) and num(k[2]))
    unique(sku,('date','campaignId','sku'),lambda k:k[0]==day and k[1] in conf and num(k[2]))
    require(bool(daily) and bool(periods),'NO_CAMPAIGN_DATA')
    def keep(rows,fields):return [{k:r[k] for k in fields if k in r and (r[k] is None or type(r[k]) in (str,int,float))} for r in rows]
    fields=('views','clicks','moneySpent','orders','ordersMoney','toCart')
    body={'kind':'OZON_PERFORMANCE_SELECTED_SOURCE_V1','store':store,'date':day,'observed_at':observed,'daily_rows':keep(daily,('date','id','title',*fields)),'period_rows':keep(periods,('from','to','id','title','status','placement','objectType','budget','weeklyBudget',*fields)),'sku_rows':keep(sku,('date','campaignId','sku','views','clicks','expense','orders','sales','toCart','model')),'sku_requested_campaign_ids':req,'sku_confirmed_campaign_ids':conf,'sku_state':bundle.get('sku_state'),'sku_complete':True,'native_writes':0}
    canonical=json.dumps(body,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode();digest=hashlib.sha256(canonical).hexdigest()
    return body,{'store':store,'date':day,'observed_at':observed,'digest':digest,'campaign_rows':len(daily),'period_rows':len(periods),'sku_rows':len(sku),'campaigns_requested':len(req),'campaigns_confirmed':len(conf),'native_writes':0}

def main():
    try:
        now=dt.datetime.now(dt.timezone.utc);store,day=selected_scope(os.environ,now)
        config=(Path(__file__).resolve().parents[1]/'.github/workflows/ozon-performance-probe.yml').read_text();client=exact_client(store,config)
        secret=os.environ.get('OZON_PERF_CLIENT_SECRET','');require(bool(secret),'AUTH_CONFIG')
        worker.FIRST_DATE=day;bundle=worker.collect_store(store,client,secret,day)
        body,receipt=prepare(bundle,store,day.isoformat(),dt.datetime.now(dt.timezone.utc).isoformat())
        worker.emit_encrypted(body)
        print('OZON_SELECTED_SOURCE_RECEIPT='+json.dumps(receipt,sort_keys=True),flush=True)
    except Exception:
        print('OZON_SELECTED_SOURCE_BLOCKED_NO_NATIVE_WRITE',flush=True);raise SystemExit(4) from None
if __name__=='__main__':main()
