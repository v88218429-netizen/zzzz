"""Publish only sourced Sanych traffic; no reports or credentials in logs."""
from __future__ import annotations

import argparse
import csv
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
import json
import os
import re
from pathlib import Path
import time
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")
EPOCH = date(1899, 12, 30)
AP = "ap"
MONEY = {"spend_rub", "order_sum_rub"}


def read(path, lower, upper):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return [
            row for row in csv.DictReader(stream)
            if row["shop"] == AP and lower <= date.fromisoformat(row["date"]) <= upper
        ]


def cell(value, *, money=False):
    if value is None or value == "":
        return None
    d = Decimal(str(value))
    if not d.is_finite() or d < 0:
        raise ValueError("Invalid WB source numeric")
    if money:
        return float(d)
    if d != d.to_integral_value():
        raise ValueError("WB count must be integral")
    return int(d)


def rows_for(root: Path, today: date, days=4):
    status = json.loads((root / "status.json").read_text(encoding="utf-8"))
    finish = datetime.fromisoformat(status["finishedAt"].replace("Z", "+00:00"))
    if (status.get("shops", {}).get(AP, {}).get("ok") is not True
            or finish.tzinfo is None or finish.astimezone(MOSCOW).date() != today):
        raise ValueError("Sanych traffic source not verified today")
    lower = today - timedelta(days=days)
    ads, funnel, organic = defaultdict(list), {}, {}
    archive = root
    upper = today - timedelta(days=1)
    for f, target in [
        (archive / "campaign_sku_day.csv", ads),
        (archive / "funnel_sku_day.csv", funnel),
        (root / "organic_sku_day.csv", organic),
    ]:
        seen = set()
        for row in read(f, lower, upper):
            key = row["date"], int(row["nm_id"])
            rk = (*key, row["advert_id"]) if target is ads else key
            if key[1] <= 0 or rk in seen:
                raise ValueError("Duplicate or invalid traffic source row")
            seen.add(rk)
            if target is ads:
                target[key].append(row)
            else:
                target[key] = row
    if not funnel or not any(key[0] == (today - timedelta(days=1)).isoformat() for key in funnel):
        raise ValueError("Prior-day traffic is unavailable; leave prior data intact")
    if set(funnel) != set(organic):
        raise ValueError("Traffic and derived-coverage source key mismatch")
    rows = []
    for day, nm in sorted(set(ads) | set(funnel)):
        key = day, nm
        a, f, o = ads.get(key, []), funnel.get(key, {}), organic.get(key, {})
        paid = cell(o.get("paid_clicks"))
        opens = cell(f.get("open_count"))
        if o and opens != cell(o.get("total_open_count")):
            raise ValueError("WB views mismatch")
        norm = []
        for field in ("views", "clicks", "atbs", "orders", "spend_rub", "order_sum_rub"):
            parts = [cell(item.get(field), money=field in MONEY) for item in a]
            norm.append((None if any(v is None for v in parts) else sum(parts))
                        if parts else (0 if paid is not None else None))
        if paid is not None and paid != norm[1]:
            raise ValueError("WB paid click reconciliation failed")
        coverage = o.get("coverage_status", "FUNNEL_SKU_MISSING")
        unp = cell(o.get("organic_clicks"))
        if coverage == "DERIVED_COMPLETE":
            if opens is None or paid is None or unp is None or unp != opens - paid:
                raise ValueError("WB organic click reconciliation failed")
        elif unp is not None:
            raise ValueError("Unverified organic click value")
        serial = (date.fromisoformat(day) - EPOCH).days
        ads_coverage = ("EXACT_CAMPAIGN_NM_DAY" if a else
                        "COMPLETE_NO_CAMPAIGN_ROWS" if paid is not None else "UNKNOWN")
        rows.append([f"{serial}|{nm}", serial, nm, *norm, opens,
                     cell(f.get("cart_count")), cell(f.get("order_count")),
                     cell(f.get("order_sum_rub"), money=True), unp, coverage, ads_coverage])
    return rows, finish.astimezone(MOSCOW).isoformat()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--latest-only", action="store_true")
    parser.add_argument("--start-date", type=date.fromisoformat)
    args = parser.parse_args()
    today = datetime.now(MOSCOW).date()
    if args.start_date and today <= args.start_date:
        print("SANYCH_RNP_TRAFFIC_NEXT_CLOSED_DAY_NOT_DUE")
        return
    rows, at = rows_for(args.archive, today, days=1 if args.latest_only else 4)
    if args.start_date:
        rows = [r for r in rows if r[1] >= (args.start_date - EPOCH).days]
    if not rows:
        raise RuntimeError("No allowed closed-day WB traffic rows")
    from sanych_rnp_route import find
    deploy, secret = find(), os.environ.get("WEBHOOK_SECRET")
    if not deploy or not secret:
        raise RuntimeError("RNP bridge configuration missing")
    url = f"https://script.google.com/macros/s/{deploy}/exec"
    batch_size = 30
    for i in range(0, len(rows), batch_size):
        batch = rows[i:i + batch_size]
        request = urllib.request.Request(url, data=json.dumps({
            "token": secret, "action": "sanych_rnp_traffic_v1",
            "rows": batch, "observedAt": at, "probe": args.probe,
        }, ensure_ascii=False).encode(), headers={"Content-Type": "application/json"}, method="POST")
        reason = 'NO_NATIVE_RESULT'
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=100) as response:
                    result = json.load(response)
                if (result.get("ok") is True
                        and result.get("action") == "sanych_rnp_traffic_v1"
                        and result.get("verified") == len(batch)
                        and result.get("probe") is args.probe):
                    break
                error=str(result.get("error", "NATIVE_CONTRACT_MISMATCH"))
                if re.fullmatch(r"[A-Z_]{1,90}", error):
                    reason=error
            except urllib.error.HTTPError as error:
                reason="HTTP_"+str(error.code)
            except (OSError, ValueError) as error:
                reason=type(error).__name__
            if attempt == 2:
                print(f"::error title=Scoped Sanych SKU native readback::{reason}", flush=True)
                raise RuntimeError("Sanych traffic helper did not verify; check scoped bridge")
            time.sleep(10 * (attempt + 1))
    print("SANYCH_RNP_TRAFFIC_READBACK=PASS" if not args.probe else "SANYCH_RNP_TRAFFIC_PROBE=PASS")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"::error title=Scoped Sanych traffic stages::{type(error).__name__}", flush=True)
        raise SystemExit(1) from None
