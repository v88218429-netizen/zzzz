"""Selected archived traffic to existing private owner 04 route. No raw stdout/artefacts or retries."""
import csv,hashlib,io,json,os,pathlib,re,sys,tarfile,urllib.request,urllib.error,urllib.parse
from wb_selected_traffic_archive_probe import ALIASES,DAYS,extract
from wb_closed_traffic_archive_probe import SCHEMAS
HEX=re.compile(r"^[a-f0-9]{64}$")
def compact(x):return json.dumps(x,ensure_ascii=False,separators=(",",":"))
def prepare(read_member,scope,archive_sha,mode,expected_plan="",expected_source=""):
    if scope not in ALIASES or mode not in {"PLAN_ONLY","APPLY_SCOPED"} or not HEX.fullmatch(archive_sha):raise ValueError("SCOPE")
    if mode=="PLAN_ONLY" and (expected_plan or expected_source):raise ValueError("PLAN_MODE")
    if mode=="APPLY_SCOPED" and not (HEX.fullmatch(expected_plan) and HEX.fullmatch(expected_source)):raise ValueError("APPLY_PROOF")
    prior=extract(read_member,scope)
    if any(v["missing_datasets"] for v in prior["coverage"].values()):raise ValueError("DATE_SCOPE")
    alias=ALIASES[scope];status=json.loads(read_member("status.json"));observed=status["finishedAt"]
    rows={}
    for name,(filename,cols) in SCHEMAS.items():
        inp=csv.DictReader(io.StringIO(read_member(filename)))
        if not set(cols)<=set(inp.fieldnames or []):raise ValueError("SCHEMA")
        rows[name]=[[r[k] for k in cols] for r in inp if r["shop"]==alias and r["date"] in DAYS]
        if not rows[name]:raise ValueError("SOURCE_EMPTY")
    d=hashlib.sha256(compact([alias,observed,archive_sha,rows]).encode()).hexdigest()
    if expected_source and d!=expected_source:raise ValueError("SOURCE_CHANGED")
    body={"action":"publish_wb_traffic","selected_daily_repair":True,"store_alias":alias,"mode":mode,
          "sync_status":{"ok":status.get("ok") is True,"finishedAt":observed,"shops":{alias:{"ok":True}}},
          "datasets":rows,"source_digest":d,"archive_sha256":archive_sha}
    if expected_plan:body["expected_plan"]=expected_plan
    return body
def archive_prepare(path,scope,mode,expected_plan="",expected_source=""):
    sha=hashlib.sha256(path.read_bytes()).hexdigest()
    with tarfile.open(path,mode="r:gz") as a:
        members={}
        for m in a.getmembers():
            p=pathlib.PurePosixPath(m.name)
            if p.is_absolute() or ".." in p.parts or not (m.isfile() or m.isdir()):raise ValueError("UNSAFE_ARCHIVE")
            if m.isfile() and len(p.parts)>=2 and p.parts[-2]=="traffic":
                if p.name in members:raise ValueError("DUP_ARCHIVE")
                members[p.name]=m
        def read(name):
            m=members[name]
            if m.size>90_000_000:raise ValueError("SIZE")
            with a.extractfile(m) as f:return f.read().decode("utf-8-sig")
        return prepare(read,scope,sha,mode,expected_plan,expected_source)
class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        p=urllib.parse.urlparse(newurl)
        if p.scheme!="https" or p.hostname!="script.googleusercontent.com" or p.port not in (None,443) or code not in (301,302,303):raise ValueError("REDIRECT")
        return urllib.request.Request(newurl,method="GET",headers={"Accept":"application/json"})
def main():
    if len(sys.argv)!=4:raise ValueError("ARGS")
    source,scope,mode=sys.argv[1:]
    body=archive_prepare(pathlib.Path(source),scope,mode,os.getenv("EXPECTED_PLAN",""),os.getenv("EXPECTED_SOURCE",""))
    token=os.environ.get("WEBHOOK_SECRET","")
    if not token:raise ValueError("AUTH")
    cfg=(pathlib.Path(__file__).resolve().parents[1]/".github/workflows/wb-traffic-github-sync.yml").read_text()
    ids=re.findall(r"^\s+WEBAPP_DEPLOYMENT_ID:\s*(AKfy[A-Za-z0-9_-]+)\s*$",cfg,re.MULTILINE)
    if len(ids)!=1:raise ValueError("EXISTING_BRIDGE")
    body["token"]=token
    req=urllib.request.Request("https://script.google.com/macros/s/"+ids[0]+"/exec",method="POST",data=compact(body).encode(),headers={"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.build_opener(Redirect()).open(req,timeout=355) as response:
            result=json.load(response)
    except urllib.error.HTTPError as ex:raise RuntimeError("HTTP_"+str(ex.code)) from None
    except (urllib.error.URLError,TimeoutError,OSError,ValueError):raise RuntimeError("AMBIGUOUS_RESPONSE_NO_RETRY") from None
    if not (isinstance(result,dict) and result.get("ok") is True and result.get("selected_daily_repair") is True and result.get("scope")==body["store_alias"] and result.get("source_digest")==body["source_digest"] and HEX.fullmatch(str(result.get("plan_key","")))):raise ValueError("RECEIPT_SCOPE")
    for k in ("planned_days","preserved_existing_days","blocked_non_tail_days"):
        if not isinstance(result.get(k),list) or any(x not in DAYS for x in result[k]):raise ValueError("RECEIPT_DATES")
    if mode=="PLAN_ONLY" and result.get("native_writes")!=0:raise ValueError("PLAN_WROTE")
    if mode=="APPLY_SCOPED" and (result.get("readback") is not True or result.get("plan_key")!=body["expected_plan"] or result.get("native_writes")!=len(result["planned_days"])*(18 if body["store_alias"]=="aa" else 17)):raise ValueError("READBACK_REQUIRED")
    print("WB_SELECTED_TRAFFIC_REPAIR_RECEIPT="+compact({k:result.get(k) for k in ("scope","source_digest","plan_key","observed_at","planned_days","preserved_existing_days","blocked_non_tail_days","native_writes","readback")}))
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("WB_SELECTED_TRAFFIC_REPAIR_FAILED_NO_RETRY class="+type(e).__name__);sys.exit(1)
