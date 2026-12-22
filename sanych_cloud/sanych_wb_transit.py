"""Sanych-only daily WB transit snapshot. No identifiers, payloads, or secrets in logs."""
from __future__ import annotations

import collections
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

MSK = ZoneInfo("Europe/Moscow")
EPOCH = dt.date(1899, 12, 30)
SOURCE = "WB_ANALYTICS_WB_WAREHOUSES"
BOOK = os.environ.get("SANYCH_RNP_SPREADSHEET_ID", "")
TARGET = "101_WB_Снимки_логистики"
TID = 2026122303
HEADER = ["date|nmId", "date_msk", "nmId (0=магазин)", "snapshot_at_msk",
          "inWayToClient", "inWayFromClient", "source", "state",
          "fbs_debt_packages", "fbs_debt_source"]
ROOT = "https://sheets.googleapis.com/v4/spreadsheets/" + BOOK
CURRENT_TAB_COL = "'01_Дни'!F3:F8477"
LIMIT = 250000
ACCESS = ""
PHASE = "start"

def req(url, token="", body=None, form=False, google=False):
    headers = {"Authorization": ("Bearer " if google else "") + token} if token else {}
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        body = urllib.parse.urlencode(body).encode() if form else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers), timeout=80) as r:
        return json.load(r)

def sheets(suffix, body=None, token=None):
    return req(ROOT + suffix, token=ACCESS if token is None else token, body=body, google=True)

def vals(a1, token=None):
    return sheets("/values/" + urllib.parse.quote(a1, safe="") + "?valueRenderOption=UNFORMATTED_VALUE", token=token).get("values", [])

def nested(data, names):
    if isinstance(data, dict):
        for key, v in data.items():
            if key.lower().replace("_", "") in names and isinstance(v, str) and v:
                return v
        for v in data.values():
            if x := nested(v, names):
                return x
    if isinstance(data, list):
        for v in data:
            if x := nested(v, names):
                return x
    return ""

def access():
    config = json.loads(os.environ["CLASPRC_JSON"])
    profile = config.get("tokens") or {}
    accounts = list(profile.values()) if isinstance(profile, dict) else profile
    accounts = sorted(accounts, key=lambda x: "spreadsheets" not in str((x or {}).get("scope", "")))
    for a in accounts:
        if not isinstance(a, dict):
            continue
        direct = nested(a, {"accesstoken"})
        refresh = nested(a, {"refreshtoken"})
        client_id = nested(a, {"clientid"}) or nested(config, {"clientid"})
        client_secret = nested(a, {"clientsecret"}) or nested(config, {"clientsecret"})
        if direct:
            try:
                if vals("'" + TARGET + "'!A1:J1", token=direct) == [HEADER]:
                    return direct
            except urllib.error.HTTPError as ex:
                if ex.code not in (401, 403):
                    raise
        if refresh and client_id and client_secret:
            try:
                auth = req("https://oauth2.googleapis.com/token", body={
                    "client_id": client_id, "client_secret": client_secret,
                    "refresh_token": refresh, "grant_type": "refresh_token"}, form=True)
                if vals("'" + TARGET + "'!A1:J1", token=auth["access_token"]) == [HEADER]:
                    return auth["access_token"]
            except urllib.error.HTTPError as ex:
                if ex.code not in (400, 401, 403):
                    raise
    raise RuntimeError("no scoped Sheets authorization")

def compact(raw, sku):
    if not isinstance(raw, list) or not 1 <= len(raw) < LIMIT:
        raise ValueError("empty/incomplete WB response")
    seen = set()
    grouped = collections.defaultdict(lambda: [0, 0])
    for row in raw:
        i = row["nmId"]
        c, w = row["chrtId"], row["warehouseId"]
        if not all(type(v) is int for v in (i, c, w)) or i not in sku or c <= 0:
            raise ValueError("unexpected WB key")
        key = (i, c, w)
        if key in seen:
            raise ValueError("duplicate WB warehouse key")
        seen.add(key)
        for j, k in enumerate(("inWayToClient", "inWayFromClient")):
            v = row[k]
            if type(v) is not int or v < 0:
                raise ValueError("missing/invalid WB transit count")
            grouped[i][j] += v
    return grouped

def sku_set(rows):
    out = set()
    for row in rows:
        if row and re.fullmatch(r"[1-9]\d{6,14}", str(row[0])):
            out.add(int(row[0]))
    if not 75 <= len(out) <= 250:
        raise ValueError("unexpected Sanych SKU roster")
    return out

