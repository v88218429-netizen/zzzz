"""Read-only WB archive probe for exact older canonical FBS candidate IDs.

No native writes, no raw records/IDs, no assumed status or historic event date.
Archive absence can mean WB has not yet archived the supply.
"""
import collections
import datetime as dt
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import fbs_status_only_poll as poll

def scan():
    cursor=2
    seen,dup,candidates=set(),set(),[]
    total=0
    for page_index in range(1,101):
        p=poll.bridge("fbs_status_poll_candidates",start_row=cursor,page_rows=3000,stale_hours=0,archive_only=True)
        if not isinstance(p.get("known"),list) or not isinstance(p.get("candidates"),list) or type(p.get("archive_required")) is not int:
            raise RuntimeError("FBS_ARCHIVE_PAGE_SCHEMA")
        if len(p["candidates"])!=p["archive_required"]:
            print("FBS_ARCHIVE_PAGE_COUNT_DIAGNOSTIC="+json.dumps({"client":poll.CLIENT,
                "page_index":page_index,"archive_required":p["archive_required"],
                "candidate_count":len(p["candidates"]),"known_count":len(p["known"]),
                "created_day_fields":sum(isinstance(row,dict) and "created_day" in row for row in p["candidates"])}),flush=True)
            raise RuntimeError("FBS_ARCHIVE_CANDIDATE_COUNT")
        for oid in p["known"]:
            if oid in seen: dup.add(oid)
            seen.add(oid)
        for row in p["candidates"]:
            # Fail closed if deployed endpoint ignores archive_only.
            try: day=dt.date.fromisoformat(row["created_day"])
            except (KeyError,TypeError,ValueError): raise RuntimeError("FBS_ARCHIVE_CANDIDATE_SCHEMA") from None
            candidates.append({"id":str(row["id"]),"day":day})
        total+=int(p["archive_required"])
        nxt=p.get("next_row")
        if nxt is None: break
        if not isinstance(nxt,int) or nxt<=cursor: raise RuntimeError("FBS_ARCHIVE_CURSOR")
        cursor=nxt
    else: raise RuntimeError("FBS_ARCHIVE_PAGE_LIMIT")
    if len(candidates)!=total: raise RuntimeError("FBS_ARCHIVE_CANDIDATE_COUNT")
    candidates=[x for x in candidates if x["id"] not in dup]
    if len(candidates)>total or len(candidates)>1000: raise RuntimeError("FBS_ARCHIVE_SCOPE_LIMIT")
    print("FBS_ARCHIVE_SCAN="+json.dumps({"client":poll.CLIENT,"archive_candidates":len(candidates),"duplicate_ids_excluded":total-len(candidates)}),flush=True)
    return candidates

def get_archive(year,month,cursor):
    query=urllib.parse.urlencode({"year":year,"month":month,"next":cursor,"limit":1000})
    url="https://marketplace-api.wildberries.ru/api/marketplace/v3/fbs/orders/archive?"+query
    for attempt in range(3):
        try:
            req=urllib.request.Request(url,method="GET",headers={"Authorization":poll.TOKEN})
            with urllib.request.urlopen(req,timeout=120) as response:
                return json.load(response)
        except urllib.error.HTTPError as ex:
            if ex.code not in {408,425,429,500,502,503,504} or attempt==2:
                raise RuntimeError("FBS_ARCHIVE_HTTP_"+str(ex.code)) from None
        except (urllib.error.URLError,OSError,TimeoutError,ValueError):
            if attempt==2: raise RuntimeError("FBS_ARCHIVE_NETWORK_OR_JSON") from None
        time.sleep(2**attempt)
    raise RuntimeError("FBS_ARCHIVE_EXHAUSTED")

def collect(candidates,get_page):
    groups=collections.defaultdict(dict)
    for r in candidates:
        day=r["day"]
        groups[(day.year,day.month)][r["id"]]=day
    if len(groups)>12: raise RuntimeError("FBS_ARCHIVE_MONTH_LIMIT")
    matched,invalid,date_mismatch,returned,pages,scanned=0,0,0,0,0,0
    counts=collections.Counter()
    for (year,month),target in sorted(groups.items()):
        cursor=0
        seen=set()
        for _ in range(120):
            response=get_page(year,month,cursor)
            raw=response.get("orders")
            nxt=response.get("next")
            if not isinstance(raw,list) or not isinstance(nxt,int) or len(raw)>1000:
                raise RuntimeError("FBS_ARCHIVE_SOURCE_SCHEMA")
            pages+=1;scanned+=len(raw)
            for record in raw:
                oid=str(record.get("id",""))
                if oid not in target: continue
                if oid in seen: raise RuntimeError("FBS_ARCHIVE_DUPLICATE_TARGET")
                seen.add(oid);returned+=1
                try: created=dt.datetime.fromisoformat(str(record["createdAt"]).replace("Z","+00:00"))
                except (KeyError,TypeError,ValueError): raise RuntimeError("FBS_ARCHIVE_CREATED_SCHEMA") from None
                if created.tzinfo is None: raise RuntimeError("FBS_ARCHIVE_DATE_ZONE")
                day=created.astimezone(dt.timezone(dt.timedelta(hours=3))).date()
                if target[oid]!=day:
                    date_mismatch+=1;continue
                status=record.get("status")
                if not isinstance(status,dict) or status.get("supplierStatus") not in poll.SELLER or status.get("wbStatus") not in poll.WB:
                    invalid+=1;continue
                counts[status["wbStatus"]]+=1;matched+=1
            if nxt==0:break
            if nxt<=cursor: raise RuntimeError("FBS_ARCHIVE_SOURCE_CURSOR")
            cursor=nxt;time.sleep(0.25)
        else: raise RuntimeError("FBS_ARCHIVE_SOURCE_PAGE_LIMIT")
    return {"selected":len(candidates),"returned":returned,"matched_valid":matched,
            "unarchived_or_missing":len(candidates)-returned,"unknown_status":invalid,
            "created_date_mismatch":date_mismatch,"pages":pages,"archive_rows_scanned":scanned,
            "wb_status_counts":dict(counts),"native_writes":0,"historical_event_time_available":False}

def main():
    report=collect(scan(),get_archive)
    print("FBS_ARCHIVE_READ_ONLY_RESULT="+json.dumps({"client":poll.CLIENT,**report}),flush=True)
if __name__=="__main__":
    main()
