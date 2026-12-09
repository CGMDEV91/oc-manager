"""Claude and OpenAI routes (ADR-023): OpenCode's native SDK packages talk to the proxy in the provider's own format.

The body is forwarded unchanged except for the model name; the credential is swapped. Responses (and SSE streams)
are relayed byte for byte while usage and tool calls are read on the way. Errors go back in the provider's format,
with the same limit messages and alternatives as the Gemini route. Nothing is retried or switched (rule 1).
"""
import json
import logging
import time

import anyio
import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse

from app.database import session_scope
from app.models import Account
from app.providers.registry import get_adapter
from app.logging_setup import log
from app.services import live_quota, model_registry, quota_manager, tool_rescue, usage_tracker
from app.services.error_classifier import ClassifiedError, network_error
from app.services.proxy import Proxy, Target
from app.services.usage_tracker import UsageRecord, usage_from_openai

logger = logging.getLogger(__name__)

_ANTHROPIC_TYPES = {"rate_limit_exceeded": "rate_limit_error", "authentication_error": "authentication_error",
                    "invalid_request_error": "invalid_request_error", "api_error": "api_error"}


def anthropic_error(status: int, message: str, type_: str, code: str | None = None,
                    headers: dict[str, str] | None = None, **extra) -> JSONResponse:
    err = {"type": _ANTHROPIC_TYPES.get(type_, type_), "message": message}
    if code:
        err["code"] = code
    err.update({k: v for k, v in extra.items() if v is not None})
    return JSONResponse(status_code=status, content={"type": "error", "error": err}, headers=headers)


def to_anthropic(resp: JSONResponse) -> JSONResponse:
    """Rewrites an OpenAI-format error built by the shared helpers into Anthropic's format."""
    err = json.loads(resp.body).get("error", {})
    headers = {k: v for k, v in resp.headers.items() if k.lower() == "retry-after"}
    extra = {k: v for k, v in err.items() if k not in ("message", "type", "code", "param")}
    out = anthropic_error(resp.status_code, err.get("message", ""), err.get("type", "api_error"), err.get("code"),
                          headers=headers or None, **extra)
    out.ocm_retry = getattr(resp, "ocm_retry", False)   # Autoswitch reads it to try the next free account
    return out