def data_from_wb(sku):
    raw = req("https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/wb-warehouses",
              token=os.environ["WB_API_TOKEN_AP"], body={"nmIds": sorted(sku), "limit": LIMIT, "offset": 0})
    if isinstance(raw, dict):
        raw = raw.get("data")
        if isinstance(raw, dict):
            raw = raw.get("items") or raw.get("stocks")
    return compact(raw, sku)

def serial(now):
    return (now.date() - EPOCH).days + (now.hour*3600 + now.minute*60 + now.second) / 86400

def daily_rows(obs, now, late):
    snap = serial(now)
    d = int(snap)
    total = [sum(v[j] for v in obs.values()) for j in (0, 1)]
    source = SOURCE + ("_LATE_MSK" if late else "_INTRADAY_MSK")
    return [[f"{d}|{i}", d, i, snap, *v, source, "PROVISIONAL"] for i, v in
            [(0, total), *sorted(obs.items())]]

def target_map(rows):
    if rows[:1] != [HEADER]:
        raise ValueError("target header fence")
    obs = {}
    for i, row in enumerate(rows[1:], 1):
        if not any(x != "" for x in row):
            continue
        if len(row) < 8 or type(row[1]) is not int or type(row[2]) is not int:
            raise ValueError("unexpected native key row")
        key = f"{row[1]}|{row[2]}"
        if row[0] != key or row[7] not in ("PROVISIONAL", "CLOSED", "SUPERSEDED"):
            raise ValueError("invalid native key")
        if row[7] == "SUPERSEDED":
            continue
        if key in obs:
            raise ValueError("duplicate or invalid native key")
        obs[key] = (i, row)
    return obs

def cv(v):
    return {"userEnteredValue": {"numberValue": v}} if isinstance(v, (int, float)) else {"userEnteredValue": {"stringValue": v}}

def change(i, row):
    return {"updateCells": {"range": {"sheetId": TID, "startRowIndex": i, "endRowIndex": i+1,
            "startColumnIndex": 0, "endColumnIndex": 8}, "rows": ([{"values": [cv(v) for v in row]}] if row else []),
            "fields": "userEnteredValue"}}

def snapshot_validate(rows):
    if len(rows) < 2 or rows[0][2] != 0:
        raise ValueError("no unique total")
    if len({r[0] for r in rows}) != len(rows):
        raise ValueError("duplicate keys")
    if any((r[1], r[3], r[6]) != (rows[0][1], rows[0][3], rows[0][6]) for r in rows):
        raise ValueError("mixed source timestamps")
    ncols = (4, 5)
    if any(sum(row[c] for row in rows[1:]) != rows[0][c] for c in ncols):
        raise ValueError("store/SKU reconciliation")

def capture_plan(native, candidate, allow_late):
    old = target_map(native)
    d = candidate[0][1]
    related = {k: (i,r) for k,(i,r) in old.items() if r[1] == d}
    if any(r[7] == "CLOSED" or r[3] >= candidate[0][3] or
           (str(r[6]).endswith("_LATE_MSK") and not allow_late) for _,r in related.values()):
        return {}, "unchanged"
    # Retain exact prior observations for audit, including any independently owned I:J.
    # Consumers use CLOSED only; archived duplicate display keys are never active.
    changes = {i: [*row[:7], "SUPERSEDED"] for i, row in related.values()}
    for i, row in enumerate(candidate, len(native)):
        changes[i] = row
    return changes, "capture"

def promote_plan(native, now):
    old = target_map(native)
    d = int(serial(now)) - 1
    related = sorted((i, r) for i,r in old.values() if r[1] == d)
    if not related or not any(r[2] == 0 for _,r in related):
        return {}, "no-verified-late-snapshot"
    candidate = sorted((r for _,r in related), key=lambda r: r[2])
    if not all(r[6] == SOURCE + "_LATE_MSK" and (r[3] - d) >= (23*60+40)/1440 for r in candidate):
        return {}, "no-verified-late-snapshot"
    snapshot_validate(candidate)
    return {i: [*r[:7], "CLOSED"] for i, r in related if r[7] != "CLOSED"}, "promote"

def apply(changes, meta):
    if not changes:
        return
    need = max(changes)+1
    requests = [change(i, row) for i,row in sorted(changes.items())]
    size = meta["gridProperties"]["rowCount"]
    if need > size:
        requests.insert(0, {"appendDimension": {"sheetId": TID, "dimension": "ROWS", "length": max(400, need-size)}})
    sheets(":batchUpdate", {"requests": requests})
    after = vals("'" + TARGET + "'!A:J")
    target_map(after)
    for i, row in changes.items():
        if row and after[i][:8] != row:
            raise ValueError("native readback mismatch")
        if not row and i < len(after) and any(after[i][:8]):
            raise ValueError("native removed-row readback mismatch")

