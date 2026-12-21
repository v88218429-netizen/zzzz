"""Inactive, guarded Sanych owner-clock release. Never publishes or queries vendor."""
import json, os, re, shutil, tempfile, time
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from release_sanych_ingress import invoke, source_function, snapshot, worker_path, get_version, check_bridge, FUNCTION

BRANCH='refs/heads/fix/sanych-closed-moscow-release-v2'
REPO='v88218429-netizen/zzzz'
OLD='3d77995c6431ad9d2305ae85cdbec195aac64126'
WORKER='sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs'
def make_version(cwd,label):
    # Same clasp version-only operation as the audited release helper.
    raw=invoke(['clasp','create-version',label],cwd).decode()
    nums=re.findall(r'(?im)(?:created\s+version|version)\s+(\d+)',raw)
    if not nums:
        raw=invoke(['clasp','list-versions'],cwd).decode()
        nums=re.findall(r'(?m)^\s*(\d+)\s+-\s+'+re.escape(label)+r'\s*$',raw)
    if len(set(nums))!=1:
        raise RuntimeError('immutable_backup_version_unverified')
    return int(nums[0])

def tell(k,v): print(k+'='+v,flush=True)
def require(cond,code):
    if not cond: raise RuntimeError(code)
def idle():
    states={'queued','in_progress','waiting','pending','requested'}
    for status in sorted(states):
        req=Request(f'https://api.github.com/repos/{REPO}/actions/runs?'+urlencode({'status':status,'per_page':100}),
          headers={'Authorization':'Bearer '+os.environ['GITHUB_ACTIONS_READ_TOKEN'],'Accept':'application/vnd.github+json'})
        with urlopen(req,timeout=18) as r: v=json.loads(r.read())
        require(isinstance(v.get('total_count'),int) and v['total_count']<=100 and isinstance(v.get('workflow_runs'),list),'scope_fence_unproven')
        for run in v['workflow_runs']:
            if str(run.get('id'))==os.environ['GITHUB_RUN_ID'] or run.get('status') not in states: continue
            label=' '.join(str(run.get(k,'')).lower() for k in ('name','path','head_branch'))
            require(not re.search(r'sanych|sellmonitor|wb[- ]finance',label),'scope_writer_active')
def post(alias,action,key=None):
    body={'action':action}
    if key: body['token']=key
    req=Request(f'https://script.google.com/macros/s/{alias}/exec',headers={'Content-Type':'application/json'},data=json.dumps(body).encode())
    with urlopen(req,timeout=35) as r: return json.loads(r.read(16384))
def owner_source_is_idle(receipt):
    if not isinstance(receipt,dict) or receipt.get('ok') is not True or receipt.get('read_only') is not True:
        return False
    f=receipt.get('result')
    if not isinstance(f,dict) or f.get('scope')!='sanych_wb':
        return False
    clocks=f.get('owner_sanych_clock_count')
    if type(clocks) is not int or clocks!=1 or f.get('sanych_source_lease_active') is not False:
        return False
    if 'sanych_source_lease_remaining_ms' not in f:
        return False
    remaining=f['sanych_source_lease_remaining_ms']
    return remaining is None or (type(remaining) is int and remaining==0)

