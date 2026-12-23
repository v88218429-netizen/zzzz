import unittest
import csv
import json
import os
import tempfile
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
import traffic_sync
from traffic_sync import (_campaign_ids, _stats_rows, _funnel_rows, _upsert_rows,
                          _rows_from_monitoring_start, _derive_organic_rows,
                          _number_sum, MONITORING_START, _row_count_for_shop)


class TrafficParsingTest(unittest.TestCase):
    def test_partial_campaign_accounting_is_not_zero(self):
        omitted = traffic_sync._partition_campaign_responses([1, 2, 3, 4], [1], [2], [3])
        self.assertEqual(omitted, {4})
        self.assertFalse(traffic_sync._campaign_scope_is_complete({
            "campaigns_with_null_payload": 0,
            "campaigns_omitted_from_successful_payload": 1,
        }))
        with self.assertRaises(ValueError):
            traffic_sync._partition_campaign_responses([1], [1, 1], [], [])
        with self.assertRaises(ValueError):
            traffic_sync._partition_campaign_responses([1], [2], [], [])
        with self.assertRaises(ValueError):
            traffic_sync._partition_campaign_responses([1], [1], [1], [])

    def test_funnel_closed_day_scope_is_distinct_from_present_product(self):
        day = "2026-12-22"
        data = [
            {"product": {"nmId": 1}, "history": [{"date": day}]},
            {"product": {"nmId": 2}, "history": [{"date": "2026-12-23"}]},
        ]
        self.assertEqual(traffic_sync._funnel_response_ids([1, 2, 3], data, day), ({1, 2}, {1}))
        with self.assertRaises(ValueError):
            traffic_sync._funnel_response_ids([2], data, day)

    def test_row_count_for_shop_counts_aggregate_organic_file_by_shop(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "organic_sku_day.csv"
            with path.open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=traffic_sync.ORGANIC_COLUMNS)
                writer.writeheader()
                for shop in ("ap", "aa", "ap", "yv"):
                    writer.writerow({"shop": shop})
            self.assertEqual(_row_count_for_shop(path, "ap"), 2)
            self.assertEqual(_row_count_for_shop(path, "aa"), 1)
            self.assertEqual(_row_count_for_shop(path, "yv"), 1)
            self.assertEqual(_row_count_for_shop(path, "missing"), 0)

    def test_organic_is_derived_only_when_both_sources_are_complete(self):
        funnel = [
            ["ap", "2026-10-09", 42, "SKU42", 50, 9, 3, 100, "WB Analytics products/history"],
            ["aa", "2026-10-09", 43, "SKU43", 15, 2, 1, 50, "WB Analytics products/history"],
            ["yv", "2026-10-09", 44, "SKU44", 3, 2, 1, 25, "WB Analytics products/history"],
            ["ap", "2026-10-10", 45, "SKU45", "", 0, 0, 0, "WB Analytics products/history"],
        ]
        ads = [
            ["ap", "2026-10-09", 1, 42, 100, 7, 3, 2, 10, 100, "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU42"],
            ["yv", "2026-10-09", 2, 44, 100, 4, 3, 2, 10, 100, "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU44"],
        ]
        coverage = {
            "ap": {"ok": True, "campaigns": 5, "campaigns_without_period_statistics": 1},
            "aa": {"ok": True, "campaigns": 400, "campaigns_with_null_payload": 400},
            "yv": {"ok": True, "campaigns": 3},
        }
        rows = _derive_organic_rows(funnel, ads, coverage)
        by_key = {(row[0], row[1], str(row[2])): row for row in rows}
        self.assertEqual(by_key[("ap", "2026-10-09", "42")][6], 43)
        self.assertEqual(by_key[("ap", "2026-10-09", "42")][10], "DERIVED_COMPLETE")
        self.assertEqual(by_key[("aa", "2026-10-09", "43")][5:7], ["", ""])
        self.assertEqual(by_key[("aa", "2026-10-09", "43")][10], "ADVERTISING_COVERAGE_INCOMPLETE")
        self.assertEqual(by_key[("yv", "2026-10-09", "44")][10], "MEASUREMENT_MISMATCH")
        self.assertEqual(by_key[("ap", "2026-10-10", "45")][10], "TOTAL_OPEN_MISSING")

    def test_organic_uses_confirmed_business_scope_despite_out_of_scope_nulls(self):
        funnel = [["aa", "2026-10-09", 43, "SKU43", 15, 2, 1, 50, "WB Analytics products/history"]]
        ads = [["aa", "2026-10-09", 3, 43, 100, 2, 1, 1, 10, 50,
                "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU43"]]
        coverage = {"aa": {
            "ok": True,
            "campaigns": 12,
            "campaigns_with_null_payload": 9,
            "business_scope_campaigns": 3,
            "business_scope_missing": 0,
            "business_scope_unexpected_responses": 0,
            "business_scope_verified": True,
        }}
        row = _derive_organic_rows(funnel, ads, coverage)[0]
        self.assertEqual(row[5:7], [2, 13])
        self.assertEqual(row[10], "DERIVED_COMPLETE")
        self.assertTrue(traffic_sync._campaign_scope_is_complete(coverage["aa"]))

        coverage["aa"]["business_scope_missing"] = 1
        coverage["aa"]["business_scope_verified"] = False
        row = _derive_organic_rows(funnel, ads, coverage)[0]
        self.assertEqual(row[5:7], ["", ""])
        self.assertEqual(row[10], "ADVERTISING_COVERAGE_INCOMPLETE")

    def test_business_scope_bootstrap_requires_recent_matching_verified_poll(self):
        now = datetime.fromisoformat("2026-10-13T12:00:00+03:00")
        previous = {
            "finishedAt": "2026-10-13T11:00:00+03:00",
            "shops": {"aa": {
                "ok": True,
                "errors": {},
                "campaigns": 6,
                "campaigns_with_null_payload": 2,
                "campaigns_without_period_statistics": 0,
                "campaign_status_counts": {"7": 3, "9": 2, "11": 1},
                "campaigns_with_null_payload_sample": [5, 6],
            }},
        }
        candidate = traffic_sync._bootstrap_business_campaign_scope(
            previous, "aa", [1, 2, 3, 4, 5, 6], [], [5, 6],
            {"7": 3, "9": 2, "11": 1}, now
        )
        self.assertEqual(candidate, [1, 2, 3, 4])

        changed = traffic_sync._bootstrap_business_campaign_scope(
            previous, "aa", [1, 2, 3, 4, 5, 6], [], [4, 6],
            {"7": 3, "9": 2, "11": 1}, now
        )
        self.assertIsNone(changed)

    def test_public_status_summary_omits_campaign_identifiers_and_business_counts(self):
        summary = traffic_sync._public_status_summary({
            "ok": True,
            "complete": False,
            "period": ["2026-10-01", "2026-10-02"],
            "funnel_period": ["2026-10-02", "2026-10-02"],
            "ads_poll_rows": 9,
            "shops": {
                "aa": {
                    "campaigns": 8,
                    "campaigns_with_null_payload": 3,
                    "campaigns_with_null_payload_sample": [12345],
                    "ad_rows": 20,
                }
            },
        })
        self.assertEqual(summary, {
            "ok": True,
            "complete": False,
            "period": ["2026-10-01", "2026-10-02"],
            "funnel_period": ["2026-10-02", "2026-10-02"],
            "finishedAt": None,
        })
        serialized = json.dumps(summary)
        self.assertNotIn("12345", serialized)
        self.assertNotIn("campaigns", serialized)
        self.assertNotIn("ad_rows", serialized)


    def test_missing_fullstats_clicks_stays_unknown_not_zero(self):
        payload = [{"advertId": 12, "days": [{"date": "2026-10-09", "apps": [{
            "nms": [{"nmId": 42, "views": 10, "sum": 5}]
        }]}]}]
        row = _stats_rows("ap", payload)[0]
        self.assertIsNone(row[5])
        self.assertIsNone(_number_sum([row], 5))

    def test_campaign_status_filter(self):
        payload = {"adverts": [
            {"status": 9, "advert_list": [{"advertId": 12}]},
            {"status": 7, "advert_list": [{"advertId": 13}]},
            {"status": 4, "advert_list": [{"advertId": 14}]}
        ]}
        self.assertEqual(_campaign_ids(payload), [12, 13])

    def test_only_explicit_sku_and_no_zone_from_app_type(self):
        data = [{"advertId": 12, "days": [{"date": "2026-09-24",
                 "apps": [{"appType": 32, "nms": [
                     {"nmId": 42, "views": 100, "clicks": 3, "sum": 9},
                     {"views": 20, "clicks": 1}]}]}]}]
        rows = _stats_rows("ap", data)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][3], 42)
        self.assertEqual(rows[0][4:6], [100, 3])
        self.assertEqual(rows[0][-2], "EXACT_CAMPAIGN_NM_DAY")
        self.assertEqual(len(rows[0]), 13)

    def test_platform_rows_are_aggregated(self):
        data = [{"advertId": 12, "days": [{"date": "2026-09-24", "apps": [
            {"appType": 1, "nms": [{"nmId": 42, "views": 100, "clicks": 3, "sum": 9}]},
            {"appType": 32, "nms": [{"nmId": 42, "views": 20, "clicks": 1, "sum": 2}]}
        ]}]}]
        rows = _stats_rows("ap", data)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][4:6], [120, 4])
        self.assertEqual(rows[0][8], 11)

    def test_funnel_product_history(self):
        data = [{"product": {"nmId": 42, "vendorCode": "MY-42"},
                 "history": [{"date": "2026-09-24", "openCount": 12,
                              "cartCount": 2, "orderCount": 1, "orderSum": 500}]}]
        rows = _funnel_rows("ap", data)
        self.assertEqual(rows[0][2:7], [42, "MY-42", 12, 2, 1])

    def test_monitoring_history_excludes_dates_before_october(self):
        rows = [
            ["ap", "2026-09-30", "old"],
            ["ap", "2026-10-01", "start"],
            ["ap", "2026-10-10", "current"],
            ["ap", "", "missing"],
        ]
        self.assertEqual(
            _rows_from_monitoring_start(rows),
            [["ap", "2026-10-01", "start"], ["ap", "2026-10-10", "current"]],
        )

    def test_upsert_retains_older_history_and_replaces_overlap(self):
        old = [
            ["ap", "2026-09-01", "10", "20", "1", "2"],
            ["ap", "2026-10-08", "10", "20", "3", "4"],
        ]
        new = [["ap", "2026-10-08", "10", "20", "30", "40"]]
        merged = _upsert_rows(old, new, (0, 1, 2, 3))
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0][1], "2026-09-01")
        self.assertEqual(merged[1][4:], ["30", "40"])

    def test_poll_snapshots_are_daily_cumulative_not_hourly_facts(self):
        day = "2026-10-09"
        observed = datetime.fromisoformat("2026-10-09T13:00:00+03:00")
        ads = [["ap", day, 1, 20, 100, 10, 2, 1, 50, 200,
                "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU20"]]
        funnel = [["ap", day, 20, "SKU20", 10, 2, 1, 50,
                   "WB Analytics products/history"]]
        ad_poll, funnel_poll = traffic_sync._current_day_poll_rows(
            observed, day, ads, funnel, {"ap"}, {"ap"}
        )
        self.assertEqual(len(ad_poll), 1)
        self.assertEqual(ad_poll[0][11:15], [0.1, 5.0, 0.25, 4.0])
        partial_ad_poll, _ = traffic_sync._current_day_poll_rows(
            observed, day, ads, funnel, set(), {"ap"}
        )
        self.assertEqual(partial_ad_poll, [])
        self.assertEqual(ad_poll[0][-1], "DAILY_CUMULATIVE_OBSERVED_AT_POLL")
        self.assertEqual(funnel_poll[0][8:11], [0.2, 0.5, 0.1])
        # A missing source date stays absent instead of being filled with zero.
        _, no_day_funnel = traffic_sync._current_day_poll_rows(observed, day, ads, [], {"ap"}, {"ap"})
        self.assertEqual(no_day_funnel, [])


