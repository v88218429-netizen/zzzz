"""Canonical WB v3 migration candidate; no production collector or bid changes.
Private candidate rows exist only in process memory until a separately reviewed receiver is authorized.
Dry proof emits counts/status reasons only, never raw IDs, names, bid values or artifacts.
"""
from __future__ import annotations
import asyncio, json, os, sys
from collections import Counter
import httpx
import campaign_v3_probe as probe

ACTIVE={4,9,11}
V3_SOURCE="WB /api/advert/v3/adverts"
V2_SOURCE="WB /api/advert/v2/adverts"
V3_QUALITY="FACT_CURRENT_CAMPAIGN_SKU_SETTINGS_V3"
ARCHIVE_QUALITY="MISSING_FROM_V3_HISTORICAL"
STALE_QUALITY="STALE_V3_RETAIN_V2"
CONFLICT_QUALITY="V3_CONFLICT_RETAIN_V2"
FIELDS=("alias","advert_id","nm_id","name","status","bid_type","payment_type","currency",
        "placements","search_bid","recommendation_bid","combined_bid","updated_at","source","quality")
def need(ok,code):probe.need(ok,code)
def parse_count(obj):
    need(isinstance(obj,dict) and isinstance(obj.get("adverts"),list),"COUNT_SCHEMA")
    result={}
    for group in obj["adverts"]:
        need(isinstance(group,dict) and isinstance(group.get("advert_list"),list),"COUNT_GROUP")
        status=group.get("status")
        need(type(status) is int,"COUNT_STATUS")
        if status not in probe.STATUSES:continue
        for item in group["advert_list"]:
            need(isinstance(item,dict),"COUNT_ITEM")
            ad=probe.ident(item.get("advertId"))
            need(ad not in result,"COUNT_DUP")
            result[ad]={"status":status,"updated":item.get("changeTime"),"type":group.get("type")}
    return result
def canonical_bid(c,b,active):
    semantic=probe.semantic_type(c)
    need(semantic in ("manual","unified"),"PLACEMENT_SEMANTIC")
    if semantic=="unified":
        need(not b or set(b)=={"combined"},"COMBINED_SHAPE")
        need(not active or "combined" in b,"ACTIVE_COMBINED_MISSING")
        return {"search_bid":None,"recommendation_bid":None,"combined_bid":b.get("combined")}
    enabled=set(c["placements"])
    need(set(b)<=enabled,"DISABLED_V3_BID")
    need(not active or enabled<=set(b),"ACTIVE_BID_MISSING")
    return {"search_bid":b.get("search"),"recommendation_bid":b.get("recommendations"),"combined_bid":None}
def legacy_record(alias,ad,nm,c,b,quality):
    return {"alias":alias,"advert_id":ad,"nm_id":nm,"name":c.get("name"),"status":c["status"],"bid_type":c["bid_type"],
            "payment_type":c["payment"],"currency":c["currency"],"placements":tuple(sorted(c["placements"])),
            "search_bid":b.get("search"),"recommendation_bid":b.get("recommendations"),"combined_bid":None,
            "updated_at":c["updated"],"source":V2_SOURCE,"quality":quality}
def record_v3(alias,ad,nm,c,b):
    bids=canonical_bid(c,b,c["status"] in ACTIVE and nm is not None)
    return {"alias":alias,"advert_id":ad,"nm_id":nm,"name":c.get("name"),"status":c["status"],"bid_type":probe.semantic_type(c),
            "payment_type":c["payment"],"currency":c["currency"],"placements":tuple(sorted(c["placements_raw"])),
            **bids,"updated_at":c["updated"],"source":V3_SOURCE,"quality":V3_QUALITY}
def old_bid_equal(c,ob,nb):
    # Compare only enabled current placements. Missing disabled placements remain blank.
    if probe.semantic_type(c)=="unified":
        return "combined" in nb and ob.get("search")==nb["combined"] and ob.get("recommendations")==nb["combined"]
    return all(k in ob and k in nb and ob[k]==nb[k] for k in c["placements"])
