"""One guarded owner deployment; no shared /exec redeploy and no credential output."""
import base64, json, os, re, shutil, subprocess, tempfile, time
from pathlib import Path
from urllib.request import Request, urlopen
from sanych_vendor_readonly_envelope_patch import patch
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
    if os.environ.get('GITHUB_REPOSITORY')!='v88218429-netizen/zzzz' or os.environ.get('GITHUB_REF')!='refs/heads/fix/sanych-vendor-envelope-readonly':
        raise RuntimeError('unexpected_repo')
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
        if stable_version!=639:raise RuntimeError('stable_version_changed')
        source_frozen=snapshot(pull('protected_source_version',644))
        if snapshot(pull('prior_restored_head',645))!=before:raise RuntimeError('overnight_source_head_mismatch')
        of_stable=snapshot(pull('stable',stable_version))
        check_bridge(stable,secret)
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
        candidate=648
        if snapshot(pull('adopt_exact_probe',candidate))!=after:raise RuntimeError('immutable_probe_mismatch')
        if not no_writer() or get_version(stable,live)!=stable_version or snapshot(pull('head_recheck'))!=before:
            raise RuntimeError('adoption_race')
        if snapshot(pull('overnight_recheck',644))!=source_frozen:raise RuntimeError('overnight_source_version_mismatch')
        note('SANYCH_VENDOR_READONLY_ADOPTED','candidate:648','stable:639','no_head_write')
        diagnose_candidate(live,candidate,stable,stable_version,secret,release)

def diagnose_candidate(live,candidate,stable,stable_version,secret,release):
    title='Temporary Sanych exact vendor read-only '+release
    def allocated():
        matches=[]
        for line in invoke(['clasp','list-deployments'],live).decode().splitlines():
            if not line.rstrip().endswith(' - '+title):continue
            match=re.match(r'^\s*-\s*(AKfy[A-Za-z0-9_-]+)\s*@\s*(\d+)\b',line)
            if match and int(match.group(2))==candidate and match.group(1)!=stable:matches.append(match.group(1))
        if len(matches)>1:raise RuntimeError('duplicate_diagnostic_deployment')
        return matches[0] if matches else None
    deploy=None
    allocated_stdout=None
    if allocated():raise RuntimeError('prior_same_release_exists')
    try:
        raw=invoke(['clasp','deploy','-V',str(candidate),'-d',title],live).decode()
        found=re.findall(r'(?m)^\s*(?:Deployed\s+|[-]\s*)?(AKfy[A-Za-z0-9_-]+)\s*@\s*'+str(candidate)+r'\b',raw)
        if len(found)==1 and found[0]!=stable:allocated_stdout=found[0]
        for _ in range(16):
            deploy=allocated()
            if deploy:break
            time.sleep(5)
        if not deploy:raise RuntimeError('diagnostic_deployment_identity')
        if post(deploy,{'action':'sanych_readonly_ping'})!={'ok':False,'error':'request_refused'}:
            raise RuntimeError('anonymous_guard')
        if post(deploy,{'action':'sanych_readonly_ping','token':secret})!={'ok':True,'scope':'sanych_wb','read_only':True}:
            raise RuntimeError('authorized_guard')
        if post(deploy,{'action':'sanych_isolated_tick','token':secret})!={'ok':False,'error':'invalid_scope'}:
            raise RuntimeError('mutating_scope_exposed')
        if not no_writer():raise RuntimeError('publisher_active_before_probe')
        reply=post(deploy,{'action':'sanych_vendor_envelope_once','token':secret},timeout=175)
        if reply=={'ok':False,'error':'BUSY'}:
            # This exact response occurs only BEFORE tools/call; no tolerated replay after an ambiguous response.
            note('SANYCH_VENDOR_LEASE','busy_before_query','one_bounded_retry')
            time.sleep(492)
            if not no_writer():raise RuntimeError('publisher_active_before_probe')
            reply=post(deploy,{'action':'sanych_vendor_envelope_once','token':secret},timeout=175)
        result=reply.get('result',{}) if reply.get('ok') is True and reply.get('read_only') is True else {}
        if result:
            def vector(x):
                return x is None or (isinstance(x,list) and len(x)==6 and x[0] in (-1,0,1)
                    and all(type(x[i]) is int and 0<=x[i]<=255 for i in [1,2])
                    and type(x[3]) is int and 0<=x[3]<=7
                    and all(isinstance(z,str) and (z=='' or re.fullmatch(r'\d{4}-\d{2}-\d{2}',z)) for z in x[4:]))
            if (set(result)!={'d','t','s','c'} or not all(vector(result[k]) for k in ('d','t','s'))
                    or type(result['c']) is not int or not 0<=result['c']<=4):
                raise RuntimeError('diagnostic_reply_schema')
        else:
            code=reply.get('error')
            result={'e':code if isinstance(code,str) and re.fullmatch(r'(?:PROJECT|SCOPE|BUSY|AUTH|INITIALIZE|RPC|HTTP\d{3}|request_refused)',code) else 'unknown'}
        payload=json.dumps(result,sort_keys=True,separators=(',',':')).encode()
        with tempfile.TemporaryDirectory(prefix='vendor-envelope-pubkey-') as name:
            path=Path(name)/'public.pem'
            path.write_text("-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAuJlbyhNg27aRFEGd7hwv\nAD0+IZmZxeWpQIXpbFMscbG0xJ5gYCtHZmS1JezRaqMST8pcGxXPOklEijpcrwci\n65K//7KVEz3m/a33Cuocw835LJR0FEoNCptMP4FHDUR1nU7RvtdKmRhi2y31fB4x\n+Bvk9t2KPHs9uuUUTZoMRwrv2cyaYaen85hPcGmumeOHVRvsi0gPaaeuT9L4r0uJ\nuPoSUEYQpKm2Px7+wYqiFTk1gCCVXxIQSotuqEC3XSf/0uxxpeXlqVGjYUaQA92k\nTGxL9sjkT/R8jTcNARFDpQl3rWUTEdeHMNmB0LoIgkkmpBcKzXnsNmvNhKplEqx3\ntiyLMaWbNqgAP9dTgBulFcY157fU5k9Pn2RqBptqW6EV0NdgtblPTFBz/IAS0kZf\n39xrxKmUTanEDPVHSa4jIp11HVT+6HChlHd/ZRldKqm0cHIgkmQH5Hl18WJmRUBI\nVa2Iw0Wp5ys7D5pC6+rvzI6EjcnYJZ1IjwkFuSmvG/91AgMBAAE=\n-----END PUBLIC KEY-----\n")
            encrypted=subprocess.run(['openssl','pkeyutl','-encrypt','-pubin','-inkey',str(path),'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256'],
                input=payload,capture_output=True,check=True)
            note('SANYCH_VENDOR_ENVELOPE_CIPHERTEXT',base64.b64encode(encrypted.stdout).decode())
    finally:
        deploy=deploy or allocated() or allocated_stdout
        if deploy:
            invoke(['clasp','undeploy',deploy],live)
            for _ in range(8):
                if not allocated():break
                time.sleep(5)
            if allocated() or get_version(stable,live)!=stable_version:raise RuntimeError('diagnostic_revocation_readback')
            note('SANYCH_READONLY_BRIDGE_REVOKED','verified')

if __name__=='__main__':
    try:safe_run()
    except Exception as e:
        msg=str(e)
        note('SANYCH_READONLY_STOP',msg if re.fullmatch(r'[a-z_]{1,90}',msg) else type(e).__name__)
        raise SystemExit(1)
