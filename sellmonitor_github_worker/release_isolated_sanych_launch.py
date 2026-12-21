"""One guarded owner deployment; no shared /exec redeploy and no credential output."""
import json, os, re, shutil, tempfile, time
from pathlib import Path
from urllib.request import Request, urlopen
from isolated_sanych_launch import patch
from release_sanych_ingress import invoke, get_version, snapshot, worker_path, check_bridge
from release_sanych_driver_head import make_version, no_writer, wait_for_writer

def note(event,*items):
    print(event+'='+(';'.join(map(str,items))),flush=True)

def post(deploy, body, timeout=60):
    url='https://script.google.com/macros/s/'+deploy+'/exec'
    req=Request(url,data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
    with urlopen(req,timeout=timeout) as response:
        raw=response.read(32769)
    if len(raw)>32768: raise RuntimeError('invalid_response_size')
    return json.loads(raw)

def safe_run():
    if os.environ.get('GITHUB_REPOSITORY')!='v88218429-netizen/zzzz':
        raise RuntimeError('unexpected_repo')
    if os.environ.get('GITHUB_REF')!='refs/heads/fix/sanych-source-20-exact-only':
        raise RuntimeError('unexpected_scope_branch')
    if os.environ.get('RECREATE_FROZEN')!='1' or os.environ.get('DRY_RUN')=='1' or os.environ.get('RESUME_EXISTING')=='1':
        raise RuntimeError('exact_20_single_scope_required')
    config=Path('.github/workflows/sellmonitor-github-deploy.yml').read_text()
    script=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    stable=re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)",config).group(1)
    secret=os.environ['WEBHOOK_SECRET']
    if not secret:raise RuntimeError('missing_auth')
    wait_for_writer()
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
        of_stable=snapshot(pull('stable',stable_version))
        check_bridge(stable,secret)
        stage=base/'candidate'
        shutil.copytree(live,stage)
        w=worker_path(stage)
        w.write_text(patch(w.read_text()))
        node=base/'syntax.js'
        node.write_bytes(w.read_bytes())
        invoke(['node','--check',str(node)],stage)
        after=snapshot(stage)
        if {p for p in set(before)|set(after) if before.get(p)!=after.get(p)}!={str(w.relative_to(stage))}:
            raise RuntimeError('scope_diff')
        recreate_frozen=os.environ.get('RECREATE_FROZEN')=='1'
        if os.environ.get('RESUME_EXISTING')=='1' or recreate_frozen:
            if stable_version!=639 or snapshot(pull('adopt_version',644))!=after:
                raise RuntimeError('adopt_candidate_mismatch')
            if not no_writer() or snapshot(pull('adopt_head_recheck'))!=before or get_version(stable,live)!=stable_version:
                raise RuntimeError('adopt_race')
            note('SANYCH_ISOLATED_EXISTING_ADOPTED','candidate:644','no_head_write')
            execute_candidate(live,644,stable,stable_version,secret,release if recreate_frozen else '50819469790-1',not recreate_frozen, (20,) if recreate_frozen else (15,))
            return
        versions=invoke(['clasp','list-versions'],live).decode()
        if not 0<len(re.findall(r'(?m)^\s*\d+\s+-',versions))<198:raise RuntimeError('version_capacity')
        if not no_writer() or get_version(stable,live)!=stable_version or snapshot(pull('pre_backup'))!=before:
            raise RuntimeError('preflight_race')
        if os.environ.get('DRY_RUN')=='1':
            note('SANYCH_ISOLATED_PREFLIGHT','tested','stable:'+str(stable_version),'no_write')
            return
        backup=make_version(live,'Sanych isolated launcher HEAD backup '+release)
        if snapshot(pull('backup',backup))!=before:raise RuntimeError('backup_readback')
        if not no_writer() or get_version(stable,live)!=stable_version or snapshot(pull('pre_candidate'))!=before:
            raise RuntimeError('candidate_race')
        try:
            invoke(['clasp','push','-f'],stage)
            if snapshot(pull('candidate_read'))!=after:raise RuntimeError('candidate_readback')
            candidate=make_version(stage,'Sanych isolated launcher pinned candidate '+release)
            if snapshot(pull('candidate_version',candidate))!=after:raise RuntimeError('candidate_version_readback')
        finally:
            current=snapshot(pull('restore_check'))
            if current not in (before,after):raise RuntimeError('independent_head_change_stop_without_overwrite')
            if current!=before:invoke(['clasp','push','-f'],live)
            if snapshot(pull('restored'))!=before:raise RuntimeError('head_restore_readback')
            if get_version(stable,live)!=stable_version or snapshot(pull('stable_after',stable_version))!=of_stable:
                raise RuntimeError('stable_independent_change')
            check_bridge(stable,secret)
            note('SANYCH_ISOLATED_HEAD_RESTORED','stable:'+str(stable_version),'backup:'+str(backup))
        if not no_writer():raise RuntimeError('publisher_active_before_dispatch')
        execute_candidate(live,candidate,stable,stable_version,secret,release,False,(15,))