class TrafficSyncPersistenceTest(unittest.IsolatedAsyncioTestCase):
    async def test_fullstats_splits_transient_server_error_batches(self):
        requested_sizes = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_sizes.append(len(campaign_ids))
            if len(campaign_ids) > 25:
                request = httpx.Request(method, url)
                response = httpx.Response(500, request=request)
                raise httpx.HTTPStatusError("temporary WB error", request=request, response=response)
            return [{"advertId": campaign_id, "days": []} for campaign_id in campaign_ids]

        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", list(range(1, 51)), "2026-09-09", "2026-10-09"
            )

        self.assertEqual(requested_sizes, [50, 25, 25])
        self.assertEqual([item["advertId"] for item in payload], list(range(1, 51)))

    async def test_fullstats_isolates_no_statistics_campaign_and_keeps_sibling_facts(self):
        requested_sizes = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_sizes.append(len(campaign_ids))
            if 31 in campaign_ids:
                request = httpx.Request(method, url)
                response = httpx.Response(400, request=request, json={
                    "detail": "there are no statistics for this advertising period",
                    "status": 400,
                    "title": "invalid payload",
                })
                raise httpx.HTTPStatusError("no statistics", request=request, response=response)
            return [{"advertId": campaign_id, "days": []} for campaign_id in campaign_ids]

        no_statistics = []
        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", [31, 32], "2026-09-09", "2026-10-09", no_statistics
            )

        self.assertEqual(requested_sizes, [2, 1, 1])
        self.assertEqual([item["advertId"] for item in payload], [32])
        self.assertEqual(no_statistics, [31])

    async def test_fullstats_isolates_no_statistics_success_body(self):
        requested_sizes = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_sizes.append(len(campaign_ids))
            if 41 in campaign_ids:
                return {"detail": "there are no statistics for this advertising period"}
            return [{"advertId": campaign_id, "days": []} for campaign_id in campaign_ids]

        no_statistics = []
        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", [41, 42], "2026-09-09", "2026-10-09", no_statistics
            )

        self.assertEqual(requested_sizes, [2, 1, 1])
        self.assertEqual([item["advertId"] for item in payload], [42])
        self.assertEqual(no_statistics, [41])

    async def test_fullstats_isolates_null_campaign_and_preserves_successful_sibling(self):
        requested_ids = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_ids.append(campaign_ids)
            return None if 51 in campaign_ids else [
                {"advertId": campaign_id, "days": []} for campaign_id in campaign_ids
            ]

        null_payload_campaigns = []
        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", [51, 52], "2026-09-09", "2026-10-09",
                null_payload_campaign_ids=null_payload_campaigns
            )

        self.assertEqual(requested_ids, [[51, 52], [51, 52], [51], [51], [52]])
        self.assertEqual([item["advertId"] for item in payload], [52])
        self.assertEqual(null_payload_campaigns, [51])

    async def test_fullstats_bounds_null_isolation_and_never_zero_fills(self):
        requested_ids = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_ids.append(campaign_ids)
            return None

        null_payload_campaigns = []
        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", [51, 52], "2026-09-09", "2026-10-09",
                null_payload_campaign_ids=null_payload_campaigns
            )

        self.assertEqual(requested_ids, [[51, 52], [51, 52], [51], [51], [52], [52]])
        self.assertEqual(payload, [])
        self.assertEqual(null_payload_campaigns, [51, 52])

    async def test_fullstats_recovers_when_null_batch_retry_succeeds(self):
        requested_ids = []

        async def fake_request(client, token, method, url, **kwargs):
            campaign_ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
            requested_ids.append(campaign_ids)
            if len(requested_ids) == 1:
                return None
            return [{"advertId": campaign_id, "days": []} for campaign_id in campaign_ids]

        null_payload_campaigns = []
        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            payload = await traffic_sync._fullstats_batch(
                object(), "test-token", [51, 52], "2026-09-09", "2026-10-09",
                null_payload_campaign_ids=null_payload_campaigns
            )

        self.assertEqual(requested_ids, [[51, 52], [51, 52]])
        self.assertEqual([item["advertId"] for item in payload], [51, 52])
        self.assertEqual(null_payload_campaigns, [])

    async def test_fullstats_reports_unrecognized_success_payload_shape(self):
        async def fake_request(client, token, method, url, **kwargs):
            return {"errorCode": "unexpected", "detail": "unknown provider response"}

        with patch.object(traffic_sync, "_request", side_effect=fake_request), \
             patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()):
            traffic_sync._last_fullstats = 0
            with self.assertRaisesRegex(RuntimeError, "keys=.*errorCode"):
                await traffic_sync._fullstats_batch(
                    object(), "test-token", [33], "2026-09-09", "2026-10-09"
                )

    async def test_sync_bootstraps_and_persists_air_scope_in_encrypted_state_input(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            data_dir = Path(temp_dir) / "traffic"
            data_dir.mkdir()
            now = datetime.now(traffic_sync.ZoneInfo("Europe/Moscow"))
            traffic_sync._atomic_json(data_dir / "status.json", {
                "finishedAt": (now - timedelta(minutes=30)).isoformat(),
                "shops": {"aa": {
                    "ok": True,
                    "errors": {},
                    "campaigns": 2,
                    "campaigns_with_null_payload": 1,
                    "campaigns_without_period_statistics": 0,
                    "campaign_status_counts": {"7": 2, "9": 0, "11": 0},
                    "campaigns_with_null_payload_sample": [8],
                }},
            })
            day = now.date().isoformat()

            async def fake_request(client, token, method, url, **kwargs):
                if url.endswith("/adv/v1/promotion/count"):
                    return {"adverts": [{"status": 7, "advert_list": [
                        {"advertId": 7}, {"advertId": 8}
                    ]}]}
                if url.endswith("/adv/v3/fullstats"):
                    ids = [int(value) for value in kwargs["params"]["ids"].split(",")]
                    if 8 in ids:
                        return None
                    return [{"advertId": 7, "days": [{"date": day, "apps": [{
                        "nms": [{"nmId": 42, "views": 5, "clicks": 2, "sum": 10}]
                    }]}]}]
                if url.endswith("/api/v2/list/goods/filter"):
                    return {"data": {"listGoods": [{"nmID": 42}]}}
                if url.endswith("/api/analytics/v3/sales-funnel/products/history"):
                    return [{"product": {"nmId": 42, "vendorCode": "SKU42"},
                             "history": [{"date": (now.date() - timedelta(days=1)).isoformat(), "openCount": 2,
                                          "cartCount": 0, "orderCount": 0, "orderSum": 0},
                                         {"date": day, "openCount": 5,
                                          "cartCount": 1, "orderCount": 1, "orderSum": 20}]}]
                raise AssertionError(f"Unexpected URL: {url}")

            with patch.object(traffic_sync, "DATA_DIR", data_dir), \
                 patch.object(traffic_sync, "SHOPS", {"aa": ("ИП АА", "WB_API_TOKEN_AA")}), \
                 patch.object(traffic_sync, "_request", side_effect=fake_request), \
                 patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()), \
                 patch.dict(os.environ, {"WB_API_TOKEN_AA": "test-token"}):
                traffic_sync._last_fullstats = 0
                result = await traffic_sync.sync_once()

            shop = result["shops"]["aa"]
            self.assertTrue(result["ok"])
            self.assertTrue(result["complete"])
            self.assertEqual(shop["campaigns_with_null_payload"], 1)
            self.assertTrue(shop["business_scope_verified"])
            self.assertEqual(shop["business_scope_campaigns"], 1)
            self.assertEqual(shop["business_scope_missing"], 0)
            self.assertEqual(shop["ad_rows"], 1)
            with (data_dir / "aa" / "campaign_sku_day.csv").open(
                    encoding="utf-8-sig", newline="") as stream:
                saved_ads = list(csv.reader(stream))[1:]
            self.assertEqual([row[2] for row in saved_ads], ["7"])
            with (data_dir / "air_active_campaign_scope.json").open(encoding="utf-8") as stream:
                scope = json.load(stream)
            self.assertEqual(scope["campaign_ids"], [7])

    async def test_sync_excludes_untracked_air_campaign_rows_and_keeps_scope_incomplete(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            data_dir = Path(temp_dir) / "traffic"
            data_dir.mkdir()
            now = datetime.now(traffic_sync.ZoneInfo("Europe/Moscow"))
            traffic_sync._atomic_json(data_dir / "air_active_campaign_scope.json", {
                "version": 1, "capturedAt": now.isoformat(), "campaign_ids": [7]
            })
            day = now.date().isoformat()

            async def fake_request(client, token, method, url, **kwargs):
                if url.endswith("/adv/v1/promotion/count"):
                    return {"adverts": [{"status": 7, "advert_list": [
                        {"advertId": 7}, {"advertId": 8}
                    ]}]}
                if url.endswith("/adv/v3/fullstats"):
                    return [{"advertId": campaign_id, "days": [{"date": day, "apps": [{
                        "nms": [{"nmId": 42, "views": 5, "clicks": campaign_id, "sum": 10}]
                    }]}]} for campaign_id in [7, 8]]
                if url.endswith("/api/v2/list/goods/filter"):
                    return {"data": {"listGoods": [{"nmID": 42}]}}
                if url.endswith("/api/analytics/v3/sales-funnel/products/history"):
                    return [{"product": {"nmId": 42, "vendorCode": "SKU42"},
                             "history": [{"date": day, "openCount": 20,
                                          "cartCount": 2, "orderCount": 1, "orderSum": 20}]}]
                raise AssertionError(f"Unexpected URL: {url}")

            with patch.object(traffic_sync, "DATA_DIR", data_dir), \
                 patch.object(traffic_sync, "SHOPS", {"aa": ("ИП АА", "WB_API_TOKEN_AA")}), \
                 patch.object(traffic_sync, "_request", side_effect=fake_request), \
                 patch.object(traffic_sync.asyncio, "sleep", new=AsyncMock()), \
                 patch.dict(os.environ, {"WB_API_TOKEN_AA": "test-token"}):
                traffic_sync._last_fullstats = 0
                result = await traffic_sync.sync_once()

            shop = result["shops"]["aa"]
            self.assertTrue(result["ok"])
            self.assertFalse(result["complete"])
            self.assertEqual(shop["business_scope_unexpected_responses"], 1)
            self.assertFalse(shop["business_scope_verified"])
            with (data_dir / "aa" / "campaign_sku_day.csv").open(
                    encoding="utf-8-sig", newline="") as stream:
                saved_ads = list(csv.reader(stream))[1:]
            self.assertEqual([row[2] for row in saved_ads], ["7"])

    async def test_failed_single_campaign_keeps_last_good_ads_history(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            data_dir = Path(temp_dir) / "traffic"
            shop_dir = data_dir / "ap"
            shop_dir.mkdir(parents=True)
            previous = ["ap", "2026-10-08", "7", "20", "10", "1", "0", "0", "0", "0",
                        "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU20"]
            traffic_sync._atomic_csv(shop_dir / "campaign_sku_day.csv", traffic_sync.COLUMNS, [previous])

            async def fake_request(client, token, method, url, **kwargs):
                if url.endswith("/adv/v1/promotion/count"):
                    return {"adverts": [{"status": 9, "advert_list": [{"advertId": 7}]}]}
                if url.endswith("/adv/v3/fullstats"):
                    request = httpx.Request(method, url)
                    response = httpx.Response(500, request=request)
                    raise httpx.HTTPStatusError("temporary WB error", request=request, response=response)
                if url.endswith("/api/v2/list/goods/filter"):
                    return {"data": {"listGoods": []}}
                raise AssertionError(f"Unexpected URL: {url}")

            with patch.object(traffic_sync, "DATA_DIR", data_dir), \
                 patch.object(traffic_sync, "SHOPS", {"ap": ("ИП АП", "WB_API_TOKEN_AP")}), \
                 patch.object(traffic_sync, "_request", side_effect=fake_request), \
                 patch.dict(os.environ, {"WB_API_TOKEN_AP": "test-token"}):
                traffic_sync._last_fullstats = 0
                result = await traffic_sync.sync_once()

            with (shop_dir / "campaign_sku_day.csv").open("r", encoding="utf-8-sig", newline="") as stream:
                saved = list(csv.reader(stream))[1:]
            self.assertFalse(result["ok"])
            self.assertFalse(result["shops"]["ap"]["ok"])
            self.assertEqual(saved, [previous])

    async def test_catalog_funnel_and_incremental_history_persistence(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            data_dir = Path(temp_dir) / "traffic"
            shop_dir = data_dir / "ap"
            shop_dir.mkdir(parents=True)
            traffic_sync._atomic_csv(shop_dir / "campaign_sku_day.csv", traffic_sync.COLUMNS, [
                ["ap", "2026-09-01", 1, 20, 10, 1, 0, 0, 0, 0,
                 "WB /adv/v3/fullstats", "EXACT_CAMPAIGN_NM_DAY", "SKU20"]
            ])
            traffic_sync._atomic_csv(shop_dir / "funnel_sku_day.csv", traffic_sync.FUNNEL_COLUMNS, [
                ["ap", "2026-09-01", 20, "SKU20", 4, 1, 0, 0, "WB Analytics products/history"]
            ])

            def rows(path):
                with path.open("r", encoding="utf-8-sig", newline="") as stream:
                    return list(csv.reader(stream))[1:]

            poll_date = datetime.now(traffic_sync.ZoneInfo("Europe/Moscow")).date().isoformat()

            async def fake_request(client, token, method, url, **kwargs):
                if url.endswith("/adv/v1/promotion/count"):
                    return {"adverts": [{"status": 9, "advert_list": [{"advertId": 7}]}]}
                if url.endswith("/adv/v3/fullstats"):
                    return [{"advertId": 7, "days": [{"date": poll_date, "apps": [{
                        "nms": [{"nmId": 20, "views": 5, "clicks": 1}]
                    }]}]}]
                if url.endswith("/api/v2/list/goods/filter"):
                    return {"data": {"listGoods": [{"nmID": 20}, {"nmID": 30}]}}
                if url.endswith("/api/analytics/v3/sales-funnel/products/history"):
                    requested_ids = kwargs["json"]["nmIds"]
                    return [{"product": {"nmId": nm_id, "vendorCode": f"SKU{nm_id}"},
                             "history": [{"date": poll_date, "openCount": 10,
                                          "cartCount": 2, "orderCount": 1, "orderSum": 50}]}
                            for nm_id in requested_ids]
                raise AssertionError(f"Unexpected URL: {url}")

            with patch.object(traffic_sync, "DATA_DIR", data_dir), \
                 patch.object(traffic_sync, "SHOPS", {"ap": ("ИП АП", "WB_API_TOKEN_AP")}), \
                 patch.object(traffic_sync, "_request", side_effect=fake_request), \
                 patch.dict(os.environ, {"WB_API_TOKEN_AP": "test-token"}):
                traffic_sync._last_fullstats = 0
                first = await traffic_sync.sync_once()
                self.assertTrue(first["ok"])
                today = date.fromisoformat(first["period"][1])
                expected_begin = max(today - timedelta(days=30), MONITORING_START)
                expected_funnel_begin = max(today - timedelta(days=6), MONITORING_START)
                self.assertEqual(first["period"][0], expected_begin.isoformat())
                self.assertEqual(first["funnel_period"][0], expected_funnel_begin.isoformat())
                self.assertEqual(first["monitoring_start"], MONITORING_START.isoformat())
                self.assertEqual(first["shops"]["ap"]["funnel_nm_ids"], 2)
                self.assertEqual(first["ads_poll_rows"], 1)
                self.assertEqual(first["funnel_poll_rows"], 1)
                saved_ads = rows(shop_dir / "campaign_sku_day.csv")
                saved_funnel = rows(shop_dir / "funnel_sku_day.csv")
                saved_organic = rows(data_dir / "organic_sku_day.csv")
                self.assertEqual(len(saved_ads), 1)
                self.assertGreaterEqual(saved_ads[0][1], MONITORING_START.isoformat())
                self.assertEqual(len(saved_funnel), 2)
                self.assertTrue(all(row[1] >= MONITORING_START.isoformat() for row in saved_funnel))
                organic_by_nm = {row[2]: row for row in saved_organic}
                self.assertEqual(organic_by_nm["20"][6], "9")
                self.assertEqual(organic_by_nm["20"][10], "DERIVED_COMPLETE")
                self.assertEqual(organic_by_nm["30"][5:7], ["0", "10"])
                ads_poll = rows(data_dir / "ads_poll_snapshot.csv")
                funnel_poll = rows(data_dir / "funnel_poll_snapshot.csv")
                self.assertEqual(len(ads_poll), 1)
                self.assertEqual(len(funnel_poll), 1)
                self.assertEqual(ads_poll[0][16], "DAILY_CUMULATIVE_OBSERVED_AT_POLL")

                traffic_sync._last_fullstats = 0
                second = await traffic_sync.sync_once()
                self.assertTrue(second["ok"])
                self.assertEqual(len(rows(shop_dir / "campaign_sku_day.csv")), 1)
                self.assertEqual(len(rows(shop_dir / "funnel_sku_day.csv")), 2)


if __name__ == "__main__":
    unittest.main()
