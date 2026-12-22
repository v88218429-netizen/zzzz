"""Offline v646 receipt regression. Does not import cloud integrations."""
import ast
import pathlib
import unittest

code=pathlib.Path(__file__).with_name('release_sanych_closed_moscow_head.py').read_text()
body=[n for n in ast.parse(code).body if isinstance(n,ast.FunctionDef) and n.name in {'owner_source_is_idle','classify_owner_receipt','wait_for_initial_writer_clear'}]
assert len(body)==3
scope={}
exec(compile(ast.Module(body=body,type_ignores=[]),'owner_probe_predicate','exec'),scope)
idle=scope['owner_source_is_idle']
classify=scope['classify_owner_receipt']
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
    def test_discriminates_shape_scope_and_owner(self):
        for r, expected in ((None,'receipt_invalid'),(receipt(scope='air_wb'),'scope_unverified'),
                             (receipt(owner_sanych_clock_count=2),'owner_count_unverified')):
            self.assertEqual(classify(r),expected)
    def test_only_confirmed_busy_is_retryable(self):
        for n in (None,1,480000):
            self.assertEqual(classify(receipt(sanych_source_lease_active=True,sanych_source_lease_remaining_ms=n)), 'busy')
        for n in (-1,'12',False,480001):
            self.assertEqual(classify(receipt(sanych_source_lease_active=True,sanych_source_lease_remaining_ms=n)), 'lease_shape_unverified')
    def test_classified_idle_is_shared_with_existing_fence(self):
        for n in (None,0):
            r=receipt(sanych_source_lease_remaining_ms=n)
            self.assertEqual(classify(r),'idle'); self.assertTrue(idle(r))
    def test_wait_rechecks_only_confirmed_other_writer(self):
        waiter=scope['wait_for_initial_writer_clear']; delays=[]
        states=iter(['scope_writer_active','scope_writer_active','ok'])
        def check():
            if (state:=next(states))!='ok': raise RuntimeError(state)
        self.assertEqual(waiter(check,delays.append,3),2)
        self.assertEqual(delays,[30,30])
    def test_wait_propagates_uncertain_and_caps_busy(self):
        waiter=scope['wait_for_initial_writer_clear']; delays=[]
        def block(reason):
            def check(): raise RuntimeError(reason)
            return check
        with self.assertRaisesRegex(RuntimeError,'scope_fence_unproven'):
            waiter(block('scope_fence_unproven'),delays.append,7)
        self.assertEqual(delays,[])
        with self.assertRaisesRegex(RuntimeError,'scope_writer_active'):
            waiter(block('scope_writer_active'),delays.append,2)
        self.assertEqual(delays,[30])
if __name__=='__main__':unittest.main()
