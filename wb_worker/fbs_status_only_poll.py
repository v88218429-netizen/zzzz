"""Read-only WB status source, atomic authenticated status-only FBS publication.
This workflow uses the existing marketplace token and Google bridge. No IDs,
tokens, raw responses or personal fields are printed or uploaded.
"""
from __future__ import annotations
import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.request

CLIENT = os.environ.get("FBS_CLIENT", "").upper()
if CLIENT not in {"SANYCH", "AIR", "HOZYAYUSHKA"}:
    raise RuntimeError("FBS_POLL_CLIENT")
TOKEN = os.environ["WB_FBS_STATUS_TOKEN"]
BRIDGE = os.environ["GOOGLE_BRIDGE_URL"]
BRIDGE_KEY = os.environ["GOOGLE_BRIDGE_KEY"]
LIMIT = int(os.environ.get("FBS_POLL_LIMIT", "100"))
STALE_HOURS = float(os.environ.get("FBS_POLL_STALE_HOURS", "24"))
VERIFY_REPLAY = os.environ.get("FBS_POLL_VERIFY_REPLAY", "false").lower() == "true"
SELLER = {'new','confirm','complete','cancel','cancel_carrier'}
WB = {'waiting','sorted','sold','canceled','canceled_by_client','declined_by_client','defect','ready_for_pickup','postponed_delivery','accepted_by_carrier','sent_to_carrier','delivering_by_carrier','canceled_by_carrier','canceled_by_missed_call'}
if not TOKEN or not BRIDGE_KEY or not 1 <= LIMIT <= 10000 or not 0 <= STALE_HOURS <= 168:
    raise RuntimeError("FBS_POLL_CONFIG")

def post(url, payload, token=None, timeout=120):
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = token
    for attempt in range(1, 4):
        try:
            request = urllib.request.Request(url, data=raw, headers=headers, method="POST")
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read().decode())
        except urllib.error.HTTPError as ex:
            if ex.code not in {408, 425, 429, 500, 502, 503, 504} or attempt == 3:
                raise RuntimeError("FBS_POLL_HTTP_" + str(ex.code)) from None
        except (urllib.error.URLError, OSError, TimeoutError, ValueError):
            if attempt == 3:
                raise RuntimeError("FBS_POLL_NETWORK_OR_JSON") from None
        time.sleep(2 * attempt)
    raise RuntimeError("FBS_POLL_POST_EXHAUSTED")

def bridge(action, **fields):
    payload = {"token": BRIDGE_KEY, "action": action, "client": CLIENT, **fields}
    for attempt in range(5):
        result = post(BRIDGE, payload, timeout=355)
        if isinstance(result, dict) and result.get("ok") is True and result.get("action") == action and result.get("client") == CLIENT:
            return result
        if isinstance(result, dict) and result.get("error") == "GITHUB_FBS_LOCK_BUSY" and attempt < 4:
            time.sleep(10 * (2 ** attempt))
            continue
        # Apps Script errors contain a stack; print only allowlisted code/class
        # and expected protocol-field booleans, never raw response or IDs.
        error = str(result.get("error") or "") if isinstance(result, dict) else ""
        code = re.search(r"\b(?:FBS_POLL_[A-Z_]+|UNKNOWN_ACTION|UNAUTHORIZED|GITHUB_FBS_LOCK_BUSY|ReferenceError|TypeError|GoogleJsonResponseException|Exception)\b", error)
        safe = code.group(0) if code else "UNCLASSIFIED"
        print("FBS_POLL_BRIDGE_DIAGNOSTIC="+json.dumps({"action":action,"code":safe,"object":isinstance(result,dict),
              "ok":result.get("ok") is True if isinstance(result,dict) else False,
              "action_matches":result.get("action")==action if isinstance(result,dict) else False,
              "client_matches":result.get("client")==CLIENT if isinstance(result,dict) else False}),flush=True)
        raise RuntimeError("FBS_POLL_BRIDGE_REJECTED:"+safe) from None
    raise RuntimeError("FBS_POLL_LEASE_EXHAUSTED")