def run():
    require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')==BRANCH
            and os.environ.get('GITHUB_RUN_ATTEMPT')=='1' and os.environ.get('ROLLOUT')=='yes','not_authorized')
    idle()
    config=Path('.github/workflows/sellmonitor-github-deploy.yml').read_text()
    project=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    stable=re.search(r'(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)',config).group(1)
    secret=os.environ['WEBHOOK_SECRET']
    require(bool(secret),'bridge_auth_missing')
    with tempfile.TemporaryDirectory(prefix='sanych-closed-release-') as name:
        tmp=Path(name)
        def pull(label,v=None):
            path=tmp/label
            path.mkdir()
            (path/'.clasp.json').write_text(json.dumps({'scriptId':project,'rootDir':'.'}))
            invoke(['clasp','pull']+([] if v is None else ['--versionNumber',str(v)]),path)
            require((path/'appsscript.json').is_file(),'manifest_missing')
            return path
        head=pull('head')
        before=snapshot(head)
        require(before==snapshot(pull('backup651',651)),'head_not_immutable651')
        require(get_version(stable,head)==639,'stable_version_changed')
        stable_bytes=snapshot(pull('stable639',639))
        frozen=snapshot(pull('overnight644',644))
        probe=pull('probe646',646)
        pb=worker_path(probe).read_text()
        require('sanych_readonly_clock_status' in pb and 'sanychReadonlyDiagnosticSurfaceV1_' in pb,'owner_probe_scope_missing')
        require((probe/'appsscript.json').read_bytes()==(head/'appsscript.json').read_bytes(),'owner_probe_manifest_changed')
        old=source_function(invoke(['git','show',f'{OLD}:{WORKER}']))
        new=source_function(Path(WORKER).read_bytes())
        stage=tmp/'stage'
        shutil.copytree(head,stage)
        w=worker_path(stage)
        current=w.read_bytes()
        require(source_function(current)==old and b'SANYCH_CLOSED_DAY_REPLAY_V1' in new,'worker_reviewed_base_changed')
        modified=FUNCTION.sub(lambda _:new,current,count=1)
        require(FUNCTION.sub(b'[target]',modified)==FUNCTION.sub(b'[target]',current),'unrelated_source_changed')
        w.write_bytes(modified)
        expected=snapshot(stage)
        require({k for k in before.keys()|expected.keys() if before.get(k)!=expected.get(k)}=={str(w.relative_to(stage))},'other_project_files_changed')
        syntax=tmp/'syntax.js';syntax.write_bytes(modified)
        invoke(['node','--check',str(syntax)])
        check_bridge(stable,secret)
        uid=os.environ['GITHUB_RUN_ID']+'-1'
        def state(label,want):
            require(snapshot(pull(label))==want,'independent_head_change')
            require(get_version(stable,head)==639 and snapshot(pull(label+'s',639))==stable_bytes,'stable_bytes_changed')
            require(snapshot(pull(label+'f',644))==frozen,'frozen_bytes_changed')
        state('before_backup',before); idle()
        title='Temporary Sanych closed replay clock fence '+uid
        alias=None; from_stdout=None
        def allocated():
            m=[]
            for line in invoke(['clasp','list-deployments'],head).decode().splitlines():
                if not line.rstrip().endswith(' - '+title): continue
                hit=re.match(r'^\s*-\s*(AKfy[A-Za-z0-9_-]+)\s*@\s*646\b',line)
                if hit and hit.group(1)!=stable:m.append(hit.group(1))
            require(len(m)<=1,'duplicate_owner_fence_alias')
            return m[0] if m else None
        def revoke(a):
            invoke(['clasp','undeploy',a],head)
            for _ in range(16):
                if not allocated():
                    tell('SANYCH_CLOSED_FENCE_REVOKED','verified');return
                time.sleep(5)
            raise RuntimeError('alias_revocation_unverified')
        require(not allocated(),'prior_owner_fence_alias')
        try:
            raw=invoke(['clasp','deploy','-V','646','-d',title],head).decode()
            m=re.findall(r'(?m)^\s*(?:Deployed\s+|[-]\s*)?(AKfy[A-Za-z0-9_-]+)\s*@\s*646\b',raw)
            if len(m)==1 and m[0]!=stable:from_stdout=m[0]
            for _ in range(16):
                alias=allocated()
                if alias:break
                time.sleep(5)
            require(bool(alias),'owner_fence_alias_unverified')
            require(post(alias,'sanych_readonly_ping')=={'ok':False,'error':'request_refused'},'owner_fence_anonymous_access')
            require(post(alias,'sanych_isolated_tick',secret)=={'ok':False,'error':'invalid_scope'},'owner_fence_scope_invalid')
            state('before_push',before); idle()
            def source_idle():
                receipt=post(alias,'sanych_readonly_clock_status',secret)
                require(owner_source_is_idle(receipt),'owner_or_source_lease_fence')
            source_idle()
            require(len(re.findall(r"(?m)^\s*\d+\s+-",invoke(['clasp','list-versions'],head).decode()))<199,'version_capacity')
            backup=make_version(head,'Sanych closed replay rollback '+uid)
            require(backup>=651 and snapshot(pull('verified_backup',backup))==before,'immutable_backup_readback_failed')
            tell('SANYCH_CLOSED_HEAD_BACKUP',str(backup))
            idle()
            require(snapshot(pull('head_cas_precheck'))==before and get_version(stable,head)==639,'prepush_head_changed')
            source_idle()
            try:
                invoke(['clasp','push','-f'],stage)
                state('after_push',expected)
                check_bridge(stable,secret)
            except Exception:
                actual=snapshot(pull('before_rollback'))
                require(actual in (expected,before),'independent_head_change_no_rollback_overwrite')
                if actual==expected:invoke(['clasp','push','-f'],head)
                state('after_rollback',before)
                tell('SANYCH_CLOSED_ROLLBACK','verified')
                raise
            tell('SANYCH_CLOSED_HEAD_ACTIVE','scope:sanych_wb;stable:639;no_source_call')
        finally:
            a=alias or allocated() or from_stdout
            if a:revoke(a)
