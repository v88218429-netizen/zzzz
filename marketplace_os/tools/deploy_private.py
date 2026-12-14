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
    # First derive the bound parent of the existing production script via READ ONLY metadata.
    source=None
    try:
        old=(ROOT.parent/".github/workflows/wb-os-deploy-k2.yml").read_text()
        match=re.search(r'SCRIPT_ID:\s*"([A-Za-z0-9_-]+)"',old)
        if match:
            oldmeta=api("/projects/"+match.group(1),phase="Existing project metadata (read-only)")
            if same(oldmeta.get("parentId")): source=oldmeta["parentId"]
    except Exception:
        pass
    if not source:
        try:
            q="trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and name = 'Остатки v.1 27июля'"
            url=DRIVE+"/files?"+urllib.parse.urlencode({"q":q,"fields":"files(id),nextPageToken","pageSize":100,"supportsAllDrives":"true","includeItemsFromAllDrives":"true"})
            response=request(url,token=token,phase="Source discovery")
            source=next((x["id"] for x in response.get("files",[]) if same(x.get("id"))),None)
        except RuntimeError:
            pass
    if not source: raise RuntimeError("Exact source ID could not be verified; no project created")
    print("EXACT_SOURCE_ID_VERIFIED",flush=True)
    manifest=json.loads((ROOT/"appsscript.json").read_text())
    assert manifest["webapp"]=={"access":"MYSELF","executeAs":"USER_ACCESSING"}
    assert manifest["oauthScopes"]==["https://www.googleapis.com/auth/spreadsheets.readonly"]
    code=(ROOT/"Code.gs").read_text()
    needle="PropertiesService.getScriptProperties().getProperty('MASTER_SHEET_ID')"
    assert code.count(needle)==1
    code=code.replace(needle,"("+needle+" || "+json.dumps(source)+")")
    # New standalone project only. Never pass the existing source project ID to a mutation.
    project=api("/projects","POST",{"title":"MARKETPLACE OS — Private v0.1"},phase="Create isolated project")
    sid=project.get("scriptId")
    if not sid or project.get("parentId"): raise RuntimeError("Standalone project creation not confirmed")
    print("STANDALONE_PROJECT_CREATED",flush=True)
    content={"files":[{"name":"appsscript","type":"JSON","source":json.dumps(manifest)},{"name":"Code","type":"SERVER_JS","source":code},{"name":"Index","type":"HTML","source":(ROOT/"Index.html").read_text()}]}
    api("/projects/"+sid+"/content","PUT",content,phase="Push new project")
    verify=api("/projects/"+sid+"/content",phase="Pullback verification")
    found={f["name"]:f for f in verify.get("files",[])}
    assert json.loads(found["appsscript"]["source"])["webapp"]==manifest["webapp"]
    assert source in found["Code"]["source"] and "function loadDashboard" in found["Code"]["source"]
    print("CODE_PULLBACK_OK",flush=True)
    version=api("/projects/"+sid+"/versions","POST",{"description":"Marketplace OS v0.1 isolated read-only"},phase="Version")
    deployment=api("/projects/"+sid+"/deployments","POST",{"versionNumber":version["versionNumber"],"manifestFileName":"appsscript","description":"Private owner-only web application"},phase="Deployment")
    did=deployment.get("deploymentId")
    if not did: raise RuntimeError("Deployment ID missing")
    confirmed=api("/projects/"+sid+"/deployments/"+did,phase="Deployment verification")
    apps=[e["webApp"] for e in confirmed.get("entryPoints",[]) if e.get("entryPointType")=="WEB_APP" and "webApp" in e]
    if len(apps)!=1 or apps[0].get("entryPointConfig",{}).get("access")!="MYSELF" or apps[0].get("entryPointConfig",{}).get("executeAs")!="USER_ACCESSING":
        # Revoke ONLY the newly created deployment if authorization is not as requested.
        api("/projects/"+sid+"/deployments/"+did,"DELETE",phase="Revoke unverified new deployment")
        raise RuntimeError("Owner-only deployment policy not confirmed; newly created deployment revoked")
    url=apps[0].get("url","")
    if not url.startswith("https://script.google.com/"): raise RuntimeError("Unexpected deployment URL")
    print("OWNER_ONLY_DEPLOYMENT_VERIFIED",flush=True)
    # Verify an unauthenticated request does not return the application HTML.
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"Mozilla/5.0"}),timeout=30) as resp:
            body=resp.read(250000).decode("utf-8","replace")
            if "Операционный центр · только чтение" in body:
                api("/projects/"+sid+"/deployments/"+did,"DELETE",phase="Revoke unexpected public deployment")
                raise RuntimeError("Unauthenticated HTML served; deployment revoked")
            print("ANONYMOUS_APP_NOT_SERVED",flush=True)
    except urllib.error.HTTPError as e:
        if e.code in (401,403,404): print("ANONYMOUS_ACCESS_REJECTED",flush=True)
        else: print("ANONYMOUS_HTTP_CHECK_INCONCLUSIVE",flush=True)
    except urllib.error.URLError:
        print("ANONYMOUS_HTTP_CHECK_INCONCLUSIVE",flush=True)
    # The URL is NOT a credential: Google enforces verified owner-only access. No source IDs, keys or values are printed.
    print("MARKETPLACE_OS_URL="+url,flush=True)
if __name__=="__main__":
    try: main()
    except Exception as exc:
        # Never emit response bodies, stack locals, secrets or source identifiers.
        print("DEPLOY_FAILED: "+(str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__),file=sys.stderr,flush=True)
        sys.exit(1)
