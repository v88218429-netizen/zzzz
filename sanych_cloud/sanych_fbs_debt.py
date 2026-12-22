"""Exact Sanych FBS assembly backlog snapshot. Never logs private IDs, commerce values, or secrets."""
import collections
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo
BOOK=os.environ.get("SANYCH_RNP_SPREADSHEET_ID","")
ROOT="https://sheets.googleapis.com/v4/spreadsheets/"+BOOK
TARGET="112_FBS_Долг"
TID=2026122412
HEADER=["day|nmId","date_msk","nmId (0=магазин)","checked_at_msk","debt_packages","state","source","coverage_days","checked_unique_order_ids","missing_status","definition"]
MARK="WB_FBS_NEW+ORDERS+STATUS"
MSK=ZoneInfo("Europe/Moscow")
HOST="https://marketplace-api.wildberries.ru"
ACCESS=""
PHASE="initial"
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
                if vals("'" + TARGET + "'!A1:K1", token=direct) == [HEADER]:
                    return direct
            except urllib.error.HTTPError as ex:
                if ex.code not in (401, 403):
                    raise
        if refresh and client_id and client_secret:
            try:
                auth = req("https://oauth2.googleapis.com/token", body={
                    "client_id": client_id, "client_secret": client_secret,
                    "refresh_token": refresh, "grant_type": "refresh_token"}, form=True)
                if vals("'" + TARGET + "'!A1:K1", token=auth["access_token"]) == [HEADER]:
                    return auth["access_token"]
            except urllib.error.HTTPError as ex:
                if ex.code not in (400, 401, 403):
                    raise
    raise RuntimeError("no scoped Sheets authorization")


def wb(path, body=None):
    time.sleep(.25)
    return req(HOST+path, token=os.environ["WB_API_TOKEN_AP"],body=body)

def pages(lo, hi):
    seen=set()
    cursor=0
    for _ in range(35):
        q=urllib.parse.urlencode(dict(limit=1000,next=cursor,dateFrom=int(lo.timestamp()),dateTo=int(hi.timestamp())))
        out=wb("/api/v3/orders?"+q)
        rows=out["orders"]
        if not isinstance(rows,list): raise ValueError("invalid page")
        if not rows:return
        yield from rows
        cursor=out.get("next")
        if not cursor:return
        if cursor in seen: raise ValueError("repeated page")
        seen.add(cursor)
    raise ValueError("pagination incomplete")

def exact_group(lookup, raw, new):
    statuses={}
    for o in raw:
        i=o["id"]
        pair=(o["supplierStatus"],o["wbStatus"])
        if type(i) is not int or i not in lookup or i in statuses or not all(isinstance(s,str) and s for s in pair):
            raise ValueError("status id/payload mismatch")
        statuses[i]=pair
    if statuses.keys()!=lookup.keys() or not new <= statuses.keys():
        raise ValueError("status coverage incomplete")
    if any(statuses[i] == ("new","waiting") and i not in new for i in statuses):
        raise ValueError("new feed changed during read")
    return collections.Counter(lookup[i] for i,pair in statuses.items() if pair in {("new","waiting"),("confirm","waiting")})

def live(anchors, now):
    lookup={}
    def add(o):
        if o.get("deliveryType") != "fbs":return
        i,n=o["id"],o["nmId"]
        if type(i) is not int or type(n) is not int or min(i,n)<=0 or (i in lookup and lookup[i]!=n):
            raise ValueError("invalid order mapping")
        lookup[i]=n
    newraw=wb("/api/v3/orders/new")["orders"]
    if not isinstance(newraw,list): raise ValueError("invalid new feed")
    for o in newraw:add(o)
    new=set(lookup)
    for a,b in [(0,29),(29,58),(58,87)]:
        for o in pages(now-dt.timedelta(days=b),now-dt.timedelta(days=a)):add(o)
    ids=sorted(lookup)
    if not (500 <= len(ids) <= 50000) or not anchors or len(set(lookup.values()) & anchors)*10 < len(anchors)*9:
        raise ValueError("account/coverage fence failed")
    raw=[]
    for j in range(0,len(ids),1000):
        batch=wb("/api/v3/orders/status",{"orders":ids[j:j+1000]})["orders"]
        if len(batch)!=len(ids[j:j+1000]):raise ValueError("status count mismatch")
        raw+=batch
    return exact_group(lookup,raw,new),len(ids)

def serial(now):
    day=(now.date()-dt.date(1899,12,30)).days
    t=day+(now.hour*3600+now.minute*60+now.second+now.microsecond/1000000)/86400
    return day,t