if __name__=='__main__':
    try: run()
    except Exception as e:
        allowed=str(e)
        tell('SANYCH_CLOSED_RELEASE_STOP',allowed if re.fullmatch(r'[a-z_0-9]{1,80}',allowed) else type(e).__name__)
        raise SystemExit(1) from None
,raw)
    if len(set(nums))!=1:
        raise RuntimeError('immutable_backup_version_unverified')
    return int(nums[0])

def tell(k,v): print(k+'='+v,flush=True)
def require(cond,code):
    if not cond: raise RuntimeError(code)
def idle():
    states={'queued','in_progress','waiting','pending','requested'}
    for status in sorted(states):
        req=Request(f'https://api.github.com/repos/{REPO}/actions/runs?'+urlencode({'status':status,'per_page':100}),
          headers={'Authorization':'Bearer '+os.environ['GITHUB_ACTIONS_READ_TOKEN'],'Accept':'application/vnd.github+json'})
        with urlopen(req,timeout=18) as r: v=json.loads(r.read())
        require(isinstance(v.get('total_count'),int) and v['total_count']<=100 and isinstance(v.get('workflow_runs'),list),'scope_fence_unproven')
        for run in v['workflow_runs']:
            if str(run.get('id'))==os.environ['GITHUB_RUN_ID'] or run.get('status') not in states: continue
            label=' '.join(str(run.get(k,'')).lower() for k in ('name','path','head_branch'))
            require(not re.search(r'sanych|sellmonitor|wb[- ]finance',label),'scope_writer_active')
def post(alias,action,key=None):
    body={'action':action}
    if key: body['token']=key
    req=Request(f'https://script.google.com/macros/s/{alias}/exec',headers={'Content-Type':'application/json'},data=json.dumps(body).encode())
    with urlopen(req,timeout=35) as r: return json.loads(r.read(16384))
def owner_source_is_idle(receipt):
    if not isinstance(receipt,dict) or receipt.get('ok') is not True or receipt.get('read_only') is not True:
        return False
    f=receipt.get('result')
    if not isinstance(f,dict) or f.get('scope')!='sanych_wb':
        return False
    clocks=f.get('owner_sanych_clock_count')
    if type(clocks) is not int or clocks!=1 or f.get('sanych_source_lease_active') is not False:
        return False
    if 'sanych_source_lease_remaining_ms' not in f:
        return False
    remaining=f['sanych_source_lease_remaining_ms']
    return remaining is None or (type(remaining) is int and remaining==0)

