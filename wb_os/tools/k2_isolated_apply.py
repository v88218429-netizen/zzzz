#!/usr/bin/env python3
"""One-file semantic replacement preflight/readback. Private runner only, no API calls."""
import argparse, collections, json, pathlib, re, subprocess, sys
from k2_readonly_manifest import collect, digest, manifest, norm, marker_count

PINS={
    'old_whole':'86cdf8d57dc87ed15ad07eda3f11fbe2a41f66358373fa3fe0f4d98641f7f2fe',
    'other':'666c23031d54c95c96128ea3ae744ae90acea20c6502f240808d338455531b09',
    'old_engine':'ea8cfd66c6b091d8f8a6e07c2cfbb6de50a179545df4dfbfb0a59499ec378356',
    'new_engine':'d702eaa9689176fb4d42aa68ec0ab3da1e8adc74d219df83cc9fba5d56cb5b61',
    # The earlier proof published aggregate manifests only. Derive prospective
    # whole digest from exact pinned old files + pinned new engine in private preflight.
    'new_whole':'094b06069b84a98af2acd6676ccae2efe7ad299e31298ab5601467f1ba5da48b',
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
    if (pins['new_whole'] is not None and new['whole']!=pins['new_whole']) or new['engine']!=pins['new_engine']:fail('PROSPECTIVE_MANIFEST_MISMATCH')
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

def pins_for_receipt(record,pins=PINS):
    if (not isinstance(record,dict) or record.get('state')!='CANDIDATE_LOCAL_VERIFIED' or
        record.get('other')!=pins['other'] or record.get('engine')!=pins['new_engine'] or
        record.get('files')!=pins['count'] or record.get('non_k2_files')!=pins['count']-1 or
        record.get('old_whole')!=pins['old_whole'] or
        not isinstance(record.get('whole'),str) or not re.fullmatch(r'[a-f0-9]{64}',record['whole']) or
        (pins['new_whole'] is not None and record['whole']!=pins['new_whole'])):
        fail('PRIVATE_RECEIPT_INVALID')
    return {**pins,'new_whole':record['whole']}

def prepare(root,candidate,receipt):
    before=collect(root)
    k2,updated,new=plan(before,candidate.read_bytes())
    # Syntax and duplicate namespace checks happen before the local-only replacement.
    syntax(updated);count=verify_namespace(updated)
    target=resolve_physical(root,k2)
    if target.read_bytes()!=before[k2]:fail('PRIVATE_LOCAL_DRIFT')
    target.write_bytes(updated[k2])
    if collect(root)!=updated:fail('PRIVATE_LOCAL_REPLACEMENT_MISMATCH')
    record={'state':'CANDIDATE_LOCAL_VERIFIED','global_names':count,'old_whole':PINS['old_whole'],**new}
    pins_for_receipt(record)
    if receipt.exists():fail('PRIVATE_RECEIPT_ALREADY_EXISTS')
    with receipt.open('x') as out:json.dump(record,out,sort_keys=True)
    return record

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
    parser.add_argument('--receipt',type=pathlib.Path)
    a=parser.parse_args()
    try:
        if a.mode=='prepare':
            if a.candidate is None or a.receipt is None:fail('CANDIDATE_AND_RECEIPT_REQUIRED')
            result=prepare(a.root,a.candidate,a.receipt)
        elif a.mode=='verify-old':
            result=verify(a.root,'old')
        else:
            if a.receipt is None:fail('PRIVATE_RECEIPT_REQUIRED')
            pins=pins_for_receipt(json.loads(a.receipt.read_text()))
            result=verify(a.root,a.mode.removeprefix('verify-'),pins)
        print(json.dumps(result,sort_keys=True));return 0
    except ValueError as exc:
        code=str(exc)
        print(json.dumps({'state':'REFUSED','reason':code if re.fullmatch(r'[A-Z_]+',code) else 'VALIDATION_FAILED'}));return 2
    except Exception:
        print('{"state":"REFUSED","reason":"PRIVATE_OPERATION_FAILED"}');return 2
if __name__=='__main__':sys.exit(main())
