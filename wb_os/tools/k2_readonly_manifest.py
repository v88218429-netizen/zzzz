#!/usr/bin/env python3
"""Read-only Apps Script project manifest proof. Never print live file names or bodies."""
import argparse, hashlib, json, pathlib, re, sys

def norm(data):
    return data.replace(b'\r\n',b'\n').rstrip(b'\n')+b'\n'

def digest(data):
    return hashlib.sha256(data).hexdigest()

def manifest(files):
    parts=[(name,digest(data)) for name,data in sorted(files.items())]
    return digest(json.dumps(parts,separators=(',',':'),ensure_ascii=False).encode())

def collect(root):
    files={}
    for path in root.rglob('*'):
        if not path.is_file() or path.name.startswith('.'):
            continue
        if path.suffix not in ('.js','.gs','.json','.html'):
            raise ValueError('LIVE_UNRECOGNIZED_FILE_TYPE')
        rel=path.relative_to(root).as_posix()
        if path.suffix in ('.js','.gs'):
            rel=rel.rsplit('.',1)[0]+'.js'
        if rel in files:
            raise ValueError('LIVE_FILENAME_COLLISION')
        files[rel]=path.read_bytes()
    if not files or 'appsscript.json' not in files:
        raise ValueError('LIVE_CONTENT_INCOMPLETE')
    return files

def marker_count(files,marker):
    return sum(len(re.findall(marker,data.decode('utf-8'),re.M)) for name,data in files.items() if name.endswith('.js'))

def proof(root,baseline,candidate,expected_baseline=None,expected_candidate=None):
    files=collect(root)
    engines=[name for name,data in files.items() if name.endswith('.js') and re.search(
        rb'(?m)^function k2EvolutionFetchAndApply_\s*\(',data)]
    if len(engines)!=1: raise ValueError('K2_ENGINE_OWNER_AMBIGUOUS')
    k2=engines[0]
    for pattern in [r'^function k2EvolutionFetchAndApply_\s*\(',r'^function finalAutomationTick\s*\(',
                    r'^function runFinalAutomationCycle_\s*\(']:
        if marker_count(files,pattern)!=1: raise ValueError('LIVE_MASTER_MARKER_AMBIGUOUS')
    old=norm(baseline.read_bytes());proposed=norm(candidate.read_bytes())
    if expected_baseline is not None and digest(old)!=expected_baseline: raise ValueError('PINNED_BASELINE_HASH_MISMATCH')
    if expected_candidate is not None and digest(proposed)!=expected_candidate: raise ValueError('PINNED_CANDIDATE_HASH_MISMATCH')
    live=files[k2]
    base_exact=(norm(live)==old)
    if not base_exact: raise ValueError('LIVE_K2_BASE_MISMATCH')
    if norm(live)==proposed: raise ValueError('CANDIDATE_NO_CHANGE')
    if b'function k2ProjectionSnapshotRecord_' not in proposed: raise ValueError('CANDIDATE_GUARD_MISSING')
    other={name:data for name,data in files.items() if name!=k2}
    proposed_files=dict(files);proposed_files[k2]=proposed
    if manifest(other)!=manifest({name:data for name,data in proposed_files.items() if name!=k2}):
        raise ValueError('NON_K2_DIFF')
    return {'state':'READ_ONLY_MANIFEST_VERIFIED','files':len(files),'non_k2_files':len(other),
            'live_manifest_sha256':manifest(files),'non_k2_manifest_sha256':manifest(other),
            'live_engine_sha256':digest(live),'live_engine_canonical_sha256':digest(norm(live)),
            'baseline_engine_canonical_sha256':digest(old),'candidate_engine_sha256':digest(proposed),
            'candidate_manifest_sha256':manifest(proposed_files),'base_exact':base_exact,
            'unique_k2_owner':True,'unique_master_markers':True,'mutations':0}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=pathlib.Path,required=True)
    parser.add_argument('--baseline',type=pathlib.Path,required=True)
    parser.add_argument('--candidate',type=pathlib.Path,required=True)
    parser.add_argument('--expected-baseline',required=True)
    parser.add_argument('--expected-candidate',required=True)
    a=parser.parse_args()
    try:
        print(json.dumps(proof(a.root,a.baseline,a.candidate,a.expected_baseline,a.expected_candidate),sort_keys=True))
    except ValueError as exc:
        # Only known constant error codes, never source, IDs, file paths or HTTP body.
        safe=str(exc)
        print(json.dumps({'state':'PROOF_REFUSED','reason':safe if re.fullmatch(r'[A-Z_]+',safe) else 'MANIFEST_VALIDATION_ERROR'}))
        return 2
    except Exception:
        print('{"state":"PROOF_REFUSED","reason":"MANIFEST_READ_ERROR"}')
        return 2
    return 0
if __name__=='__main__': sys.exit(main())
