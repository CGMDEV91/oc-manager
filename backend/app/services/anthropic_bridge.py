"""Claude Code on a Gemini, OpenRouter or OpenAI model (ADR-034): Anthropic Messages <-> Chat Completions.

Off unless switched on in Settings. One request goes to the one account of the chosen model, like every route;
nothing is retried or switched. Thinking blocks are dropped and Anthropic's server tools do not exist elsewhere.
"""
import json
import logging
import os
import re
import time
import uuid

import anyio
import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse

from app.database import session_scope
from app.logging_setup import log
from app.models import Account
from app.providers.registry import get_adapter
from app.services import live_quota, model_registry, quota_manager, tool_rescue, usage_tracker
from app.services.error_classifier import network_error
from app.services.passthrough import anthropic_error, to_anthropic
from app.services.proxy import Proxy, Target
from app.services.usage_tracker import UsageRecord, usage_from_openai

logger = logging.getLogger("och.bridge")

PROVIDERS = ("gemini", "openrouter", "openai")
_STOP = {"stop": "end_turn", "length": "max_tokens", "tool_calls": "tool_use", "content_filter": "refusal"}


class Unsupported(ValueError):
    pass


def _texts(content) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(b.get("text", "") for b in content or [] if isinstance(b, dict) and b.get("type") == "text")


def _image(block: dict) -> dict:
    source = block.get("source") or {}
    if source.get("type") == "base64":
        return {"type": "image_url", "image_url": {"url": f"data:{source.get('media_type')};base64,{source.get('data')}"}}
    if source.get("type") == "url":
        return {"type": "image_url", "image_url": {"url": source.get("url")}}
    raise Unsupported("This kind of image cannot be sent to this provider.")


def _user(blocks: list) -> list[dict]:
    """Tool results become `tool` messages and must come right after the call, before anything else the user says."""
    results, parts = [], []
    for b in blocks:
        kind = b.get("type")
        if kind == "tool_result":
            content = b.get("content")
            text = _texts(content)
            if b.get("is_error"):
                text = f"Error: {text}"
            results.append({"role": "tool", "tool_call_id": b.get("tool_use_id"), "content": text})
            if isinstance(content, list):   # a tool message holds text only, so its images follow as the user's
                parts += [_image(x) for x in content if isinstance(x, dict) and x.get("type") == "image"]
        elif kind == "text":
            parts.append({"type": "text", "text": b.get("text", "")})
        elif kind == "image":
            parts.append(_image(b))
        else:
            raise Unsupported(f"Content of type '{kind}' cannot be sent to this provider.")
    if parts and all(p["type"] == "text" for p in parts):
        return results + [{"role": "user", "content": "\n".join(p["text"] for p in parts)}]
    return results + ([{"role": "user", "content": parts}] if parts else [])


def _assistant(blocks: list) -> dict:
    calls = [{"id": b.get("id"), "type": "function",
              "function": {"name": b.get("name"), "arguments": json.dumps(b.get("input") or {}, ensure_ascii=False)}}
             for b in blocks if b.get("type") == "tool_use"]
    message = {"role": "assistant", "content": _texts(blocks) or None}
    if calls:
        message["tool_calls"] = calls
    elif message["content"] is None:
        message["content"] = ""
    return message


def _schema(value):
    """Keywords some providers refuse; they do not change what the arguments mean."""
    if isinstance(value, dict):
        return {k: _schema(v) for k, v in value.items() if k != "$schema" and not (k == "format" and v == "uri")}
    return [_schema(v) for v in value] if isinstance(value, list) else value