def pack(now,counts,n):
    day,t=serial(now)
    entries=[(0,sum(counts.values()),"COMPLETE_WITHIN_WINDOW","Только new/waiting и confirm/waiting; один ID = один комплект; без отмен / доставки")]
    entries.extend((i,v,"OBSERVED_POSITIVE","Артикул WB; отсутствие строки не означает ноль") for i,v in sorted(counts.items()))
    tag=int(now.timestamp()*1000)
    return [[f"{day}|{i}|{tag}",day,i,t,v,s,MARK,87,n,0,desc] for i,v,s,desc in entries]

def valid_key(r):
    if len(r)!=11 or not isinstance(r[1],int) or not isinstance(r[2],int) or r[6]!=MARK:
        return False
    if not isinstance(r[3],(float,int)) or int(r[3])!=r[1] or type(r[4]) is not int or r[4]<0:
        return False
    prefix=f"{r[1]}|{r[2]}"
    if r[0]==prefix:return True  # Preserve original seed unchanged.
    if not isinstance(r[0],str) or not r[0].startswith(prefix+"|"):return False
    tag=r[0][len(prefix)+1:]
    expected=round((r[3]-25569-3/24)*86400000)
    return tag.isdecimal() and abs(int(tag)-expected)<=2

def same(a,b):
    return len(a)==len(b) and all(x[:3]==y[:3] and abs(x[3]-y[3])<1e-8 and x[4:]==y[4:] for x,y in zip(a,b))

def plan(existing,made):
    if not existing or existing[0]!=HEADER:raise ValueError("target header mismatch")
    old=existing[1:]
    if not all(valid_key(r) for r in old+made):raise ValueError("invalid snapshot schema")
    keys={r[0] for r in old}
    if len(keys)!=len(old):raise ValueError("duplicate persisted key")
    newkeys={r[0] for r in made}
    if len(newkeys)!=len(made) or not made or made[0][2]!=0 or any(r[1]!=made[0][1] or r[3]!=made[0][3] for r in made):
        raise ValueError("invalid incoming batch")
    if made[0][4]!=sum(r[4] for r in made[1:]) or any(r[2]==0 or r[4]<=0 for r in made[1:]):
        raise ValueError("store/SKU reconciliation failed")
    overlap=[r for r in old if r[0] in newkeys]
    if overlap:
        if not same(overlap,made):raise ValueError("snapshot key collision")
        return existing
    if any(r[3]>=made[0][3] for r in old):raise ValueError("stale snapshot time")
    return existing+made

def entered(x):
    return {"userEnteredValue":{("numberValue" if isinstance(x,(int,float)) else "stringValue"):x}}

def publish(old,wanted,cap):
    start,end=len(old),len(wanted)
    if start==end:return
    if start>end or wanted[:start]!=old:raise ValueError("append-only fence")
    reqs=[]
    if end>cap:
        if end>70000:raise ValueError("sheet row cap")
        reqs.append({"appendDimension":{"sheetId":TID,"dimension":"ROWS","length":max(120,end-cap)}})
    rows=[{"values":[entered(x) for x in r]} for r in wanted[start:]]
    reqs.append({"updateCells":{"range":{"sheetId":TID,"startRowIndex":start,"endRowIndex":end,"startColumnIndex":0,"endColumnIndex":len(HEADER)},"rows":rows,"fields":"userEnteredValue"}})
    for col,kind,pattern in [(1,"DATE","dd.mm.yyyy"),(3,"DATE_TIME","dd.mm.yyyy hh:mm:ss")]:
        reqs.append({"repeatCell":{"range":{"sheetId":TID,"startRowIndex":start,"endRowIndex":end,"startColumnIndex":col,"endColumnIndex":col+1},"cell":{"userEnteredFormat":{"numberFormat":{"type":kind,"pattern":pattern}}},"fields":"userEnteredFormat.numberFormat"}})
    sheets(":batchUpdate",{"requests":reqs})
    read=vals(f"'{TARGET}'!A{start+1}:K{end}")
    if not same(read,wanted[start:]):raise RuntimeError("native readback mismatch")

