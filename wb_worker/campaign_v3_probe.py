"""One-time read-only own-account campaign v2/v3 coverage comparison.
No business rows, campaign/SKU IDs, credentials, response bodies, or artifacts are emitted.
"""
from __future__ import annotations
import asyncio, json, os, re, sys
from collections import Counter
from datetime import datetime
import httpx

PROMO="https://advert-api.wildberries.ru"
PRICES="https://discounts-prices-api.wildberries.ru"
SHOPS={"ap":"WB_API_TOKEN_AP","aa":"WB_API_TOKEN_AA","yv":"WB_API_TOKEN_YV"}
STATUSES={4,7,9,11}

def need(ok,code):
    if not ok: raise ValueError(code)
def ident(x):
    need(type(x) is int and x>0,"BAD_ID")
    return x
def normalize_placements(values):
    out=set()
    for v in values:
        need(v in {"search","recommendation","recommendations","combined"},"BAD_PLACEMENT")
        if v=="combined":out.update(("search","recommendations"))
        else:out.add("recommendations" if v=="recommendation" else v)
    return frozenset(out)
def parse_page(obj,version):
    need(isinstance(obj,dict) and isinstance(obj.get("adverts"),list),"BAD_CAMPAIGNS")
    campaigns={};pairs={}
    for c in obj["adverts"]:
        need(isinstance(c,dict),"BAD_CAMPAIGN")
        ad=ident(c.get("id" if version==2 else "advertId"));status=c.get("status")
        need(ad not in campaigns and type(status) is int and status in STATUSES,"DUP_OR_STATUS")
        settings=c.get("settings") or {};need(isinstance(settings,dict),"BAD_SETTINGS")
        raw=settings.get("placements") or ({} if version==2 else [])
        if version==2:
            need(isinstance(raw,dict),"BAD_PLACEMENT")
            placements=normalize_placements([k for k,v in raw.items() if v is True])
        else:
            need(isinstance(raw,list) and len(raw)==len(set(raw)),"BAD_PLACEMENT")
            placements=normalize_placements(raw)
        raw_placements=tuple(sorted(k for k,v in raw.items() if v is True)) if version==2 else tuple(sorted(raw))
        name=settings.get("name")
        need(name is None or isinstance(name,str),"BAD_NAME")
        campaign={"name":name,"status":status,"payment":settings.get("payment_type" if version==2 else "paymentType"),
                  "bid_type":c.get("bid_type" if version==2 else "bidType"),"placements":placements,
                  "placements_raw":raw_placements,"updated":(c.get("timestamps") or {}).get("updated"),
                  "currency":c.get("currency"),"bid_type_present":("bid_type" if version==2 else "bidType") in c}
        campaigns[ad]=campaign
        nms=c.get("nm_settings" if version==2 else "nms") or []
        need(isinstance(nms,list),"BAD_SKUS")
        for item in nms:
            need(isinstance(item,dict),"BAD_SKU")
            nm=ident(item.get("nm_id" if version==2 else "nmId"));key=(ad,nm)
            need(key not in pairs,"DUP_SKU")
            bids=item.get("bids_kopecks" if version==2 else "bids") or ({} if version==2 else [])
            if version==2:
                need(isinstance(bids,dict),"BAD_BIDS")
                bidmap={("recommendations" if k=="recommendation" else k):v for k,v in bids.items() if v is not None}
            else:
                need(isinstance(bids,list),"BAD_BIDS");bidmap={}
                for b in bids:
                    need(isinstance(b,dict) and b.get("type") in {"search","recommendation","recommendations","combined"},"BAD_BID")
                    k="recommendations" if b["type"]=="recommendation" else b["type"]
                    need(k not in bidmap,"DUP_BID");bidmap[k]=b.get("value")
            need(all(type(v) is int and v>=0 for v in bidmap.values()),"BAD_BID_VALUE")
            pairs[key]=bidmap
    return campaigns,pairs

def merge(target,part):
    tc,tp=target;c,p=part
    need(not(set(tc)&set(c)) and not(set(tp)&set(p)),"DUP_PAGE")
    tc.update(c);tp.update(p)
