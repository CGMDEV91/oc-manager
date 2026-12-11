"""OpenAI-compatible proxy: alias -> exactly one account. It only moves a request to another FREE account when the
person turned that on (failover below); a paid account is neither entered nor left (rule 1, as amended 2026-12-09)."""
import json
import re
import logging
import math
import time
from dataclasses import dataclass
from datetime import timedelta

import anyio
import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse
from sqlalchemy import select

from app.config import Settings
from app.database import session_scope
from app.logging_setup import log
from app.models import Account, ModelAlias, QuotaState, UsageEvent
from app.models.provider import AccountStatus, ErrorClass, QuotaDimension
from app.providers.registry import get_adapter
from app.security.crypto import CredentialCipher
from app.services import model_registry, quota_manager, sections, usage_tracker
from app.services.error_classifier import LONG_LIMITS, ClassifiedError, network_error
from app.services.errors import openai_error, openai_error_body
from app.services.limit_messages import limit_message, request_too_big
from app.services.usage_tracker import UsageRecord, usage_from_openai
from app.utils import as_utc, utcnow

logger = logging.getLogger("och.proxy")

# What makes another FREE account worth trying. A request that is too big for the model, or that the model cannot do,
# would fail the same way anywhere.
SWITCH_ON = {ErrorClass.rate_limit_minute, ErrorClass.daily_limit, ErrorClass.monthly_limit, ErrorClass.quota_exhausted,
             ErrorClass.auth_error, ErrorClass.model_unavailable, ErrorClass.network_error, ErrorClass.upstream_error}


def retryable(resp, yes: bool = True):
    """Tells the failover loop that this error response can be answered by another free account."""
    resp.ocm_retry = yes
    return resp


def _header_text(value: str) -> str:
    return value.encode("ascii", "replace").decode()


@dataclass
class Target:
    alias_id: str
    display_name: str
    upstream_model: str
    account_id: int
    account_name: str
    provider: str
    api_key: str
    cap_tools: bool
    cap_vision: bool


def _has_images(messages: list) -> bool:
    for m in messages or []:
        content = m.get("content")
        if isinstance(content, list) and any(p.get("type") in ("image_url", "input_image") for p in content if isinstance(p, dict)):
            return True
    return False


def _qualified(settings: Settings, alias: ModelAlias) -> str:
    return sections.qualified(settings, alias)


def _alternatives(settings: Settings, session, alias: ModelAlias, needs_tools: bool) -> list[ModelAlias]:
    """Other dashboard models with quota left, to recommend in the error. The user switches (rule 1)."""
    return model_registry.find_alternatives(session, alias, needs_tools, limit=5, other_families=True)


def _estimate_tokens(body: dict | None) -> int | None:
    """Rough size of a request (about 4 characters per token); only used to notice a compacted conversation."""
    if not body:
        return None
    return len(json.dumps([body.get("messages"), body.get("input"), body.get("system"), body.get("tools")],
                          ensure_ascii=False)) // 4


def _conversation_tokens(session, alias: ModelAlias, body: dict | None) -> int | None:
    """Input tokens of the latest successful request on this model (last 15 min): the size of the ongoing
    conversation, since each turn resends it whole. If this request is much smaller (compacted or a new
    session), its own estimate is used instead. None when unknown."""
    since = utcnow() - timedelta(minutes=15)
    last = session.scalar(select(UsageEvent.input_tokens).where(
        UsageEvent.alias_id == alias.alias_id, UsageEvent.http_status == 200, UsageEvent.ts >= since)
        .order_by(UsageEvent.id.desc()).limit(1))
    estimate = _estimate_tokens(body)
    if last and estimate is not None and estimate < last / 2:
        return estimate
    return last or None