def build(alias,old,new,listing,price):
    a,ap=old;b,bp=new;reasons=Counter();notes=Counter();current=[];retained=[]
    campaign_ids=set(a)|set(b);pairs=set(ap)|set(bp)
    by_campaign={ad:set() for ad in campaign_ids}
    for ad,nm in pairs:by_campaign.setdefault(ad,set()).add(nm)
    for ad in sorted(campaign_ids):
        oc=a.get(ad);nc=b.get(ad);listing_status=(listing.get(ad) or {}).get("status")
        old_active=bool(oc and oc["status"] in ACTIVE)
        new_active=bool(nc and nc["status"] in ACTIVE)
        official_active=listing_status in ACTIVE
        preserve=None
        if nc is None:
            preserve=ARCHIVE_QUALITY
            if old_active or official_active:reasons["active_campaign_missing_v3"]+=1
            else:notes["historical_campaign_missing_v3"]+=1
        elif oc is None:
            if new_active and listing_status!=nc["status"]:reasons["new_active_status_unconfirmed"]+=1
            else:notes["new_campaign_v3"]+=1
        else:
            rel=probe.stamp_relation(oc["updated"],nc["updated"])
            if oc["status"]!=nc["status"]:
                if rel=="older" and listing_status==oc["status"]:
                    preserve=STALE_QUALITY;reasons["stale_v3_status_retained"]+=1
                elif rel=="newer" and listing_status==nc["status"]:
                    notes["newer_v3_status_verified"]+=1
                else:
                    preserve=CONFLICT_QUALITY;reasons["status_timestamp_conflict"]+=1
            if preserve is None and (new_active or official_active) and listing_status!=nc["status"]:
                preserve=CONFLICT_QUALITY;reasons["active_status_listing_mismatch"]+=1
            if preserve is None and (probe.semantic_type(nc)!=oc["bid_type"] or nc["currency"]!=oc["currency"] or nc["payment"]!=oc["payment"] or nc["placements"]!=oc["placements"]):
                # Changes require reviewed timestamp reconciliation; do not silently map different payment or currency.
                preserve=CONFLICT_QUALITY;reasons["campaign_semantic_conflict"]+=1
        if nc is not None and (new_active or official_active) and ad not in listing:
            reasons["active_listing_missing"]+=1
        if preserve is not None:
            need(oc is not None,"PRESERVE_WITHOUT_BASELINE")
            for nm in sorted(by_campaign.get(ad,set())):
                if (ad,nm) in ap:retained.append(legacy_record(alias,ad,nm,oc,ap[(ad,nm)],preserve))
            # Campaign-level archive record even for campaigns with no SKU rows.
            retained.append(legacy_record(alias,ad,None,oc,{},preserve))
            continue
        need(nc is not None,"MISSING_CAMPAIGN")
        if nc["currency"] is None:reasons["currency_missing_v3"]+=1
        if new_active and not any((ad,nm) in bp for nm in by_campaign[ad]):reasons["active_campaign_no_skus"]+=1
        try:current.append(record_v3(alias,ad,None,nc,{}))
        except ValueError:reasons["campaign_placement_invalid"]+=1
        for nm in sorted(by_campaign.get(ad,set())):
            key=(ad,nm);ob=ap.get(key);nb=bp.get(key)
            if nb is None:
                if new_active or old_active or official_active:reasons["active_pair_missing_v3"]+=1
                else:notes["historical_pair_missing_v3"]+=1
                need(oc is not None and ob is not None,"ARCHIVE_PAIR_BASELINE")
                retained.append(legacy_record(alias,ad,nm,oc,ob,ARCHIVE_QUALITY));continue
            if new_active and nm not in price:reasons["active_sku_not_own_catalog"]+=1
            if ob is not None and oc is not None:
                rel=probe.stamp_relation(oc["updated"],nc["updated"])
                equal=old_bid_equal(nc,ob,nb)
                if equal:notes["enabled_bid_equal"]+=1
                elif rel=="newer":notes["newer_v3_bid_observed"]+=1
                else:
                    # No live bid changes; preserve last verified v2 if current values conflict.
                    reasons["bid_value_timestamp_conflict"]+=1
                    retained.append(legacy_record(alias,ad,nm,oc,ob,CONFLICT_QUALITY));continue
                if probe.semantic_type(nc)=="manual":
                    inactive=set(ob)-set(nc["placements"])
                    if inactive:notes["inactive_v2_bid_not_synthesized"]+=1
            try:current.append(record_v3(alias,ad,nm,nc,nb))
            except ValueError:
                reasons["v3_bid_shape_invalid"]+=1
                if oc is not None and ob is not None:retained.append(legacy_record(alias,ad,nm,oc,ob,CONFLICT_QUALITY))
    # Active authoritative IDs that are not in either version are an explicit blocker.
    outside=Counter(str(x["type"]) if type(x["type"]) is int else "unknown" for ad,x in listing.items() if x["status"] in ACTIVE and ad not in campaign_ids)
    reasons["active_listing_no_version"]+=sum(outside.values())
    for t,n in outside.items():notes["active_listing_missing_type_"+t]+=n
    # Both campaign and SKU records retained; no row ID ever emitted from this proof.
    expected=sorted((r["advert_id"],r["nm_id"] if r["nm_id"] is not None else -1) for r in current+retained)
    need(len(expected)==len(set(expected)),"CANDIDATE_DUP")
    return current,retained,dict(sorted(reasons.items())),dict(sorted(notes.items()))
