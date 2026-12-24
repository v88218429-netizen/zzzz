"""Read-only official non-trash WB Content roster, no business rows in logs."""
from __future__ import annotations
import argparse,asyncio,os,sys
from datetime import datetime,timedelta
import httpx
from wb_current_funnel_light import MOS,SHOPS,need,sku,read_json,safe_error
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

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--stores",nargs="+",choices=list(SHOPS),default=["aa","yv"]);args=parser.parse_args()
    aliases=list(dict.fromkeys(args.stores))
    async def sources():
        return await asyncio.gather(*(collect_content(a,os.environ.get(SHOPS[a][1],"")) for a in aliases),return_exceptions=True)
    results=asyncio.run(sources());failed=False
    for alias,result in zip(aliases,results):
        if isinstance(result,Exception):
            print(f"WB_CONTENT_{alias.upper()}_BLOCKED={safe_error(result)}",flush=True);failed=True
        else:
            print(f"WB_CONTENT_{alias.upper()}_SOURCE_ONLY=PASS nontrash_unique={len(result['rows'])}",flush=True)
    return int(failed)
if __name__=="__main__":sys.exit(main())