def _limit_response(settings: Settings, session, alias: ModelAlias, error_class: ErrorClass, dimension: str | None,
                    recovery_at, estimated: bool, alts: list[ModelAlias], extra: dict, body: dict | None = None) -> JSONResponse:
    labels = [f"{a.display_name} ({_qualified(settings, a)})" for a in alts]
    limit = request_tokens = None
    if dimension == "tpm":
        qs = session.scalar(select(QuotaState).where(QuotaState.account_id == alias.account_id,
                                                     QuotaState.model == alias.upstream_model,
                                                     QuotaState.dimension == QuotaDimension.tpm))
        limit = (extra.get("quota") or {}).get("limit") or (qs.effective_limit if qs else None)
        request_tokens = _conversation_tokens(session, alias, body)
    msg = limit_message(alias.display_name, error_class, dimension, recovery_at, estimated, settings.timezone, labels,
                        free=alias.account.tier.value == "free", limit=limit, request_tokens=request_tokens,
                        provider=alias.account.provider.value)
    alternatives = [_qualified(settings, a) for a in alts]
    if error_class in LONG_LIMITS or request_too_big(dimension, limit, request_tokens):  # non-retryable: no loop
        status, headers = settings.limit_error_status_long, {}
    else:
        secs = max(1, math.ceil((as_utc(recovery_at) - utcnow()).total_seconds())) if recovery_at else 60
        status, headers = 429, {"retry-after": str(secs)}
    return openai_error(status, msg, "rate_limit_exceeded", error_class.value, headers=headers,
                        recovery_at=as_utc(recovery_at).isoformat() if recovery_at else None,
                        recovery_estimated=estimated, alternatives=alternatives, **extra)


# How providers say a model has no tool calling (Groq, OpenAI-compatible servers, Ollama, OpenRouter...).
TOOLS_REFUSED = re.compile(r"(tool[ _-]?(calling|calls?|use|choice)|function[ _-]?calling|tools?)\b[^.]{0,40}\b(not|isn'?t|is not|aren'?t)\b[^.]{0,20}\bsupported"
                           r"|does not support (tools|tool[ _-]?(calling|use)|function[ _-]?calling)", re.I)


def _error_for(settings: Settings, session, alias: ModelAlias, ce: ClassifiedError, needs_tools: bool,
               body: dict | None = None) -> JSONResponse:
    """Maps a classified upstream error to what OpenCode should see."""
    if ce.is_limit:
        alts = _alternatives(settings, session, alias, needs_tools)
        return _limit_response(settings, session, alias, ce.error_class, (ce.quota or {}).get("dimension"), ce.recovery_at,
                               ce.recovery_estimated, alts, {"quota": ce.quota}, body)
    name = alias.display_name
    if ce.error_class == ErrorClass.auth_error:
        return openai_error(403, f"{name}: the provider rejected the credential of account '{alias.account.display_name}'. "
                                 f"Update the API key in the manager. Detail: {ce.provider_message}",
                            "authentication_error", "upstream_auth_failed")
    if ce.error_class == ErrorClass.context_too_long:
        # code context_length_exceeded lets OpenCode treat it as context overflow (compaction).
        return openai_error(400, f"{name}: the request exceeds the model's context window. {ce.provider_message}",
                            "invalid_request_error", "context_length_exceeded")
    if ce.upstream_status == 413:
        # "Request too large … on tokens per minute": one OpenCode turn is bigger than what this account may send in a
        # minute (Groq's free plan). Passed on as 413, OpenCode takes it for a full context and compacts the session
        # again and again. Said plainly instead, with no words OpenCode reads as an overflow; Autoswitch moves on.
        return openai_error(400, f"{name}: the provider refuses a request this big for '{alias.upstream_model}' on this account's "
                                 f"plan (its per-minute allowance is smaller than one turn). Pick another model, or Autoswitch.",
                            "invalid_request_error", "request_over_plan_allowance")
    if ce.error_class == ErrorClass.model_unavailable and ce.upstream_status == 402:
        return openai_error(402, f"{name}: model '{alias.upstream_model}' needs a paid plan or credits on this account. "
                                 f"{ce.provider_message}".strip(), "invalid_request_error", "model_needs_plan")
    if ce.error_class == ErrorClass.model_unavailable:
        return openai_error(404, f"{name}: model '{alias.upstream_model}' is not available for this account. "
                                 f"{ce.provider_message}", "invalid_request_error", "model_not_found")
    if ce.error_class == ErrorClass.network_error:
        return openai_error(502, f"{name}: could not reach the provider ({ce.provider_message}).",
                            "api_error", "network_error")
    if needs_tools and ce.upstream_status == 400 and TOOLS_REFUSED.search(ce.provider_message or ""):
        # The provider says this model has no tools: learnt once, OpenCode stops sending them after its next sync.
        alias.cap_tools = False
        return openai_error(400, f"{name} does not support tools (the provider says so). OpenCode Harbor has marked it "
                                 "as a model without tools: send the message again in a few seconds, or pick another model.",
                            "invalid_request_error", "tools_not_supported")
    status = ce.upstream_status if ce.upstream_status and 400 <= ce.upstream_status < 600 else 502
    return openai_error(status, f"{name}: provider error ({ce.upstream_status}). {ce.provider_message}",
                        "api_error", "upstream_error")