def to_openai(body: dict, provider: str, output_limit: int | None = None) -> dict:
    system = body.get("system")
    if isinstance(system, list):   # Claude Code puts a billing label of its own first; it means nothing elsewhere
        system = [b for b in system if not str(b.get("text", "")).startswith("x-anthropic-billing-header")]
    messages = [{"role": "system", "content": _texts(system)}] if _texts(system) else []
    for m in body.get("messages") or []:
        role, content = m.get("role"), m.get("content")
        if role == "system":
            messages.append({"role": "system", "content": _texts(content)})
        elif isinstance(content, str):
            messages.append({"role": role, "content": content})
        elif role == "assistant":
            messages.append(_assistant(content or []))
        else:
            messages += _user(content or [])
    out: dict = {"model": body.get("model"), "messages": messages}

    limit = body.get("max_tokens")
    if limit:
        out["max_completion_tokens" if provider == "openai" else "max_tokens"] = min(limit, output_limit or limit)
    if provider != "openai":   # OpenAI's reasoning models refuse sampling settings
        out.update({k: body[k] for k in ("temperature", "top_p") if k in body})
    if body.get("stop_sequences"):
        out["stop"] = body["stop_sequences"][:4]
    tools = [{"type": "function", "function": {"name": t["name"], "description": t.get("description", ""),
                                               "parameters": _schema(t["input_schema"])}}
             for t in body.get("tools") or [] if t.get("name") and isinstance(t.get("input_schema"), dict)]
    if tools:
        out["tools"] = tools
        choice = body.get("tool_choice") or {}
        if choice.get("type") in ("auto", "none"):
            out["tool_choice"] = choice["type"]
        elif choice.get("type") == "any":
            out["tool_choice"] = "required"
        elif choice.get("type") == "tool":
            out["tool_choice"] = {"type": "function", "function": {"name": choice.get("name")}}
    wanted = (body.get("output_config") or {}).get("format") or {}
    if wanted.get("type") == "json_schema":
        out["response_format"] = {"type": "json_schema", "json_schema": {"name": "output", "schema": _schema(wanted.get("schema"))}}
    if body.get("stream"):
        out["stream"] = True
        out["stream_options"] = {"include_usage": True}
    return out


def anthropic_usage(usage: dict | None) -> dict:
    u = usage_from_openai(usage)
    cached = u.get("cached_tokens", 0)
    return {"input_tokens": max(u.get("input_tokens", 0) - cached, 0), "output_tokens": u.get("output_tokens", 0),
            "cache_read_input_tokens": cached, "cache_creation_input_tokens": 0}


