import argparse,collections,datetime as dt,decimal,hashlib,hmac,json,os,re,secrets,sys,time,urllib.request,urllib.error,urllib.parse
from pathlib import Path
from zoneinfo import ZoneInfo
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
MSK=ZoneInfo('Europe/Moscow'); UTC=dt.timezone.utc
STORES={'AP':'WB_API_TOKEN_AP','AA':'WB_API_TOKEN_AA','YV':'WB_API_TOKEN_YV'}
ORDER_URL='https://seller-analytics-api.wildberries.ru/api/analytics/v1/order-feed'
FIN_LIST='https://finance-api.wildberries.ru/api/finance/v1/sales-reports/list'
FIN_DETAIL='https://finance-api.wildberries.ru/api/finance/v1/sales-reports/detailed/'
STATUSES={'created','buyout','cancel','return','returnDefective'}
MAX_BYTES=64*1024*1024; LIMIT=10000; FIN_LIMIT=100000
FIN_FIELDS=('reportId','rrdId','currency','srid','nmId','orderDt','saleDt','rrDate','sellerOperName','bonusTypeName','deliveryMethod','officeName','deliveryAmount','returnAmount','deliveryService','forPay','retailAmount','penalty','paidStorage','paidAcceptance','deduction','additionalPayment','acquiringFee','docTypeName','quantity','rebillLogisticCost','warehouseLogisticsCoeff')
ORDER_FIELDS=('srid','nmId','chrtId','createdAt','updatedAt','status','sellerPrice','cancelType','isMp','warehouseName')
class CoverageError(RuntimeError): pass
def timestamp(v):
 x=dt.datetime.fromisoformat(str(v).replace('Z','+00:00'))
 if x.tzinfo is None: raise CoverageError('TIMEZONE_MISSING')
 return x
def day(v):
 if isinstance(v,str) and len(v)==10:return dt.date.fromisoformat(v)
 return timestamp(v).astimezone(MSK).date()
def dec(v):
 if v is None or v=='':return decimal.Decimal(0)
 try:q=decimal.Decimal(str(v))
 except Exception:raise CoverageError('BAD_NUMBER') from None
 if not q.is_finite():raise CoverageError('BAD_NUMBER')
 return q
def key(store,srid,nm):return (store,str(srid),str(nm))
def normalize_order(store,r):
 if store not in STORES or not r.get('srid') or not str(r.get('nmId','')).isdigit() or int(r['nmId'])<=0 or r.get('status') not in STATUSES:raise CoverageError('BAD_ORDER_ROW')
 a={k:r.get(k) for k in ORDER_FIELDS}
 if a['chrtId'] is None or a['sellerPrice'] is None:raise CoverageError('MISSING_ORDER_FIELD')
 if timestamp(a['updatedAt'])<timestamp(a['createdAt']):raise CoverageError('BAD_ORDER_CLOCK')
 dec(a['sellerPrice']);a['store']=store;a['nmId']=str(a['nmId']);a['srid']=str(a['srid']);return a
def normalize_finance(store,r):
 if not str(r.get('reportId','')).isdigit() or not str(r.get('rrdId','')).isdigit() or not r.get('currency') or not r.get('rrDate'):raise CoverageError('BAD_FINANCE_KEY')
 a={k:r.get(k) for k in FIN_FIELDS};a.update(store=store,reportId=str(r['reportId']),rrdId=str(r['rrdId']),nmId=str(r.get('nmId') or 0),srid=str(r.get('srid') or ''))
 for f in ('deliveryService','forPay','penalty','paidStorage','paidAcceptance','deduction','additionalPayment','acquiringFee','retailAmount','rebillLogisticCost'):dec(a[f])
 return a
def order_key(r):return key(r['store'],r['srid'],r['nmId'])
def finance_key(r):return (r['store'],r['reportId'],r['rrdId'])
def merge_orders(store,previous,incoming):
 old={order_key(r):r for r in previous}
 if any(k[0]!=store for k in old):raise CoverageError('FOREIGN_ORDER_STORE')
 out=dict(old)
 seen=set()
 for raw in incoming:
  r=normalize_order(store,raw); k=order_key(r)
  if k in seen:raise CoverageError('DUPLICATE_WALK_KEY')
  seen.add(k);before=out.get(k)
  if before:
   if before['createdAt']!=r['createdAt'] or before['chrtId']!=r['chrtId']:raise CoverageError('ORDER_IDENTITY_CHANGED')
   if timestamp(r['updatedAt'])<timestamp(before['updatedAt']):continue
   if timestamp(r['updatedAt'])==timestamp(before['updatedAt']) and r!=before:raise CoverageError('CONFLICT_SAME_EVENT')
  out[k]=r
 return old,out