# ------------------------------------------------------------------ usage readers
def usage_from_anthropic(u: dict | None) -> dict:
    if not u:
        return {}
    cache_read = int(u.get("cache_read_input_tokens") or 0)
    total_in = int(u.get("input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0) + cache_read
    return {"input_tokens": total_in, "output_tokens": int(u.get("output_tokens") or 0), "cached_tokens": cache_read}


def usage_from_responses(u: dict | None) -> dict:
    if not u:
        return {}
    return {"input_tokens": int(u.get("input_tokens") or 0), "output_tokens": int(u.get("output_tokens") or 0),
            "cached_tokens": int((u.get("input_tokens_details") or {}).get("cached_tokens") or 0),
            "reasoning_tokens": int((u.get("output_tokens_details") or {}).get("reasoning_tokens") or 0)}


class _Reader:
    """Reads usage and tool calls from one response, whole or streamed, of one API format."""

    def __init__(self, api: str):
        self.api, self.usage, self.tools, self.error = api, {}, 0, None  # error: (status, body) seen mid-stream

    def whole(self, data: dict) -> None:
        if self.api == "messages":
            self.usage = usage_from_anthropic(data.get("usage"))
            self.tools = sum(1 for b in data.get("content") or [] if b.get("type") == "tool_use")
        elif self.api == "responses":
            self.usage = usage_from_responses(data.get("usage"))
            self.tools = sum(1 for o in data.get("output") or [] if o.get("type") == "function_call")
        else:
            self.usage = usage_from_openai(data.get("usage"))
            self.tools = sum(len((c.get("message") or {}).get("tool_calls") or []) for c in data.get("choices") or [])

    def event(self, obj: dict) -> None:
        t = obj.get("type")
        if self.api == "messages":
            if t == "message_start":
                self.usage = usage_from_anthropic((obj.get("message") or {}).get("usage"))
            elif t == "message_delta" and obj.get("usage"):
                later = usage_from_anthropic(obj["usage"])  # cumulative counts: keep the highest of each
                self.usage = {k: max(self.usage.get(k, 0), later.get(k, 0)) for k in {*self.usage, *later}}
            elif t == "content_block_start" and (obj.get("content_block") or {}).get("type") == "tool_use":
                self.tools += 1
            elif t == "error":
                err = obj.get("error") or {}
                self.error = (429 if err.get("type") == "rate_limit_error" else 529 if err.get("type") == "overloaded_error"
                              else 500, obj)
        elif self.api == "responses":
            if t in ("response.completed", "response.incomplete"):
                self.usage = usage_from_responses((obj.get("response") or {}).get("usage"))
            elif t == "response.output_item.added" and (obj.get("item") or {}).get("type") == "function_call":
                self.tools += 1
            elif t in ("error", "response.failed"):
                err = obj.get("error") or (obj.get("response") or {}).get("error") or {}
                self.error = (429 if "rate" in str(err.get("code", "")) else 500, {"error": err})
        else:
            if obj.get("usage"):
                self.usage = usage_from_openai(obj["usage"])
            for ch in obj.get("choices") or []:
                self.tools += sum(1 for tc in (ch.get("delta") or {}).get("tool_calls") or [] if tc.get("id"))
            if obj.get("error"):
                code = (obj["error"] or {}).get("code") if isinstance(obj["error"], dict) else None
                self.error = (code if isinstance(code, int) and 400 <= code < 600 else 500, obj)


def _needs_tools(body: dict) -> bool:
    return bool(body.get("tools"))


def _has_images(api: str, body: dict) -> bool:
    if api == "messages":
        items, kinds = body.get("messages"), ("image",)
    elif api == "responses":
        items, kinds = body.get("input") if isinstance(body.get("input"), list) else [], ("input_image",)
    else:
        items, kinds = body.get("messages"), ("image_url",)
    for m in items or []:
        content = m.get("content") if isinstance(m, dict) else None
        if isinstance(content, list) and any(isinstance(p, dict) and p.get("type") in kinds for p in content):
            return True
    return False


def _repaired(target: Target, count: int) -> None:
    """A line in Logs each time tool calls written as text were turned into real ones."""
    log(logger, logging.INFO, "tool_calls_repaired", alias=target.alias_id, count=count)


class PassThrough:
    def __init__(self, proxy: Proxy):
        self.proxy = proxy

    async def handle(self, provider: str, api: str, body: dict, client_headers: dict, app: str | None = None) -> Response:
        """provider: 'anthropic' | 'openai' | 'openrouter'; api: 'messages' | 'responses' | 'chat'."""
        return await self._handle_once(provider, api, body, client_headers, app)

    async def _handle_once(self, provider: str, api: str, body: dict, client_headers: dict, app: str | None = None) -> Response:
        native = to_anthropic if provider == "anthropic" else (lambda r: r)
        needs_tools = _needs_tools(body)
        t0 = time.monotonic()
        prepared = self.proxy.prepare(body, provider, needs_tools, _has_images(api, body), app)
        if not isinstance(prepared, tuple):
            return native(prepared)
        target, base = prepared
        adapter = get_adapter(provider)
        upstream_body = {**body, "model": target.upstream_model}  # the ONLY field changed
        client = self.proxy.client
        if provider == "anthropic":
            request = adapter.build_chat_request(client, target.api_key, upstream_body, client_headers)
        else:
            request = adapter.build_chat_request(client, target.api_key, upstream_body,
                                                 "/responses" if api == "responses" else "/chat/completions")
        try:
            upstream = await client.send(request, stream=True)
        except httpx.HTTPError as exc:
            return native(self.proxy._finish_error(target, base, network_error(exc), t0, needs_tools, body))

        self._store_limits(target, adapter.limits_from_headers(upstream.headers))
        live_quota.observe(target.account_id, target.upstream_model, adapter.remaining_from_headers(upstream.headers))
        if upstream.status_code != 200:
            raw = await upstream.aread()
            await upstream.aclose()
            ce = adapter.classify_error(upstream.status_code, raw, dict(upstream.headers))
            return native(self.proxy._finish_error(target, base, ce, t0, needs_tools, body))

        reader = _Reader(api)
        names = tool_rescue.tool_names(body) if api == "chat" and self.proxy.settings.repair_tool_calls else set()
        if "text/event-stream" in upstream.headers.get("content-type", "") or base.stream:
            base.stream = True
            return StreamingResponse(self._relay(upstream, target, base, t0, adapter, reader, body, names),
                                     media_type="text/event-stream",
                                     headers={"cache-control": "no-cache", "x-accel-buffering": "no"})
        try:
            raw = await upstream.aread()
        finally:
            await upstream.aclose()
        try:
            data = json.loads(raw)
            if names and tool_rescue.rescue_message(data, names):
                raw = json.dumps(data).encode()
                _repaired(target, len(data["choices"][0]["message"]["tool_calls"]))
            reader.whole(data)
        except (ValueError, AttributeError):
            pass
        self.proxy._record_success(self._record(base, reader, t0, body, 200))
        return Response(content=raw, media_type="application/json")

    async def count_tokens(self, body: dict, client_headers: dict) -> Response:
        """Claude Code asks this to size its context. Nothing is generated, so no usage is recorded."""
        with session_scope() as s:
            alias = model_registry.resolve(s, body["model"])
            if alias is None or alias.account.provider.value != "anthropic" or not (alias.enabled and alias.account.enabled) \
                    or alias.account.deleted_at is not None:
                return anthropic_error(404, f"Model '{body['model']}' is not an enabled Claude model here.", "not_found_error")
            upstream_model, key = alias.upstream_model, self.proxy.cipher.decrypt(alias.account.encrypted_key)
        adapter = get_adapter("anthropic")
        try:
            r = await self.proxy.client.post(f"{adapter.base_url}/messages/count_tokens", json={**body, "model": upstream_model},
                                             headers=adapter.headers(key, client_headers))
        except httpx.HTTPError as exc:
            return anthropic_error(502, f"Could not reach the provider ({type(exc).__name__}).", "api_error")
        return Response(content=r.content, status_code=r.status_code, media_type="application/json")

    def _store_limits(self, target: Target, limits: dict) -> None:
        if not limits:
            return
        with session_scope() as s:
            quota_manager.set_provider_limits(s, s.get(Account, target.account_id), target.upstream_model, limits)

    @staticmethod
    def _record(base: UsageRecord, reader: _Reader, t0: float, body: dict, status: int, **kw) -> UsageRecord:
        rec = UsageRecord(**{**base.__dict__, "http_status": status, "tool_calls": reader.tools,
                             "latency_ms": int((time.monotonic() - t0) * 1000), **reader.usage, **kw})
        if not reader.usage:  # the provider sent no usage: a rough local estimate, flagged as such
            rec.estimated = True
            rec.input_tokens = len(json.dumps([body.get("messages"), body.get("input"), body.get("system")])) // 4
        return rec

    async def _relay(self, upstream: httpx.Response, target: Target, base: UsageRecord, t0: float, adapter,
                     reader: _Reader, body: dict, names: set[str] | None = None):
        disconnected = False
        ce: ClassifiedError | None = None
        rescue = tool_rescue.StreamRescue(names) if names else None
        try:
            async for line in upstream.aiter_lines():
                if rescue is not None and line.startswith("data:"):   # chunks may be held back while they look like a tool call
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        for o in rescue.finish():
                            reader.event(o)
                            yield f"data: {json.dumps(o)}\n\n".encode()
                        yield b"data: [DONE]\n\n"
                        continue
                    try:
                        obj = json.loads(payload)
                    except ValueError:
                        yield (line + "\n\n").encode()
                        continue
                    for o in rescue.feed(obj) if isinstance(obj, dict) else [obj]:
                        if isinstance(o, dict):
                            reader.event(o)
                        yield f"data: {json.dumps(o)}\n\n".encode()
                    continue
                if rescue is not None and not line.strip():
                    continue   # separators are written with each chunk above
                if line.startswith("data:"):
                    try:
                        obj = json.loads(line[5:].strip())
                        if isinstance(obj, dict):
                            reader.event(obj)
                    except ValueError:
                        pass
                yield (line + "\n").encode()  # every line, blank separators included, relayed unchanged
        except httpx.HTTPError as exc:
            ce = network_error(exc)
        except (anyio.get_cancelled_exc_class(), GeneratorExit):
            disconnected = True
            raise
        finally:
            with anyio.CancelScope(shield=True):
                await upstream.aclose()
                if rescue is not None and rescue.repaired:
                    _repaired(target, rescue.repaired)
                if ce is None and reader.error is not None:
                    status, err_body = reader.error
                    ce = adapter.classify_error(status, err_body, {})
                rec = self._record(base, reader, t0, body, 200, client_disconnected=disconnected)
                if ce is not None:
                    rec.error_class, rec.quota_info = ce.error_class.value, ce.quota
                    with session_scope() as s:
                        quota_manager.apply_error(s, s.get(Account, target.account_id), target.upstream_model, ce,
                                                  adapter.limits_url, alias_id=target.alias_id)
                    usage_tracker.record(rec)
                else:
                    self.proxy._record_success(rec)