def _arguments(text: str) -> dict:
    try:
        value = json.loads(text or "{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _tool_block(call: dict) -> dict:
    fn = call.get("function") or {}
    return {"type": "tool_use", "id": call.get("id") or f"toolu_{uuid.uuid4().hex[:24]}", "name": fn.get("name", ""),
            "input": _arguments(fn.get("arguments"))}


def _message(model: str, content: list, stop: str | None, usage: dict) -> dict:
    return {"id": f"msg_{uuid.uuid4().hex[:24]}", "type": "message", "role": "assistant", "model": model,
            "content": content, "stop_reason": stop, "stop_sequence": None, "usage": usage}


def from_openai(data: dict, model: str) -> dict:
    choice = (data.get("choices") or [{}])[0]
    message = choice.get("message") or {}
    content = [{"type": "text", "text": message["content"]}] if message.get("content") else []
    calls = [_tool_block(c) for c in message.get("tool_calls") or []]
    stop = "tool_use" if calls else _STOP.get(choice.get("finish_reason"), "end_turn")
    return _message(model, content + calls, stop, anthropic_usage(data.get("usage")))


def _event(name: str, data: dict) -> bytes:
    return f"event: {name}\ndata: {json.dumps({'type': name, **data}, ensure_ascii=False)}\n\n".encode()


class Stream:
    """Turns Chat Completions chunks into Messages events. Text is passed on as it arrives; tool calls are gathered
    and sent whole at the end, because providers interleave their pieces and Messages blocks cannot overlap."""

    def __init__(self, model: str):
        self.model, self.usage, self.finish, self.text_open, self.blocks = model, None, None, False, 0
        self.calls: list[dict] = []
        self.out_chars = 0

    def start(self) -> bytes:
        return _event("message_start", {"message": _message(self.model, [], None, anthropic_usage(None))})

    def chunk(self, obj: dict) -> bytes:
        out = b""
        self.usage = obj.get("usage") or self.usage
        for choice in obj.get("choices") or []:
            delta = choice.get("delta") or {}
            self.finish = choice.get("finish_reason") or self.finish
            text = delta.get("content")
            if isinstance(text, str) and text:
                if not self.text_open:
                    out += _event("content_block_start", {"index": self.blocks, "content_block": {"type": "text", "text": ""}})
                    self.text_open = True
                self.out_chars += len(text)
                out += _event("content_block_delta", {"index": self.blocks, "delta": {"type": "text_delta", "text": text}})
            for piece in delta.get("tool_calls") or []:
                self._gather(piece)
        return out

    def _gather(self, piece: dict) -> None:
        fn = piece.get("function") or {}
        index, ident = piece.get("index"), piece.get("id")
        call = next((c for c in reversed(self.calls) if (index is not None and c["index"] == index
                     and (not ident or c["id"] in (None, ident))) or (ident and c["id"] == ident)), None)
        if call is None and index is None and not ident and self.calls:
            call = self.calls[-1]
        if call is None:
            call = {"index": index, "id": ident, "function": {"name": "", "arguments": ""}}
            self.calls.append(call)
        call["id"] = call["id"] or ident
        call["function"]["name"] = call["function"]["name"] or fn.get("name") or ""
        call["function"]["arguments"] += fn.get("arguments") or ""

    def end(self) -> bytes:
        out = b""
        if self.text_open:
            out += _event("content_block_stop", {"index": self.blocks})
            self.blocks += 1
        for call in self.calls:
            block = _tool_block(call)
            out += _event("content_block_start", {"index": self.blocks, "content_block": {**block, "input": {}}})
            out += _event("content_block_delta", {"index": self.blocks, "delta": {
                "type": "input_json_delta", "partial_json": json.dumps(block["input"], ensure_ascii=False)}})
            out += _event("content_block_stop", {"index": self.blocks})
            self.blocks += 1
        stop = "tool_use" if self.calls else _STOP.get(self.finish, "end_turn")
        out += _event("message_delta", {"delta": {"stop_reason": stop, "stop_sequence": None}, "usage": anthropic_usage(self.usage)})
        return out + _event("message_stop", {})


def provider_of(model: str) -> str | None:
    with session_scope() as s:
        alias = model_registry.resolve(s, model)
        return alias.account.provider.value if alias else None


def estimate_tokens(body: dict) -> int:
    return len(json.dumps([body.get("system"), body.get("messages"), body.get("tools")], ensure_ascii=False)) // 4


def own_url(base: str, localhost: str = "") -> str:
    """The address of an own provider as this server reaches it: inside Docker, "localhost" is the container itself."""
    host = localhost or ("host.docker.internal" if os.path.exists("/.dockerenv") else "")
    if not host:
        return base.rstrip("/")
    return re.sub(r"^(https?://)(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)", lambda m: m.group(1) + host, base.rstrip("/"))


class Bridge:
    def __init__(self, proxy: Proxy):
        self.proxy = proxy

    async def handle(self, provider: str, body: dict, app: str | None = None) -> Response:
        t0 = time.monotonic()
        with session_scope() as s:
            alias = model_registry.resolve(s, body["model"])
            output_limit, upstream_model = alias.output_limit, alias.upstream_model
        if provider == "openai" and "codex" in upstream_model:
            return anthropic_error(400, "Codex models only speak OpenAI's Responses API and cannot be used from Claude Code.",
                                   "invalid_request_error")
        try:
            request_body = to_openai(body, provider, output_limit)
        except (Unsupported, AttributeError, KeyError, TypeError) as exc:
            text = str(exc) if isinstance(exc, Unsupported) else "The request is not a valid Messages request."
            return anthropic_error(400, text, "invalid_request_error")

        needs_tools = bool(request_body.get("tools"))
        has_images = any(isinstance(m.get("content"), list) and any(p["type"] == "image_url" for p in m["content"])
                         for m in request_body["messages"])
        prepared = self.proxy.prepare(body, provider, needs_tools, has_images, app)
        if not isinstance(prepared, tuple):
            return to_anthropic(prepared)
        target, base = prepared
        adapter = get_adapter(provider)
        request_body["model"] = target.upstream_model
        adapter.prepare_body(target.account_id, request_body)   # Gemini's thought signatures, by tool call id
        client = self.proxy.client
        if provider == "openai":
            request = adapter.build_chat_request(client, target.api_key, request_body, "/chat/completions")
        else:
            request = adapter.build_chat_request(client, target.api_key, request_body)
        try:
            upstream = await client.send(request, stream=True)
        except httpx.HTTPError as exc:
            return to_anthropic(self.proxy._finish_error(target, base, network_error(exc), t0, needs_tools, request_body))
        limits = adapter.limits_from_headers(upstream.headers)
        live_quota.observe(target.account_id, target.upstream_model, adapter.remaining_from_headers(upstream.headers))
        if limits:
            with session_scope() as s:
                quota_manager.set_provider_limits(s, s.get(Account, target.account_id), target.upstream_model, limits)
        if upstream.status_code != 200:
            raw = await upstream.aread()
            await upstream.aclose()
            ce = adapter.classify_error(upstream.status_code, raw, dict(upstream.headers))
            return to_anthropic(self.proxy._finish_error(target, base, ce, t0, needs_tools, request_body))

        names = tool_rescue.tool_names(request_body) if self.proxy.settings.repair_tool_calls else set()
        if base.stream:
            return StreamingResponse(self._relay(upstream, target, base, t0, adapter, request_body, names),
                                     media_type="text/event-stream",
                                     headers={"cache-control": "no-cache", "x-accel-buffering": "no"})
        try:
            data = json.loads(await upstream.aread())
            for choice in data.get("choices") or []:
                adapter.observe_message(target.account_id, choice.get("message") or {})
            if names and tool_rescue.rescue_message(data, names):
                log(logger, logging.INFO, "tool_calls_repaired", alias=target.alias_id, count=len(data["choices"][0]["message"]["tool_calls"]))
            answer = from_openai(data, target.alias_id)
        except (ValueError, AttributeError, TypeError, httpx.HTTPError):
            return anthropic_error(502, f"{target.display_name}: the provider's answer could not be read.", "api_error")
        finally:
            await upstream.aclose()
        usage = usage_from_openai(data.get("usage"))
        self.proxy._record_success(self._record(base, t0, usage, request_body, 0,
                                                sum(b["type"] == "tool_use" for b in answer["content"])))
        return JSONResponse(answer)

    async def handle_own(self, body: dict, provider: dict, model: str) -> Response:
        """Claude Code on a model of the person's own OpenCode providers: the request goes, as Chat Completions, to the
        address in their OpenCode config with their key. Not one of this app's accounts: no quota, usage or switching."""
        try:
            request_body = to_openai(body, "own")
        except (Unsupported, AttributeError, KeyError, TypeError) as exc:
            text = str(exc) if isinstance(exc, Unsupported) else "The request is not a valid Messages request."
            return anthropic_error(400, text, "invalid_request_error")
        request_body["model"] = model
        name = f"{provider['name']} - {model}"
        url = own_url(provider["baseURL"], self.proxy.settings.own_provider_localhost) + "/chat/completions"
        headers = {"content-type": "application/json", **({"authorization": f"Bearer {provider['key']}"} if provider["key"] else {})}
        client = self.proxy.client
        request = client.build_request("POST", url, json=request_body, headers=headers,
                                       timeout=httpx.Timeout(600.0, connect=10.0))
        try:
            upstream = await client.send(request, stream=True)
        except httpx.HTTPError as exc:
            return anthropic_error(502, f"{name}: could not reach {provider['name']} ({type(exc).__name__}).", "api_error")
        if upstream.status_code != 200:
            raw = await upstream.aread()
            await upstream.aclose()
            try:
                detail = json.loads(raw).get("error") or {}
                detail = detail.get("message") if isinstance(detail, dict) else str(detail)
            except (ValueError, AttributeError):
                detail = raw[:300].decode(errors="replace")
            status = upstream.status_code if 400 <= upstream.status_code < 600 and upstream.status_code != 413 else 400
            return anthropic_error(status, f"{name}: provider error ({upstream.status_code}). {str(detail)[:400]}".strip(),
                                   "rate_limit_error" if upstream.status_code == 429 else "api_error")
        if body.get("stream"):
            return StreamingResponse(self._relay_own(upstream, f"oc:{provider['slug']}/{model}"), media_type="text/event-stream",
                                     headers={"cache-control": "no-cache", "x-accel-buffering": "no"})
        try:
            return JSONResponse(from_openai(json.loads(await upstream.aread()), f"oc:{provider['slug']}/{model}"))
        except (ValueError, AttributeError, TypeError, httpx.HTTPError):
            return anthropic_error(502, f"{name}: the provider's answer could not be read.", "api_error")
        finally:
            await upstream.aclose()

    @staticmethod
    async def _relay_own(upstream, model: str):
        stream = Stream(model)
        try:
            yield stream.start()
            async for line in upstream.aiter_lines():
                if not line.startswith("data:") or line[5:].strip() == "[DONE]":
                    continue
                try:
                    obj = json.loads(line[5:].strip())
                except ValueError:
                    continue
                if isinstance(obj, dict) and obj.get("error"):
                    message = obj["error"].get("message") if isinstance(obj["error"], dict) else str(obj["error"])
                    yield _event("error", {"error": {"type": "api_error", "message": str(message)[:400]}})
                    return
                if isinstance(obj, dict):
                    out = stream.chunk(obj)
                    if out:
                        yield out
            yield stream.end()
        except httpx.HTTPError as exc:
            yield _event("error", {"error": {"type": "api_error", "message": f"The connection to the provider broke ({type(exc).__name__})."}})
        finally:
            with anyio.CancelScope(shield=True):
                await upstream.aclose()

    @staticmethod
    def _record(base: UsageRecord, t0: float, usage: dict, body: dict, out_chars: int, tools: int, **kw) -> UsageRecord:
        rec = UsageRecord(**{**base.__dict__, "http_status": 200, "tool_calls": tools,
                             "latency_ms": int((time.monotonic() - t0) * 1000), **usage, **kw})
        if not usage:
            rec.estimated = True
            rec.input_tokens, rec.output_tokens = len(json.dumps(body["messages"])) // 4, out_chars // 4
        return rec

    async def _relay(self, upstream, target: Target, base: UsageRecord, t0: float, adapter, body: dict, names: set[str] | None = None):
        stream = Stream(target.alias_id)
        rescue = tool_rescue.StreamRescue(names) if names else None
        ce = None
        disconnected = False
        try:
            yield stream.start()
            async for line in upstream.aiter_lines():
                if not line.startswith("data:") or line[5:].strip() == "[DONE]":
                    continue
                try:
                    obj = json.loads(line[5:].strip())
                except ValueError:
                    continue
                error = obj[0] if isinstance(obj, list) and obj else obj
                if not isinstance(error, dict):
                    continue
                if error.get("error"):
                    code = (error["error"] or {}).get("code") if isinstance(error["error"], dict) else None
                    ce = adapter.classify_error(int(code) if str(code).isdigit() else 500, obj)
                    break
                for piece in rescue.feed(error) if rescue is not None else [error]:
                    for choice in piece.get("choices") or []:
                        adapter.observe_message(target.account_id, choice.get("delta") or {})
                    out = stream.chunk(piece)
                    if out:
                        yield out
            if ce is None:
                for piece in rescue.finish() if rescue is not None else []:
                    out = stream.chunk(piece)
                    if out:
                        yield out
                yield stream.end()
        except httpx.HTTPError as exc:
            ce = network_error(exc)
        except (anyio.get_cancelled_exc_class(), GeneratorExit):
            disconnected = True
            raise
        finally:
            with anyio.CancelScope(shield=True):
                await upstream.aclose()
                if rescue is not None and rescue.repaired:
                    log(logger, logging.INFO, "tool_calls_repaired", alias=target.alias_id, count=rescue.repaired)
                rec = self._record(base, t0, usage_from_openai(stream.usage), body, stream.out_chars, len(stream.calls),
                                   client_disconnected=disconnected)
                if ce is None:
                    self.proxy._record_success(rec)
                else:
                    rec.error_class, rec.quota_info = ce.error_class.value, ce.quota
                    with session_scope() as s:
                        quota_manager.apply_error(s, s.get(Account, target.account_id), target.upstream_model, ce,
                                                  adapter.limits_url, alias_id=target.alias_id)
                    usage_tracker.record(rec)
                    log(logger, logging.WARNING, "upstream_error_midstream", alias=target.alias_id, error_class=rec.error_class)
        if ce is not None:
            yield _event("error", {"error": {"type": "rate_limit_error" if ce.is_limit else "api_error",
                                             "message": self.proxy._midstream_message(target, ce)}})