def merge_finance(store,previous,incoming):
 out={finance_key(r):r for r in previous}
 if any(k[0]!=store for k in out):raise CoverageError('FOREIGN_FINANCE_STORE')
 seen=set()
 for raw in incoming:
  r=normalize_finance(store,raw);k=finance_key(r);before=out.get(k)
  if k in seen:raise CoverageError('DUPLICATE_FINANCE_WALK_KEY')
  seen.add(k)
  if before and before!=r:raise CoverageError('FINANCE_RRD_CONFLICT_RECONCILE')
  out[k]=r
 return out
def reports_reconcile(reports,rows):
 grouped=collections.defaultdict(list)
 for r in rows:grouped[(r['reportId'],r['currency'])].append(r)
 checked=[]
 for rep in reports:
  rid=str(rep.get('reportId',''));cy=rep.get('currency');matched=grouped.pop((rid,cy),[])
  if not rid or not cy:raise CoverageError('REPORT_ID_CURRENCY_MISSING')
  for f,t in [('deliveryService','deliveryServiceSum'),('penalty','penaltySum'),('paidStorage','paidStorageSum'),('paidAcceptance','paidAcceptanceSum')]:
   if t not in rep:raise CoverageError('REPORT_CONTROL_MISSING')
   if abs(sum((dec(r[f]) for r in matched),decimal.Decimal(0))-dec(rep[t]))>decimal.Decimal('.01'):raise CoverageError('REPORT_CONTROL_MISMATCH')
  checked.append([rid,cy,len(matched)])
 if grouped:raise CoverageError('UNLISTED_REPORT_ROWS')
 return checked
def snapshot(store,asof,old,new,finance,coverage_start,source_complete,previous_asof=None):
 date=day(asof); prevday=day(previous_asof) if previous_asof else None
 finance_by=collections.defaultdict(list); unmatched=[]
 for r in finance.values():
  k=key(store,r['srid'],r['nmId'])
  if k in new: finance_by[k].append(r)
  elif dec(r['deliveryService']) or dec(r['penalty']) or dec(r['forPay']):unmatched.append(r)
 groups=collections.defaultdict(lambda:collections.Counter())
 for k,r in sorted(new.items()):
  order_day=day(r['createdAt'])
  if order_day>date or timestamp(r['updatedAt'])>timestamp(asof):raise CoverageError('FUTURE_ORDER_IN_SNAPSHOT')
  g=groups[(store,r['nmId'],order_day.isoformat())];g['total']+=1;st=r['status'];g[st]+=1
  prev=old.get(k);new_interval=prev is None and previous_asof is not None and timestamp(r['createdAt'])>timestamp(previous_asof)
  resolved_old=prev is not None and prev['status']=='created' and st!='created'
  resolved_new=new_interval and st!='created'
  g['new_orders_since_snapshot']+=int(new_interval)
  g['old_active_carry']+=int(prev is not None and prev['status']=='created')
  g['newly_resolved_old_active']+=int(resolved_old)
  g['newly_resolved_new_orders']+=int(resolved_new)
  g['newly_resolved']+=int(resolved_old or resolved_new)
  g['newly_resolved_'+st]+=int(resolved_old or resolved_new)
  g['late_returns']+=int(prev is not None and prev['status']=='buyout' and st in ('return','returnDefective'))
  g['prior_buyout_to_cancel']+=int(prev is not None and prev['status']=='buyout' and st=='cancel')
  for f in finance_by[k]:
   if day(f['rrDate'])>date:continue
   delivery=dec(f['deliveryService']);op=str(f.get('bonusTypeName') or '')
   g['finance_rows']+=1;g['finance_'+('active' if st=='created' else 'completed')+'_logistics']+=delivery
   g['finance_logistics']+=delivery;g['finance_penalty']+=dec(f['penalty']);g['finance_for_pay']+=dec(f['forPay'])
   if op.startswith('К клиенту'):
    g['out_ops']+=1;g['out_cost']+=delivery
   elif op.startswith('От клиента'):
    g['return_ops']+=1;g['return_cost']+=delivery
   elif 'К продавцу' in op:
    g['seller_return_ops']+=1;g['seller_return_cost']+=delivery
 output=[]
 for (st,nm,d),g in groups.items():
  total=g['total'];active=g['created'];completed=total-active;age=(date-dt.date.fromisoformat(d)).days;full=source_complete and dt.date.fromisoformat(d)>=dt.date.fromisoformat(coverage_start)
  maturity=completed/total;eligible=full and total>=30 and active/total<=.05 and age>=30
  out={**g,'store':st,'nmId':nm,'orderDate':d,'snapshotAt':asof,'ageDays':age,'ageBucket':str(age) if age<=45 else '46+','known_active':active,'known_completed':completed,'retained_buyouts':g['buyout'],'ever_bought_observed':g['buyout']+g['return']+g['returnDefective'],'maturity':maturity,'buyout_among_completed':g['buyout']/completed if completed else None,'buyout_over_total_observed':g['buyout']/total,'final_candidate_buyout_rate':g['buyout']/total if eligible else None,'mature_eligible':eligible,'order_date_coverage':full,'newly_resolved_interval_observed':prevday is not None and (date-prevday).days==1,'transition_counts_available':previous_asof is not None,'finance_join_complete':False}
  # No financial publication as final: unmatched finance/SRID or missing report periods require explicit independent reconciliation.
  output.append(out)
 return sorted(output,key=lambda x:(x['store'],x['orderDate'],int(x['nmId']))),len(unmatched)
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*a,**kw):raise CoverageError('REDIRECT_REJECTED')
class Client:
 def __init__(self,token):
  if not token:raise CoverageError('SCOPED_TOKEN_MISSING')
  self.token=token; self.last={};self.opener=urllib.request.build_opener(NoRedirect())
 def request(self,url,body):
  if url not in (ORDER_URL,FIN_LIST) and not re.fullmatch(re.escape(FIN_DETAIL)+r'\d+',url):raise CoverageError('ENDPOINT_SCOPE')
  host=urllib.parse.urlsplit(url).netloc
  for attempt in range(3):
   wait=max(0,61-(time.monotonic()-self.last.get(host,0)))
   if wait:time.sleep(wait)
   req=urllib.request.Request(url,data=json.dumps(body).encode(),headers={'Authorization':self.token,'Content-Type':'application/json'},method='POST')
   try:
    self.last[host]=time.monotonic()
    with self.opener.open(req,timeout=90) as r:
     raw=r.read(MAX_BYTES+1)
     if len(raw)>MAX_BYTES:raise CoverageError('RESPONSE_TOO_LARGE')
     return r.status,json.loads(raw) if raw else None
   except urllib.error.HTTPError as e:
    if e.code==204:return 204,None
    if e.code not in (429,500,502,503,504):raise CoverageError('WB_HTTP_'+str(e.code)) from None
    h=e.headers.get('Retry-After') or e.headers.get('X-Ratelimit-Retry')
    if h and not h.isdigit():raise CoverageError('RETRY_DEFERRED') from None
    delay=int(h) if h else 61
    if delay>300:raise CoverageError('RETRY_DEFERRED') from None
    time.sleep(max(61,delay))
   except (OSError,ValueError):raise CoverageError('WB_READ_FAILED') from None
  raise CoverageError('WB_RETRY_EXHAUSTED')