def _sse_error_chunk(message: str, code: str) -> bytes:
    return f"data: {json.dumps(openai_error_body(message, 'api_error', code), ensure_ascii=False)}\n\n".encode()


class Proxy:
    def __init__(self, settings: Settings, cipher: CredentialCipher, client: httpx.AsyncClient):
        self.settings, self.cipher, self.client = settings, cipher, client

    # ---------------------------------------------------------------- /v1/models
    def list_models(self) -> dict:
        with session_scope() as s:
            data = [{"id": a.alias_id, "object": "model", "created": int(a.created_at.timestamp()),
                     "owned_by": f"{a.account.provider.value}:{a.account.slug}", "name": a.display_name,
                     "context_length": a.context_limit, "max_output_tokens": a.output_limit,
                     "quota_scope": a.account.quota_scope}
                    for a in model_registry.enabled_aliases(s)]
        return {"object": "list", "data": data}

    # ---------------------------------------------------- /v1/chat/completions
    def prepare(self, body: dict, provider: str, needs_tools: bool, has_images: bool, client: str | None = None):
        """Checks shared by every route. Returns (Target, UsageRecord) or an OpenAI-format error response."""
        alias_id = body.get("model")
        with session_scope() as s:
            alias = model_registry.resolve(s, alias_id) if isinstance(alias_id, str) else None
            if alias is None:
                return openai_error(404, f"Model '{alias_id}' does not exist in OpenCode Harbor.",
                             "invalid_request_error", "model_not_found")
            acc: Account = alias.account
            if acc.provider.value != provider:
                return openai_error(400, f"Model '{alias_id}' belongs to section {sections.of_alias(self.settings, alias).name}. "
                                  "Select it there in /models (restart OpenCode if you just synced).",
                             "invalid_request_error", "wrong_section")
            if not alias.enabled or not acc.enabled or acc.deleted_at is not None:
                return openai_error(404, f"Model '{alias_id}' ({alias.display_name}) is disabled. "
                                  "Restart OpenCode if you just synced.", "invalid_request_error", "model_disabled")
            if needs_tools and not alias.cap_tools:
                return openai_error(400, f"{alias.display_name} does not support tools.", "invalid_request_error", "tools_not_supported")
            if has_images and not alias.cap_vision:
                return openai_error(400, f"{alias.display_name} does not support images.", "invalid_request_error", "vision_not_supported")

            base = UsageRecord(acc.id, alias.alias_id, alias.upstream_model, bool(body.get("stream")), 0, client=client)
            # Known-bad state: answer locally, do not hit the provider.
            if acc.status == AccountStatus.auth_failed:
                base.http_status, base.error_class, base.served_from_state = 403, ErrorClass.auth_error.value, True
                usage_tracker.record(base)
                return retryable(openai_error(403, f"{alias.display_name}: the credential of '{acc.display_name}' was rejected "
                                  "by the provider. Update it in the manager.", "authentication_error", "upstream_auth_failed"))
            block = quota_manager.active_block(s, acc.id, alias.upstream_model)
            if block:
                ec = ErrorClass(block.last_error_class)
                alts = _alternatives(self.settings, s, alias, needs_tools)
                resp = _limit_response(self.settings, s, alias, ec, block.dimension.value, block.blocked_until,
                                       block.blocked_estimated, alts, {"served_from_state": True}, body)
                base.http_status, base.error_class, base.served_from_state = resp.status_code, ec.value, True
                usage_tracker.record(base)
                return retryable(resp, ec in SWITCH_ON)

            target = Target(alias.alias_id, alias.display_name, alias.upstream_model, acc.id, acc.display_name,
                            acc.provider.value, self.cipher.decrypt(acc.encrypted_key), alias.cap_tools, alias.cap_vision)
        return target, base

    async def chat(self, body: dict, client: str | None = None) -> Response:
        return await self._chat_once(body, client)

    async def _chat_once(self, body: dict, client: str | None = None) -> Response:
        needs_tools = bool(body.get("tools"))
        t0 = time.monotonic()
        prepared = self.prepare(body, "gemini", needs_tools, _has_images(body.get("messages")), client)
        if not isinstance(prepared, tuple):
            return prepared
        target, base = prepared

        adapter = get_adapter(target.provider)
        upstream_body = dict(body)
        upstream_body["model"] = target.upstream_model  # the ONLY field we change (plus dropped signatures)
        injected = adapter.prepare_body(target.account_id, upstream_body)
        if injected:
            log(logger, logging.DEBUG, "thought_signatures_reinjected", alias=target.alias_id, count=injected)

        request = adapter.build_chat_request(self.client, target.api_key, upstream_body)
        try:
            upstream = await self.client.send(request, stream=True)
        except httpx.HTTPError as exc:
            return self._finish_error(target, base, network_error(exc), t0, needs_tools, body)

        if upstream.status_code != 200:
            raw = await upstream.aread()
            await upstream.aclose()
            ce = adapter.classify_error(upstream.status_code, raw, dict(upstream.headers))
            return self._finish_error(target, base, ce, t0, needs_tools, body)

        if base.stream:
            return StreamingResponse(self._relay_stream(upstream, target, base, t0, adapter, body),
                                     media_type="text/event-stream",
                                     headers={"cache-control": "no-cache", "x-accel-buffering": "no"})
        try:
            raw = await upstream.aread()
        finally:
            await upstream.aclose()
        try:
            data = json.loads(raw)
        except ValueError:
            data = {}
        usage = usage_from_openai(data.get("usage"))
        n_tools = 0
        for ch in data.get("choices") or []:
            msg = ch.get("message") or {}
            adapter.observe_message(target.account_id, msg)
            n_tools += len(msg.get("tool_calls") or [])
        rec = UsageRecord(**{**base.__dict__, "http_status": 200, "latency_ms": int((time.monotonic() - t0) * 1000),
                             "tool_calls": n_tools, **usage})
        if not usage:
            rec.estimated = True
            rec.input_tokens = len(json.dumps(body.get("messages", []))) // 4
            rec.output_tokens = len(json.dumps([c.get("message", {}).get("content") for c in data.get("choices") or []])) // 4
        self._record_success(rec)
        return Response(content=raw, media_type="application/json")

    # ------------------------------------------------------------------ helpers
    def _finish_error(self, target: Target, base: UsageRecord, ce: ClassifiedError, t0: float, needs_tools: bool,
                      body: dict | None = None) -> JSONResponse:
        with session_scope() as s:
            acc = s.get(Account, target.account_id)
            alias = model_registry.resolve(s, target.alias_id)
            quota_manager.apply_error(s, acc, target.upstream_model, ce, get_adapter(target.provider).limits_url,
                                      alias_id=target.alias_id)
            had_tools = alias.cap_tools
            resp = _error_for(self.settings, s, alias, ce, needs_tools, body)
            learnt = had_tools and not alias.cap_tools
        if learnt:   # written to OpenCode's config: the chat's OpenCode reloads it by itself
            try:
                from app.services import opencode_sync   # here: it imports the model registry this module uses
                with session_scope() as s:
                    opencode_sync.sync(s, self.settings)
            except Exception as exc:   # noqa: BLE001 - the answer goes out anyway; the next sync writes it
                log(logger, logging.WARNING, "opencode_sync_failed", error=str(exc))
        usage_tracker.record(UsageRecord(**{**base.__dict__, "http_status": resp.status_code,
                                            "latency_ms": int((time.monotonic() - t0) * 1000),
                                            "error_class": ce.error_class.value, "quota_info": ce.quota}))
        log(logger, logging.WARNING, "upstream_error", alias=target.alias_id, account_id=target.account_id,
            upstream_status=ce.upstream_status, error_class=ce.error_class.value, returned=resp.status_code)
        return retryable(resp, ce.error_class in SWITCH_ON)

    def _record_success(self, rec: UsageRecord) -> None:
        usage_tracker.record(rec)  # first: window consumption is computed from usage events
        with session_scope() as s:
            acc = s.get(Account, rec.account_id)
            quota_manager.apply_success(s, acc)
            quota_manager.record_usage(s, acc, rec.upstream_model, self.settings.quota_thresholds)

    async def _relay_stream(self, upstream: httpx.Response, target: Target, base: UsageRecord, t0: float, adapter, body: dict):
        usage: dict | None = None
        tool_ids: set[str] = set()
        out_chars = 0
        ce: ClassifiedError | None = None
        disconnected = False
        try:
            async for line in upstream.aiter_lines():
                if not line:
                    continue
                if not line.startswith("data:"):
                    yield (line + "\n").encode()  # comments / event: lines pass through
                    continue
                payload = line[5:].strip()
                if payload == "[DONE]":
                    yield b"data: [DONE]\n\n"
                    continue
                try:
                    obj = json.loads(payload)
                except ValueError:
                    yield f"data: {payload}\n\n".encode()
                    continue
                if isinstance(obj, dict) and obj.get("error") is not None or isinstance(obj, list):
                    err = obj if isinstance(obj, list) else obj
                    code = (err[0] if isinstance(err, list) else err).get("error", {}).get("code", 500)
                    ce = adapter.classify_error(int(code) if str(code).isdigit() else 500, err)
                    yield _sse_error_chunk(self._midstream_message(target, ce), ce.error_class.value)
                    return
                usage = obj.get("usage") or usage  # Gemini sends cumulative usage on every chunk
                for ch in obj.get("choices") or []:
                    delta = ch.get("delta") or {}
                    adapter.observe_message(target.account_id, delta)
                    for tc in delta.get("tool_calls") or []:
                        if tc.get("id"):
                            tool_ids.add(tc["id"])
                    if isinstance(delta.get("content"), str):
                        out_chars += len(delta["content"])
                yield f"data: {payload}\n\n".encode()  # payload relayed byte-for-byte
        except httpx.HTTPError as exc:
            ce = network_error(exc)
            yield _sse_error_chunk(self._midstream_message(target, ce), ce.error_class.value)
        except (anyio.get_cancelled_exc_class(), GeneratorExit):
            disconnected = True
            raise
        finally:
            with anyio.CancelScope(shield=True):
                await upstream.aclose()
                u = usage_from_openai(usage)
                rec = UsageRecord(**{**base.__dict__, "http_status": 200, "tool_calls": len(tool_ids),
                                     "latency_ms": int((time.monotonic() - t0) * 1000),
                                     "client_disconnected": disconnected, **u})
                if not u:
                    rec.estimated = True
                    rec.input_tokens = len(json.dumps(body.get("messages", []))) // 4
                    rec.output_tokens = out_chars // 4
                if ce is not None:
                    rec.error_class, rec.quota_info = ce.error_class.value, ce.quota
                    with session_scope() as s:
                        quota_manager.apply_error(s, s.get(Account, target.account_id), target.upstream_model, ce,
                                                  adapter.limits_url, alias_id=target.alias_id)
                    usage_tracker.record(rec)
                else:
                    self._record_success(rec)

    def _midstream_message(self, target: Target, ce: ClassifiedError) -> str:
        if ce.is_limit:
            return (f"{target.display_name}: limit reached mid-response ({ce.error_class.value}). "
                    "Resend the turn with another model if needed.")
        return f"{target.display_name}: provider error mid-response ({ce.error_class.value}): {ce.provider_message}"
