from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import os
import sys
import time
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any

_advert_list_cycle: ContextVar[dict[str, Any] | None] = ContextVar('wb_advert_list_cycle', default=None)
# Only these exact observed read tools may keep the same-cycle catalog candidate.
_ADVERT_READ_ONLY = frozenset({'wb_advert_list','wb_advert_stats','wb_advert_budget','wb_advert_bids_recommendations','wb_advert_clusters','wb_advert_clusters_stats','wb_advert_cluster_bids_get'})
_ADVERT_LIST_TTL_SECONDS = 90.0
_advert_clock = time.monotonic


class WBMCPError(RuntimeError):
    pass


class WBMCPClient:
    """Persistent MCP client that launches wb-mcp-server as a subprocess.

    MCP imports are intentionally lazy so `wb-control demo` works before any
    external dependency is installed.
    """

    def __init__(self, token: str, data_dir: str, shop_id: str | None = None, *, start_timeout: float = 45.0, call_timeout: float = 90.0):
        self.token = token
        self.data_dir = data_dir
        self.shop_id = shop_id
        self.start_timeout = max(1.0, float(start_timeout))
        self.call_timeout = max(1.0, float(call_timeout))
        self.session: Any = None
        self.tools: set[str] = set()
        self._lifecycle_lock = asyncio.Lock()
        self._owner_task: asyncio.Task[None] | None = None
        self._owner_stop: asyncio.Event | None = None
        self._ready: asyncio.Future[BaseException | None] | None = None
        self._advert_mutation_generation = 0

    async def start(self) -> None:
        if not self.token:
            raise WBMCPError("WB_API_TOKEN is empty")

        async with self._lifecycle_lock:
            task = self._owner_task
            ready = self._ready
            if self.session is not None and task is not None and not task.done():
                return
            if task is None or task.done():
                loop = asyncio.get_running_loop()
                ready = loop.create_future()
                stop = asyncio.Event()
                task = asyncio.create_task(
                    self._run_transport(ready, stop),
                    name="wb-mcp-transport-owner",
                )
                self._ready = ready
                self._owner_stop = stop
                self._owner_task = task

        assert ready is not None
        try:
            startup_error = await asyncio.wait_for(
                asyncio.shield(ready), timeout=self.start_timeout
            )
        except asyncio.TimeoutError as exc:
            await self.close()
            raise WBMCPError(
                f"wb-mcp startup timed out after {self.start_timeout:g}s"
            ) from exc
        if startup_error is not None:
            raise WBMCPError(
                f"wb-mcp startup failed: {type(startup_error).__name__}: {startup_error}"
            ) from startup_error

    async def _run_transport(
        self,
        ready: asyncio.Future[BaseException | None],
        stop: asyncio.Event,
    ) -> None:
        """Own the stdio/AnyIO context for its full lifetime in one task."""
        try:
            try:
                from mcp import ClientSession, StdioServerParameters
                from mcp.client.stdio import stdio_client
            except ImportError as exc:
                raise WBMCPError(
                    "MCP package is not installed. Run START_WB_AI_MANAGER.command first."
                ) from exc

            env = {
                "WB_API_TOKEN": self.token,
                "DATA_DIR": self.data_dir,
                "PATH": os.environ.get("PATH", ""),
                "HOME": os.environ.get("HOME", ""),
                "WB_MAX_RESPONSE_CHARS": "12000000",
            }
            params = StdioServerParameters(
                command=sys.executable,
                args=["-m", "wb_control_center.wb_mcp_runner"],
                env=env,
            )
            async with stdio_client(params) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    listed = await session.list_tools()
                    self.session = session
                    self.tools = {tool.name for tool in listed.tools}
                    if not ready.done():
                        ready.set_result(None)
                    await stop.wait()
        except BaseException as exc:
            if not ready.done():
                ready.set_result(exc)
            if isinstance(exc, asyncio.CancelledError):
                raise
        finally:
            self.session = None
            self.tools = set()
            if not ready.done():
                ready.set_result(WBMCPError("wb-mcp transport closed before startup completed"))

    async def close(self) -> None:
        async with self._lifecycle_lock:
            task = self._owner_task
            stop = self._owner_stop
            ready = self._ready
            if stop is not None:
                stop.set()
            # A startup timeout must unwind the AnyIO context from its owner task.
            if task is not None and not task.done() and ready is not None and not ready.done():
                task.cancel()
            if task is not None and task is not asyncio.current_task():
                done, _ = await asyncio.wait({task}, timeout=10.0)
                if task not in done:
                    task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            if self._owner_task is task:
                self._owner_task = None
                self._owner_stop = None
                self._ready = None
                self.session = None
                self.tools = set()


    def begin_advert_list_cycle(self):
        """An explicit transient scope for the adjacent monitor/optimizer pair only."""
        return _advert_list_cycle.set({"owner":id(self),"active":True,"entry":None,"source_calls":0,"cache_hits":0,"last":None})

    def end_advert_list_cycle(self, token) -> None:
        scope = _advert_list_cycle.get()
        if scope is not None and scope.get("owner") == id(self):
            # Also invalidate inherited task contexts; do not retain business rows.
            scope["active"] = False
            scope["entry"] = None
            scope["last"] = None
        _advert_list_cycle.reset(token)

    def advert_list_observation(self) -> dict[str, Any] | None:
        scope = _advert_list_cycle.get()
        if scope is None or not scope.get("active") or scope.get("owner") != id(self):
            return None
        return copy.deepcopy(scope.get("last"))

    def _advert_list_key(self, tool: str, arguments: dict[str, Any] | None) -> tuple | None:
        if tool != "wb_advert_list" or not isinstance(self.token,str) or not self.token:
            return None
        args = dict(arguments or {})
        if set(args)-{"statuses","shop_id"} or args.get("statuses") != [9] or type(args["statuses"][0]) is not int:
            return None
        supplied=args.get("shop_id")
        if supplied is not None and (not self.shop_id or str(supplied)!=str(self.shop_id)):
            return None
        # Ephemeral auth/context fingerprint is never logged, persisted or returned.
        return (id(self),str(self.shop_id or ""),hashlib.sha256(self.token.encode()).digest(),
                id(self.session),self._advert_mutation_generation,("wb_advert_list",(9,)))

    @staticmethod
    def _complete_advert_list(value: Any) -> bool:
        if isinstance(value,list):
            rows=value
        elif isinstance(value,dict):
            if any(value.get(k) for k in ("_error","error","errors","isError","_mcp_notes","partial","next","nextToken","nextPageToken","next_cursor","next_page_token","cursor","hasMore","has_more")) or any(k in value and value[k] is not True for k in ("complete","catalog_complete")):
                return False
            lists=[value[k] for k in ("campaigns","adverts","data","items") if isinstance(value.get(k),list)]
            if len(lists)!=1:return False
            rows=lists[0]
            for k in ("count","total"):
                if k in value and (type(value[k]) is not int or value[k]!=len(rows)):return False
        else:return False
        # An empty or malformed response never suppresses a subsequent real read.
        if not rows:return False
        seen=set()
        for row in rows:
            if not isinstance(row,dict):return False
            n=next((row[k] for k in ("advertId","advert_id","id") if k in row),None)
            if isinstance(n,str) and n.isascii() and n.isdigit():n=int(n)
            if type(n) is not int or n<=0 or n in seen:return False
            if "status" in row and row["status"] not in (9,"9"):return False
            seen.add(n)
        return True

    async def call(self, tool: str, arguments: dict[str, Any] | None = None) -> Any:
        # Anything outside the narrowly known read tools conservatively invalidates
        # an ad-catalog observation, including failed or concurrent mutation attempts.
        scope=_advert_list_cycle.get()
        active=scope is not None and scope.get("active") and scope.get("owner")==id(self)
        if tool not in _ADVERT_READ_ONLY:
            self._advert_mutation_generation += 1
            if active:scope["entry"]=None
        key=self._advert_list_key(tool,arguments) if active else None
        if key is not None:
            current=scope.get("entry")
            now=_advert_clock()
            if current is not None and current["key"]==key and now<=current["expires"]:
                try:cached=copy.deepcopy(current["value"])
                except Exception:cached=None
                if cached is not None:
                    scope["cache_hits"]+=1
                    scope["last"]={"observed_at":current["observed_at"],"reused":True,"source_calls":scope["source_calls"],"cache_hits":scope["cache_hits"]}
                    return cached
            scope["entry"]=None
            scope["last"]=None
            scope["source_calls"]+=1
        started=_advert_clock()
        value=await self._call_uncached(tool,arguments)
        if key is not None and scope.get("active") and _advert_list_cycle.get() is scope:
            observed=datetime.now(timezone.utc).isoformat()
            scope["last"]={"observed_at":observed,"reused":False,"source_calls":scope["source_calls"],"cache_hits":scope["cache_hits"]}
            # Auth/session/generation must remain exactly the same during this read.
            if key==self._advert_list_key(tool,arguments) and _advert_clock()<=started+_ADVERT_LIST_TTL_SECONDS and self._complete_advert_list(value):
                try:saved=copy.deepcopy(value)
                except Exception:saved=None
                if saved is not None:scope["entry"]={"key":key,"expires":started+_ADVERT_LIST_TTL_SECONDS,"observed_at":observed,"value":saved}
        return value

    async def _call_uncached(self, tool: str, arguments: dict[str, Any] | None = None) -> Any:
        # These two narrow Content API operations are implemented in the local
        # manager because the installed MCP connector does not expose the
        # recover-from-trash endpoints. They use the same seller token and never
        # route credentials through another service.
        if tool in {"wb_cards_trash", "wb_cards_recover"}:
            return await self._call_cards_content_api(tool, dict(arguments or {}))
        if not self.session:
            await self.start()
        session = self.session
        if session is None:
            raise WBMCPError("WB MCP session is not connected")
        if self.tools and tool not in self.tools:
            raise WBMCPError(f"MCP tool not available: {tool}")
        args = dict(arguments or {})
        if self.shop_id and tool not in {"wb_list_shops", "wb_degradations"}:
            supplied = args.get("shop_id")
            if supplied is not None and str(supplied) != str(self.shop_id):
                raise WBMCPError(f"tenant/shop mismatch: configured {self.shop_id}, requested {supplied}")
            args["shop_id"] = self.shop_id
        try:
            result = await asyncio.wait_for(
                session.call_tool(tool, arguments=args), timeout=self.call_timeout
            )
        except asyncio.TimeoutError as exc:
            await self.close()
            raise WBMCPError(
                f"MCP tool {tool} timed out after {self.call_timeout:g}s; connector session was reset"
            ) from exc
        if getattr(result, "isError", False) or getattr(result, "is_error", False):
            raise WBMCPError(f"Tool {tool} returned error: {result}")
        structured = getattr(result, "structured_content", None)
        if structured is not None:
            return structured
        texts: list[str] = []
        for block in getattr(result, "content", []) or []:
            text = getattr(block, "text", None)
            if text is not None:
                texts.append(text)
        if not texts:
            return {"raw": str(result)}
        try:
            parsed = json.loads(texts[0])
            if len(texts) > 1 and isinstance(parsed, dict):
                parsed = dict(parsed)
                parsed["_mcp_notes"] = texts[1:]
            return parsed
        except Exception:
            return {"text": texts[0], "notes": texts[1:]} if len(texts) > 1 else {"text": texts[0]}

    async def _call_cards_content_api(self, tool: str, arguments: dict[str, Any]) -> Any:
        if not self.token:
            raise WBMCPError("WB_API_TOKEN is empty")
        import httpx

        headers = {"Authorization": self.token, "Content-Type": "application/json"}
        if tool == "wb_cards_recover":
            nm_ids = arguments.get("nm_ids")
            if not isinstance(nm_ids, list) or len(nm_ids) != 1:
                raise WBMCPError("card recovery accepts exactly one WB article per approval")
            try:
                article = int(nm_ids[0])
            except (TypeError, ValueError) as exc:
                raise WBMCPError("nm_ids must contain a positive WB article number") from exc
            if article <= 0:
                raise WBMCPError("nm_ids must contain a positive WB article number")
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    "https://content-api.wildberries.ru/content/v2/cards/recover",
                    headers=headers,
                    json={"nmIDs": [article]},
                )
                response.raise_for_status()
                return response.json()

        # WB uses cursor pagination for the trash endpoint. Bound reads so a
        # broken cursor cannot produce an unbounded loop or an oversized response.
        limit = max(1, min(int(arguments.get("limit") or 100), 100))
        cursor: dict[str, Any] = {"limit": limit}
        cards: list[dict[str, Any]] = []
        seen: set[tuple[str, str]] = set()
        async with httpx.AsyncClient(timeout=30.0) as client:
            for _ in range(50):
                response = await client.post(
                    "https://content-api.wildberries.ru/content/v2/get/cards/trash",
                    headers=headers,
                    json={"settings": {"sort": {"ascending": True}, "cursor": cursor}},
                )
                response.raise_for_status()
                payload = response.json()
                body = payload.get("data") if isinstance(payload, dict) and isinstance(payload.get("data"), dict) else payload
                rows = body.get("cards") if isinstance(body, dict) else None
                if not isinstance(rows, list):
                    raise WBMCPError("Wildberries trash response has no cards list")
                cards.extend(row for row in rows if isinstance(row, dict))
                next_cursor = body.get("cursor") if isinstance(body.get("cursor"), dict) else {}
                if not next_cursor and isinstance(payload, dict) and isinstance(payload.get("cursor"), dict):
                    next_cursor = payload["cursor"]
                trashed_at = str(next_cursor.get("trashedAt") or "")
                nm_id = str(next_cursor.get("nmID") or next_cursor.get("nmId") or "")
                marker = (trashed_at, nm_id)
                total = next_cursor.get("total")
                if len(rows) < limit or (isinstance(total, int) and total <= len(cards)):
                    return {"cards": cards, "count": len(cards), "complete": True, "source": "wildberries_content_api"}
                if not trashed_at or not nm_id or marker in seen:
                    return {"cards": cards, "count": len(cards), "complete": False, "source": "wildberries_content_api", "note": "pagination cursor missing or repeated"}
                seen.add(marker)
                cursor = {"limit": limit, "trashedAt": trashed_at, "nmID": int(nm_id)}
        return {"cards": cards, "count": len(cards), "complete": False, "source": "wildberries_content_api", "note": "pagination safety limit reached"}
