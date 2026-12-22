"""Fetch one rolling Sanych WB order-date cohort report; output only to runner-local storage."""
from __future__ import annotations
import argparse, csv, io, json, os, sys, time, urllib.request, urllib.error, urllib.parse, uuid, zipfile
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from zoneinfo import ZoneInfo
BASE = "https://seller-analytics-api.wildberries.ru/api/v2/nm-report/downloads"
MAX_BYTES = 16 * 1024 * 1024
WINDOW = 45

class StrictWBRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        u=urllib.parse.urlsplit(newurl)
        if u.scheme!='https' or u.netloc!='seller-analytics-api.wildberries.ru':
            raise RuntimeError('WB_API_REDIRECT_SCOPE')
        return super().redirect_request(req,fp,code,msg,headers,newurl)
WB_OPENER=urllib.request.build_opener(StrictWBRedirect)

def fetch(url, token, body=None, timeout=40):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": token, "Content-Type": "application/json"})
    try:
        with WB_OPENER.open(req, timeout=timeout) as response:
            data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise RuntimeError("RESPONSE_TOO_LARGE")
            return response.status, response.headers, data
    except urllib.error.HTTPError as error:
        return error.code, error.headers, b""

def delay(headers, fallback=22):
    wait = fallback
    for name in ("X-Ratelimit-Retry", "Retry-After"):
        if not (v := headers.get(name)): continue
        try:
            n = int(v)
        except ValueError:
            try: n = (parsedate_to_datetime(v) - datetime.now(timezone.utc)).total_seconds()
            except (TypeError, ValueError): raise RuntimeError("INVALID_RETRY_HEADER") from None
        wait = max(wait, n)
    if wait > 300: raise RuntimeError("RETRY_DEFERRED_TO_NEXT_JOB")
    return wait

def validate(data, start, end):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = [x for x in archive.infolist() if x.filename.lower().endswith(".csv")]
        if len(members) != 1 or members[0].file_size > MAX_BYTES:
            raise RuntimeError("BAD_CSV_ARCHIVE")
        raw = archive.read(members[0])
    rows = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    required = ("dt", "nmID", "ordersCount", "buyoutsCount", "cancelCount", "buyoutPercent")
    if not rows.fieldnames or not set(required).issubset(rows.fieldnames):
        raise RuntimeError("BAD_HEADER")
    expected = {(start + timedelta(days=x)).isoformat() for x in range((end-start).days+1)}
    seen, seen_days = set(), set()
    for r in rows:
        day=r["dt"]
        ids, orders, buy, cancel, pct=(r[k] for k in required[1:])
        if (day not in expected or not all(v and v.isascii() and v.isdigit() for v in (ids,orders,buy,cancel,pct))
            or int(ids)<1 or int(buy)+int(cancel)>int(orders) or int(pct)>100):
            raise RuntimeError("BAD_COHORT_ROW")
        key = (day,int(ids))
        if key in seen: raise RuntimeError("DUPLICATE_COHORT")
        seen.add(key); seen_days.add(day)
    if seen_days != expected: raise RuntimeError("MISSING_DATE")
    return raw

def report(token, start, end, existing_only=False):
    rid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"sanych-order-cohort/{start}/{end}"))
    listing=BASE+"?"+urllib.parse.urlencode({"filter[downloadIds]":rid})
    # GET before POST allows a restarted job to resume the same report. Never repeat POST in-process.
    def status():
        code, headers, body=fetch(listing, token)
        if code==429: return None, delay(headers)
        if code>=500: return None, 22
        if code!=200: raise RuntimeError(f"REPORT_LIST_HTTP_{code}")
        items=json.loads(body).get("data")
        if not isinstance(items,list): raise RuntimeError("BAD_REPORT_LIST")
        for item in items:
            if str(item.get("id"))==rid: return item.get("status"),delay(headers)
        return "ABSENT",delay(headers)
    state, wait = status()
    # A transient status failure must recover the status before deciding to create.
    for _ in range(3):
        if state is not None: break
        time.sleep(wait)
        state,wait=status()
    if state=="ABSENT" and existing_only:
        raise RuntimeError("EXISTING_REPORT_NOT_FOUND_NO_CREATE")
    if state=="ABSENT":
        time.sleep(wait)
        try:
            code, headers, _=fetch(BASE,token,{"id":rid,"reportType":"DETAIL_HISTORY_REPORT","userReportName":"Order date cohort "+str(end),"params":{
                "nmIDs":[],"subjectIds":[],"brandNames":[],"tagIds":[],"startDate":str(start),"endDate":str(end),"timezone":"Europe/Moscow","aggregationLevel":"day","skipDeletedNm":False}})
        except (OSError, TimeoutError):
            code, headers=503, {}
        if code not in (200,201,202,409,429) and code<500: raise RuntimeError(f"REPORT_CREATE_HTTP_{code}")
        state,wait=None,delay(headers)
    for _ in range(13):
        if state=="SUCCESS":
            time.sleep(wait)
            code,headers,data=fetch(BASE+"/file/"+rid,token)
            if code==200: return validate(data,start,end)
            if code!=429 and code<500: raise RuntimeError(f"REPORT_DOWNLOAD_HTTP_{code}")
            wait=delay(headers)
        if state in ("FAILED","ERROR","EXPIRED"): raise RuntimeError("WB_REPORT_"+state)
        time.sleep(wait)
        state,wait=status()
    raise RuntimeError("REPORT_PENDING_SAME_ID")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--existing-only", action="store_true")
    args=parser.parse_args()
    # Closed days avoid persistently freezing today's intraday snapshot under the idempotent UUID.
    end=datetime.now(ZoneInfo("Europe/Moscow")).date()-timedelta(days=1)
    start=end-timedelta(days=WINDOW-1)
    token=os.environ.get("WB_API_TOKEN_AP")
    if not token: raise RuntimeError("MISSING_SCOPED_AP_SECRET")
    raw=report(token,start,end,args.existing_only)
    os.umask(0o077)
    payload={"source":"WB_ANALYTICS_ORDER_DATE_COHORT","start":str(start),"end":str(end),
             "snapshotAt":datetime.now(timezone.utc).isoformat(),"csv":raw.decode("utf-8-sig")}
    staged=args.output.with_suffix(".tmp")
    staged.write_text(json.dumps(payload,ensure_ascii=False),encoding="utf-8")
    staged.replace(args.output)
    print("SANYCH_COHORT_SOURCE_VALIDATED")
if __name__=="__main__":
    try: main()
    except Exception as error:
        # Never pass HTTP bodies, CSV content, URLs or header values to public Actions logs.
        safe=str(error)
        print(safe if isinstance(error,RuntimeError) and safe.isascii() and safe.replace("_","").isalnum()
              else "SANYCH_COHORT_RETRYABLE_IO_OR_FORMAT_ERROR",file=sys.stderr)
        sys.exit(1)