def fetch_orders(client,start,end):
 if timestamp(end)-timestamp(start)>dt.timedelta(days=30):raise CoverageError('ORDER_FEED_MAX31D')
 out=[];snapshot_at=None
 for i in range(40):
  pagination={'offset':i*LIMIT,'limit':LIMIT}
  if snapshot_at:pagination['snapshotTime']=snapshot_at
  code,body=client.request(ORDER_URL,{'selectedPeriod':{'start':start,'end':end},'pagination':pagination})
  if code!=200 or not isinstance(body,dict) or not isinstance(body.get('data'),dict):raise CoverageError('BAD_ORDER_RESPONSE')
  data=body['data'];orders=data.get('orders');current=data.get('snapshotTime')
  if not current or not data.get('currency') or not isinstance(orders,list):raise CoverageError('BAD_ORDER_PAGE')
  if snapshot_at and snapshot_at!=current:raise CoverageError('CHANGED_SNAPSHOT')
  snapshot_at=current
  if not orders:return out,snapshot_at
  out.extend(orders)
 raise CoverageError('ORDER_PAGE_LIMIT')
def fetch_finance(client,start,end):
 code,reports=client.request(FIN_LIST,{'dateFrom':start,'dateTo':end,'period':'daily'})
 if code==204:return [],[],[]
 if code!=200 or not isinstance(reports,list):raise CoverageError('BAD_FIN_LIST')
 out=[]
 if len(reports)>10:raise CoverageError('BOUND_REPORT_COUNT')
 for report in reports:
  rid=str(report.get('reportId',''))
  if not rid.isdigit():raise CoverageError('BAD_REPORT_ID')
  cursor=0
  for i in range(10):
   code,rows=client.request(FIN_DETAIL+rid,{'limit':FIN_LIMIT,'rrdId':cursor,'fields':list(FIN_FIELDS)})
   if code==204:break
   if code!=200 or not isinstance(rows,list) or not rows:raise CoverageError('FIN_TERMINAL_204_REQUIRED')
   if any(str(x.get('reportId'))!=rid for x in rows):raise CoverageError('WRONG_REPORT')
   nxt=int(rows[-1]['rrdId'])
   if nxt<=cursor:raise CoverageError('BAD_FIN_CURSOR')
   cursor=nxt;out.extend(rows)
  else:raise CoverageError('FIN_PAGE_LIMIT')
 normalized=list(merge_finance('_PLACEHOLDER',[],out).values())
 checks=reports_reconcile(reports,normalized)
 return reports,out,checks
