"""Execute only the reviewed DOM PLAN_ONLY source prefix, never normal publication.
No source script duplicate, no embedded private deployment ID; exact code digest pinned.
"""
from __future__ import annotations
import ast,hashlib,os,re,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
WF=ROOT/".github/workflows/ozon-summary-orders-sync.yml"
# Re-reviewed: source timeout adaptation and explicit-empty fence; PLAN_ONLY has current_orders_only=false.
DIGEST="9d06258348464dcaaaf60c9b42c69ba36a5bdca58295c0d5b3f6198e09dc8568"
def load_plan():
    text=WF.read_text()
    step=text.index("      - name: Fetch Ozon Seller API pages, publish and verify this cabinet")
    marker="          python - <<'PY'\n"
    start=text.index(marker,step)+len(marker)
    end=text.index("\n          PY",start)
    raw=text[start:end]
    code="\n".join(line[10:] if line.startswith(" "*10) else line for line in raw.split("\n"))+"\n"
    if hashlib.sha256(code.encode()).hexdigest()!=DIGEST:raise RuntimeError("ATOMIC_PLAN_REVIEW_DIGEST")
    tree=ast.parse(code)
    candidates=[i for i,n in enumerate(tree.body) if isinstance(n,ast.If) and "OZA_PRIVATE_PLAN_SOURCE_SCOPE" in ast.unparse(n)]
    if len(candidates)!=1:raise RuntimeError("ATOMIC_PLAN_BRANCH")
    i=candidates[0];branch=ast.unparse(tree.body[i])
    if not all(token in branch for token in ("atomic_plan_only","ozon_light_orders_atomic_plan","PLAN_ONLY","native_write","raise SystemExit(0)")):
        raise RuntimeError("ATOMIC_PLAN_GUARD")
    # Strip the explicitly named current-day live pilot before compiling the
    # read-only prefix, as well as all following regular orders/finance code.
    prefix=tree.body[:i+1]
    pilots=[n for n in prefix if isinstance(n,ast.If) and isinstance(n.test,ast.Name) and n.test.id in {"dom_current_atomic_pilot","current_orders_only"}]
    by_name={n.test.id:n for n in pilots}
    if len(pilots)!=2 or set(by_name)!={"dom_current_atomic_pilot","current_orders_only"} or "ozon_dom_current_atomic_orders" not in ast.unparse(by_name["dom_current_atomic_pilot"]) or not all(token in ast.unparse(by_name["current_orders_only"]) for token in ("ozon_current_atomic_orders","ozon_current_atomic_orders_receipt","ATOMIC_PILOT","READBACK_ONLY")):
        raise RuntimeError("ATOMIC_PILOT_STRIP_GUARD")
    accepted=[n for n in prefix if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='accepted_actions']
    if len(accepted)!=1 or ast.literal_eval(accepted[0].value)!={'publish_ozon_api_orders','publish_ozon_summary_orders'}:raise RuntimeError('ATOMIC_ACCEPTED_ACTION_STRIP_GUARD')
    prefix=[n for n in prefix if n not in pilots and n not in accepted]
    module=ast.Module(body=prefix,type_ignores=[])
    forbidden={"ozon_dom_current_atomic_orders","ozon_current_atomic_orders","ozon_current_atomic_orders_receipt","ATOMIC_PILOT","publish_ozon_api_orders","publish_ozon_summary_orders","publish_ozon_api_finance"}
    if any(isinstance(n,ast.Constant) and isinstance(n.value,str) and n.value in forbidden for n in ast.walk(module)):
        raise RuntimeError("ATOMIC_LIVE_ACTION_IN_READONLY_PREFIX")
    return compile(module,"<reviewed-dom-plan-prefix>","exec")
def main():
    code=load_plan()
    if sys.argv[1:]==["--check"]:
        print("OZA_REVIEWED_PLAN_PREFIX_COMPILE=PASS")
        return
    if sys.argv[1:] or os.environ.get("INTEGRATED_DOM_ATOMIC_ARMED")!="yes":raise RuntimeError("ATOMIC_PROBE_NOT_ARMED")
    ids=re.findall(r"^\s+WEBAPP_DEPLOYMENT_ID:\s*([A-Za-z0-9_-]+)\s*$",WF.read_text(),re.MULTILINE)
    if len(ids)!=1:raise RuntimeError("ATOMIC_BRIDGE_CONFIG")
    if not all(os.environ.get(k) for k in ("WEBHOOK_SECRET","OZON_DOM_CLIENT_ID","OZON_DOM_API_KEY","GITHUB_OUTPUT","GITHUB_STEP_SUMMARY")):
        raise RuntimeError("ATOMIC_PRIVATE_CONFIG")
    os.environ.update(WEBAPP_DEPLOYMENT_ID=ids[0],ATOMIC_PLAN_ONLY="true",TARGET_CABINET="1",TARGET_STORE="ДОМ",
                      RESUME_STORE="ДОМ",RESUME_PHASE="source",RESUME_ATTEMPT="0",RESUME_SOURCE_KEY="")
    os.environ["SCHEMA_PROBE_REQUEST"]="false"
    os.environ["DOM_CURRENT_ATOMIC_PILOT"]="false"
    os.environ["CURRENT_ORDERS_ONLY"]="false"
    os.environ.pop("OZON_HOZYAYUSHKA_CLIENT_ID",None);os.environ.pop("OZON_HOZYAYUSHKA_API_KEY",None)
    try:exec(code,{"__name__":"__main__"})
    except SystemExit as exc:
        if exc.code==0:return
        # The reviewed source prefix deliberately emits only allowlisted status codes.
        code=exc.code
        if isinstance(code,str) and re.fullmatch(r"[A-Z0-9_]+",code):print("OZA_INTEGRATED_PLAN_BLOCKED="+code,flush=True)
        else:print("OZA_INTEGRATED_PLAN_BLOCKED=SOURCE_REFUSED",flush=True)
        raise SystemExit(1) from None
    raise RuntimeError("ATOMIC_PLAN_DID_NOT_EXIT")
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("OZA_INTEGRATED_PLAN_BLOCKED="+(str(e) if isinstance(e,RuntimeError) and re.fullmatch(r"ATOMIC_[A-Z0-9_]+",str(e)) else type(e).__name__),flush=True)
        sys.exit(1)