def validate_private_readback(expected,actual):
    """Strict key+field+provenance guard for future private candidate publication."""
    def map_rows(rows):
        result={}
        for r in rows:
            need(isinstance(r,dict) and set(r)==set(FIELDS),"READBACK_SCHEMA")
            k=(r["alias"],r["advert_id"],r["nm_id"])
            need(k not in result,"READBACK_DUP")
            need(r["alias"] in probe.SHOPS and type(r["advert_id"]) is int and r["advert_id"]>0 and (r["nm_id"] is None or type(r["nm_id"]) is int and r["nm_id"]>0),"READBACK_KEY")
            need(type(r["status"]) is int and r["status"] in probe.STATUSES,"READBACK_STATUS")
            need(r["name"] is None or isinstance(r["name"],str),"READBACK_NAME")
            need(all(r[b] is None or type(r[b]) is int and r[b]>=0 for b in ("search_bid","recommendation_bid","combined_bid")),"READBACK_BID")
            need(r["source"] in (V2_SOURCE,V3_SOURCE),"READBACK_PROVENANCE")
            if r["source"]==V3_SOURCE:need(r["quality"]==V3_QUALITY,"READBACK_PROVENANCE")
            else:need(r["quality"] in (ARCHIVE_QUALITY,STALE_QUALITY,CONFLICT_QUALITY),"READBACK_PROVENANCE")
            result[k]=tuple(tuple(r[f]) if f=="placements" else r[f] for f in FIELDS)
        return result
    need(map_rows(expected)==map_rows(actual),"READBACK_MISMATCH")
    return True
async def one(client,alias,token):
    price=await probe.catalog(client,token)
    old=probe.parse_page(await probe.read(client,token,probe.PROMO,"/api/advert/v2/adverts",{"statuses":"4,7,9,11"}),2)
    need(bool(old[0]),"V2_EMPTY")
    new,pages=await probe.v3_pages(client,token)
    recovered,requested,rescued,rescued_pairs=await probe.recover(client,token,old,new)
    listing=parse_count(await probe.read(client,token,probe.PROMO,"/adv/v1/promotion/count",{}))
    current,retained,reasons,notes=build(alias,old,recovered,listing,price)
    # This is an in-memory schema/key proof, not a native Sheets write or readback.
    validate_private_readback(current+retained,current+retained)
    stats={"alias":alias,"pages":pages,"catalog_count":len(price),"listing_campaigns":len(listing),
           "v3_candidate_campaigns":sum(r["nm_id"] is None for r in current),
           "v3_candidate_pairs":sum(r["nm_id"] is not None for r in current),
           "retained_campaigns":sum(r["nm_id"] is None for r in retained),
           "retained_pairs":sum(r["nm_id"] is not None for r in retained),
           "reasons":reasons,"notes":notes,"target_requested":requested,"target_recovered":rescued,
           "candidate_schema_proof":True,"native_write":False,"migration_ready":not any(reasons.values())}
    return stats,price,set(old[0])|set(recovered[0])
async def main():
    failed=False;results={}
    async with httpx.AsyncClient(timeout=45,follow_redirects=False) as client:
        for alias,key in probe.SHOPS.items():
            try:
                token=os.environ.get(key,"").strip();need(bool(token),"TOKEN_MISSING")
                results[alias]=await one(client,alias,token)
            except Exception as e:print(f"WB_V3_CANDIDATE_{alias.upper()}_BLOCKED={probe.safe_error(e)}",flush=True);failed=True
    for alias,(stats,price,ids) in results.items():
        others=[v for k,v in results.items() if k!=alias]
        cross=sum(len(price&v[1])+len(ids&v[2]) for v in others)
        stats["own_scope_verified"]=len(results)==3 and cross==0;stats["other_overlap"]=cross
        stats["migration_ready"]=stats["migration_ready"] and stats["own_scope_verified"]
        print("WB_V3_CANDIDATE_"+alias.upper()+"_PROBE="+json.dumps(stats,separators=(",",":"),sort_keys=True),flush=True)
        failed|=not stats["own_scope_verified"]
    return int(failed)
if __name__=="__main__":
    try:sys.exit(asyncio.run(main()))
    except Exception as e:print("WB_V3_CANDIDATE_SETUP_BLOCKED="+probe.safe_error(e));sys.exit(1)
