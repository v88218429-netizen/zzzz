#!/usr/bin/env python3
"""Synthetic no-secret isolated apply proof tests."""
import unittest
from k2_readonly_manifest import digest,manifest,norm
from k2_isolated_apply import plan,verify,verify_namespace,syntax,pins_for_receipt
from test_k2_readonly_manifest import FakeRoot
OLD=b'function k2EvolutionFetchAndApply_() {}\n'
NEW=OLD+b'\n'.join([
 b'function k2ProjectionSnapshotRecord_() {}',
 b'function k2ProjectionCorrectionState_() {}',
 b'function k2EvolutionCurrentSheetHash_() {}',
 b'function k2EvolutionReconcileCatalog_() {}',
 b"function k2EvolutionReconcileCatalogLegacyReviewed_() {throw new Error('K2_LEGACY_CATALOG_APPLY_REQUIRES_REVIEW');}",
 b"var diagnostics = 'NO_SAFE_FREE_ROWS NEW_CARD_LINKS_PENDING_REVIEW';"
])+b'\n'
FILES={'engine.js':OLD,'master.js':b'function finalAutomationTick() {}\nfunction runFinalAutomationCycle_() {}\n',
 'k2core.js':b'function getK2WarehouseItems_() {}\n','price.js':b'function syncWbPublicCustomerPricesV4_() {}\n',
 'appsscript.json':b'{}','sidebar.html':b'<html/>'}
OTHERS={k:v for k,v in FILES.items() if k!='engine.js'}
UPDATED={**FILES,'engine.js':norm(NEW)}
PINS={'old_whole':manifest(FILES),'other':manifest(OTHERS),'old_engine':digest(OLD),
      'new_engine':digest(norm(NEW)),'new_whole':manifest(UPDATED),'count':len(FILES)}
class TestIsolated(unittest.TestCase):
    def test_dynamic_prospective_receipt(self):
        dynamic={**PINS,'new_whole':None}
        _,_,state=plan(FILES,NEW,dynamic)
        rec={'state':'CANDIDATE_LOCAL_VERIFIED','old_whole':PINS['old_whole'],**state}
        pinned=pins_for_receipt(rec,dynamic)
        self.assertEqual(pinned['new_whole'],PINS['new_whole'])
        self.assertEqual(verify(FakeRoot(UPDATED),'new',pinned)['state'],'CANDIDATE_MANIFEST')
    def test_receipt_mismatch_refused(self):
        dynamic={**PINS,'new_whole':None}
        _,_,state=plan(FILES,NEW,dynamic)
        rec={'state':'CANDIDATE_LOCAL_VERIFIED','old_whole':PINS['old_whole'],**state}
        with self.assertRaisesRegex(ValueError,'PRIVATE_RECEIPT_INVALID'):
            pins_for_receipt({**rec,'other':'tampered'},dynamic)
        with self.assertRaisesRegex(ValueError,'PRIVATE_RECEIPT_INVALID'):
            pins_for_receipt({**rec,'whole':'unknown'},dynamic)
    def test_exact_single_file_change(self):
        key,updated,state=plan(FILES,NEW,PINS);self.assertEqual(key,'engine.js')
        self.assertEqual(updated,UPDATED);self.assertEqual(state['other'],PINS['other'])
        self.assertEqual(FILES['engine.js'],OLD)
    def test_non_k2_byte_drift_refused(self):
        with self.assertRaisesRegex(ValueError,'NON_K2_MANIFEST_DRIFT'):
            plan({**FILES,'sidebar.html':b'<html/>\r\n'},NEW,PINS)
    def test_old_engine_drift_refused(self):
        with self.assertRaisesRegex(ValueError,'OLD_LIVE_MANIFEST_DRIFT'):
            plan({**FILES,'engine.js':OLD+b'var changed=true;'},NEW,PINS)
    def test_candidate_pin_refused(self):
        with self.assertRaisesRegex(ValueError,'CANDIDATE_HASH_MISMATCH'):
            plan(FILES,NEW+b'var changed=true;',PINS)
    def test_duplicate_global_refused(self):
        with self.assertRaisesRegex(ValueError,'GLOBAL_NAMESPACE_COLLISION'):
            verify_namespace({**UPDATED,'other.js':b'function k2EvolutionFetchAndApply_() {}'})
    def test_namespace_and_syntax(self):
        self.assertGreater(verify_namespace(UPDATED),5);syntax(UPDATED)
        with self.assertRaisesRegex(ValueError,'SYNTAX_INVALID'):
            syntax({'bad.js':b'function invalid( {'})
    def test_readback_old_and_candidate_exact(self):
        self.assertEqual(verify(FakeRoot(FILES),'old',PINS)['state'],'OLD_MANIFEST')
        self.assertEqual(verify(FakeRoot(UPDATED),'new',PINS)['state'],'CANDIDATE_MANIFEST')
        with self.assertRaisesRegex(ValueError,'LIVE_CHANGED_BEFORE_PUSH'):
            verify(FakeRoot(UPDATED),'old',PINS)
        with self.assertRaisesRegex(ValueError,'CANDIDATE_NOT_INSTALLED'):
            verify(FakeRoot(FILES),'new',PINS)
    def test_ambiguous_push_readback_requires_exact_old_or_new(self):
        self.assertEqual(verify(FakeRoot(FILES),'either',PINS)['state'],'OLD_MANIFEST')
        self.assertEqual(verify(FakeRoot(UPDATED),'either',PINS)['state'],'CANDIDATE_MANIFEST')
        with self.assertRaisesRegex(ValueError,'UNRECOGNIZED_LIVE_MANIFEST'):
            verify(FakeRoot({**FILES,'engine.js':OLD+b'var unknown=true;'}),'either',PINS)
if __name__=='__main__':unittest.main()