def selftest():
    test={1:15,2:15,3:24,4:15}
    raw=[{"id":i,"supplierStatus":s,"wbStatus":w} for i,s,w in [(1,"new","waiting"),(2,"confirm","waiting"),(3,"complete","waiting"),(4,"new","canceled_by_client")]]
    c=exact_group(test,raw,{1})
    assert c=={15:2}
    for bad in (raw[:-1],raw+[raw[-1]],raw+[{"id":10,"supplierStatus":"new","wbStatus":"waiting"}]):
        try:exact_group(test,bad,{1})
        except ValueError:pass
        else:raise AssertionError("fail-closed status test")
    when=dt.datetime(2025,1,1,10,tzinfo=MSK)
    r=pack(when,c,4)
    assert r[0][4]==2 and r[1][4]==2
    assert plan([HEADER]+r,r)==[HEADER]+r
    legacy=[[f"{x[1]}|{x[2]}"]+x[1:] for x in r]
    newer=pack(when+dt.timedelta(minutes=10),{},4)
    changed=plan([HEADER]+legacy,newer)
    assert changed==[HEADER]+legacy+newer
    assert changed[-1][2:5]==[0,newer[0][3],0]  # 0 known at store scope only.
    assert sum(x[2]==15 for x in changed[1:])==1  # Disappearing SKU preserved.
    assert plan(changed,newer)==changed
    assert len(plan([HEADER]+r,pack(when+dt.timedelta(days=1),{},4)))==4
    try:plan(changed,pack(when+dt.timedelta(minutes=5),{15:1},4))
    except ValueError:pass
    else:raise AssertionError("out-of-order batch accepted")
    try:plan(changed,pack(when+dt.timedelta(minutes=10),{15:1},4))
    except ValueError:pass
    else:raise AssertionError("same timestamp collision accepted")
    try:plan([HEADER]+r+[r[-1]],r)
    except ValueError:pass
    else:raise AssertionError("duplicate workbook test")
    # Mock write: only the appended range can be sent to the native API.
    original_sheets,original_vals=globals()["sheets"],globals()["vals"]
    captured=[]
    try:
        globals()["sheets"]=lambda suffix,body:captured.append((suffix,body))
        globals()["vals"]=lambda a1:newer
        publish([HEADER]+legacy,changed,3)
        requests=captured[0][1]["requests"]
        edit=next(x["updateCells"] for x in requests if "updateCells" in x)
        assert edit["range"]==dict(sheetId=TID,startRowIndex=3,endRowIndex=4,startColumnIndex=0,endColumnIndex=11)
        assert len(edit["rows"])==1 and all("userEnteredValue" in x for x in edit["rows"][0]["values"])
        assert all(not ({"deleteDimension","deleteRange","clearBasicFilter"} & x.keys()) for x in requests)
        try:publish(changed,[HEADER]+legacy,3)
        except ValueError:pass
        else:raise AssertionError("shrinking writer accepted")
    finally:
        globals()["sheets"],globals()["vals"]=original_sheets,original_vals
    print("SANYCH_FBS_DEBT_SELFTEST_PASS")

def main(mode):
    global ACCESS,PHASE
    if mode=="selftest":return selftest()
    if mode not in {"probe","publish"} or not BOOK:raise ValueError("invalid requested scope")
    PHASE="exact_destination"
    ACCESS=access()
    meta=sheets("?fields=sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)) )".replace(" ",""))
    match=[x["properties"] for x in meta["sheets"] if x["properties"]["sheetId"]==TID]
    if len(match)!=1 or match[0]["title"]!=TARGET or match[0].get("hidden") is not True or match[0]["gridProperties"]["columnCount"]!=11:
        raise ValueError("exact hidden destination mismatch")
    cap=match[0]["gridProperties"]["rowCount"]
    if cap>70000:raise ValueError("unexpected destination size")
    old=vals(f"'{TARGET}'!A1:K{cap}")
    if not old or old[0]!=HEADER or len(old)<2:raise ValueError("missing trusted seed")
    sample_days=collections.defaultdict(set)
    for r in old[1:]:
        if len(r)==11 and r[2]>0 and r[6]==MARK:sample_days[r[1]].add(r[2])
    anchors=next((sample_days[d] for d in sorted(sample_days,reverse=True) if len(sample_days[d])>=5),set())
    if len(anchors)<5:raise ValueError("trusted identity seed too small")
    PHASE="wb_orders_and_status"
    c,n=live(anchors,dt.datetime.now(MSK))
    made=pack(dt.datetime.now(MSK),c,n)
    wanted=plan(old,made)
    if mode=="publish":
        PHASE="native_write"
        latest=vals(f"'{TARGET}'!A1:K{cap}")
        if latest!=old:raise ValueError("snapshot changed during collection")
        publish(old,wanted,cap)
    # Counts and source payloads are confined to the private workbook.
    print("SANYCH_FBS_DEBT_"+mode.upper()+"_OK")
if __name__=="__main__":
    try:main(sys.argv[1] if len(sys.argv)==2 else "")
    except urllib.error.HTTPError as ex:
        print(f"SANYCH_FBS_DEBT_HTTP_FAILURE phase={PHASE} status={ex.code}",file=sys.stderr)
        sys.exit(1)
    except Exception as ex:
        print(f"SANYCH_FBS_DEBT_FAILURE phase={PHASE} type={type(ex).__name__}",file=sys.stderr)
        sys.exit(1)
