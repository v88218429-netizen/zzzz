"""Offline branch/schedule guard tests; no seller or bridge access."""
import unittest
from ozon_sku_accrual_private_probe import selected_commit_store


class FinanceWriteScope(unittest.TestCase):
    def test_dom_canary_is_read_only_for_other_cabinet(self):
        for store, expected in [('DOM',True),('HOZYAYUSHKA',False)]:
            self.assertEqual(selected_commit_store('push','','[ozon-stable-canary-dom]',store),expected)

    def test_hz_canary_is_read_only_for_other_cabinet(self):
        for store, expected in [('HOZYAYUSHKA',True),('DOM',False)]:
            self.assertEqual(selected_commit_store('push','','[ozon-stable-canary-hz]',store),expected)

    def test_unfocused_mixed_and_forged_scopes_fail_closed(self):
        for event,focus,label in [('push','',''),('push','','[ozon-stable-canary-dom] [ozon-stable-canary-hz]'),('push','SCHEDULED_BOTH',''),('workflow_dispatch','SCHEDULED_BOTH',''),('schedule','','')]:
            with self.subTest(event=event,focus=focus,label=label):
                with self.assertRaises((RuntimeError,ValueError)):
                    selected_commit_store(event,focus,label,'DOM')

    def test_two_store_mode_reserved_for_scheduled_event(self):
        for store in ('HOZYAYUSHKA','DOM'):
            self.assertTrue(selected_commit_store('schedule','SCHEDULED_BOTH','',store))

if __name__ == '__main__':
    unittest.main()
