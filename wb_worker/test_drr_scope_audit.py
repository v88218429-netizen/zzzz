"""Offline DRR audit tests; no private data values."""
from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal
import unittest
from rnp_slot_audit import CABINETS, MSK
from drr_scope_audit import LEVELS,DrrKey,DrrContractCell,DrrCell,drr_audit_day

DAY=date(2026,12,30)
NOW=datetime(2026,12,31,1,tzinfo=MSK)
AT=datetime(2026,12,30,22,tzinfo=MSK)


def fixture(day=DAY,closed=True):
    rules=[];cells=[]
    for a in CABINETS:
        for l in LEVELS:
            # One synthetic unit per scope; real owner roster must be independent.
            k=DrrKey(a,day,l,"key", "Spend")
            family="WB_V4_ZONE_STATS" if a in ("ap","aa","yv","collar") else "OZON_FULL_CAMPAIGN"
            target=f"{a}|{l}|cell"
            r=DrrContractCell(k,family,l,"currency",target,"#000000","#ffffff",True,2,
                              require_closed=closed)
            c=DrrCell(k,a,day,family,l,"source",AT,True,closed,0,target,0,
                      AT+timedelta(minutes=3),"source",True,"CURRENCY",'#,##0.00 "₽"',
                      "#000000","#ffffff")
            rules.append(r);cells.append(c)
    return rules,cells


