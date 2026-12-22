from unittest import TestCase
from unittest.mock import patch
from github_content_manager_sync import fetch_cards, SyncError

class TestCatalogCoverage(TestCase):
    @staticmethod
    def page(first, count, update='2026-01-01T10:00:00Z', cursor_id=None):
        return {'cards':[{'nmID':i} for i in range(first, first+count)],
                'cursor':{'total':count,'updatedAt':update,'nmID':cursor_id or first+count-1}}

    def test_exact_pages_and_single_terminal(self):
        with patch('github_content_manager_sync.PAGE_SIZE',2), patch('github_content_manager_sync.time.sleep'), patch('github_content_manager_sync.request_json', side_effect=[self.page(100,2),self.page(110,1)]) as api:
            cards=fetch_cards('synthetic')
        self.assertEqual([x['nmID'] for x in cards],[100,101,110])
        self.assertEqual(api.call_count,2)

    def test_missing_cursor_is_not_terminal(self):
        broken=self.page(100,2); broken['cursor'].pop('updatedAt')
        with patch('github_content_manager_sync.PAGE_SIZE',2), patch('github_content_manager_sync.request_json',return_value=broken):
            with self.assertRaisesRegex(SyncError,'WB_CATALOG_CURSOR_STALLED'):
                fetch_cards('synthetic')

    def test_duplicate_is_not_masked(self):
        with patch('github_content_manager_sync.PAGE_SIZE',2), patch('github_content_manager_sync.time.sleep'), patch('github_content_manager_sync.request_json', side_effect=[self.page(100,2),self.page(101,1)]):
            with self.assertRaisesRegex(SyncError,'WB_CATALOG_DUPLICATE_NMID'):
                fetch_cards('synthetic')

    def test_mixed_id_types_are_same_card(self):
        same=self.page(101,1)
        same['cards'][0]['nmID']=' 00101 '
        with patch('github_content_manager_sync.PAGE_SIZE',2), patch('github_content_manager_sync.time.sleep'), patch('github_content_manager_sync.request_json', side_effect=[self.page(100,2),same]):
            with self.assertRaisesRegex(SyncError,'WB_CATALOG_DUPLICATE_NMID'):
                fetch_cards('synthetic')

    def test_terminal_count_checked(self):
        bad=self.page(100,1);bad['cursor']['total']=2
        with patch('github_content_manager_sync.request_json',return_value=bad):
            with self.assertRaisesRegex(SyncError,'WB_CATALOG_PAGE_COUNT'):
                fetch_cards('synthetic')
