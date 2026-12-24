"""Bounded read-only Ozon source primitives. Never print raw responses or IDs."""
import os,json,time,re,datetime as dt
from collections import Counter,defaultdict
from decimal import Decimal,InvalidOperation
import urllib.request,urllib.error,urllib.parse
API="https://api-seller.ozon.ru"
ROUTES={"/v1/finance/accrual/by-day","/v3/product/list","/v3/product/info/list"}
STORES={"DOM","HOZYAYUSHKA"}
KEY=re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
IDENT=re.compile(r"^[1-9][0-9]{0,19}$")
POST=re.compile(r"^[A-Za-z0-9-]{1,100}$")
def require(ok,code):
    if not ok: raise RuntimeError("OWN_FIN_SHAPE_"+code)
class SameOriginRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        target=urllib.parse.urlparse(newurl)
        require(target.scheme=="https" and target.hostname=="api-seller.ozon.ru" and target.port in (None,443),"SOURCE_REDIRECT")
        return super().redirect_request(req,fp,code,msg,headers,newurl)
def safe_post(client,key,path,body):
    require(path in ROUTES,"METHOD_SCOPE")
    req=urllib.request.Request(API+path,method="POST",data=json.dumps(body).encode(),headers={"Client-Id":client,"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.build_opener(SameOriginRedirect()).open(req,timeout=60) as res:
            out=json.load(res,parse_float=Decimal)
        time.sleep(0.35)
        return out
    except urllib.error.HTTPError as ex: raise RuntimeError("OWN_FIN_SHAPE_HTTP_"+str(ex.code)) from None
    except Exception: raise RuntimeError("OWN_FIN_SHAPE_NETWORK_JSON") from None
def obj(x):return x if isinstance(x,dict) else {}
def arr(x):return x if isinstance(x,list) else []
def idval(x):
    s=str(x or "")
    return s if IDENT.fullmatch(s) else ""
def money(x):
    if isinstance(x,dict):
        cur=str(x.get("currency") or x.get("currency_code") or x.get("currencyCode") or "")
        if cur and cur!="RUB":return None
        x=x.get("amount") if "amount" in x else x.get("value")
    if x is None or type(x) is bool:return None
    try:
        d=Decimal(str(x))
        return d if d.is_finite() else None
    except (InvalidOperation,ValueError):return None
