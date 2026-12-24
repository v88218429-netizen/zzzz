"""Execute only the reviewed DOM PLAN_ONLY source prefix, never normal publication.
No source script duplicate, no embedded private deployment ID; exact code digest pinned.
"""
from __future__ import annotations
import ast,hashlib,os,re,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
WF=ROOT/".github/workflows/ozon-summary-orders-sync.yml"
DIGEST="75bb10bd436af5623a63f68b5ca30247806acdc173c6479288b84f40aca73f0e"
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
    # Strip all following normal publish/finance code, not just rely on an env flag.
    return compile(ast.Module(body=tree.body[:i+1],type_ignores=[]),"<reviewed-dom-plan-prefix>","exec")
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
    os.environ.update(WEBAPP_DEPLOYMENT_ID=ids[0],ATOMIC_PLAN_ONLY="true",ATOMIC_ONCE="false",TARGET_CABINET="1",TARGET_STORE="ДОМ",
                      RESUME_STORE="ДОМ",RESUME_PHASE="source",RESUME_ATTEMPT="0",RESUME_SOURCE_KEY="")
    os.environ["SCHEMA_PROBE_REQUEST"]="false"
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