class DrrScopeTests(unittest.TestCase):
    def setUp(self):
        self.rules,self.cells=fixture()

    def audit(self,now=NOW,day=DAY,roster=True):
        return drr_audit_day(self.rules,self.cells,day,now,roster)

    def test_exact_six_scope_and_zero(self):
        x=self.audit()
        self.assertEqual(x["state"],"VERIFIED")
        self.assertEqual(x["counts"],{"VERIFIED":24})

    def test_missing_query_not_closed_even_if_campaign_and_sku_present(self):
        self.cells=[c for c in self.cells if not (c.key.cabinet=="aa" and c.key.level=="query")]
        x=self.audit()
        self.assertEqual(x["state"],"INCOMPLETE")
        self.assertEqual(x["gaps"][0]["level"],"query")

    def test_incomplete_contract_or_unverified_roster(self):
        self.rules=[r for r in self.rules if not (r.key.cabinet=="ozdom" and r.key.level=="query")]
        self.assertEqual(self.audit()["state"],"CONFIG_BLOCKED")
        self.rules,self.cells=fixture()
        self.assertEqual(self.audit(roster=False)["state"],"CONFIG_BLOCKED")

    def test_v3_campaign_inventory_is_not_v4_zone_statistics(self):
        self.cells[1]=replace(self.cells[1],source_family="WB_V3_CAMPAIGN_INVENTORY")
        self.cells[2]=replace(self.cells[2],source_complete=False)
        x=self.audit()["counts"]
        self.assertEqual(x["SOURCE_SCOPE_MISMATCH"],1)
        self.assertEqual(x["SOURCE_COVERAGE_PARTIAL"],1)

    def test_ozon_cpc_only_sku_not_full_campaign_scope(self):
        i=next(i for i,c in enumerate(self.cells) if c.key.cabinet=="ozhz" and c.key.level=="sku")
        self.cells[i]=replace(self.cells[i],source_family="OZON_CPC_SKU_ONLY")
        self.assertEqual(self.audit()["counts"]["SOURCE_SCOPE_MISMATCH"],1)

    def test_duplicate_foreign_and_wrong_date(self):
        self.cells.append(self.cells[0])
        self.cells[1]=replace(self.cells[1],source_cabinet="aa")
        self.cells[2]=replace(self.cells[2],source_day=DAY-timedelta(days=1))
        x=self.audit()["counts"]
        self.assertEqual(x["DUPLICATE_SCOPE_KEY"],1)
        self.assertEqual(x["SOURCE_SCOPE_MISMATCH"],2)

    def test_money_date_format_and_plan_fact_anchor(self):
        self.cells[0]=replace(self.cells[0],number_pattern="#,##0.00")
        self.cells[1]=replace(self.cells[1],foreground="#ff0000")
        self.cells[2]=replace(self.cells[2],background="#ffff00")
        self.rules[3]=replace(self.rules[3],format_reference_verified=False)
        self.cells[4]=replace(self.cells[4],number_type="NUMBER")
        x=self.audit()["counts"]
        for reason in ("NATIVE_RUBLE_PATTERN","NATIVE_FOREGROUND","NATIVE_BACKGROUND",
                       "FORMAT_REFERENCE_UNVERIFIED","NATIVE_NUMBER_TYPE"):
            self.assertEqual(x[reason],1)
        k=replace(self.rules[0].key,metric="Day")
        self.rules[0]=replace(self.rules[0],key=k,unit="date",min_decimals=0)
        self.cells[0]=replace(self.cells[0],key=k,number_type="DATE",number_pattern="dd.mm.yyyy",
                              source_value=46386,native_value=46386)
        self.assertNotIn("NATIVE_RUBLE_PATTERN",self.audit()["counts"])

    def ratio(self,i=0,metric="CTR",den="impressions"):
        k=replace(self.rules[i].key,metric=metric)
        self.rules[i]=replace(self.rules[i],key=k,unit="percent",min_decimals=2,denominator=den)
        self.cells[i]=replace(self.cells[i],key=k,source_value=Decimal("0.0638"),
                              native_value=Decimal("0.0638"),number_type="PERCENT",number_pattern="0.00%",
                              denominator=den,denominator_source_key="den-source",denominator_at=AT,
                              denominator_day=DAY,denominator_cabinet=k.cabinet,
                              ratio_numerator=638,ratio_denominator_value=10000)
    def test_ctr_precision_and_native_type(self):
        self.ratio()
        self.assertEqual(self.audit()["state"],"VERIFIED")
        self.cells[0]=replace(self.cells[0],number_pattern="0%")
        self.assertEqual(self.audit()["counts"]["NATIVE_PRECISION"],1)

    def test_drr_vs_acos_denominator(self):
        self.ratio(metric="DRR",den="all_orders_rub")
        self.ratio(i=1,metric="ACoS",den="attributed_orders_rub")
        self.assertEqual(self.audit()["state"],"VERIFIED")
        self.cells[0]=replace(self.cells[0],denominator="attributed_orders_rub")
        self.assertEqual(self.audit()["counts"]["RATIO_DENOMINATOR_SCOPE"],1)

    def test_unsynced_ozon_ratio_denominator_and_value(self):
        self.ratio(metric="DRR",den="all_orders_rub")
        self.cells[0]=replace(self.cells[0],denominator_at=AT-timedelta(hours=2))
        self.assertEqual(self.audit()["counts"]["RATIO_SOURCE_TIMES_UNSYNCHRONIZED"],1)
        self.cells[0]=replace(self.cells[0],denominator_at=AT,ratio_denominator_value=0)
        self.assertEqual(self.audit()["counts"]["RATIO_DENOMINATOR_NOT_POSITIVE_OR_UNVERIFIED"],1)
        self.cells[0]=replace(self.cells[0],ratio_denominator_value=1)
        self.assertEqual(self.audit()["counts"]["RATIO_VALUE_MISMATCH"],1)

    def test_missing_history_no_current_snapshot_substitution(self):
        self.cells[0]=replace(self.cells[0],source_closed=False)
        self.assertEqual(self.audit()["counts"]["CLOSED_HISTORY_NOT_VERIFIED"],1)
        self.rules,self.cells=fixture(closed=False)
        self.assertEqual(self.audit(now=NOW+timedelta(hours=1))["counts"]["CURRENT_SOURCE_STALE"],24)

    def test_native_formula_effective_value_not_formula_text(self):
        self.cells[0]=replace(self.cells[0],native_value="=SUM(A1:A5)")
        self.assertEqual(self.audit()["counts"]["NATIVE_NUMERIC_TYPE"],1)

    def test_native_source_or_target_mismatch(self):
        self.cells[0]=replace(self.cells[0],native_source_key="wrong")
        self.cells[1]=replace(self.cells[1],target_ref="other")
        x=self.audit()["counts"]
        self.assertEqual(x["NATIVE_PROVENANCE_MISMATCH"],1)
        self.assertEqual(x["NATIVE_READBACK_OR_TARGET_MISMATCH"],1)

if __name__=="__main__":
    unittest.main()
