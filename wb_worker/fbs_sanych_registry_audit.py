"""Read-only tracked-code dependency inventory for Sanych active-book cutover.
No network, secrets, marketplace API, native sheet access, or code mutation.
Derive canonical identifier from existing registry, never print the identifier,
file contents or matching lines. Literal scan scope is exact tracked repository
bytes; dynamic/native formula/bound project dependencies remain separate.
"""
from pathlib import Path
import collections
import json
import re
import subprocess
import sys
import tempfile

SYMBOLS=("FBS_STATUS_POLL_BOOKS","sellmonitorGithubFbsStatusReadV1_","sellmonitorGithubFbsIngestBatchV1Core_",
         "sellmonitorGithubFbsRuntimeDiagnosticV1_","sellmonitorGithubFbsTargetHealthV1_","sellmonitorGithubFbsFormulaDiagnosticV1_",
         "sellmonitorGithubFbsFormulaRepairV1_","fbs_status_poll_candidates","fbs_status_poll_apply","fbs_status_watchdog",
         "fbs_ingest_batch","fbs_status_read","fbs_status_capacity_probe","WB_FBS_SUPPLY_DIRECT",
         "📦 FBS Заказы","🕘 История статусов")
def canonical_from_source(root):
    source=(root/"sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs").read_text()
    m=re.findall(r"const FBS_STATUS_POLL_BOOKS=Object\.freeze\(\{\s*SANYCH:'([A-Za-z0-9_-]{30,})'",source)
    if len(m)!=1:raise RuntimeError("REGISTRY_CANONICAL_AMBIGUOUS")
    return m[0]
def count_bytes(path,needles):
    # Streaming exact bytes; count boundary matches once without loading large
    # tracked media into memory. No interpretation of encrypted/packed content.
    width=max(len(x) for x in needles)-1
    counts=collections.Counter();tail=b""
    with path.open("rb") as f:
        while True:
            chunk=f.read(1024*1024)
            if not chunk:break
            block=tail+chunk
            for needle in needles:
                start=0
                while True:
                    p=block.find(needle,start)
                    if p<0:break
                    if p+len(needle)>len(tail):counts[needle]+=1
                    start=p+len(needle)
            tail=block[-width:] if width else b""
    return counts
def audit(root,canonical,files):
    needle=canonical.encode();symbols={s.encode():s for s in SYMBOLS}
    direct=[];consumers=[];skipped=[];scanned=0
    for name in files:
        p=root/name
        # Do not dereference symlinks or submodules/paths outside the checkout.
        safe_name=name.replace(canonical,"[canonical]")
        if p.is_symlink() or not p.is_file() or root.resolve() not in p.resolve().parents:
            skipped.append(safe_name);continue
        counts=count_bytes(p,(needle,*symbols));scanned+=1
        if counts[needle]:direct.append({"file":safe_name,"literal_count":counts[needle]})
        selected={label:counts[b] for b,label in symbols.items() if counts[b]}
        if selected:consumers.append({"file":safe_name,"symbol_counts":selected})
    return {"scope":"TRACKED_REPOSITORY_LITERAL_BYTES","tracked_files":len(files),"scanned_files":scanned,
            "direct_literal_files":direct,"direct_literal_count":sum(x["literal_count"] for x in direct),
            "symbolic_consumer_files":consumers,"skipped_nonregular":skipped,
            "complete_literal_scan":not skipped,
            "not_proven":["native external formulas/named ranges","bound Apps Script code/triggers/properties","dynamic aliases","packed/encrypted content"]}
def check():
    with tempfile.TemporaryDirectory() as d:
        root=Path(d);ident="SYNTHETIC_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        (root/"a.py").write_text("one "+ident+" fbs_ingest_batch "+ident)
        (root/"b.gs").write_bytes(b"x"*(1024*1024-5)+ident.encode()+b" fbs_status_read")
        r=audit(root,ident,["a.py","b.gs"])
        assert r["direct_literal_count"]==3 and r["complete_literal_scan"]
        assert ident not in json.dumps(r)
        assert r["symbolic_consumer_files"][0]["symbol_counts"]["fbs_ingest_batch"]==1
def run():
    root=Path(__file__).resolve().parents[1]
    canonical=canonical_from_source(root)
    files=subprocess.check_output(["git","ls-files","-z"],cwd=root).decode("utf-8").split("\x00")
    files=[f for f in files if f]
    result=audit(root,canonical,files)
    required={"sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs","sellmonitor_github_worker/patch_master.py","wb_os/apps_script/WB_FBS_SUPPLY_DIRECT.gs"}
    assert required.issubset({v["file"] for v in result["direct_literal_files"]})
    print("FBS_SANYCH_REGISTRY_AUDIT="+json.dumps(result,ensure_ascii=False),flush=True)
    if not result["complete_literal_scan"]:raise RuntimeError("REGISTRY_TRACKED_NONREGULAR")
if __name__=="__main__":
    try:
        if sys.argv[1:]==["--check"]:check()
        elif not sys.argv[1:]:run()
        else:raise RuntimeError("REGISTRY_MODE")
    except Exception as exc:
        v=str(exc);code=v if re.fullmatch(r"REGISTRY_[A-Z0-9_]{1,60}",v) else "UNCLASSIFIED"
        print("FBS_SANYCH_REGISTRY_AUDIT_BLOCKED="+json.dumps({"code":code}),flush=True)
        raise SystemExit(1) from None
