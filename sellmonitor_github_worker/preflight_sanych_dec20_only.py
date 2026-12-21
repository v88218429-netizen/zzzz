"""One guarded owner deployment; no shared /exec redeploy and no credential output."""
import json, os, re, shutil, tempfile
from pathlib import Path
from sanych_vendor_readonly_envelope_patch import patch
from release_sanych_ingress import invoke, get_version, snapshot, worker_path
from release_sanych_driver_head import no_writer

def note(event,*items):
    print(event+'='+(';'.join(map(str,items))),flush=True)

def safe_run():
    if os.environ.get('GITHUB_REPOSITORY')!='v88218429-netizen/zzzz' or os.environ.get('GITHUB_REF')!='refs/heads/fix/sanych-dec20-vendor-dry-only':
        raise RuntimeError('unexpected_repo')
    config=Path('.github/workflows/sellmonitor-github-deploy.yml').read_text()
    script=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    stable=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",config).group(1)
    if not no_writer():raise RuntimeError('publisher_active')
    with tempfile.TemporaryDirectory(prefix='isolated-sanych-') as name:
        base=Path(name)
        def pull(label,version=None):
            d=base/label
            d.mkdir()
            (d/'.clasp.json').write_text(json.dumps({'scriptId':script,'rootDir':'.'}))
            invoke(['clasp','pull']+([] if version is None else ['--versionNumber',str(version)]),d)
            return d
        release=os.environ['GITHUB_RUN_ID']+'-'+os.environ['GITHUB_RUN_ATTEMPT']
        live=pull('head')
        before=snapshot(live)
        stable_version=get_version(stable,live)
        if stable_version!=639:raise RuntimeError('stable_version_changed')
        source_frozen=snapshot(pull('protected_source_version',644))
        if snapshot(pull('prior_restored_head',649))!=before:raise RuntimeError('overnight_source_head_mismatch')
        of_stable=snapshot(pull('stable',stable_version))
        stage=base/'candidate'
        shutil.copytree(live,stage)
        w=worker_path(stage)
        w.write_text(patch(w.read_text(),script))
        node=base/'syntax.js'
        node.write_bytes(w.read_bytes())
        invoke(['node','--check',str(node)],stage)
        after=snapshot(stage)
        if {p for p in set(before)|set(after) if before.get(p)!=after.get(p)}!={str(w.relative_to(stage))}:
            raise RuntimeError('scope_diff')
        versions=invoke(['clasp','list-versions'],live).decode()
        if not 0<len(re.findall(r'(?m)^\s*\d+\s+-',versions))<198:raise RuntimeError('version_capacity')
        if not no_writer() or get_version(stable,live)!=stable_version or snapshot(pull('pre_backup'))!=before:
            raise RuntimeError('preflight_race')
        if snapshot(pull('backup_recheck',649))!=before or snapshot(pull('overnight_recheck',644))!=source_frozen:
            raise RuntimeError('immutable_readback_changed')
        note('SANYCH_DEC20_DRY_PROOF','stable:639','head_backup:649','protected:644','candidate_validated','zero_source_calls','zero_project_writes')

if __name__=='__main__':
    try:safe_run()
    except Exception as e:
        msg=str(e)
        note('SANYCH_DEC20_DRY_STOP',msg if re.fullmatch(r'[a-z_]{1,90}',msg) else type(e).__name__)
        raise SystemExit(1)
