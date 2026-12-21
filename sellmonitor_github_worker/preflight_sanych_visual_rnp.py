"""Read-only comparison of Apps Script HEAD and pinned web version for RNP repair."""
import os
from pathlib import Path
import tempfile
import re
import hashlib
import json
import difflib

from release_sanych_ingress import invoke, get_version, snapshot, worker_path, source_function, check_bridge
from patch_sanych_visual_rnp import patch_worker

ROOT=Path.cwd()

def spans(code):
    pattern = re.compile(r"(?m)^function\s+([A-Za-z_$][\w$]*)\(")
    rows=code.splitlines(keepends=True)
    offsets=[0]
    for row in rows:
        offsets.append(offsets[-1]+len(row))
    hits=list(pattern.finditer(code))
    out={}
    for i, match in enumerate(hits):
        next_start=hits[i+1].start() if i+1<len(hits) else len(code)
        out[match.group(1)]=hashlib.sha256(code[match.start():next_start].encode()).hexdigest()
    return out

def stripped_worker(raw):
    function=source_function(raw)
    return raw.replace(function,b"\nfunction sellmonitorGithubMaybeSyncInnerFinance_(...){/* ignored for comparison */}\n",1)

def run():
    config=(ROOT/".github/workflows/sellmonitor-github-deploy.yml").read_text()
    script=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    endpoint=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",config).group(1)
    secret=os.environ["WEBHOOK_SECRET"]
    with tempfile.TemporaryDirectory(prefix="sanych-rnp-baseline-") as temp:
        t=Path(temp)
        def pull(n,v=None):
            p=t/n
            p.mkdir()
            (p/".clasp.json").write_text(json.dumps({"scriptId":script,"rootDir":"."}))
            invoke(["clasp","pull"]+([] if v is None else ["--versionNumber",str(v)]),p)
            if not (p/"appsscript.json").is_file(): raise RuntimeError("manifest missing")
            return p
        live=pull("head")
        prior=get_version(endpoint,live)
        pinned=pull("stable",prior)
        check_bridge(endpoint,secret)
        paths=[worker_path(live),worker_path(pinned)]
        content=[p.read_bytes() for p in paths]
        for tag,raw in zip(("head","stable"),content):
            v=raw.decode()
            patch=patch_worker(v)
            code=t/(tag+".js")
            code.write_text(patch)
            invoke(["node","--check",str(code)])
            print(f"SANYCH_VISUAL_{tag.upper()}_PATCH_SYNTAX=ok")
        head,stable=snapshot(live),snapshot(pinned)
        files_changed={name for name in set(head)|set(stable) if head.get(name)!=stable.get(name)}
        worker_names={str(paths[0].relative_to(live)),str(paths[1].relative_to(pinned))}
        manifest_head=json.loads((live/"appsscript.json").read_text())
        manifest_stable=json.loads((pinned/"appsscript.json").read_text())
        changed_manifest_keys=sorted(key for key in manifest_head.keys()|manifest_stable.keys()
                                     if manifest_head.get(key)!=manifest_stable.get(key))
        manifest_semantic=not changed_manifest_keys
        safe_manifest_keys={"timeZone","dependencies","exceptionLogging","oauthScopes","executionApi","webapp","runtimeVersion","urlFetchWhitelist","addOns"}
        harmless_web_config=all(keys in {"executionApi","webapp"} for keys in changed_manifest_keys)
        web_shape_no_runtime=all(not isinstance(manifest.get(k),dict) or
                                 set(manifest[k])<={"executeAs","access"}
                                 for manifest in (manifest_head,manifest_stable) for k in ("executionApi","webapp"))
        other_files=files_changed-worker_names
        if manifest_semantic:
            other_files.discard("appsscript.json")
        d1=manifest_head.get("dependencies") or {}
        d2=manifest_stable.get("dependencies") or {}
        def normalized_deps(d):
            out={}
            for key, value in d.items():
                if isinstance(value,list):
                    if value:out[key]=sorted(json.dumps(item,sort_keys=True) for item in value)
                elif value:
                    out[key]=value
            return out
        diff_dep_keys=sorted(key for key in d1.keys()|d2.keys()
                             if normalized_deps(d1).get(key)!=normalized_deps(d2).get(key))
        allowed_service_ids={"sheets","drive","calendar","gmail","script","analytics","bigquery"}
        def safe_advanced(d):
            return sorted((str(rec.get("serviceId")),str(rec.get("version")))
                          for rec in d.get("enabledAdvancedServices",[]) if rec.get("serviceId") in allowed_service_ids)
        a,b=(spans(stripped_worker(v).decode()) for v in content)
        differing={key for key in set(a)|set(b) if a.get(key)!=b.get(key)}
        public_names=set(spans((ROOT/"sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs").read_text()))
        print("SANYCH_VISUAL_BASELINE="+json.dumps({
            "stable_version":prior,
            "nonworker_semantic_delta_count":len(other_files),
            "stable_head_worker_identical_except_scoped_replay":stripped_worker(content[0])==stripped_worker(content[1]),
            "changed_functions_public_names":sorted(differing & public_names),
            "changed_functions_other_count":len(differing-public_names),
            "manifest_semantically_equal":manifest_semantic,
            "manifest_diff_keys_known": [key for key in changed_manifest_keys if key in safe_manifest_keys],
            "manifest_diff_keys_other_count": sum(key not in safe_manifest_keys for key in changed_manifest_keys),
            "only_deployment_attributes_differ": harmless_web_config and web_shape_no_runtime,
            "manifest_is_sole_nonworker_delta": other_files == {"appsscript.json"},
            "dependency_deltas_known_keys": [key for key in diff_dep_keys if key in {"enabledAdvancedServices","libraries"}],
            "dependency_deltas_other_count": sum(key not in {"enabledAdvancedServices","libraries"} for key in diff_dep_keys),
            "dependencies_equal_after_canonicalizing": normalized_deps(d1)==normalized_deps(d2),
            "head_advanced_google_services":safe_advanced(d1),
            "stable_advanced_google_services":safe_advanced(d2),
            "head_library_count":len(d1.get("libraries") or []),
            "stable_library_count":len(d2.get("libraries") or []),
        },sort_keys=True))
    print("SANYCH_VISUAL_BASELINE_READ_ONLY=yes")
if __name__=="__main__":
    try:
        run()
    except Exception as e:
        print("SANYCH_VISUAL_BASELINE_FAILED="+type(e).__name__)
        raise SystemExit(1) from None