def execute_candidate(live,candidate,stable,stable_version,secret,release,adopt_existing,days):
    title='Temporary Sanych one-store '+release
    def allocated():
        matches=[]
        for line in invoke(['clasp','list-deployments'],live).decode().splitlines():
            if not line.rstrip().endswith(' - '+title):continue
            match=re.match(r'^\s*-\s*(AKfy[A-Za-z0-9_-]+)\s*@\s*(\d+)\b',line)
            if match and int(match.group(2))==candidate and match.group(1)!=stable:matches.append(match.group(1))
        if len(matches)>1:raise RuntimeError('duplicate_dedicated_deployment')
        return matches[0] if matches else None
    deploy=None
    if not adopt_existing and allocated():raise RuntimeError('prior_same_release_exists')
    try:
        if adopt_existing:
            deploy=allocated()
        else:
            invoke(['clasp','deploy','-V',str(candidate),'-d',title],live)
            for _ in range(8):
                deploy=allocated()
                if deploy:break
                time.sleep(5)
        if not deploy:raise RuntimeError('dedicated_deployment_identity')
        if post(deploy,{'action':'sanych_isolated_ping'})!={'ok':False,'error':'request_refused'}:
            raise RuntimeError('anonymous_guard')
        if post(deploy,{'action':'sanych_isolated_ping','token':secret}).get('scope')!='sanych_wb':
            raise RuntimeError('authorized_guard')
        note('SANYCH_ISOLATED_BRIDGE_VERIFIED','version:'+str(candidate),'only_fixed_scope')
        for n in days:
            if not no_writer():raise RuntimeError('publisher_active_before_date')
            day=f'2026-12-{n}'
            def one_request():
                if not no_writer():raise RuntimeError('publisher_active_before_date')
                try:
                    rr=post(deploy,{'action':'sanych_isolated_tick','token':secret,'date':day},150)
                except Exception:
                    note('SANYCH_ISOLATED_TRANSPORT','date:'+day,'outcome_unknown','no_retry')
                    raise RuntimeError('execution_outcome_unknown')
                if rr.get('requested_date')!=day or rr.get('store')!='sanych_wb':
                    raise RuntimeError('response_scope')
                return rr
            r=one_request()
            # Retry a known unattempted lease rejection once, never an ambiguous request.
            if r.get('reason')=='inner_finance_lease_busy' and r.get('attempted') is False:
                remaining=r.get('lease_remaining_ms')
                if not isinstance(remaining,int) or not 1<=remaining<=8*60000:raise RuntimeError('unverified_lease_expiry')
                delay=(remaining+999)//1000+12
                note('SANYCH_ISOLATED_LEASE_WAIT','date:'+day,'bounded_wait_seconds:'+str(delay))
                time.sleep(delay)
                r=one_request()
            note('SANYCH_ISOLATED_DATE','date:'+day,'attempted:'+str(r['attempted']).lower(),
                  'ok:'+str(r['ok']).lower(),'partial:'+str(r['partial']).lower(),
                  'wrote_fact_rows:'+str(r['finance_rows']>0).lower(),'reason:'+r.get('reason','none'))
            if r.get('attempted') and n!=days[-1]:time.sleep(64)
            if r.get('reason') in ('inner_finance_lease_busy','shared_gateway_lock_busy'):
                raise RuntimeError('existing_source_lease_stop')
    finally:
        deploy=deploy or allocated()
        if deploy:
            invoke(['clasp','undeploy',deploy],live)
            for _ in range(8):
                if not allocated():break
                time.sleep(5)
            if allocated() or get_version(stable,live)!=stable_version:raise RuntimeError('endpoint_revocation_readback')
            note('SANYCH_ISOLATED_BRIDGE_REVOKED','verified')

if __name__=='__main__':
    try:safe_run()
    except Exception as e:
        msg=str(e)
        note('SANYCH_ISOLATED_STOP',msg if re.fullmatch(r'[a-z_]{1,90}',msg) else type(e).__name__)
        raise SystemExit(1)
