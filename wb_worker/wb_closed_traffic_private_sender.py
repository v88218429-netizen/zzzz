"""Send only authenticated, exact 19–21 Dec 2026 closed traffic to private staging.
No payloads, endpoints, secrets, private IDs, or HTTP bodies are written to logs.
"""
from __future__ import annotations
import hashlib,hmac,json,os,re,sys,time,urllib.error,urllib.parse,urllib.request
from wb_closed_traffic_archive_probe import ALIAS,DAYS,SCHEMAS,check_archive

MAX_NATIVE_ROWS=999
APPEND_MODES={
    "append-air":("air_wb","aa","AIR"),
    "append-hozy":("hozyayushka_wb","yv","HOZY"),
    "append-sanych":("sanych_wb","ap","SANYCH"),
}
MODES={"probe-all",*APPEND_MODES}
URL_RE=re.compile(r'^/macros/s/[A-Za-z0-9_-]+/exec$')

def endpoint(url):
    p=urllib.parse.urlsplit(url)
    if p.scheme!='https' or p.netloc!='script.google.com' or not URL_RE.fullmatch(p.path) or p.query or p.fragment: raise ValueError('bad endpoint')
    return url

class GoogleResponseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        p=urllib.parse.urlsplit(newurl)
        if p.scheme!='https' or p.netloc!='script.googleusercontent.com' or code not in (301,302,303): raise ValueError('unexpected redirect')
        return urllib.request.Request(newurl,method='GET',headers={'Accept':'application/json'})

def prepare(archive,scope):
    if scope not in ALIAS: raise ValueError('unapproved scope')
    alias=ALIAS[scope]; source=check_archive(archive,scope); out=[]; seen=set(); coverage=set()
    for ds,(_,headers) in SCHEMAS.items():
        for raw in source['datasets'][ds]:
            if len(raw)!=len(headers) or len(raw)>20 or any(not isinstance(x,str) or len(x)>500 or x.lstrip().startswith('=') for x in raw): raise ValueError('bad metric record')
            r=dict(zip(headers,raw)); day=r['date']; nm=r['nm_id']; campaign=r['advert_id'] if ds=='ads' else ''
            if r['shop']!=alias or day not in DAYS or not re.fullmatch(r'[1-9][0-9]{0,15}',nm) or (ds=='ads' and not re.fullmatch(r'[1-9][0-9]{0,15}',campaign)): raise ValueError('invalid scope record')
            key=ds,day,nm,campaign
            if key in seen: raise ValueError('duplicate prepared key')
            seen.add(key);coverage.add((ds,day));out.append([alias,ds,day,nm,campaign,raw])
    if len(coverage)!=len(SCHEMAS)*len(DAYS) or len(out)<90 or len(out)>MAX_NATIVE_ROWS: raise ValueError('target grid capacity or source coverage')
    return out

def envelope(secret,body):
    if not re.fullmatch(r'[a-f0-9]{64}',secret): raise ValueError('invalid secret')
    payload=json.dumps(body,ensure_ascii=False,separators=(',',':'))
    sig=hmac.new(secret.encode(),payload.encode(),hashlib.sha256).hexdigest()
    return json.dumps({'digest':sig,'payload':payload},ensure_ascii=False,separators=(',',':')).encode()

def transmit(url,secret,body):
    req=urllib.request.Request(endpoint(url),data=envelope(secret,body),method='POST',headers={'Content-Type':'application/json','Accept':'application/json'})
    with urllib.request.build_opener(GoogleResponseRedirect()).open(req,timeout=120) as res:
        raw=res.read(2049)
        if len(raw)>2048: raise ValueError('unexpected response length')
        result=json.loads(raw)
        if set(result)!={'code'} or not isinstance(result['code'],str): raise ValueError('unexpected response shape')
        return result['code']

def main(argv):
    if len(argv)!=3 or argv[2] not in MODES: raise ValueError('invalid invocation')
    archive,mode=argv[1:];url=os.environ['WB_RX_ENDPOINT'];secret=os.environ['WB_RX_SECRET']; endpoint(url)
    if mode=='probe-all':
        for scope in ALIAS:
            prepare(archive,scope)
            b={'alias':ALIAS[scope],'operation':'probe','sent_at':int(time.time()*1000)}
            if transmit(url,secret,b)!='PROBE_EMPTY_VERIFIED': raise ValueError('unverified receiver probe')
        print('WB_PRIVATE_RECEIVER_ALL3_EMPTY_AND_CAPACITY_VERIFIED')
    else:
        scope,alias,marker=APPEND_MODES[mode]
        if ALIAS.get(scope)!=alias: raise ValueError('scope mismatch')
        rows=prepare(archive,scope)
        if any(row[0]!=alias for row in rows): raise ValueError('prepared scope mismatch')
        b={'alias':alias,'operation':'append','rows':rows,'sent_at':int(time.time()*1000)}
        result=transmit(url,secret,b)
        if result not in ('VERIFIED_APPENDED','VERIFIED_NOOP'): raise ValueError('receiver did not verify append, do not retry')
        print(f'WB_PRIVATE_RECEIVER_{marker}_EXACT_NATIVE_WRITE_VERIFIED')
        if result=='VERIFIED_NOOP': print(f'WB_PRIVATE_RECEIVER_{marker}_EXACT_REPLAY_NOOP')
if __name__=='__main__':
    try: main(sys.argv)
    except Exception:
        print('WB_PRIVATE_RECEIVER_FAILED_DO_NOT_RETRY');sys.exit(1)