def run():
    require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')==BRANCH
            and os.environ.get('GITHUB_RUN_ATTEMPT')=='1' and os.environ.get('ROLLOUT')=='yes','not_authorized')
    idle()
    config=Path('.github/workflows/sellmonitor-github-deploy.yml').read_text()
    project=re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$',config).group(1)
    stable=re.search(r'(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)',config).group(1)
    secret=os.environ['WEBHOOK_SECRET']
    require(bool(secret),'bridge_auth_missing')
    with tempfile.TemporaryDirectory(prefix='sanych-closed-release-') as name:
        tmp=Path(name)
        def pull(label,v=None):
            path=tmp/label
            path.mkdir()
            (path/'.clasp.json').write_text(json.dumps({'scriptId':project,'rootDir':'.'}))
            invoke(['clasp','pull']+([] if v is None else ['--versionNumber',str(v)]),path)
            require((path/'appsscript.json').is_file(),'manifest_missing')
            return path
        head=pull('head')
        before=snapshot(head)
        require(before==snapshot(pull('backup651',651)),'head_not_immutable651')
        require(get_version(stable,head)==639,'stable_version_changed')
        stable_bytes=snapshot(pull('stable639',639))
        frozen=snapshot(pull('overnight644',644))
        probe=pull('probe646',646)
        pb=worker_path(probe).read_text()
        require('sanych_readonly_clock_status' in pb and 'sanychReadonlyDiagnosticSurfaceV1_' in pb,'owner_probe_scope_missing')
        require((probe/'appsscript.json').read_bytes()==(head/'appsscript.json').read_bytes(),'owner_probe_manifest_changed')
        old=source_function(invoke(['git','show',f'{OLD}:{WORKER}']))
        new=source_function(Path(WORKER).read_bytes())
        stage=tmp/'stage'
        shutil.copytree(head,stage)
        w=worker_path(stage)
        current=w.read_bytes()
        require(source_function(current)==old and b'SANYCH_CLOSED_DAY_REPLAY_V1' in new,'worker_reviewed_base_changed')
        modified=FUNCTION.sub(lambda _:new,current,count=1)
        require(FUNCTION.sub(b'[target]',modified)==FUNCTION.sub(b'[target]',current),'unrelated_source_changed')
        w.write_bytes(modified)
        expected=snapshot(stage)
        require({k for k in before.keys()|expected.keys() if before.get(k)!=expected.get(k)}=={str(w.relative_to(stage))},'other_project_files_changed')
        syntax=tmp/'syntax.js';syntax.write_bytes(modified)
        invoke(['node','--check',str(syntax)])
        check_bridge(stable,secret)
        uid=os.environ['GITHUB_RUN_ID']+'-1'
        def state(label,want):
            require(snapshot(pull(label))==want,'independent_head_change')
            require(get_version(stable,head)==639 and snapshot(pull(label+'s',639))==stable_bytes,'stable_bytes_changed')
            require(snapshot(pull(label+'f',644))==frozen,'frozen_bytes_changed')
        state('before_backup',before); idle()
        title='Temporary Sanych closed replay clock fence '+uid
        alias=None; from_stdout=None
        def allocated():
            m=[]
            for line in invoke(['clasp','list-deployments'],head).decode().splitlines():
                if not line.rstrip().endswith(' - '+title): continue
                hit=re.match(r'^\s*-\s*(AKfy[A-Za-z0-9_-]+)\s*@\s*646\b',line)
                if hit and hit.group(1)!=stable:m.append(hit.group(1))
            require(len(m)<=1,'duplicate_owner_fence_alias')
            return m[0] if m else None
        def revoke(a):
            invoke(['clasp','undeploy',a],head)
            for _ in range(16):
                if not allocated():
                    tell('SANYCH_CLOSED_FENCE_REVOKED','verified');return
                time.sleep(5)
            raise RuntimeError('alias_revocation_unverified')
        require(not allocated(),'prior_owner_fence_alias')
        try:
            raw=invoke(['clasp','deploy','-V','646','-d',title],head).decode()
            m=re.findall(r'(?m)^\s*(?:Deployed\s+|[-]\s*)?(AKfy[A-Za-z0-9_-]+)\s*@\s*646\b',raw)
            if len(m)==1 and m[0]!=stable:from_stdout=m[0]
            for _ in range(16):
                alias=allocated()
                if alias:break
                time.sleep(5)
            require(bool(alias),'owner_fence_alias_unverified')
            require(post(alias,'sanych_readonly_ping')=={'ok':False,'error':'request_refused'},'owner_fence_anonymous_access')
            require(post(alias,'sanych_isolated_tick',secret)=={'ok':False,'error':'invalid_scope'},'owner_fence_scope_invalid')
            state('before_push',before); idle()
            def source_idle():
                receipt=post(alias,'sanych_readonly_clock_status',secret)
                require(owner_source_is_idle(receipt),'owner_or_source_lease_fence')
            source_idle()
            require(len(re.findall(r"(?m)^\s*\d+\s+-",invoke(['clasp','list-versions'],head).decode()))<199,'version_capacity')
            backup=make_version(head,'Sanych closed replay rollback '+uid)
            require(backup>=651 and snapshot(pull('verified_backup',backup))==before,'immutable_backup_readback_failed')
            tell('SANYCH_CLOSED_HEAD_BACKUP',str(backup))
            idle()
            require(snapshot(pull('head_cas_precheck'))==before and get_version(stable,head)==639,'prepush_head_changed')
            source_idle()
            try:
                invoke(['clasp','push','-f'],stage)
                state('after_push',expected)
                check_bridge(stable,secret)
            except Exception:
                actual=snapshot(pull('before_rollback'))
                require(actual in (expected,before),'independent_head_change_no_rollback_overwrite')
                if actual==expected:invoke(['clasp','push','-f'],head)
                state('after_rollback',before)
                tell('SANYCH_CLOSED_ROLLBACK','verified')
                raise
            tell('SANYCH_CLOSED_HEAD_ACTIVE','scope:sanych_wb;stable:639;no_source_call')
        finally:
            a=alias or allocated() or from_stdout
            if a:revoke(a)
if __name__=='__main__':
    try: run()
    except Exception as e:
        allowed=str(e)
        tell('SANYCH_CLOSED_RELEASE_STOP',allowed if re.fullmatch(r'[a-z_0-9]{1,80}',allowed) else type(e).__name__)
        raise SystemExit(1) from None
