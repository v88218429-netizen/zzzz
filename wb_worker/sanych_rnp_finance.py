"""Sanych-only direct WB daily finance fallback. Unknown fields never become facts."""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Iterable


def number(value):
    if value is None or value == "":
        return None
    d = Decimal(str(value))
    if not d.is_finite():
        raise ValueError("Non-finite WB finance value")
    return d


def normalize(docs: Iterable[dict], wanted: date):
    """Output known finance components; estimated expenses are calculated in Sheets adapter."""
    totals = defaultdict(lambda: {k: Decimal(0) for k in ("net", "returns", "seller",
                         "buyer", "payout", "return_gross", "logistics", "fines",
                         "storage", "acceptance", "deduction", "rebill")})
    seen = set()
    in_scope = False

    def add(target, key, value, sign=1):
        if target[key] is not None:
            v = number(value)
            target[key] = None if v is None else target[key] + sign * v

    for r in docs:
        if str(r.get("rrDate", ""))[:10] != wanted.isoformat():
            continue
        key = (int(r["reportId"]), int(r["rrdId"]))
        if min(key) <= 0 or key in seen:
            raise ValueError("Invalid or duplicate WB finance row identity")
        seen.add(key)
        in_scope = True
        op = str(r.get("sellerOperName") or "").strip().casefold()
        nm = int(r.get("nmId") or 0)
        if nm < 0:
            raise ValueError("Invalid finance SKU")
        for grain in [0, nm] if nm else [0]:
            entry = totals[grain]
            if op in {"продажа", "возврат"}:
                sign = 1 if op == "продажа" else -1
                add(entry, "net", r.get("quantity"), sign)
                add(entry, "seller", r.get("retailPriceWithDisc"), sign)
                add(entry, "buyer", r.get("retailAmount"), sign)
                add(entry, "payout", r.get("forPay"), sign)
                if sign < 0:
                    add(entry, "returns", r.get("quantity"))
                    add(entry, "return_gross", r.get("retailPriceWithDisc"))
            for match, model, api in [
                ("доставка", "logistics", "deliveryService"),
                ("штраф", "fines", "penalty"),
                ("хранение", "storage", "paidStorage"),
            ]:
                if op == match:
                    add(entry, model, r.get(api))
            for model, api in [("acceptance", "paidAcceptance"), ("deduction", "deduction"),
                               ("rebill", "rebillLogisticCost")]:
                if r.get(api) not in (None, ""):
                    add(entry, model, r[api])
    if not in_scope:
        return []
    order = ("net", "returns", "seller", "buyer", "payout", "return_gross", "logistics",
             "fines", "storage", "acceptance", "deduction", "rebill")
    return [[nm, *[float(rec[k]) if rec[k] is not None else None for k in order]]
            for nm, rec in sorted(totals.items())]


def snapshot(docs, today, path, start=None):
    import json
    from datetime import timedelta
    payload = {}
    for i in range(1, 5):
        day = today - timedelta(days=i)
        if start is not None and day < start:
            continue
        rows = normalize(docs, day)
        if rows:
            payload[day.isoformat()] = rows
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(payload), encoding="utf-8")
    temp.replace(path)


def publish(path, probe):
    import json
    import os
    import time
    import urllib.request
    data = json.loads(path.read_text(encoding="utf-8"))
    if not data:
        raise RuntimeError("No complete closed-day WB finance payload")
    epoch = date(1899, 12, 30)
    from sanych_rnp_route import find
    deploy = find()
    secret = os.environ.get("WEBHOOK_SECRET")
    if not deploy or not secret:
        raise RuntimeError("Sanych finance helper configuration unavailable")
    for day, rows in data.items():
        request = urllib.request.Request(
            f"https://script.google.com/macros/s/{deploy}/exec",
            data=json.dumps({"token": secret, "action": "sanych_rnp_finance_v1",
                             "date": (date.fromisoformat(day)-epoch).days,
                             "rows": rows, "probe": probe}).encode(),
            headers={"Content-Type": "application/json"}, method="POST")
        for t in range(3):
            try:
                with urllib.request.urlopen(request, timeout=160) as response:
                    result = json.load(response)
                if (result.get("ok") is True and result.get("action") == "sanych_rnp_finance_v1"
                        and result.get("verified") == len(rows) and result.get("probe") is probe):
                    break
            except (OSError, ValueError):
                pass
            if t == 2:
                raise RuntimeError("Sanych finance bridge did not verify")
            time.sleep(10 * (t + 1))
    print("SANYCH_RNP_FINANCE_PROBE=PASS" if probe else "SANYCH_RNP_FINANCE_READBACK=PASS")


if __name__ == "__main__":
    import argparse
    from pathlib import Path
    p = argparse.ArgumentParser()
    p.add_argument("snapshot", type=Path)
    p.add_argument("--probe", action="store_true")
    args = p.parse_args()
    from datetime import datetime
    from zoneinfo import ZoneInfo
    start = os.environ.get("SANYCH_RNP_FINANCE_START", "")
    if start and datetime.now(ZoneInfo("Europe/Moscow")).date() <= date.fromisoformat(start):
        print("SANYCH_RNP_FINANCE_NEXT_CLOSED_DAY_NOT_DUE")
    else:
        publish(args.snapshot, args.probe)