def scan():
    cursor, seen, duplicate, candidates, archive, invalid, scanned = 2, set(), set(), [], 0, 0, 0
    for _ in range(100):
        page = bridge("fbs_status_poll_candidates", start_row=cursor, page_rows=3000, stale_hours=STALE_HOURS)
        for oid in page["known"]:
            if oid in seen:
                duplicate.add(oid)
            seen.add(oid)
        candidates.extend(page["candidates"])
        archive += int(page["archive_required"])
        invalid += int(page["invalid_date"])
        scanned += int(page["scanned"])
        nxt = page.get("next_row")
        if nxt is None:
            break
        if not isinstance(nxt, int) or nxt <= cursor:
            raise RuntimeError("FBS_POLL_CURSOR")
        cursor = nxt
    else:
        raise RuntimeError("FBS_POLL_PAGE_LIMIT")
    candidates = [x for x in candidates if x["id"] not in duplicate]
    candidates.sort(key=lambda x: (x["checked"], x["row"]))
    print("FBS_POLL_SCAN="+json.dumps({"client":CLIENT,"scanned":scanned,"known_unique":len(seen),"duplicate_ids":len(duplicate),"eligible":len(candidates),"archive_required":archive,"invalid_date":invalid,"selected":min(LIMIT,len(candidates))}),flush=True)
    return candidates[:LIMIT]

def observe(rows):
    by_id = {str(x["id"]):x for x in rows}
    response = post("https://marketplace-api.wildberries.ru/api/v3/orders/status", {"orders":[int(x) for x in by_id]}, token=TOKEN)
    ts = dt.datetime.now(dt.timezone.utc).isoformat()
    raw = response.get("orders")
    if not isinstance(raw, list):
        raise RuntimeError("FBS_POLL_WB_SCHEMA")
    seen, out = set(), []
    for r in raw:
        oid = str(r.get("id") or "")
        if oid not in by_id or oid in seen:
            raise RuntimeError("FBS_POLL_WB_SCOPE")
        seen.add(oid)
        seller, wb = str(r.get("supplierStatus") or ""),str(r.get("wbStatus") or "")
        if seller not in SELLER or wb not in WB:
            continue
        out.append({"id":oid,"row":by_id[oid]["row"],"supplierStatus":seller,"wbStatus":wb,"observedAt":ts})
    return out, len(rows)-len(out)

def apply(obs):
    if not obs:
        return {"received":0,"checked":0,"changed":0,"unchanged":0,"replay":0,"stale":0,"skipped_terminal":0}
    out = bridge("fbs_status_poll_apply", source="wb_marketplace_status", observations=obs)
    if out.get("state_readback") is not True or out.get("history_readback") is not True or out.get("received") != len(obs):
        raise RuntimeError("FBS_POLL_READBACK")
    return out

def main():
    ping=post(BRIDGE,{"token":BRIDGE_KEY,"action":"bridge_ping"},timeout=120)
    if not isinstance(ping,dict) or ping.get("ok") is not True or ping.get("action")!="bridge_ping":
        raise RuntimeError("FBS_POLL_AUTH_CHECK_FAILED")
    print("FBS_POLL_AUTH_CHECK=ok",flush=True)
    rows = scan()
    totals = {x:0 for x in ("received","checked","changed","unchanged","replay","stale","skipped_terminal","missing")}
    # Official status supports up to 1000 per request; write atomic bounded 200 rows.
    for start in range(0,len(rows),1000):
        obs, missing = observe(rows[start:start+1000])
        totals["missing"] += missing
        for pos in range(0,len(obs),200):
            batch=obs[pos:pos+200]
            out=apply(batch)
            for k in totals:
                if k!="missing":totals[k]+=int(out.get(k,0))
            if VERIFY_REPLAY:
                repeat=apply(batch)
                if repeat["changed"]!=0 or repeat["checked"]!=0:
                    raise RuntimeError("FBS_POLL_REPLAY_NOT_IDEMPOTENT")
        if VERIFY_REPLAY and obs:
            # Independent WB read; unchanged IDs update W again, never create
            # fake history. A real transition between reads remains an event.
            fresh, missing2 = observe(rows[start:start+1000])
            fresh_totals={"checked":0,"changed":0,"missing":missing2}
            for pos in range(0,len(fresh),200):
                result=apply(fresh[pos:pos+200])
                fresh_totals["checked"]+=int(result["checked"]);fresh_totals["changed"]+=int(result["changed"])
            print("FBS_POLL_INDEPENDENT_RECHECK="+json.dumps(fresh_totals),flush=True)
        time.sleep(0.25)
    print("FBS_POLL_NATIVE_RESULT="+json.dumps({"client":CLIENT,**totals,"readback":True}),flush=True)
    # Missing WB rows were intentionally not written or marked as checked.
    if totals["missing"]:
        raise RuntimeError("FBS_POLL_SOURCE_PARTIAL_RETRY")

if __name__ == "__main__":
    main()
