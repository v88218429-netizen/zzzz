"""Offline receipt-audit tests; fixtures contain no private business values."""
import unittest
import json
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from rnp_slot_audit import (CABINETS, GRAINS, SLOT_HOURS, MSK, CabinetContract,
                            CellKey, MetricRule, Receipt, audit_day)

DAY = date(2026, 12, 30)
ASOF = datetime(2026, 12, 31, 1, tzinfo=MSK)


def contract(alias, roster=("sku-a", "sku-b"), rules=None):
    if rules is None:
        rules = tuple(MetricRule("orders", g, "official-orders", decimals=0) for g in GRAINS)
    return CabinetContract(alias, roster, rules, True, True, "approved-v1")


def period(day, grain):
    return day if grain == "day" else day - timedelta(days=day.weekday()) if grain == "week" else day.replace(day=1)


def receipt(alias, sku, grain, hour, day=DAY, **kw):
    base = datetime(day.year, day.month, day.day, hour, tzinfo=MSK)
    r = Receipt(CellKey(alias, sku, "orders", grain, period(day, grain)), alias,
                "official-orders", day, day, hour, base + timedelta(minutes=2),
                base + timedelta(minutes=5), f"{alias}-{sku}-{grain}-{day}-{hour}",
                f"{alias}-{sku}-{grain}-{day}-{hour}", f"id-{alias}-{sku}-{grain}-{day}-{hour}",
                0, 0, True, True)
    return replace(r, **kw)


def all_receipts(day=DAY):
    return [receipt(a, s, g, h, day) for a in CABINETS for s in ("sku-a", "sku-b")
            for g in GRAINS for h in SLOT_HOURS]


