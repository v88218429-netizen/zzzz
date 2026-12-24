import unittest
import wb_content_roster_current as m
def card(n):return {"nmID":n,"vendorCode":"vendor","title":"title","updatedAt":"2026-12-24T00:00:00Z"}
class Tests(unittest.TestCase):
    def test_partial_last_page(self):
        rows,next_cursor=m.extract_page({"cards":[card(100)],"cursor":{"total":1}},100)
        self.assertEqual(list(rows),[100]);self.assertIsNone(next_cursor)
    def test_full_page_requires_next_cursor(self):
        rows,next_cursor=m.extract_page({"cards":[card(100),card(101)],"cursor":{"total":2,"updatedAt":"2026-12-24T00:00:00Z","nmID":101}},2)
        self.assertEqual(next_cursor,("2026-12-24T00:00:00Z",101))
        with self.assertRaises(ValueError):m.extract_page({"cards":[card(100),card(101)],"cursor":{"total":2}},2)
    def test_duplicate_or_wrong_page_count(self):
        with self.assertRaises(ValueError):m.extract_page({"cards":[card(100),card(100)],"cursor":{"total":2}},100)
        with self.assertRaises(ValueError):m.extract_page({"cards":[card(100)],"cursor":{"total":2}},100)
    def test_only_allowlisted_error(self):
        self.assertEqual(m.content_error("Error: WB_CONTENT_ACCOUNT_MISMATCH\n private metadata"),"WB_CONTENT_ACCOUNT_MISMATCH")
        self.assertEqual(m.content_error("Error: WB_CONTENT_PRIVATE_UNLISTED\n private metadata"),"BRIDGE_REJECTED")
if __name__=="__main__":unittest.main()
