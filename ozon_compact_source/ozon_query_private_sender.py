"""Dormant sender. No workflow yet. Set PRIVATE_READY only after a separately
authorized receiver is configured and reviewed. Never log response body or URL.
"""
import base64,hashlib,hmac,json,os,secrets,time,urllib.request,urllib.error,urllib.parse
from ozon_query_private_collector import collect,Gate,require
def envelope(payload,key,client_id):
    body=dict(payload,account_sha256=hashlib.sha256(client_id.encode()).hexdigest())
    data=base64.b64encode(json.dumps(body,ensure_ascii=False,separators=(",",":")).encode()).decode()
    ts=str(int(time.time()*1000));nonce=secrets.token_hex(16)
    mac=hmac.new(key.encode(),(ts+"\n"+nonce+"\n"+data).encode(),hashlib.sha256).hexdigest()
    return json.dumps({"action":"ozon_query_private_initial_snapshot","ts":ts,"nonce":nonce,"data":data,"mac":mac},separators=(",",":")).encode()
def send(payload,url,secret,client_id):
    parsed=urllib.parse.urlparse(url)
    require(parsed.scheme=="https" and parsed.hostname=="script.google.com" and parsed.path.endswith("/exec") and not parsed.query and not parsed.fragment,"PRIVATE_RECEIVER_URL")
    require(bool(secret),"PRIVATE_RECEIVER_AUTH")
    raw=envelope(payload,secret,client_id)
    req=urllib.request.Request(url,raw,headers={"Content-Type":"application/json"})
    try:
        # GAS responses can redirect to googleusercontent; urllib drops the POST body
        # on 302/303. Disallow non-google redirects.
        class SafeRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self,request,fp,code,msg,headers,newurl):
                p=urllib.parse.urlparse(newurl)
                require(p.scheme=="https" and p.hostname in {"script.google.com","script.googleusercontent.com"} and code in (302,303),"REDIRECT_BLOCKED")
                return super().redirect_request(request,fp,code,msg,headers,newurl)
        with urllib.request.build_opener(SafeRedirect()).open(req,timeout=185) as f:
            require(f.status==200,"PRIVATE_RECEIVER_HTTP")
            r=json.loads(f.read(65536))
    except urllib.error.HTTPError as e:raise Gate("RECEIVER_HTTP_"+str(e.code)) from None
    except (urllib.error.URLError,TimeoutError):raise Gate("RECEIVER_UNCERTAIN") from None
    require(r.get("ok") is True and r.get("schema")==payload["schema"] and r.get("cabinet")==payload["cabinet"] and r.get("rows")==len(payload["rows"]) and r.get("days")==23 and r.get("readback") is True,"PRIVATE_READBACK_NOT_VERIFIED")
    print("OZON_QUERY_PRIVATE_WRITE_VERIFIED",flush=True)
def main():
    require(os.getenv("OZON_QUERY_RUN_MODE")=="PRIVATE_READY","DORMANT")
    url=os.getenv("OZON_QUERY_RECEIVER_URL","");secret=os.getenv("SELLMONITOR_GITHUB_WEBHOOK_SECRET","")
    require(url and secret,"PRIVATE_CONFIG_MISSING")
    c=os.environ["TARGET_CABINET"];client=os.environ["SELECTED_OZON_CLIENT"];key=os.environ["SELECTED_OZON_KEY"]
    body=collect(c,client,key,os.environ.get("EXPECTED_CLIENT_SHA256"))
    send(body,url,secret,client)
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("PRIVATE_QUERY_BLOCKED="+(str(e) if isinstance(e,Gate) and str(e).replace("_","").isalnum() and len(str(e))<60 else type(e).__name__),flush=True)
        raise SystemExit(1)