def compare(old,new):
    a,ap=old;b,bp=new;common=set(a)&set(b);pc=set(ap)&set(bp)
    stats={"v2_campaigns":len(a),"v3_campaigns":len(b),"campaign_overlap":len(common),
           "campaign_missing":len(set(a)-set(b)),"campaign_extra":len(set(b)-set(a)),
           "v2_pairs":len(ap),"v3_pairs":len(bp),"pair_overlap":len(pc),
           "pair_missing":len(set(ap)-set(bp)),"pair_extra":len(set(bp)-set(ap)),
           "status_mismatch":sum(a[k]["status"]!=b[k]["status"] for k in common),
           "payment_mismatch":sum(a[k]["payment"]!=b[k]["payment"] for k in common),
           "bid_type_mismatch":sum(a[k]["bid_type"]!=b[k]["bid_type"] for k in common),
           "placement_mismatch":sum(a[k]["placements"]!=b[k]["placements"] for k in common)}
    comparable=0;mismatch=0;unmapped=0
    for k in pc:
        x,y=ap[k],bp[k]
        if "combined" in y:
            # Standard bid is semantically comparable only when both old placement values are explicit/equal.
            if set(y)=={"combined"} and x.get("search") is not None and x.get("recommendations") is not None:
                comparable+=1;mismatch+=int(x["search"]!=y["combined"] or x["recommendations"]!=y["combined"])
            else:unmapped+=1
        elif set(x)==set(y):
            comparable+=1;mismatch+=int(x!=y)
        else:unmapped+=1
    stats.update({"bid_comparable":comparable,"bid_mismatch":mismatch,"bid_unmapped":unmapped})
    return stats

def safe_type(value):
    return value if value in ("manual","unified","standard","custom","combined") else "missing" if value is None else "other"
def semantic_type(c):
    p=set(c["placements_raw"])
    if p=={"combined"}:return "unified"
    if p and p<={"search","recommendation","recommendations"}:return "manual"
    return "unmapped"
def stamp_relation(old,new):
    try:
        a=datetime.fromisoformat(old.replace("Z","+00:00"));b=datetime.fromisoformat(new.replace("Z","+00:00"))
        if a.tzinfo is None or b.tzinfo is None:return "unknown"
        return "newer" if b>a else "older" if b<a else "equal"
    except (AttributeError,TypeError,ValueError):return "unknown"
def shape_summary(old,new):
    a,ap=old;b,bp=new;common=set(a)&set(b);pc=set(ap)&set(bp)
    combos=Counter("+".join(sorted(x["placements_raw"])) or "none" for x in b.values())
    mapped=Counter(safe_type(a[k]["bid_type"])+"->"+semantic_type(b[k]) for k in common)
    transitions=Counter(str(a[k]["status"])+"->"+str(b[k]["status"])+":"+stamp_relation(a[k]["updated"],b[k]["updated"]) for k in common if a[k]["status"]!=b[k]["status"])
    combined=Counter();separate=Counter()
    for k in pc:
        x,y=ap[k],bp[k]
        if "combined" in y:
            if set(y)!={"combined"}:combined["mixed_v3_bids"]+=1;continue
            val=y["combined"];s=x.get("search");r=x.get("recommendations")
            if s==val and r==val:shape="both_equal"
            elif s==val and r is None:shape="search_equal_rec_missing"
            elif r==val and s is None:shape="rec_equal_search_missing"
            elif s==val and r==0:shape="search_equal_rec_zero"
            elif r==val and s==0:shape="rec_equal_search_zero"
            elif s is None and r is None:shape="both_missing"
            else:shape="different"
            combined[shape]+=1
        else:
            separate["same_keys_values" if x==y else "different"]+=1
    return {"v2_bid_type_enum":dict(Counter(safe_type(x["bid_type"]) for x in a.values())),
            "v3_bid_type_present":sum(x["bid_type_present"] for x in b.values()),
            "v3_placement_combos":dict(combos),"semantic_type_mapping":dict(mapped),
            "combined_old_shape":dict(combined),"separate_bid_shape":dict(separate),
            "status_transitions":dict(transitions),
            "currency_match":sum(a[k]["currency"]==b[k]["currency"] and b[k]["currency"] is not None for k in common),
            "currency_missing":sum(b[k]["currency"] is None for k in common)}
async def read(client,token,host,path,params):
    for attempt in range(2):
        try:r=await client.get(host+path,headers={"Authorization":token},params=params)
        except httpx.TransportError:
            if attempt==0:await asyncio.sleep(4);continue
            raise ValueError("NETWORK")
        if r.status_code==429 and attempt==0:
            try:wait=float(r.headers.get("Retry-After") or r.headers.get("X-Ratelimit-Retry") or 10)
            except ValueError:wait=10
            if wait<=30:await asyncio.sleep(max(1,wait));continue
        if not r.is_success:raise ValueError("HTTP_"+str(r.status_code))
        try:return r.json()
        except ValueError:raise ValueError("JSON")
    raise ValueError("HTTP_429")
async def v3_pages(client,token):
    result=({},{});cursor=None;seen=set();pages=0
    for _ in range(100):
        params={"statuses":"4,7,9,11","limit":50}
        if cursor is not None:params["next"]=cursor
        obj=await read(client,token,PROMO,"/api/advert/v3/adverts",params)
        part=parse_page(obj,3);need(len(part[0])<=50,"PAGE_SIZE");merge(result,part);pages+=1
        need("next" in obj and isinstance(obj["next"],str),"CURSOR_MISSING")
        cursor=obj["next"]
        if cursor=="":return result,pages
        need(cursor not in seen,"CURSOR_REPEAT");seen.add(cursor);await asyncio.sleep(.3)
    raise ValueError("PAGE_LIMIT")