def pack(payload,secret):
 if not secret:raise CoverageError('ENCRYPTION_SECRET_MISSING')
 salt=secrets.token_bytes(16);nonce=secrets.token_bytes(12);key=hashlib.pbkdf2_hmac('sha256',secret.encode(),salt,600000,32)
 raw=json.dumps(payload,ensure_ascii=False,default=str,separators=(',',':')).encode(); head=b'WBCH1'+salt+nonce
 return head+AESGCM(key).encrypt(nonce,raw,head)
def unpack(blob,secret):
 if not blob.startswith(b'WBCH1'):raise CoverageError('BAD_ARCHIVE')
 salt=blob[5:21];nonce=blob[21:33];key=hashlib.pbkdf2_hmac('sha256',secret.encode(),salt,600000,32)
 return json.loads(AESGCM(key).decrypt(nonce,blob[33:],blob[:33]))
def run(args):
 store=args.store
 if not args.live_readonly:
  print('DRY_ONLY_NO_NETWORK_NO_WRITE: use synthetic tests; explicit --live-readonly required');return
 if not args.output:raise CoverageError('ENCRYPTED_OUTPUT_REQUIRED')
 secret=os.environ.get('WB_COHORT_STATE_SECRET','')
 if not secret:raise CoverageError('ENCRYPTION_SECRET_MISSING')
 token=os.environ.get(STORES[store],'')
 if not token:raise CoverageError('SCOPED_TOKEN_MISSING')
 prev=unpack(args.previous.read_bytes(),secret) if args.previous else None
 if prev and prev.get('store')!=store:raise CoverageError('FOREIGN_ARCHIVE')
 now=dt.datetime.now(MSK);asof=now.isoformat()
 # Bootstrap max30d changes; subsequent overlap 2d. Gaps >30d invalidate coverage permanently from affected date until backfill.
 earliest=now-dt.timedelta(days=30);last=timestamp(prev['snapshotAt']).astimezone(MSK) if prev else None
 start=max(earliest,last-dt.timedelta(days=2)) if last else earliest
 full=bool((not prev or prev.get('sourceComplete')) and (not last or last>=earliest))
 cov=prev['coverageStart'] if prev else (earliest.date()+dt.timedelta(days=1)).isoformat()
 client=Client(token);orders,snap=fetch_orders(client,start.isoformat(),asof)
 old,new=merge_orders(store,prev.get('orders',[]) if prev else [],orders)
 # Minimal finance read, previous 2 closed report days. Older backlog is an explicit separate per-report dry-run stage.
 fend=(now.date()-dt.timedelta(days=1)).isoformat();fstart=(now.date()-dt.timedelta(days=2)).isoformat()
 reports,fin,checks=fetch_finance(client,fstart,fend)
 finance=merge_finance(store,prev.get('finance',[]) if prev else [],fin)
 rows,unmatched=snapshot(store,asof,old,new,finance,cov,full,prev.get('snapshotAt') if prev else None)
 history=prev.get('history',[]) if prev else []
 # Only append a valid snapshot; no fabricated missed-day snapshots.
 history.append({'snapshotAt':asof,'wbSnapshotTime':snap,'rows':rows,'unmatchedFinanceRows':unmatched,'financeChecks':checks,'financeWindow':[fstart,fend]})
 payload={'schema':1,'store':store,'snapshotAt':asof,'sourceComplete':full,'coverageStart':cov,'orders':list(new.values()),'finance':list(finance.values()),'history':history}
 blob=pack(payload,secret); os.umask(0o077);tmp=args.output.with_suffix('.tmp');tmp.write_bytes(blob);tmp.replace(args.output)
 print('READ_ONLY_ARCHIVE_VALIDATED')
def main():
 p=argparse.ArgumentParser();p.add_argument('--store',choices=STORES,default='AP');p.add_argument('--live-readonly',action='store_true');p.add_argument('--output',type=Path);p.add_argument('--previous',type=Path);args=p.parse_args()
 try:run(args)
 except CoverageError as e:print(str(e),file=sys.stderr);sys.exit(1)
 except Exception:print('COLLECTOR_FAILED_NO_PUBLISH',file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
