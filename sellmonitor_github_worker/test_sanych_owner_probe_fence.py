"""Offline v646 receipt regression. Does not import cloud integrations."""
import ast
import pathlib
import unittest

code=pathlib.Path(__file__).with_name('release_sanych_closed_moscow_head.py').read_text()
body=[n for n in ast.parse(code).body if isinstance(n,ast.FunctionDef) and n.name=='owner_source_is_idle']
assert len(body)==1
scope={}
exec(compile(ast.Module(body=body,type_ignores=[]),'owner_probe_predicate','exec'),scope)
idle=scope['owner_source_is_idle']
def receipt(**patch):
    x={'scope':'sanych_wb','owner_sanych_clock_count':1,'sanych_source_lease_active':False,
        'sanych_source_lease_remaining_ms':None}
    x.update(patch)
    return {'ok':True,'read_only':True,'result':x}
class OwnerProbeFence(unittest.TestCase):
    def test_idle_wire_null(self): self.assertTrue(idle(receipt()))
    def test_explicit_int_zero(self): self.assertTrue(idle(receipt(sanych_source_lease_remaining_ms=0)))
    def test_active_even_with_null(self): self.assertFalse(idle(receipt(sanych_source_lease_active=True)))
    def test_missing_field(self):
        r=receipt();del r['result']['sanych_source_lease_remaining_ms'];self.assertFalse(idle(r))
    def test_wrong_type_and_positive_values(self):
        for v in (False,'0',0.0,1,-1): self.assertFalse(idle(receipt(sanych_source_lease_remaining_ms=v)))
    def test_wrong_scope_owner_or_wire(self):
        for r in (receipt(scope='air_wb'),receipt(owner_sanych_clock_count=True),receipt(owner_sanych_clock_count=2),
                  receipt(sanych_source_lease_active=0), {'ok':True,'read_only':True},{'ok':True,'result':receipt()['result']}):
            self.assertFalse(idle(r))
if __name__=='__main__':unittest.main()
