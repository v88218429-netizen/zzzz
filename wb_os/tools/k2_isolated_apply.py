#!/usr/bin/env python3
"""One-file semantic replacement preflight/readback. Private runner only, no API calls."""
import argparse, collections, json, pathlib, re, subprocess, sys
from k2_readonly_manifest import collect, digest, manifest, norm, marker_count

PINS={
    'old_whole':'7baa85821dd3c41746fce86dbee48e8e79c4d57e183e816a596d74bda8709558',
    'other':'9eb9e2b95840d5c87395cade0733296c78fd01f94f08d5deac905164247a8de6',
    'old_engine':'ff0862ff1218402b24e3edf081e4dc1f15d9055ccb51e2e0e846349619519831',
    'new_engine':'364f3497ed42086e811b217bb8fe80f8463298d13a55a209d3925396b4bd1363',
    'new_whole':'0cc3af1647064c6226c3c371a18cd53afe0a36765aec7d4ff176a836b4f1362c',
    'count':30,
}
def fail(code):raise ValueError(code)
def verify_namespace(files):
    patterns=[r'(?m)^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(',
              r'(?m)^(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*(?:=|;)',
              r'(?m)^class\s+([A-Za-z_$][\w$]*)\b']
    names=collections.Counter()
    for name,data in files.items():
        if not name.endswith('.js'): continue
        source=data.decode('utf-8')
        for pattern in patterns:names.update(re.findall(pattern,source))
    if any(v!=1 for v in names.values()):fail('GLOBAL_NAMESPACE_COLLISION')
    for marker in ('runFinalAutomationCycle_','finalAutomationTick','getK2WarehouseItems_',
                   'k2EvolutionFetchAndApply_','syncWbPublicCustomerPricesV4_'):
        if names[marker]!=1:fail('CRITICAL_NAMESPACE_MARKER_INVALID')
    return len(names)

def inspect(files,pins=PINS):
    if len(files)!=pins['count']:fail('FILE_COUNT_DRIFT')
    engines=[name for name,data in files.items() if name.endswith('.js')
             and re.search(rb'(?m)^function k2EvolutionFetchAndApply_\s*\(',data)]
    if len(engines)!=1:fail('K2_OWNER_AMBIGUOUS')
    k2=engines[0]
    other={name:data for name,data in files.items() if name!=k2}
    state={'whole':manifest(files),'other':manifest(other),'engine':digest(files[k2]),
           'files':len(files),'non_k2_files':len(other)}
    if state['other']!=pins['other']:fail('NON_K2_MANIFEST_DRIFT')
    return k2,state

def plan(files,candidate,pins=PINS):
    k2,old=inspect(files,pins)
    if old['whole']!=pins['old_whole'] or old['engine']!=pins['old_engine']:fail('OLD_LIVE_MANIFEST_DRIFT')
    proposed=norm(candidate)
    if digest(proposed)!=pins['new_engine']:fail('CANDIDATE_HASH_MISMATCH')
    if not all(x in proposed for x in [b'K2_LEGACY_CATALOG_APPLY_REQUIRES_REVIEW',
        b'function k2ProjectionSnapshotRecord_',b'function k2ProjectionCorrectionState_',
        b'function k2EvolutionCurrentSheetHash_',b'function k2EvolutionReconcileCatalog_',
        b'NO_SAFE_FREE_ROWS',b'NEW_CARD_LINKS_PENDING_REVIEW']):fail('GUARD_CONTRACT_MISSING')
    updated=dict(files);updated[k2]=proposed
    _,new=inspect(updated,pins)
    if new['whole']!=pins['new_whole'] or new['engine']!=pins['new_engine']:fail('PROSPECTIVE_MANIFEST_MISMATCH')
    if {k for k in files if files[k]!=updated[k]}!={k2}:fail('UNEXPECTED_FILE_DIFF')
    return k2,updated,new

def syntax(files):
    for name,data in files.items():
        if not name.endswith('.js'): continue
        r=subprocess.run(['node','--check','-'],input=data,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
        if r.returncode:fail('SYNTAX_INVALID')

def resolve_physical(root,logical):
    paths=[]
    for p in root.rglob('*'):
        if p.is_file() and p.suffix in ('.js','.gs'):
            name=p.relative_to(root).as_posix().rsplit('.',1)[0]+'.js'
            if name==logical:paths.append(p)
    if len(paths)!=1:fail('PHYSICAL_ENGINE_PATH_AMBIGUOUS')
    return paths[0]

def prepare(root,candidate):
    before=collect(root)
    k2,updated,new=plan(before,candidate.read_bytes())
    # Syntax and duplicate namespace checks happen before the local-only replacement.
    syntax(updated);count=verify_namespace(updated)
    target=resolve_physical(root,k2)
    if target.read_bytes()!=before[k2]:fail('PRIVATE_LOCAL_DRIFT')
    target.write_bytes(updated[k2])
    if collect(root)!=updated:fail('PRIVATE_LOCAL_REPLACEMENT_MISMATCH')
    return {'state':'CANDIDATE_LOCAL_VERIFIED','global_names':count,**new}

def verify(root,wanted,pins=PINS):
    files=collect(root)
    _,s=inspect(files,pins)
    if s['whole']==pins['old_whole'] and s['engine']==pins['old_engine']:
        actual='OLD_MANIFEST'
    elif s['whole']==pins['new_whole'] and s['engine']==pins['new_engine']:
        actual='CANDIDATE_MANIFEST'
    else:fail('UNRECOGNIZED_LIVE_MANIFEST')
    if wanted=='old' and actual!='OLD_MANIFEST':fail('LIVE_CHANGED_BEFORE_PUSH')
    if wanted=='new' and actual!='CANDIDATE_MANIFEST':fail('CANDIDATE_NOT_INSTALLED')
    if wanted=='new':verify_namespace(files)
    return {'state':actual,**s}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['prepare','verify-old','verify-new','verify-either'])
    parser.add_argument('--root',required=True,type=pathlib.Path)
    parser.add_argument('--candidate',type=pathlib.Path)
    a=parser.parse_args()
    try:
        if a.mode=='prepare':
            if a.candidate is None:fail('CANDIDATE_REQUIRED')
            result=prepare(a.root,a.candidate)
        else:result=verify(a.root,a.mode.removeprefix('verify-'))
        print(json.dumps(result,sort_keys=True));return 0
    except ValueError as exc:
        code=str(exc)
        print(json.dumps({'state':'REFUSED','reason':code if re.fullmatch(r'[A-Z_]+',code) else 'VALIDATION_FAILED'}));return 2
    except Exception:
        print('{"state":"REFUSED","reason":"PRIVATE_OPERATION_FAILED"}');return 2
if __name__=='__main__':sys.exit(main())
