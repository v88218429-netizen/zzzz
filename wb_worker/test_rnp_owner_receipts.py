"""Offline owner-adapter fixtures; no underlying business values."""
import unittest
from dataclasses import replace
from datetime import date, datetime, timedelta
from rnp_slot_audit import CABINETS, GRAINS, SLOT_HOURS, MSK, CabinetContract, CellKey, MetricRule
from rnp_owner_receipts import (WB119_HEADER, COLLAR_HEADER, WB_METRICS, NativeCell, Batch,
                                OzonSourceCell, wb_row_source_key, collar_row_source_key,
                                ozon_cell_source_key, wb119_receipts, collar_receipts,
                                ozon_current_receipts, audit_owner_day, OwnerTrigger, check_owner_triggers,
                                Finance90Key, validate_ap_finance90, wb_current_formula, wb_native_formula_cell)

DAY = date(2026,12,30)
def at(hour,minute=0,second=0):
    return datetime(2026,12,30,hour,minute,second,tzinfo=MSK)


def wb_row(alias="aa",sku=123,obs=at(16,6,58),check=at(16,6,58),fresh=True):
    # Synthetic values, actual 30-Dec AA commit-observation timestamp.
    return [DAY.isoformat(),alias,sku,"seller","name",0,0,1,0,obs,check,
            True,True,fresh,True,"OBSERVED","WB_ANALYTICS_PRODUCTS_PERIOD_V1"]


def wb_native(alias,row,read=at(16,10),target_prefix="own-rnp"):
    key=wb_row_source_key(alias,DAY,row)
    cells=[NativeCell(CellKey(alias,str(row[2]),m,"day",DAY),target_prefix+"|01_Дни|"+m,
                      row[col],read,True,key,"native-proof","wb-book-"+alias) for m,col in WB_METRICS.items()]
    return cells,{c.key:c.target_ref for c in cells}


def wb_batch(alias,row,projection=None,native=None,bindings=None,owner_failure="",hour=15,raw=None):
    if native is None:
        native,bindings=wb_native(alias,row)
    return wb119_receipts(alias,DAY,hour,WB119_HEADER, raw if raw is not None else [row],
                           WB119_HEADER, [row] if projection is None else projection,
                           native,bindings or {},owner_failure,source_book_ref="wb-book-"+alias,expected_book_ref="wb-book-"+alias)


def collar_row(coverage=False):
    return [DAY.isoformat()+"|123",DAY.isoformat(),123,0,0,5,2,0,0,0,0,at(15,35),
            at(15,35),0,0,0,0,0,at(15,35,32),coverage,"own-direct"]


def ozon_receipt(alias="ozhz"):
    oid={"ozdom":"1","ozhz":"2"}[alias]
    full="a"*64; current="b"*64
    key=f"ozon-current-v1|cabinet={oid}|parent_sha256={full}|day={DAY.isoformat()}|scope_sha256={current}"
    return dict(ok=True,action="ozon_current_atomic_orders_receipt",mode="READBACK_ONLY",cabinet=oid,
                day=DAY.isoformat(),source_key=key,source_rows=42,full_source_sha256=full,
                current_source_sha256=current,native_write=False,current_day_readback=True,
                historical_readback=False,finance_readback=False,receipt_only=True,
                sku_rows=1,verified_day_rows=2,projection_sha256="c"*64)