def slot(result, hour=0):
    return result["slots"][hour // 3]


def states(result, alias="ap", hour=0):
    return slot(result, hour)["cabinets"][alias]


class ReceiptAuditTests(unittest.TestCase):
    def setUp(self):
        self.contracts = [contract(a) for a in CABINETS]
        self.receipts = all_receipts()

    def audit(self, receipts=None, contracts=None, as_of=ASOF, day=DAY):
        return audit_day(day, as_of, self.contracts if contracts is None else contracts,
                         self.receipts if receipts is None else receipts)

    def test_exact_8_slots_all_6_cabinets_and_zero(self):
        x = self.audit()
        self.assertEqual(x["state"], "VERIFIED")
        self.assertEqual(x["slot_counts"], {"VERIFIED": 8})
        self.assertEqual(states(x)["expected"], 6)
        self.assertEqual(states(x)["counts"], {"VERIFIED": 6})
        self.assertEqual(sum(sum(c["expected"] for c in s["cabinets"].values())
                             for s in x["slots"]), 288)

    def test_missing_receipt_is_not_zero(self):
        x = self.audit(self.receipts[1:])
        self.assertEqual(x["state"], "INCOMPLETE")
        self.assertEqual(states(x)["counts"]["MISSING"], 1)
        self.assertEqual(slot(x)["state"], "MISSED")
        self.assertNotIn('source_value', json.dumps(x))

    def test_partial_source_does_not_pass_even_numeric_zero(self):
        self.receipts[0] = replace(self.receipts[0], source_complete=False)
        self.assertEqual(states(self.audit())["counts"]["PARTIAL"], 1)

    def test_unknown_value_and_no_readback(self):
        self.receipts[0] = replace(self.receipts[0], source_value=None, visible_value=None)
        self.receipts[8] = replace(self.receipts[8], native_readback=False)
        self.assertEqual(states(self.audit())["counts"]["PARTIAL"], 2)

    def test_wrong_cabinet_and_source_family(self):
        self.receipts[0] = replace(self.receipts[0], source_cabinet="aa")
        self.receipts[8] = replace(self.receipts[8], source_family="ads")
        self.assertEqual(states(self.audit())["counts"]["MISMATCH"], 2)

    def test_source_key_mismatch_and_native_values(self):
        self.receipts[0] = replace(self.receipts[0], readback_source_key="another")
        self.receipts[8] = replace(self.receipts[8], visible_value=7)
        self.assertEqual(states(self.audit())["counts"]["MISMATCH"], 2)

    def test_wrong_day_and_old_snapshot(self):
        self.receipts[0] = replace(self.receipts[0], source_day=DAY - timedelta(days=1))
        self.receipts[8] = replace(self.receipts[8], source_at=self.receipts[8].source_at - timedelta(hours=4))
        x = states(self.audit())["counts"]
        self.assertEqual(x["MISMATCH"], 1)
        self.assertEqual(x["STALE"], 1)

    def test_readback_after_deadline(self):
        self.receipts[0] = replace(self.receipts[0], readback_at=self.receipts[0].source_at + timedelta(hours=4))
        self.assertEqual(states(self.audit())["counts"]["STALE"], 1)

    def test_same_timestamp_conflicting_source(self):
        self.receipts.append(replace(self.receipts[0], source_value=5, visible_value=5))
        self.assertEqual(states(self.audit())["counts"]["ERROR"], 1)

    def test_same_timestamp_conflicting_readback(self):
        self.receipts.append(replace(self.receipts[0], visible_value=5))
        self.assertEqual(states(self.audit())["counts"]["ERROR"], 1)

    def test_newest_error_not_hidden_by_older_success(self):
        r = self.receipts[0]
        self.receipts.append(replace(r, source_at=r.source_at + timedelta(minutes=1), error_code="OWNER_TIMEOUT"))
        self.assertEqual(states(self.audit())["counts"]["ERROR"], 1)

    def test_duplicate_same_receipt_does_not_change_success(self):
        self.receipts += [self.receipts[0]]
        self.assertEqual(self.audit()["state"], "VERIFIED")

    def test_absent_or_unverified_contract_blocks_everything(self):
        self.assertEqual(self.audit(contracts=self.contracts[:-1])["state"], "CONFIG_BLOCKED")
        c = self.contracts.copy()
        c[0] = replace(c[0], roster_verified=False)
        self.assertEqual(self.audit(contracts=c)["state"], "CONFIG_BLOCKED")

    def test_metric_scope_missing_grain_and_duplicate(self):
        c = self.contracts.copy()
        c[0] = replace(c[0], metrics=(c[0].metrics[0], c[0].metrics[0]))
        self.assertEqual(self.audit(contracts=c)["state"], "CONFIG_BLOCKED")

    def test_no_unknown_cabinet_or_unexpected_sku(self):
        r = self.receipts[0]
        self.receipts.append(replace(r, key=replace(r.key, cabinet="foreign")))
        self.receipts.append(replace(r, key=replace(r.key, sku="outside")))
        x = self.audit()
        self.assertEqual(slot(x)["foreign_keys"], 1)
        self.assertEqual(states(x)["unexpected_keys"], 1)
        self.assertEqual(slot(x)["state"], "MISSED")

    def test_actual_numeric_types_not_formatted_strings(self):
        self.receipts[0] = replace(self.receipts[0], source_value="0", visible_value="0")
        self.receipts[8] = replace(self.receipts[8], visible_value="0 ₽")
        self.assertEqual(states(self.audit())["counts"]["ERROR"], 1)
        self.assertEqual(states(self.audit())["counts"]["MISMATCH"], 1)

    def test_decimal_precision_explicit_only(self):
        c = self.contracts.copy()
        c[0] = replace(c[0], metrics=tuple(replace(r, decimals=2) for r in c[0].metrics))
        self.receipts[0] = replace(self.receipts[0], source_value=Decimal("3.456"), visible_value=Decimal("3.46"))
        self.assertEqual(self.audit(contracts=c)["state"], "VERIFIED")

    def test_future_and_open_slots_are_not_missed(self):
        a = datetime(2026, 12, 30, 4, tzinfo=MSK)
        x = self.audit(receipts=[], as_of=a)
        self.assertEqual(x["slot_counts"], {"MISSED": 1, "IN_PROGRESS": 1, "PENDING": 6})

    def test_year_month_week_rollover(self):
        day = date(2027, 1, 1)
        x = self.audit(day=day, as_of=datetime(2027, 1, 2, 1, tzinfo=MSK), receipts=all_receipts(day))
        self.assertEqual(x["state"], "VERIFIED")
        bad = all_receipts(day)
        r = bad[8]
        bad[8] = replace(r, key=replace(r.key, period_start=date(2026, 12, 31)))
        self.assertEqual(self.audit(day=day, as_of=datetime(2027, 1, 2, 1, tzinfo=MSK), receipts=bad)["state"], "INCOMPLETE")

    def test_closed_source_date_rule_is_explicit(self):
        c = self.contracts.copy()
        c[0] = replace(c[0], metrics=tuple(replace(r, source_day_offset=-1) if r.grain == "day" else r for r in c[0].metrics))
        self.receipts = [replace(r, source_day=DAY-timedelta(days=1)) if r.key.cabinet == "ap" and r.key.grain == "day" else r for r in self.receipts]
        self.assertEqual(self.audit(contracts=c)["state"], "VERIFIED")

    def test_actual_observed_run_scope_cannot_mark_all6_GREEN(self):
        # Actual 30-Dec scheduler evidence (no business row values):
        # 52730334642 private archive verified AP/AA/YV; no native visible cells.
        # 52740280979 HZ current-only, DOM skipped, finance/closed not verified.
        # Collar 15:35 current advertising campaign coverage=false.
        # Model only scope/certainty on synthetic cells, never invent values.
        r = self.receipts
        scoped = [replace(x, native_readback=False, readback_at=None)
                  for x in r if x.key.cabinet in ("ap", "aa", "yv") and x.slot_hour == 12]
        scoped += [replace(x, source_complete=False) for x in r
                   if x.key.cabinet == "collar" and x.slot_hour == 12]
        scoped += [x for x in r if x.key.cabinet == "ozhz" and x.slot_hour == 12 and x.key.grain == "day"]
        x = self.audit(receipts=scoped)
        self.assertEqual(slot(x, 12)["state"], "MISSED")
        self.assertEqual(states(x, "ozdom", 12)["counts"], {"MISSING": 6})
        self.assertEqual(states(x, "ozhz", 12)["counts"], {"VERIFIED": 2, "MISSING": 4})
        self.assertEqual(states(x, "ap", 12)["counts"], {"PARTIAL": 6})
        self.assertEqual(states(x, "collar", 12)["counts"], {"PARTIAL": 6})

if __name__ == "__main__":
    unittest.main()
