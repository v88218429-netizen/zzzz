"""Read-only official non-trash WB Content roster, no business rows in logs."""
from __future__ import annotations
import argparse,asyncio,os,sys,json,re,time,urllib.request
from datetime import datetime,timedelta
import httpx
from wb_current_funnel_light import MOS,SHOPS,need,sku,read_json,safe_error,bridge_code
from wb_closed_traffic_private_sender import GoogleResponseRedirect
CONTENT="https://content-api.wildberries.ru/content/v2/get/cards/list"
LIMIT=100

def extract_page(raw,limit=LIMIT):
    need(isinstance(raw,dict),"CONTENT_RESPONSE")
    data=raw.get("data") if isinstance(raw.get("data"),dict) else raw
    cards=data.get("cards"); cursor=data.get("cursor")
    need(isinstance(cards,list) and isinstance(cursor,dict),"CONTENT_RESPONSE")
    count=cursor.get("total")
    need(type(count) is int and count==len(cards) and count<=limit,"CONTENT_PAGE_COUNT")
    result={}
    for card in cards:
        n=sku(card.get("nmID"))
        need(n not in result,"CONTENT_DUP_SKU")
        vals=[]
        for key in ("vendorCode","title","updatedAt"):
            v=card.get(key) or ""
            need(isinstance(v,str) and len(v)<=500,"CONTENT_METADATA")
            vals.append(v)
        result[n]=vals
    if count<limit:return result,None
    updated=cursor.get("updatedAt"); last=sku(cursor.get("nmID"))
    need(isinstance(updated,str) and bool(updated),"CONTENT_CURSOR")
    return result,(updated,last)

async def collect_content(alias,token):
    start=datetime.now(MOS); need(bool(token),"TOKEN_MISSING")
    async with httpx.AsyncClient(timeout=httpx.Timeout(45,connect=15)) as client:
        cursor={"limit":LIMIT}; out={}; seen=set()
        for _ in range(50):
            raw=await read_json(client,token,"POST",CONTENT,json={"settings":{"cursor":cursor,"filter":{"withPhoto":-1}}})
            rows,next_cursor=extract_page(raw)
            need(not(set(rows)&set(out)),"CONTENT_DUP_ACROSS_PAGES")
            out.update(rows)
            if next_cursor is None:break
            need(next_cursor not in seen,"CONTENT_CURSOR_REPEATED")
            seen.add(next_cursor);cursor={"limit":LIMIT,"updatedAt":next_cursor[0],"nmID":next_cursor[1]}
            await asyncio.sleep(1)
        else: raise ValueError("CONTENT_PAGINATION_LIMIT")
    finish=datetime.now(MOS)
    need(bool(out) and finish.date()==start.date() and finish-start<timedelta(minutes=10),"CONTENT_STALE_OR_EMPTY")
    return {"day":finish.date().isoformat(),"observed":finish.isoformat(timespec="seconds"),"rows":out}

CONTENT_CODES={"WB_CONTENT_"+x for x in (
    "SCOPE FRESHNESS MODE ROWS ROW DUP METADATA RAW_SCOPE RAW_DUP EXPECTED_MISSING ACCOUNT_MISMATCH DESTINATION "
    "RAW_MISSING RAW_HEADER TARGET_HEADER TARGET_SCOPE DUP_OR_NEWER GRID_LIMIT").split()}
def content_error(raw):
    for code in re.findall(r"\bWB_CONTENT_[A-Z_]{1,60}\b",str(raw)):
        if code in CONTENT_CODES:return code
    return bridge_code(raw)
def capture_bridge(alias,source,probe):
    deployment=os.environ.get("WEBAPP_DEPLOYMENT_ID","");secret=os.environ.get("WEBHOOK_SECRET","")
    need(re.fullmatch(r"[A-Za-z0-9_-]+",deployment) and bool(secret),"BRIDGE_CONFIGURATION")
    payload={"token":secret,"action":"publish_wb_content_roster","alias":alias,
      "day":source["day"],"observed_at":source["observed"],"source":"WB_CONTENT_NONTRASH_LIST_V1","complete":True,
      "probe":probe,"rows":[[n,*v] for n,v in sorted(source["rows"].items())]}
    request=urllib.request.Request("https://script.google.com/macros/s/"+deployment+"/exec",
        data=json.dumps(payload,separators=(",",":"),ensure_ascii=False).encode(),
        headers={"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(GoogleResponseRedirect()).open(request,timeout=420) as response:
        raw=response.read(32769);need(len(raw)<=32768,"CONTENT_BRIDGE_RESPONSE")
        result=json.loads(raw)
    if not(result.get("ok") is True and result.get("action")=="publish_wb_content_roster"):
        raise ValueError(content_error(result.get("error","BRIDGE_REJECTED")))
    need(result.get("alias")==alias and result.get("day")==source["day"] and result.get("observed_at")==source["observed"] and
         result.get("probe") is probe and result.get("readback") is (not probe) and
         result.get("nontrash")==len(source["rows"]) and isinstance(result.get("rows"),int) and
         result["rows"]>=len(source["rows"]),"CONTENT_BRIDGE_READBACK")
    return result
def capture_retry(alias,source,probe):
    stamp=datetime.fromisoformat(source["observed"])
    for delay in (0,10,20,40,80):
        now=datetime.now(MOS)
        need(source["day"]==now.date().isoformat() and timedelta(0)<=now-stamp<=timedelta(minutes=20)-timedelta(seconds=delay),"CONTENT_STALE_OR_EMPTY")
        if delay:time.sleep(delay)
        try:return capture_bridge(alias,source,probe)
        except ValueError as exc:
            if str(exc)!="WB_CURRENT_BUSY" or delay==80:raise
            print(f"WB_CONTENT_{alias.upper()}_LEASE_BUSY_RETRY",flush=True)
    raise ValueError("WB_CURRENT_BUSY")
def log_result(alias,result,marker):
    print(f"WB_CONTENT_{alias.upper()}_{marker}=PASS nontrash={result['nontrash']} price={result['price_expected']} match={result['expected_matches']} price_only={result['price_only']} content_only={result['content_only']} current_roster_missing={result['nontrash_not_in_rnp']}",flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--stores",nargs="+",choices=["aa","yv"],default=["aa","yv"]);parser.add_argument("--capture",action="store_true");args=parser.parse_args()
    aliases=list(dict.fromkeys(args.stores))
    async def sources():
        return await asyncio.gather(*(collect_content(a,os.environ.get(SHOPS[a][1],"")) for a in aliases),return_exceptions=True)
    results=asyncio.run(sources());failed=False
    for alias,result in zip(aliases,results):
        if isinstance(result,Exception):
            print(f"WB_CONTENT_{alias.upper()}_BLOCKED={safe_error(result)}",flush=True);failed=True
        else:
            print(f"WB_CONTENT_{alias.upper()}_SOURCE_ONLY=PASS nontrash_unique={len(result['rows'])}",flush=True)
            if args.capture:
                try:
                    probe=capture_retry(alias,result,True);log_result(alias,probe,'PROBE')
                    applied=capture_retry(alias,result,False);log_result(alias,applied,'READBACK')
                except Exception as exc:
                    print(f"WB_CONTENT_{alias.upper()}_BLOCKED={safe_error(exc)}",flush=True);failed=True
    return int(failed)
if __name__=="__main__":sys.exit(main())