def selftest():
    payload = [{"nmId":101,"chrtId":10,"warehouseId":-999999,"inWayToClient":5,"inWayFromClient":0},
               {"nmId":101,"chrtId":12,"warehouseId":-999998,"inWayToClient":3,"inWayFromClient":1}]
    x = compact(payload, {101,102})
    assert dict(x) == {101:[8,1]}
    now = dt.datetime(2026,12,22,23,55,tzinfo=MSK)
    r = daily_rows(x,now,True)
    snapshot_validate(r)
    old = [HEADER, *r]
    assert not capture_plan(old, r, True)[0]
    newer = daily_rows({102:[2,0]}, now+dt.timedelta(minutes=1), True)
    changes, _ = capture_plan(old, newer, True)
    assert changes[1] == [*r[0][:7], "SUPERSEDED"] and changes[2] == [*r[1][:7], "SUPERSEDED"]
    final = [HEADER, changes[1], changes[2], changes[3], changes[4]]
    assert set(target_map(final)) == {newer[0][0], newer[1][0]}
    assert all(v[-1]=="CLOSED" for v in promote_plan(old,now+dt.timedelta(minutes=12))[0].values())
    assert promote_plan([HEADER,*daily_rows(x,now,False)], now+dt.timedelta(minutes=12))[0] == {}
    assert all(v[-1]=="PROVISIONAL" for v in capture_plan([HEADER],r,True)[0].values())
    for bad in ([payload[0]]*2, [{**payload[0],"inWayFromClient":None}], [{**payload[0],"nmId":103}],[]):
        try:
            compact(bad,{101,102})
        except (ValueError, KeyError):
            continue
        raise AssertionError("invalid input accepted")
    print("SANYCH_TRANSIT_SELFTEST=PASS")

def main(mode):
    global ACCESS, PHASE
    if mode == "selftest":
        return selftest()
    PHASE = "auth"
    if not re.fullmatch(r"[A-Za-z0-9_-]{30,100}", BOOK):
        raise ValueError("missing workbook secret")
    ACCESS = access()
    PHASE = "target"
    props = sheets("?fields=spreadsheetId,sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)))")
    if props.get("spreadsheetId") != BOOK:
        raise ValueError("wrong workbook")
    meta = next((s["properties"] for s in props.get("sheets",[]) if s["properties"]["sheetId"]==TID),None)
    if not meta or meta["title"] != TARGET or not meta.get("hidden") or meta["gridProperties"]["columnCount"] != 10:
        raise ValueError("wrong native sheet")
    native = vals("'" + TARGET + "'!A:J")
    target_map(native)
    now = dt.datetime.now(MSK)
    if mode == "promote":
        if now.hour > 3:
            print("SANYCH_TRANSIT=SKIPPED_OUTSIDE_PROMOTION_WINDOW")
            return
        PHASE = "promote"
        changes, status = promote_plan(native, now)
    else:
        if mode not in ("probe","sample","late"):
            raise ValueError("unsupported operation")
        if mode=="late" and not (now.hour==23 and now.minute>=40):
            print("SANYCH_TRANSIT=SKIPPED_OUTSIDE_CAPTURE_WINDOW")
            return
        PHASE = "WB"
        sku = sku_set(vals(CURRENT_TAB_COL))
        grouped = data_from_wb(sku)
        received = dt.datetime.now(MSK)
        if received.date()!=now.date():
            raise ValueError("WB query crossed Moscow date boundary")
        candidate = daily_rows(grouped,received,mode=="late")
        snapshot_validate(candidate)
        print("SANYCH_TRANSIT_SOURCE_VALIDATED=PASS")
        if mode=="probe":
            print("SANYCH_TRANSIT_PROBE=PASS")
            return
        PHASE = "capture"
        changes, status = capture_plan(native,candidate,mode=="late")
    PHASE = "native readback"
    apply(changes,meta)
    print("SANYCH_TRANSIT="+status.upper().replace("-","_"))
    if changes:
        print("SANYCH_TRANSIT_READBACK=PASS")

if __name__=="__main__":
    try:
        main(sys.argv[1])
    except urllib.error.HTTPError as exc:
        print(f"SANYCH_TRANSIT_BLOCKED phase={PHASE} HTTP={exc.code}",file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print(f"SANYCH_TRANSIT_BLOCKED phase={PHASE} type={type(exc).__name__}",file=sys.stderr)
        sys.exit(1)
