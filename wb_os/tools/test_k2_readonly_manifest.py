#!/usr/bin/env python3
"""Synthetic manifest tests. No OAuth, real project, or filesystem writes."""
import pathlib, unittest
from k2_readonly_manifest import proof, manifest
class FakeFile:
    def __init__(self,name,data):
        self.path=pathlib.PurePosixPath(name);self.data=data
    @property
    def name(self):return self.path.name
    @property
    def suffix(self):return self.path.suffix
    def is_file(self):return True
    def relative_to(self,_):return self.path
    def read_bytes(self):return self.data
class FakeRoot:
    def __init__(self,files):self.files=files
    def rglob(self,_):return [FakeFile(k,v) for k,v in self.files.items()]
OLD=b'function k2EvolutionFetchAndApply_() {}\n'
NEW=OLD+b'function k2ProjectionSnapshotRecord_() {}\n'
MASTER=b'function finalAutomationTick() {}\nfunction runFinalAutomationCycle_() {}\n'
FILES={'engine.js':OLD,'master.js':MASTER,'appsscript.json':b'{}','sidebar.html':b'<html/>','other.js':b'var x=1;'}
class TestManifest(unittest.TestCase):
    def run_proof(self,files=None):
        return proof(FakeRoot(dict(FILES) if files is None else files), FakeFile('baseline.gs',OLD),FakeFile('candidate.gs',NEW))
    def test_exact_engine_non_k2_digest(self):
        r=self.run_proof()
        self.assertEqual(r['state'],'READ_ONLY_MANIFEST_VERIFIED')
        self.assertEqual(r['non_k2_manifest_sha256'],manifest({k:v for k,v in FILES.items() if k!='engine.js'}))
        self.assertNotEqual(r['live_manifest_sha256'],r['candidate_manifest_sha256'])
        self.assertEqual(r['mutations'],0)
    def test_pinned_hash_mismatch(self):
        with self.assertRaisesRegex(ValueError,'PINNED_CANDIDATE_HASH_MISMATCH'):
            proof(FakeRoot(FILES),FakeFile('baseline.gs',OLD),FakeFile('candidate.gs',NEW),expected_candidate='invalid')
    def test_base_mismatch(self):
        with self.assertRaisesRegex(ValueError,'LIVE_K2_BASE_MISMATCH'):
            self.run_proof({**FILES,'engine.js':OLD+b'var changed=true;'})
    def test_duplicate_engine_owner(self):
        with self.assertRaisesRegex(ValueError,'K2_ENGINE_OWNER_AMBIGUOUS'):
            self.run_proof({**FILES,'duplicate.js':OLD})
    def test_duplicate_master(self):
        with self.assertRaisesRegex(ValueError,'LIVE_MASTER_MARKER_AMBIGUOUS'):
            self.run_proof({**FILES,'duplicate.js':MASTER})
    def test_unrecognized_file(self):
        with self.assertRaisesRegex(ValueError,'LIVE_UNRECOGNIZED_FILE_TYPE'):
            self.run_proof({**FILES,'extra.bin':b'no'})
    def test_missing_manifest(self):
        with self.assertRaisesRegex(ValueError,'LIVE_CONTENT_INCOMPLETE'):
            self.run_proof({k:v for k,v in FILES.items() if k!='appsscript.json'})
    def test_non_k2_raw_bytes_change_digest(self):
        a=self.run_proof();b=self.run_proof({**FILES,'sidebar.html':b'<html/>\r\n'})
        self.assertNotEqual(a['non_k2_manifest_sha256'],b['non_k2_manifest_sha256'])
if __name__=='__main__':unittest.main()
