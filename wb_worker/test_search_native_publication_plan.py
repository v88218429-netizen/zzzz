"""Synthetic only; no native accesses or real customer values."""
import copy
import unittest

from search_native_publication_plan import (
    GuardError, SCHEMA, publication_plan, source_rows, verify_readback,
)


def snapshot(stamp="2026-01-03T08:00:00+00:00", pos=4, freq=0):
    return {"cabinet": "air", "period_end": "2026-01-02", "created_at": stamp,
            "trust_status": "FACTUAL_WB_ANALYTICS",
            "data": {"100|sample phrase": {"source": "wb_search_report",
                     "nm_id": 100, "name": "Synthetic product", "query": "Sample Phrase",
                     "position": pos, "frequency": freq}}}


def plan(snap=None, target=None, **kw):
    args = {"cabinet": "air", "snapshot": snap or snapshot(), "expected_count": 1,
            "own_nm_ids": {100}, "expected_period": "2026-01-02",
            "target_rows": target or [], "target_schema": SCHEMA,
            "target_owner": "air", "preflight_revision": "synthetic-rev"}
    args.update(kw)
    return publication_plan(**args)


class SearchNativePlanTests(unittest.TestCase):
    def test_append_and_exact_readback(self):
        p = plan()
        self.assertEqual(len(p["append"]), 1)
        self.assertEqual(p["append"][0]["frequency"], 0)
        self.assertFalse(p["clear"])
        self.assertFalse(p["mutation_permitted"])
        self.assertTrue(verify_readback(p, p["expected_rows"],
                        bound_preflight_revision="synthetic-rev", backup_verified=False)["native_readback"])

    def test_idempotent_same_source(self):
        p = plan()
        p2 = plan(target=p["expected_rows"])
        self.assertEqual(len(p2["noop"]), 1)
        self.assertEqual(p2["append"], [])
        self.assertEqual(p2["replace"], [])

    def test_replace_preserves_manual_fields_and_history(self):
        old = plan()["expected_rows"][0]
        old["manual_goal"] = 3
        old["note"] = "synthetic user note"
        previous = {**old, "period_end": "2026-01-01"}
        p = plan(snapshot("2026-01-03T09:00:00+00:00", 2), [previous, old])
        self.assertEqual(len(p["replace"]), 1)
        self.assertEqual(p["backup"], [old])
        self.assertEqual(p["expected_rows"][0], previous)
        self.assertEqual(p["expected_rows"][1]["manual_goal"], 3)
        self.assertEqual(p["expected_rows"][1]["position"], 2)
        with self.assertRaisesRegex(GuardError, "BACKUP_NOT_VERIFIED"):
            verify_readback(p, p["expected_rows"], bound_preflight_revision="synthetic-rev", backup_verified=False)
        self.assertTrue(verify_readback(p, p["expected_rows"], bound_preflight_revision="synthetic-rev",
                        backup_verified=True)["ok"])

    def test_same_stamp_conflict_and_stale_fail_closed(self):
        old = plan()["expected_rows"]
        with self.assertRaisesRegex(GuardError, "SAME_STAMP_CONFLICT"):
            plan(snapshot(pos=9), old)
        with self.assertRaisesRegex(GuardError, "SOURCE_STALE"):
            plan(snapshot("2026-01-03T07:00:00+00:00"), old)

    def test_source_count_schema_foreign_and_period_guards(self):
        with self.assertRaisesRegex(GuardError, "SOURCE_INCOMPLETE"):
            plan(expected_count=2)
        with self.assertRaisesRegex(GuardError, "TARGET_SCHEMA_OWNER_REVISION_MISMATCH"):
            plan(target_schema="wrong")
        with self.assertRaisesRegex(GuardError, "TARGET_SCHEMA_OWNER_REVISION_MISMATCH"):
            plan(target_owner="hozyushka")
        with self.assertRaisesRegex(GuardError, "FOREIGN_OR_INVALID_SKU"):
            plan(own_nm_ids={101})
        with self.assertRaisesRegex(GuardError, "PERIOD_MISMATCH"):
            plan(expected_period="2026-01-01")
        bad = snapshot()
        bad["cabinet"] = "hozyushka"
        with self.assertRaisesRegex(GuardError, "FOREIGN_CABINET"):
            plan(bad)

    def test_invalid_source_rows_never_silently_drop(self):
        for field, value, reason in [
            ("position", None, "NUMERIC_FIELD_INVALID"),
            ("position", 0, "NUMERIC_FIELD_INVALID"),
            ("position", float("nan"), "NUMERIC_FIELD_INVALID"),
            ("frequency", -1, "NUMERIC_FIELD_INVALID"),
            ("source", "other", "SOURCE_SCOPE_MISMATCH"),
            ("query", "Other phrase", "SOURCE_KEY_MISMATCH"),
        ]:
            with self.subTest(field=field, value=value):
                bad = snapshot()
                bad["data"]["100|sample phrase"][field] = value
                with self.assertRaisesRegex(GuardError, reason):
                    plan(bad)

    def test_public_frequency_unknown_not_zero(self):
        public = snapshot(freq=None)
        public["trust_status"] = "FACTUAL_PUBLIC_SERP"
        public["data"]["100|sample phrase"]["source"] = "wb_public_search"
        p = plan(public)
        self.assertIsNone(p["expected_rows"][0]["frequency"])
        public["data"]["100|sample phrase"]["frequency"] = 0
        with self.assertRaisesRegex(GuardError, "PUBLIC_FREQUENCY_UNAVAILABLE"):
            plan(public)

    def test_readback_and_revision_guard(self):
        p = plan()
        with self.assertRaisesRegex(GuardError, "PREFLIGHT_REVISION_MISMATCH"):
            verify_readback(p, p["expected_rows"], bound_preflight_revision="different", backup_verified=True)
        changed = copy.deepcopy(p["expected_rows"])
        changed[0]["position"] = 99
        with self.assertRaisesRegex(GuardError, "NATIVE_READBACK_MISMATCH"):
            verify_readback(p, changed, bound_preflight_revision="synthetic-rev", backup_verified=True)
        with self.assertRaisesRegex(GuardError, "NATIVE_READBACK_MISMATCH"):
            verify_readback(p, [], bound_preflight_revision="synthetic-rev", backup_verified=True)

    def test_duplicate_or_foreign_targets_fail_closed(self):
        row = plan()["expected_rows"][0]
        with self.assertRaisesRegex(GuardError, "TARGET_FOREIGN_OR_DUPLICATE_KEY"):
            plan(target=[row, row])
        with self.assertRaisesRegex(GuardError, "TARGET_FOREIGN_OR_DUPLICATE_KEY"):
            plan(target=[{**row, "cabinet": "hozyushka"}])


if __name__ == "__main__":
    unittest.main()
