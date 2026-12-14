"""One-time owner-only deployment. No business data or credentials in logs or Git."""
import hashlib, json, os, pathlib, re, sys, urllib.parse, urllib.request, urllib.error
ROOT=pathlib.Path(__file__).resolve().parents[1]
EXPECTED="360e272e57d4489ba27003e50956fcf05b2fe619f351178bbe21ae6907102c85"
API="https://script.googleapis.com/v1"
DRIVE="https://www.googleapis.com/drive/v3"
def request(url, method="GET", data=None, token=None, phase="request", form=False):
    headers={"Accept":"application/json"}
    if token: headers["Authorization"]="Bearer "+token
    body=None
    if data is not None:
        headers["Content-Type"]="application/x-www-form-urlencoded" if form else "application/json"
        body=(urllib.parse.urlencode(data) if form else json.dumps(data,ensure_ascii=False)).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(url,method=method,data=body,headers=headers),timeout=45) as response:
            return json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{phase}: HTTP {error.code}") from None
    except Exception as error:
        raise RuntimeError(f"{phase}: {type(error).__name__}") from None
def same(value):
    return bool(value) and hashlib.sha256(value.encode()).hexdigest()==EXPECTED
def main():
    conf=json.loads(os.environ["CLASPRC_JSON"])
    cred=(conf.get("tokens") or {}).get("default") or conf.get("token") or conf
    settings=conf.get("oauth2ClientSettings") or {}
    client=cred.get("client_id") or settings.get("clientId")
    secret=cred.get("client_secret") or settings.get("clientSecret")
    refresh=cred.get("refresh_token")
    if not all([client,secret,refresh]): raise RuntimeError("OAuth configuration incomplete")
    auth=request("https://oauth2.googleapis.com/token","POST",{"client_id":client,"client_secret":secret,"refresh_token":refresh,"grant_type":"refresh_token"},phase="OAuth refresh",form=True)
    token=auth.get("access_token")
    if not token: raise RuntimeError("OAuth returned no token")
    print("OAUTH_REFRESH_OK",flush=True)
    def api(path,method="GET",data=None,phase="Apps Script"):
        return request(API+path,method,data,token,phase)
    did="AKfycbwYfMTdjE6PAPPsZeR83Bx7V2AHpjcTnEXY9yRC5LUf2TbvE99ie3JvCCGvWTua51UG"
    q="trashed = false and mimeType = 'application/vnd.google-apps.script' and name = 'MARKETPLACE OS — Private v0.1'"
    sid=None
    page=None
    for _ in range(10):
        params={"q":q,"fields":"files(id,name),nextPageToken","pageSize":100}
        if page: params["pageToken"]=page
        listing=request(DRIVE+"/files?"+urllib.parse.urlencode(params),token=token,phase="Discover standalone project")
        for file in listing.get("files",[]):
            candidate=file["id"]
            try:
                meta=api("/projects/"+candidate)
                if meta.get("parentId") or meta.get("title")!="MARKETPLACE OS — Private v0.1": continue
                old=api("/projects/"+candidate+"/deployments/"+did)
                if old.get("deploymentId")==did: sid=candidate; break
            except RuntimeError: continue
        if sid: break
        page=listing.get("nextPageToken")
        if not page: break
    if not sid: raise RuntimeError("Existing isolated deployment identity not established; no changes")
    def verify(dep):
        a=[x["webApp"] for x in dep.get("entryPoints",[]) if x.get("entryPointType")=="WEB_APP"]
        return len(a)==1 and a[0].get("entryPointConfig")=={"access":"MYSELF","executeAs":"USER_ACCESSING"} and a[0].get("url","").endswith("/"+did+"/exec")
    if not verify(old): raise RuntimeError("Existing deployment security not confirmed")
    previous=api("/projects/"+sid+"/content")
    found={f["name"]:f for f in previous["files"]}
    matches=re.findall(r'"([A-Za-z0-9_-]{30,})"',found["Code"]["source"])
    source=next((x for x in matches if same(x)),None)
    if not source: raise RuntimeError("Source identity not confirmed")
    manifest=json.loads((ROOT/"appsscript.json").read_text())
    assert manifest["webapp"]=={"access":"MYSELF","executeAs":"USER_ACCESSING"}
    assert manifest["oauthScopes"]==["https://www.googleapis.com/auth/spreadsheets.readonly"]
    code=(ROOT/"Code.gs").read_text()
    needle="PropertiesService.getScriptProperties().getProperty('MASTER_SHEET_ID')"
    assert code.count(needle)==1
    code=code.replace(needle,"("+needle+" || "+json.dumps(source)+")")
    penalty_hash="c6039b7b4e83513249e608445983ea6dc3ad8dd58fab9f396ace60df13a50906"
    penalty_id=None
    try:
        pq="trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and (name contains 'штраф' or name contains 'Штраф')"
        page=None
        for _ in range(10):
            params={"q":pq,"fields":"files(id),nextPageToken","pageSize":100,"supportsAllDrives":"true","includeItemsFromAllDrives":"true"}
            if page: params["pageToken"]=page
            listing=request(DRIVE+"/files?"+urllib.parse.urlencode(params),token=token,phase="Penalty source discovery")
            penalty_id=next((x["id"] for x in listing.get("files",[]) if hashlib.sha256(x["id"].encode()).hexdigest()==penalty_hash),None)
            if penalty_id: break
            page=listing.get("nextPageToken")
            if not page: break
    except RuntimeError: pass
    if penalty_id:
        needle2="PropertiesService.getScriptProperties().getProperty('PENALTIES_SHEET_ID')"
        assert code.count(needle2)==1
        code=code.replace(needle2,"("+needle2+" || "+json.dumps(penalty_id)+")")
        print("PENALTY_SOURCE_VERIFIED",flush=True)
    else: print("PENALTY_SOURCE_NOT_CONFIRMED",flush=True)
    content={"files":[{"name":"appsscript","type":"JSON","source":json.dumps(manifest)},{"name":"Code","type":"SERVER_JS","source":code},{"name":"Index","type":"HTML","source":(ROOT/"Index.html").read_text()}]}
    endpoint="/projects/"+sid+"/deployments/"+did
    oldconfig=old["deploymentConfig"]
    api("/projects/"+sid+"/content","PUT",content,phase="Push isolated version")
    pulled=api("/projects/"+sid+"/content")
    actual={f["name"]:f["source"] for f in pulled["files"]}
    assert "function enrich" in actual["Code"] and source in actual["Code"]
    assert json.loads(actual["appsscript"])["webapp"]==manifest["webapp"]
    version=api("/projects/"+sid+"/versions","POST",{"description":"Marketplace OS v0.3 read-only sources, internal audit history"})
    newconfig={"versionNumber":version["versionNumber"],"manifestFileName":"appsscript","description":"Private owner-only web application v0.3"}
    try:
        api(endpoint,"PUT",{"deploymentConfig":newconfig},phase="Update isolated deployment")
        confirmed=api(endpoint)
        assert verify(confirmed) and confirmed["deploymentConfig"]["versionNumber"]==version["versionNumber"]
        url="https://script.google.com/macros/s/"+did+"/exec"
        try:
            with urllib.request.urlopen(url,timeout=30) as resp:
                if "Операционный центр · только чтение" in resp.read(250000).decode("utf-8","replace"): raise RuntimeError("Anonymous application exposure")
        except urllib.error.HTTPError as e:
            if e.code not in (401,403,404): raise
        print("OWNER_ONLY_VERSION_UPDATE_VERIFIED",flush=True)
        print("MARKETPLACE_OS_URL="+url,flush=True)
    except Exception:
        api(endpoint,"PUT",{"deploymentConfig":{k:v for k,v in oldconfig.items() if k in ("versionNumber","manifestFileName","description")}},phase="Restore previous isolated deployment")
        print("ROLLBACK_PREVIOUS_VERSION",flush=True)
        raise
if __name__=="__main__":
    try: main()
    except Exception as exc:
        print("UPDATE_FAILED: "+(str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__),file=sys.stderr,flush=True)
        sys.exit(1)