class OwnerAdapterTests(unittest.TestCase):
    def native_formula_example(self,metric="orders_units",**kw):
        row=wb_row()
        number=83 if metric=="orders_units" else 84
        code="pcs_ordersCount" if metric=="orders_units" else "pcs_ordersSumRub"
        col="F" if metric=="orders_units" else "G"
        args=dict(alias="aa",day=DAY,metric=metric,row_number=number,
                  row_metadata=[123,"seller","name",code],raw_row=row,projection_row=row,
                  source_book_ref="aa-book",target_book_ref="aa-book",
                  independently_bound_book_ref="aa-book",target_sheet_id="433547363",
                  target_a1=f"M{number}",independently_bound_target=f"433547363|M{number}",
                  visible_day="Текущий срез",spreadsheet_timezone="Etc/GMT",
                  visible_formula=wb_current_formula("aa",number,col),visible_effective_value=0,
                  readback_at=at(16,44),receipt_id="native-formula-proof")
        args.update(kw)
        return wb_native_formula_cell(**args)

    def test_actual_aa_formula_shape_and_two_metric_cells(self):
        # Actual canonical formula shape M83; synthetic business row values.
        expected='=IFERROR(LET(i;MATCH($F83;\'121_WB_Текущий_Подбор\'!$C$2:$C$500;0);d;INDEX(\'121_WB_Текущий_Подбор\'!$A$2:$A$500;i);cab;INDEX(\'121_WB_Текущий_Подбор\'!$B$2:$B$500;i);ok;INDEX(\'121_WB_Текущий_Подбор\'!$N$2:$N$500;i);v;INDEX(\'121_WB_Текущий_Подбор\'!$F$2:$F$500;i);IF(AND(INT(d)=INT(NOW()+3/24);cab="aa";ok=TRUE;ISNUMBER(v);LEN(TO_TEXT(v))>0);v;""));"")'
        self.assertEqual(wb_current_formula("aa",83,"F"),expected)
        a=self.native_formula_example();b=self.native_formula_example(metric="orders_rub")
        self.assertEqual(a.target_ref,"433547363|M83")
        self.assertEqual(b.target_ref,"433547363|M84")
        self.assertTrue(a.readback_verified and b.readback_verified)

    def test_native_formula_wrong_authority_or_axis_rejected(self):
        for kw in (dict(visible_formula=wb_current_formula("ap",83,"F")),
                   dict(visible_formula=wb_current_formula("aa",83,"G")),
                   dict(visible_day="29.12.2026"),
                   dict(spreadsheet_timezone="Europe/Moscow"),
                   dict(target_a1="N83"),dict(target_book_ref="other"),
                   dict(row_metadata=[123,"seller","name","pcs_ordersSumRub"]),
                   dict(visible_effective_value="0 ₽")):
            with self.assertRaises(ValueError): self.native_formula_example(**kw)

    def test_native_formula_unproven_open_cart_coverage_not_assumed(self):
        with self.assertRaisesRegex(ValueError,"WB_NATIVE_METRIC_UNVERIFIED"):
            self.native_formula_example(metric="opens")

    def test_existing_wb_raw_header_scope(self):
        row=wb_row()
        b=wb_batch("aa",row)
        self.assertEqual(len(b.receipts),4)
        self.assertFalse(b.issues)
        self.assertTrue(all(r.source_complete and r.native_readback for r in b.receipts))
        self.assertEqual({r.key.grain for r in b.receipts},{"day"})
        self.assertEqual(b.receipts[0].visible_value,0)

    def test_aa_timeout_after_exact_commit_16_06(self):
        row=wb_row()
        b=wb_batch("aa",row,owner_failure="OWNER_TIMEOUT_360")
        self.assertTrue(all(r.error_code=="" and r.native_readback for r in b.receipts))

    def test_yv_timeout_after_exact_commit_16_40(self):
        # Actual observed YV 16:40:55, native exact after timeout.
        row=wb_row("yv",obs=at(16,40,55),check=at(16,40,55))
        cells,bindings=wb_native("yv",row,read=at(16,45))
        b=wb_batch("yv",row,native=cells,bindings=bindings,owner_failure="OWNER_TIMEOUT_360")
        self.assertTrue(all(r.error_code=="" and r.native_readback for r in b.receipts))

    def test_ap_timeout_without_new_commit(self):
        # Actual AP latest earlier 13:10:04: do not attribute to later job.
        row=wb_row("ap",obs=at(13,10,4),check=at(13,10,4))
        b=wb_batch("ap",row,native=[],bindings={},owner_failure="WB_WATCHDOG_INTERNAL")
        self.assertTrue(all(r.error_code=="WB_WATCHDOG_INTERNAL" and not r.native_readback for r in b.receipts))
        self.assertEqual(b.receipts[0].source_at,at(13,10,4))

    def test_duplicate_and_foreign_raw_keys(self):
        row=wb_row()
        b=wb_batch("aa",row,raw=[row,row,wb_row("ap")])
        self.assertIn("DUPLICATE_WB_DATE_CABINET_SKU",b.issues)
        self.assertIn("FOREIGN_WB_SOURCE_CABINET",b.issues)

    def test_archive_v3_is_distinct_authority_never_current_period_v1(self):
        row=wb_row("ap",obs=at(13,10,4),check=at(13,10,4))
        row[16]="WB_ANALYTICS_PRODUCTS_HISTORY_V3_ARCHIVE"
        b=wb_batch("ap",row)
        self.assertIn("WB_SOURCE_AUTHORITY_MISMATCH",b.issues)
        b=wb119_receipts("ap",DAY,15,WB119_HEADER,[row],WB119_HEADER,[row],[],{},
                         "WB_WATCHDOG_INTERNAL",source_book_ref="ap-book",expected_book_ref="ap-book",
                         expected_source_authority="WB_ANALYTICS_PRODUCTS_HISTORY_V3_ARCHIVE")
        self.assertEqual({r.source_family for r in b.receipts},{"WB119_121_ARCHIVE_V3"})
        self.assertEqual(b.receipts[0].source_at,at(13,10,4))
        self.assertFalse(any(r.native_readback for r in b.receipts))

    def test_wb_source_q_must_match_native_authority(self):
        row=wb_row()
        row[16]="OTHER_SOURCE"
        b=wb_batch("aa",row)
        self.assertIn("WB_SOURCE_AUTHORITY_MISMATCH",b.issues)
        self.assertFalse(b.receipts)

    def test_missing_or_changed_121_never_uses_119_alone(self):
        row=wb_row()
        changed=list(row);changed[5]=2
        for projected in ([],[changed]):
            b=wb_batch("aa",row,projection=projected)
            self.assertIn("WB121_KEY_OR_FIELD_MISMATCH",b.issues)
            self.assertFalse(any(r.source_complete for r in b.receipts))

    def test_freshness_flags_and_actual_observation_distinct(self):
        row=wb_row(fresh=False)
        self.assertFalse(any(r.source_complete for r in wb_batch("aa",row).receipts))
        row=wb_row(fresh="FALSE")
        self.assertFalse(any(r.source_complete for r in wb_batch("aa",row).receipts))
        row=wb_row(obs=at(16)+timedelta(days=-1),check=at(16))
        self.assertFalse(any(r.source_complete for r in wb_batch("aa",row).receipts))

    def test_foreign_target_and_duplicate_native(self):
        row=wb_row()
        cells,b=wb_native("aa",row)
        foreign=replace(cells[0],key=replace(cells[0].key,cabinet="ap"))
        r=wb_batch("aa",row,native=cells+[cells[0],foreign],bindings=b)
        self.assertIn("FOREIGN_NATIVE_CABINET",r.issues)
        self.assertIn("DUPLICATE_NATIVE_KEY_OR_TARGET",r.issues)

    def test_foreign_source_or_native_workbook(self):
        row=wb_row()
        cells,b=wb_native("aa",row)
        out=wb119_receipts("aa",DAY,15,WB119_HEADER,[row],WB119_HEADER,[row],cells,b,
                           source_book_ref="ap-book",expected_book_ref="aa-book")
        self.assertIn("WB_SOURCE_WORKBOOK_UNVERIFIED",out.issues)
        out=wb_batch("aa",row,native=[replace(cells[0],workbook_ref="other")],bindings=b)
        self.assertIn("FOREIGN_OR_UNVERIFIED_NATIVE_WORKBOOK",out.issues)

    def test_target_binding_and_wrong_source_key(self):
        row=wb_row()
        cells,b=wb_native("aa",row)
        r=wb_batch("aa",row,native=[replace(cells[0],target_ref="other")],bindings=b)
        self.assertIn("NATIVE_TARGET_BINDING_MISMATCH",r.issues)
        r=wb_batch("aa",row,native=[replace(cells[0],source_key="another")],bindings=b,owner_failure="TIMEOUT")
        self.assertEqual(r.receipts[0].error_code,"TIMEOUT")
        self.assertEqual(r.receipts[0].readback_source_key,"another")

    def test_store_total_not_inferred_from_partial_roster(self):
        row=wb_row()
        b=wb_batch("aa",row)
        self.assertEqual({r.key.sku for r in b.receipts},{"123"})
        self.assertNotIn("TOTAL",{r.key.sku for r in b.receipts})

    def test_collar_actual_partial_coverage_does_not_claim_full_ad(self):
        row=collar_row()
        key=CellKey("collar","123","ad_direct_spend_observed","day",DAY)
        c=NativeCell(key,"own|direct",0,at(15,40),True,
                     collar_row_source_key(DAY,row,key.metric),"native","collar-book")
        b=collar_receipts(DAY,15,COLLAR_HEADER,[row],[c],{key:c.target_ref},source_book_ref="collar-book",expected_book_ref="collar-book")
        d={r.key.metric:r for r in b.receipts}
        self.assertTrue(d["ad_direct_spend_observed"].source_complete)
        self.assertFalse(d["ad_orders_rub_full"].source_complete)
        self.assertNotIn("organic",d)

    def test_collar_separate_metric_stamps(self):
        row=collar_row()
        row[11]=at(14);row[12]=at(15,10)
        d={r.key.metric:r.source_at for r in collar_receipts(DAY,15,COLLAR_HEADER,[row],[],{},source_book_ref="collar-book",expected_book_ref="collar-book").receipts}
        self.assertEqual(d["fbs_new_waiting"],at(14))
        self.assertEqual(d["rating"],at(15,10))
        self.assertEqual(d["ad_direct_spend_observed"],at(15,35,32))

    def test_collar_invalid_key_or_duplicate(self):
        row=collar_row()
        bad=list(row);bad[0]="different"
        b=collar_receipts(DAY,15,COLLAR_HEADER,[row,row,bad],[],{},source_book_ref="collar-book",expected_book_ref="collar-book")
        self.assertIn("DUPLICATE_COLLAR_DATE_SKU",b.issues)
        self.assertIn("COLLAR_SOURCE_ROW_INVALID",b.issues)

    def ozon_batch(self,alias="ozhz",rec=None,cells=None,request_mode="READBACK_ONLY"):
        r=ozon_receipt(alias)
        if rec is None: rec=r
        key=CellKey(alias,"123","orders_units","day",DAY)
        source=[OzonSourceCell(key,0,True)] if cells is None else cells
        n=NativeCell(key,"own|day|I",0,at(14,32),True,
                     ozon_cell_source_key(r["source_key"],key),"atomic-native","ozon-book-"+alias)
        return ozon_current_receipts(alias,DAY,12,at(14,31),rec,r["source_key"],
                                     r["current_source_sha256"],source,[n],{key:n.target_ref},request_mode=request_mode, expected_book_ref="ozon-book-"+alias)

    def test_ozon_hz_atomic_current_day_receipt_only(self):
        b=self.ozon_batch()
        self.assertFalse(b.issues)
        self.assertEqual(len(b.receipts),1)
        self.assertTrue(b.receipts[0].native_readback)
        self.assertEqual(b.receipts[0].key.metric,"orders_units")
        self.assertEqual(b.receipts[0].visible_value,0)

    def test_primary_ozon_atomic_response_without_projection_hash(self):
        # Actual v695 primary shape: no response mode or projection hash;
        # known request was ATOMIC_PILOT. Native readback still independent.
        r=ozon_receipt()
        r.update(action="ozon_current_atomic_orders",native_write=True,requests=3,changed_cells=95)
        for k in ("mode","projection_sha256","receipt_only","verified_day_rows"): del r[k]
        self.assertFalse(self.ozon_batch(rec=r,request_mode="ATOMIC_PILOT").issues)
        self.assertTrue(self.ozon_batch(rec=r).issues)
        r["native_write"]=False;r["current_day_readback"]=False
        self.assertTrue(self.ozon_batch(rec=r,request_mode="ATOMIC_PILOT").issues)

    def test_ozon_dom_skipped_hz_cannot_substitute(self):
        r=ozon_receipt("ozhz")
        self.assertIn("OZON_CURRENT_ATOMIC_RECEIPT_UNVERIFIED",self.ozon_batch("ozdom",r).issues)
        self.assertIn("OZON_CURRENT_ATOMIC_RECEIPT_UNVERIFIED",self.ozon_batch(rec={"run":False}).issues)

    def test_ozon_readonly_finance_probe_not_native_commit(self):
        r={"cabinet":2,"days":2,"native_writes":0,"idempotent":False,"latest_by_date":True}
        self.assertIn("OZON_CURRENT_ATOMIC_RECEIPT_UNVERIFIED",self.ozon_batch(rec=r).issues)

    def test_ozon_digest_or_scope_tampering(self):
        for name,value in (("current_source_sha256","d"*64),("full_source_sha256","d"*64),
                           ("current_day_readback",False),("finance_readback",True),
                           ("historical_readback",True),("native_write",True)):
            r=ozon_receipt();r[name]=value
            self.assertTrue(self.ozon_batch(rec=r).issues)

    def test_ozon_cpc_finance_and_historical_not_current_orders(self):
        key=CellKey("ozhz","123","cogs","day",DAY)
        b=self.ozon_batch(cells=[OzonSourceCell(key,0,True)])
        self.assertIn("OZON_SOURCE_SCOPE_MISMATCH",b.issues)
        self.assertFalse(b.receipts)

    def test_source_partial_zero_not_complete(self):
        key=CellKey("ozhz","123","orders_units","day",DAY)
        r=self.ozon_batch(cells=[OzonSourceCell(key,0,False)]).receipts[0]
        self.assertFalse(r.source_complete)

    def test_foreign_duplicate_minute_owner_trigger_distinct_from_data(self):
        # Actual repeated foreign minute execution observed in 3 separate owner scopes.
        # Synthetic project/trigger UIDs; no private access identifiers in repo.
        expected={"ap":("ap-owner","ap-trigger","finance"),
                  "aa":("aa-owner","aa-trigger","finance"),
                  "yv":("yv-owner","yv-trigger","finance")}
        a=OwnerTrigger("aa","foreign-main","aa-trigger","finance",at(16,21,5))
        b=replace(a,started_at=at(16,21,40))
        self.assertEqual(check_owner_triggers(expected,[a,b]),
                         ("DUPLICATE_OWNER_MINUTE_TRIGGER","FOREIGN_OWNER_TRIGGER"))
        self.assertFalse(check_owner_triggers(expected,[OwnerTrigger("aa","aa-owner","aa-trigger","finance",at(16,21))]))

    def test_finance90_legacy_shadow_excluded_without_deleting(self):
        # Actual AP marker and canonical key structure, synthetic SKU/date value.
        a=Finance90Key("ap",DAY,"123","day|2026-12-30|sanych_wb|123")
        shadow=replace(a,legacy_ao="LEGACY_DUPLICATE_SHADOW")
        self.assertFalse(validate_ap_finance90([a,shadow]))
        self.assertEqual(validate_ap_finance90([a,a]),("FINANCE90_ACTIVE_DUPLICATE_KEY",))
        self.assertEqual(validate_ap_finance90([shadow]),("FINANCE90_SHADOW_ORPHAN",))
        self.assertEqual(validate_ap_finance90([replace(a,alias="aa")]),("FINANCE90_FOREIGN_OR_INVALID_KEY",))

    def test_owner_conflict_cannot_be_hidden_by_older_full_slot(self):
        # Synthetic all-slot full core evidence from the original audit fixture.
        from test_rnp_slot_audit import contract, all_receipts
        contracts=[contract(a) for a in CABINETS]
        receipts=all_receipts()
        good=[Batch(a,DAY,h,tuple(r for r in receipts if r.key.cabinet==a and r.slot_hour==h))
              for a in CABINETS for h in SLOT_HOURS]
        conflict=Batch("aa",DAY,15,(),("FOREIGN_WB_SOURCE_CABINET",))
        x=audit_owner_day(DAY,at(23,59)+timedelta(hours=1),contracts,good+[conflict])
        self.assertEqual(x["state"],"INCOMPLETE")
        self.assertEqual(x["slots"][5]["cabinets"]["aa"]["state"],"MISSED")

if __name__=="__main__":
    unittest.main()