async def recover(client,token,old,new):
    missing=sorted(set(old[0])-set(new[0]));need(len(missing)<=500,"RECOVERY_LIMIT")
    recovered=({},{});requested=0
    for i in range(0,len(missing),50):
        ids=missing[i:i+50];requested+=len(ids);await asyncio.sleep(.3)
        obj=await read(client,token,PROMO,"/api/advert/v3/adverts",{"advertIds":",".join(map(str,ids))})
        part=parse_page(obj,3);need(set(part[0])<=set(ids),"FOREIGN_TARGETED_ID")
        need(obj.get("next","")=="","TARGETED_CURSOR");merge(recovered,part)
    result=(dict(new[0]),dict(new[1]));merge(result,recovered)
    return result,requested,len(recovered[0]),len(recovered[1])
async def catalog(client,token):
    result=set()
    for offset in range(0,6000,1000):
        obj=await read(client,token,PRICES,"/api/v2/list/goods/filter",{"limit":1000,"offset":offset})
        rows=(obj.get("data") or {}).get("listGoods") if isinstance(obj,dict) else None
        need(isinstance(rows,list) and len(rows)<=1000,"PRICE_SCHEMA")
        ids=[ident(r.get("nmID") or r.get("nmId") or r.get("nm")) for r in rows]
        need(len(set(ids))==len(ids) and not(result&set(ids)),"PRICE_DUP")
        result.update(ids)
        if len(rows)<1000:need(bool(result),"PRICE_EMPTY");return result
    raise ValueError("PRICE_LIMIT")
async def one(client,alias,token):
    need(bool(token),"TOKEN_MISSING")
    price=await catalog(client,token)
    old=parse_page(await read(client,token,PROMO,"/api/advert/v2/adverts",{"statuses":"4,7,9,11"}),2)
    need(bool(old[0]),"V2_EMPTY")
    await asyncio.sleep(.3)
    new,pages=await v3_pages(client,token)
    listed=compare(old,new)
    recovered,requested,rescued,rescued_pairs=await recover(client,token,old,new)
    final=compare(old,recovered)
    active_old={k for k in old[1] if old[0][k[0]]["status"] in {4,9,11}}
    active_new={k for k in recovered[1] if recovered[0][k[0]]["status"] in {4,9,11}}
    stats={"alias":alias,"catalog_count":len(price),"pages":pages,"list":listed,"final":final,
           "target_requested":requested,"target_recovered_campaigns":rescued,"target_recovered_pairs":rescued_pairs,
           "sanitized_shape":shape_summary(old,recovered),
           "active_old_pairs":len(active_old),"active_new_pairs":len(active_new),
           "active_pair_missing":len(active_old-active_new),"active_pair_extra":len(active_new-active_old),
           "active_old_catalog_match":sum(nm in price for _,nm in active_old),
           "active_new_catalog_match":sum(nm in price for _,nm in active_new)}
    return stats,price,set(old[0])|set(recovered[0]),{nm for _,nm in active_old|active_new}
def safe_error(e):
    return str(e) if isinstance(e,ValueError) and re.fullmatch(r"[A-Z0-9_]{2,50}",str(e)) else type(e).__name__
async def main():
    failed=False;results={}
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias,key in SHOPS.items():
            try:results[alias]=await one(client,alias,os.environ.get(key,"").strip())
            except Exception as e:print(f"WB_ADVERT_V3_{alias.upper()}_BLOCKED={safe_error(e)}",flush=True);failed=True
    for alias,(stats,price,ids,nms) in results.items():
        others=[v for k,v in results.items() if k!=alias]
        cross_price=sum(len(price&v[1]) for v in others);cross_campaign=sum(len(ids&v[2]) for v in others)
        cross_active=sum(len(nms&v[1]) for v in others)
        stats.update({"other_catalog_overlap":cross_price,"other_campaign_overlap":cross_campaign,"active_in_other_catalog":cross_active})
        scope_ok=len(results)==3 and cross_price==0 and cross_campaign==0 and cross_active==0
        stats["scope_ok"]=scope_ok
        # A complete read-only diagnostic may report gaps; migration is blocked on any unresolved gap.
        final=stats["final"]
        stats["migration_ready"]=scope_ok and not any(final[k] for k in ("campaign_missing","campaign_extra","pair_missing","pair_extra","status_mismatch","payment_mismatch","bid_type_mismatch","placement_mismatch","bid_mismatch","bid_unmapped")) and stats["active_pair_missing"]==0 and stats["active_pair_extra"]==0
        print("WB_ADVERT_V3_"+alias.upper()+"_PROBE="+json.dumps(stats,separators=(",",":"),sort_keys=True),flush=True)
        failed|=not scope_ok
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_ADVERT_V3_SETUP_BLOCKED="+safe_error(e));sys.exit(1)
