#!/usr/bin/env python3
"""Dormant owner-private seller price writer. No execution without reviewed activation.
No public editable mirror input, no raw log, no token transfer. Exact roster must
come from separately verified owner-private source file, not a guessed count.
"""
import argparse, datetime as dt, hashlib, json, os, re, sys, urllib.parse, urllib.request
from decimal import Decimal, InvalidOperation

ACCOUNTS=('AP','AA','YV')
PRICE_API='https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter'
RAW_HEADERS=['fetched_at_utc','source_observed_at_utc','timestamp_provenance','account_code','nmId','sizeId','techSizeName','vendorCode','currency','list_price','seller_discount_pct','discounted_price','discounted_price_provenance','wb_club_discount_pct','wb_club_price','club_price_provenance','source_endpoint','snapshot_revision','stable_key','row_digest','checked_at_utc','status']
MANIFEST_HEADERS=['account_code','snapshot_revision','source_endpoint','fetched_at_utc','source_observed_at_utc','timestamp_provenance','checked_at_utc','expected_nmId_count','received_nmId_count','received_size_rows','missing_nmId_count','extra_nmId_count','duplicate_key_count','invalid_price_count','changed_row_count','unchanged_row_count','manifest_sha256','status','error_code']
CONTROL_HEADERS=['Контур','Тип факта','Последняя подтверждённая загрузка','Последняя проверка','Покрытие','Статус','Примечание']
def fail(code): raise ValueError(code)
def digest(obj): return hashlib.sha256(json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
def stamp(v): return dt.datetime.fromisoformat(v.replace('Z','+00:00'))
def utcnow(): return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')
def key(v): return '' if v is None else str(v).strip()
def numeric(v,required=True,positive=False,max_value=None):
    if v in (None,''):
        if required:fail('PRICE_FIELD_MISSING')
        return ''
    if isinstance(v,bool):fail('PRICE_FIELD_INVALID')
    try:n=Decimal(str(v))
    except (InvalidOperation,ValueError):fail('PRICE_FIELD_INVALID')
    if not n.is_finite() or n<0 or (positive and n<=0) or (max_value is not None and n>max_value):fail('PRICE_FIELD_INVALID')
    return int(n) if n==n.to_integral_value() else float(n)
def roster_keys(roster,account,now):
    if not isinstance(roster,dict) or roster.get('account')!=account or not key(roster.get('source_revision')):
        fail('PRIVATE_ROSTER_SCOPE_INVALID')
    ids=roster.get('nmIds')
    if not isinstance(ids,list) or not ids or any(not re.fullmatch(r'[1-9][0-9]*',key(x)) for x in ids):
        fail('PRIVATE_ROSTER_KEYS_INVALID')
    keys=sorted(key(x) for x in ids)
    if len(set(keys))!=len(keys) or roster.get('roster_sha256')!=digest(keys):fail('PRIVATE_ROSTER_DIGEST_INVALID')
    try:age=(stamp(now)-stamp(roster['observed_at_utc'])).total_seconds()
    except Exception:fail('PRIVATE_ROSTER_TIMESTAMP_INVALID')
    if age<0 or age>24*3600:fail('PRIVATE_ROSTER_STALE')
    return set(keys)
def business_digest(row):
    # Timestamp and revision are not business changes; account/size/price/provenance are.
    return digest(row[3:17]+[row[18],row[21]])
def normalize_goods(goods,account,roster,now):
    expected=roster_keys(roster,account,now);seen_nm=set();seen_keys=set();rows=[]
    for item in goods:
        if not isinstance(item,dict):fail('WB_PRODUCT_INVALID')
        nm=key(item.get('nmID'))
        if not re.fullmatch(r'[1-9][0-9]*',nm) or nm in seen_nm:fail('WB_DUPLICATE_OR_INVALID_NMID')
        seen_nm.add(nm)
        if nm not in expected:fail('WB_ROSTER_EXTRA')
        sizes=item.get('sizes')
        if not isinstance(sizes,list) or not sizes:fail('WB_SIZE_COVERAGE_MISSING')
        vendor=key(item.get('vendorCode'));currency=key(item.get('currency'))
        if not currency:fail('WB_CURRENCY_MISSING')
        discount=numeric(item.get('discount'),max_value=100)
        club_discount=numeric(item.get('clubDiscount'),required=False,max_value=100)
        for size in sizes:
            if not isinstance(size,dict):fail('WB_SIZE_INVALID')
            sid=key(size.get('sizeID') or size.get('sizeId'));tech=key(size.get('techSizeName'))
            if sid:kind='SIZE_ID';sizekey=sid
            elif len(sizes)==1:kind='SINGLE_SIZE';sizekey=tech or 'UNKEYED_SINGLE'
            else:fail('WB_MULTI_SIZE_ID_MISSING')
            stable=json.dumps([account,nm,kind,sizekey],ensure_ascii=False,separators=(',',':'))
            if stable in seen_keys:fail('WB_DUPLICATE_SIZE_KEY')
            seen_keys.add(stable)
            price=numeric(size.get('price'),positive=True)
            discounted=numeric(size.get('discountedPrice'),positive=True)
            club=numeric(size.get('clubDiscountedPrice'),required=False,positive=True)
            # Do not silently calculate missing official discounted/club prices.
            row=[now,'','FETCH_OBSERVED',account,nm,sid,tech,vendor,currency,price,discount,discounted,
                 'WB_API',club_discount,club,'WB_API' if club!='' else 'NOT_PROVIDED',PRICE_API,
                 '',stable,'',now,'VERIFIED']
            row[19]=business_digest(row);rows.append(row)
    if seen_nm!=expected:fail('WB_ROSTER_INCOMPLETE')
    rows.sort(key=lambda r:r[18]);revision=digest([account,roster['roster_sha256'],[(r[18],r[19]) for r in rows]])
    for r in rows:r[17]=revision
    return {'account':account,'rows':rows,'revision':revision,'expected_nmIds':len(expected),'received_nmIds':len(seen_nm),'fetched_at':now}

def padded(row,width):return list(row)+['']*max(0,width-len(row))
def validate_layout(raw,manifest,control):
    if not raw or raw[0]!=RAW_HEADERS or not manifest or manifest[0]!=MANIFEST_HEADERS or not control or control[0]!=CONTROL_HEADERS:
        fail('PRIVATE_DEST_HEADER_MISMATCH')
def plan(stage,current,capacity):
    old={};positions={}
    for i,raw in enumerate(current,start=2):
        row=padded(raw,len(RAW_HEADERS))
        if not any(v!='' for v in row):continue
        k=row[18]
        if not k or k in old or row[3]!=stage['account'] or row[19]!=business_digest(row):fail('PRIVATE_CURRENT_SOURCE_INVALID')
        old[k]=row;positions[k]=i
    incoming={r[18]:r for r in stage['rows']}
    if set(old)-set(incoming):fail('RETIRED_KEYS_REQUIRE_REVIEW')
    changes=[];append=[]
    for k,row in incoming.items():
        if k not in old:append.append(row)
        elif old[k][19]!=row[19]:changes.append((positions[k],row))
    last=max(positions.values(),default=1)
    if last+len(append)>capacity:fail('PRIVATE_DEST_NO_SAFE_CAPACITY')
    for row in append:last+=1;changes.append((last,row))
    expected={k:(old[k] if k in old and old[k][19]==row[19] else row) for k,row in incoming.items()}
    manifest=[stage['account'],stage['revision'],PRICE_API,stage['fetched_at'],'','FETCH_OBSERVED',
      stage['fetched_at'],stage['expected_nmIds'],stage['received_nmIds'],len(incoming),0,0,0,0,
      len(changes),len(incoming)-len(changes),stage['revision'],'VERIFIED','']
    return {'changes':changes,'expected':expected,'manifest':manifest}
def owner_private(meta):
    permissions=meta.get('permissions')
    return meta.get('shared') is False and not meta.get('driveId') and isinstance(permissions,list) and len(permissions)==1 and permissions[0].get('type')=='user' and permissions[0].get('role')=='owner'
def request_json(url,token=None,method='GET',payload=None,form=False):
    headers={'Accept':'application/json'}
    if token:headers['Authorization']='Bearer '+token
    data=None
    if payload is not None:
        data=(urllib.parse.urlencode(payload) if form else json.dumps(payload,ensure_ascii=False)).encode()
        headers['Content-Type']='application/x-www-form-urlencoded' if form else 'application/json'
    try:
        req=urllib.request.Request(url,data=data,headers=headers,method=method)
        with urllib.request.urlopen(req,timeout=60) as res:return json.loads(res.read().decode())
    except urllib.error.HTTPError as e:fail('HTTP_'+str(e.code))
    except Exception:fail('PRIVATE_REQUEST_FAILED')

def google_token():
    try:
        config=json.loads(os.environ['CLASPRC_JSON'])['tokens']['default']
        form={'client_id':config['client_id'],'client_secret':config['client_secret'],'refresh_token':config['refresh_token'],'grant_type':'refresh_token'}
    except Exception:fail('GOOGLE_AUTH_CONFIG_INVALID')
    result=request_json('https://oauth2.googleapis.com/token',method='POST',payload=form,form=True)
    token=result.get('access_token')
    if not token:fail('GOOGLE_AUTH_UNAVAILABLE')
    return token
def fetch_goods(account):
    # Existing authorized own secret, never printed, same GitHub runner only.
    token=os.environ.get('WB_API_TOKEN_'+account,'').strip()
    if not token:fail('OWN_PRICE_AUTH_MISSING')
    goods=[];offset=0
    while True:
        query=urllib.parse.urlencode({'limit':1000,'offset':offset})
        # Official WB API uses raw Authorization token (not Bearer).
        try:
            req=urllib.request.Request(PRICE_API+'?'+query,headers={'Accept':'application/json','Authorization':token})
            with urllib.request.urlopen(req,timeout=60) as res:result=json.loads(res.read().decode())
        except urllib.error.HTTPError as e:fail('WB_PRICE_HTTP_'+str(e.code))
        except Exception:fail('WB_PRICE_REQUEST_FAILED')
        batch=(result.get('data') or {}).get('listGoods')
        if not isinstance(batch,list):fail('WB_PRICE_SCHEMA_INVALID')
        goods.extend(batch)
        if len(batch)<1000:return goods
        offset+=len(batch)
        if offset>100000:fail('WB_PRICE_PAGINATION_LIMIT')
def read_destination(dest,token,account):
    meta=request_json('https://www.googleapis.com/drive/v3/files/'+dest+'?fields=id,shared,driveId,permissions(type,role)',token)
    if meta.get('id')!=dest or not owner_private(meta):fail('PRIVATE_DEST_ACL_REFUSED')
    base='https://sheets.googleapis.com/v4/spreadsheets/'+dest
    spreadsheet=request_json(base+'?fields=spreadsheetId,sheets(properties(sheetId,title,gridProperties))',token)
    if spreadsheet.get('spreadsheetId')!=dest:fail('PRIVATE_DEST_ID_MISMATCH')
    tabs={x['properties']['title']:x['properties'] for x in spreadsheet.get('sheets',[])}
    titles=[account+'_Цены',account+'_Манифест','00_Контроль']
    if any(t not in tabs for t in titles):fail('PRIVATE_DEST_TAB_MISSING')
    grid=tabs[titles[0]]['gridProperties'];capacity=grid['rowCount']
    if grid['columnCount']!=len(RAW_HEADERS) or capacity<2:fail('PRIVATE_DEST_GRID_INVALID')
    ranges=[f"'{titles[0]}'!A1:V{capacity}",f"'{titles[1]}'!A1:S{tabs[titles[1]]['gridProperties']['rowCount']}","'00_Контроль'!A1:G30"]
    query=urllib.parse.urlencode([('ranges',r) for r in ranges]+[('valueRenderOption','UNFORMATTED_VALUE')])
    values=request_json(base+'/values:batchGet?'+query,token).get('valueRanges',[])
    if len(values)!=3:fail('PRIVATE_DEST_READ_INCOMPLETE')
    raw,manifest,control=[v.get('values',[]) for v in values]
    validate_layout(raw,manifest,control)
    if len(manifest)>2:fail('PRIVATE_MANIFEST_UNEXPECTED_ROWS')
    if len(manifest)==2 and manifest[1] and manifest[1][0]!=account:fail('PRIVATE_MANIFEST_ACCOUNT_MISMATCH')
    control_row_no={'AP':2,'AA':3,'YV':4}[account]
    control_row=padded(control[control_row_no-1],len(CONTROL_HEADERS)) if len(control)>=control_row_no else ['']*len(CONTROL_HEADERS)
    if control_row[0] not in ('',account):fail('PRIVATE_CONTROL_ACCOUNT_MISMATCH')
    return {'base':base,'tabs':tabs,'titles':titles,'raw':raw,'manifest':manifest,'control_row':control_row,
      'control_row_no':control_row_no,'capacity':capacity,'revision':digest([raw,manifest,control_row])}
def cell(v):
    if v=='':return {}
    if isinstance(v,bool):return {'userEnteredValue':{'boolValue':v}}
    if isinstance(v,(int,float)):return {'userEnteredValue':{'numberValue':v}}
    return {'userEnteredValue':{'stringValue':str(v)}}
def update(sheet_id,row_no,values):
    return {'updateCells':{'start':{'sheetId':sheet_id,'rowIndex':row_no-1,'columnIndex':0},
      'rows':[{'values':[cell(v) for v in values]}],'fields':'userEnteredValue'}}
def execute(account,dest,roster):
    token=google_token()
    before=read_destination(dest,token,account) # ACL/header/scope before WB calls.
    now=utcnow();roster_keys(roster,account,now) # verify exact own scope before WB API
    stage=normalize_goods(fetch_goods(account),account,roster,now)
    p=plan(stage,before['raw'][1:],before['capacity'])
    current=read_destination(dest,token,account)
    if current['revision']!=before['revision']:fail('PRIVATE_DEST_CHANGED_BEFORE_COMMIT')
    raw_id=before['tabs'][before['titles'][0]]['sheetId'];manifest_id=before['tabs'][before['titles'][1]]['sheetId']
    control_id=before['tabs']['00_Контроль']['sheetId']
    control_row=[account,'WB API · цена продавца',stage['fetched_at'],stage['fetched_at'],
                 str(stage['received_nmIds'])+'/'+str(stage['expected_nmIds']),'VERIFIED',
                 'Manifest = latest source check; raw row timestamp = last changed observation']
    req=[update(raw_id,i,row) for i,row in p['changes']]+[update(manifest_id,2,p['manifest']),
      update(control_id,before['control_row_no'],control_row)]
    # One atomic private write request; no blind retry on ambiguous response.
    try:request_json(before['base']+':batchUpdate',token,method='POST',payload={'requests':req})
    except ValueError:pass
    after=read_destination(dest,token,account)
    actual={padded(r,len(RAW_HEADERS))[18]:padded(r,len(RAW_HEADERS)) for r in after['raw'][1:] if any(v!='' for v in r)}
    if actual!=p['expected'] or len(after['manifest'])!=2 or padded(after['manifest'][1],len(MANIFEST_HEADERS))!=p['manifest'] or after['control_row']!=control_row:
        fail('PRIVATE_NATIVE_READBACK_UNVERIFIED')
    return {'state':'PRIVATE_PRICE_VERIFIED','account':account,'rows':len(actual),'changed_rows':len(p['changes']),
      'nmIds':stage['received_nmIds'],'revision':stage['revision'],'snapshot_at':stage['fetched_at']}
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--account',choices=ACCOUNTS,required=True)
    parser.add_argument('--roster-file',required=True)
    parser.add_argument('--execute-reviewed',action='store_true')
    a=parser.parse_args()
    try:
        if not a.execute_reviewed or os.environ.get('WB_PRIVATE_PRICE_ACTIVATION')!='REVIEWED_ONE_TIME_SCOPE':
            fail('DORMANT_NO_ACTIVATION')
        dest=os.environ.get('WB_PRIVATE_PRICE_DEST_ID','').strip()
        if not re.fullmatch(r'[A-Za-z0-9_-]{20,}',dest):fail('PRIVATE_DEST_CONFIG_REQUIRED')
        with open(a.roster_file,encoding='utf-8') as f:roster=json.load(f)
        print(json.dumps(execute(a.account,dest,roster),sort_keys=True));return 0
    except ValueError as exc:
        code=str(exc);print(json.dumps({'state':'REFUSED','reason':code if re.fullmatch(r'[A-Z0-9_]+',code) else 'VALIDATION_FAILED'}));return 2
    except Exception:
        print('{"state":"REFUSED","reason":"PRIVATE_OPERATION_FAILED"}');return 2
if __name__=='__main__':sys.exit(main())
