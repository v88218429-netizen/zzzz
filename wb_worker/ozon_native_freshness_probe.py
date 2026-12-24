import datetime as dt, json, os, re, urllib.error, urllib.request
from zoneinfo import ZoneInfo
c=os.environ.get('TARGET_CABINET','')
from pathlib import Path
config=Path(__file__).resolve().parents[1]/'.github/workflows/wb-current-funnel-light.yml'
ids=re.findall(r'^\s+WEBAPP_DEPLOYMENT_ID:\s*([A-Za-z0-9_-]+)\s*$',config.read_text(),re.MULTILINE)
endpoint=ids[0] if len(ids)==1 else ''
tok=os.environ.get('WEBHOOK_SECRET','')
if c not in ('1','2') or not tok or not re.fullmatch(r'[A-Za-z0-9_-]{30,200}',endpoint):
    raise SystemExit('OZF_PROOF_CONFIG')
print('::add-mask::'+tok)
action='ozon_light_orders_freshness_probe'
req=urllib.request.Request('https://script.google.com/macros/s/'+endpoint+'/exec',
    data=json.dumps({'token':tok,'action':action,'target_cabinet':c}).encode(),
    headers={'Content-Type':'application/json'},method='POST')
try:
    with urllib.request.urlopen(req,timeout=80) as response:
        result=json.load(response)
except urllib.error.HTTPError as error:
    raise SystemExit('OZF_PROOF_HTTP_'+str(error.code))
except (OSError,ValueError,TimeoutError):
    raise SystemExit('OZF_PROOF_NETWORK_OR_JSON')
now=dt.datetime.now(dt.timezone.utc)
msk=ZoneInfo('Europe/Moscow');today=now.astimezone(msk).date().isoformat()
if not isinstance(result,dict) or result.get('ok') is not True:
    raw=result.get('error','') if isinstance(result,dict) else ''
    stages={'TARGET','OPEN','SHEET','HEADER','BOUNDS','AXIS','STATUS','PRICE','RECHECK','RETURN','HEADER_AXIS','STATUS_PRICE'}
    n=result.get('native_stage') if isinstance(result,dict) else None
    f=result.get('fallback_stage') if isinstance(result,dict) else None
    if n in stages or f in stages:print('OZF_NATIVE_STAGE='+str(n if n in stages else 'UNKNOWN')+';fallback_stage='+str(f if f in stages else 'UNKNOWN'),flush=True)
    raise SystemExit(raw if re.fullmatch(r'OZON_FRESHNESS_[A-Z_]+',str(raw)) else 'OZF_PROOF_REJECTED')
if result.get('action')!=action or result.get('cabinet')!=c or result.get('target')!='LIGHT' or result.get('today')!=today or result.get('native_readback') is not True:
    raise SystemExit('OZF_PROOF_SCOPE')
if result.get('row_found') is not True or result.get('state') not in ('CURRENT','ABSENT_IN_COMPLETE_EXPORT'):
    raise SystemExit('OZF_PROOF_CURRENT_ROW_NOT_VERIFIED')
def stamp(value):
    if not isinstance(value,str) or not re.search(r'(Z|[+-]\d\d:\d\d)$',value):raise SystemExit('OZF_PROOF_STAMP')
    try:v=dt.datetime.fromisoformat(value.replace('Z','+00:00')).astimezone(dt.timezone.utc)
    except ValueError:raise SystemExit('OZF_PROOF_STAMP')
    if v>now+dt.timedelta(minutes=1):raise SystemExit('OZF_PROOF_STAMP_FUTURE')
    return v
checked=stamp(result.get('checked_at'));observed=stamp(result.get('observed_at'))
if now-checked>dt.timedelta(minutes=5) or observed.astimezone(msk).date().isoformat()!=today:
    raise SystemExit('OZF_PROOF_FRESH_CHECK_INVALID')
ps=result.get('price_state')
if ps not in ('COMPLETE_RUB','PARTIAL_RUB','LEGACY_V2','ABSENT_PRICE'):
    raise SystemExit('OZF_PROOF_PRICE_STATE')
if ps=='LEGACY_V2':
    if result.get('price_observed_at') is not None:raise SystemExit('OZF_PROOF_PRICE_STAMP')
elif stamp(result.get('price_observed_at'))>observed+dt.timedelta(minutes=1):
    raise SystemExit('OZF_PROOF_PRICE_STAMP')
path=result.get('read_path')
if path not in ('SPREADSHEET_APP','ADVANCED_VALUES'):path='UNKNOWN'
print('OZF_NATIVE_READ_PATH='+path,flush=True)
print('OZF_NATIVE_PROOF=VERIFIED;cabinet='+c+';today='+today+';native_row=true;age_minutes='+str(max(0,int((now-observed).total_seconds()//60)))+';price_state='+ps+';read_only=true',flush=True)
