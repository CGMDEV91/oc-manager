"""OpenRouter: one API key reaches many providers' models through an OpenAI-compatible Chat Completions API.

Docs (read 2026-12-04): openrouter.ai/docs/api-reference/{list-available-models,limits,errors,api-keys/get-current-key}.
- Free models have prompt and completion price "0" (ids usually end in ":free"). They allow 20 requests per minute and
  50 per day, or 1000 per day once the user has bought at least 10 credits; the day is counted in UTC.
- Limits belong to the user: "Making additional accounts or API keys will not affect your rate limits". The key's
  owner (GET /key -> creator_user_id) is therefore the quota scope, so two keys of one user are never two quotas.
- Errors: {"error": {"code", "message", "metadata"}}; 429 rate limit, 402 no credits, 401 bad key.
"""
import json
import time
from datetime import datetime, timedelta, timezone

import httpx

from app.models.provider import ErrorClass
from app.providers.base import ConnectionTestResult, ProviderAdapter
from app.providers.openai import parse_error
from app.security.redaction import redact
from app.services.error_classifier import ClassifiedError, network_error
from app.utils import next_utc_midnight, utcnow

FREE_IDS = ("openrouter/free",)  # the free router has no ":free" suffix


def is_free_model(model_id: str) -> bool:
    """Free by its ID, used where no price list is at hand (e.g. writing OpenCode's sections)."""
    return model_id.endswith(":free") or model_id in FREE_IDS


def is_free_pricing(pricing: dict | None) -> bool:
    p = pricing or {}
    return str(p.get("prompt")) == "0" and str(p.get("completion")) == "0"


def _per_million(value) -> float | None:
    try:
        return round(float(value) * 1_000_000, 4)
    except (TypeError, ValueError):
        return None


class OpenRouterAdapter(ProviderAdapter):
    kind = "openrouter"
    limits_url = "https://openrouter.ai/docs/api-reference/limits"
    requires_project_id = False

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    def quota_scope(self, project_id: str | None, key_fingerprint: str = "") -> str:
        # project_id holds the key's owner (creator_user_id), read from OpenRouter when the models are loaded.
        if project_id:
            return f"openrouter-user:{project_id}"
        return f"openrouter-key:{key_fingerprint[:16]}" if key_fingerprint else "unknown"

    def validate_project_id(self, project_id: str | None) -> str | None:
        return None

    def headers(self, api_key: str) -> dict:
        return {"Authorization": f"Bearer {api_key}", "content-type": "application/json",
                "X-OpenRouter-Title": "OpenCode Harbor"}

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict, path: str = "/chat/completions") -> httpx.Request:
        if body.get("stream"):  # usage in the final chunk, so every request is counted
            body = {**body, "stream_options": {**(body.get("stream_options") or {}), "include_usage": True}}
        return client.build_request("POST", f"{self.base_url}{path}", json=body, headers=self.headers(api_key))

    async def key_info(self, client: httpx.AsyncClient, api_key: str) -> dict:
        r = await client.get(f"{self.base_url}/key", headers=self.headers(api_key))
        r.raise_for_status()
        return r.json().get("data") or {}

    async def _catalog(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        # /models/user is the list filtered to what this key may use; /models is the public list.
        r = await client.get(f"{self.base_url}/models/user", headers=self.headers(api_key))
        if r.status_code == 404:
            r = await client.get(f"{self.base_url}/models", headers=self.headers(api_key))
        r.raise_for_status()
        return [m for m in r.json().get("data", []) if isinstance(m, dict) and m.get("id")]

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        return sorted(m["id"] for m in await self._catalog(client, api_key))

    async def list_model_info(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        out = []
        for m in await self._catalog(client, api_key):
            arch = m.get("architecture") or {}
            if "text" not in (arch.get("output_modalities") or ["text"]):
                continue
            params = m.get("supported_parameters") or []
            pricing = m.get("pricing") or {}
            out.append({
                "id": m["id"], "name": m.get("name") or m["id"],
                "context": m.get("context_length") or (m.get("top_provider") or {}).get("context_length"),
                "output": (m.get("top_provider") or {}).get("max_completion_tokens"),
                "vision": "image" in (arch.get("input_modalities") or []),
                "reasoning": "reasoning" in params or "include_reasoning" in params,
                "tools": "tools" in params,
                "free_tier": is_free_pricing(pricing),
                "price_in": _per_million(pricing.get("prompt")), "price_out": _per_million(pricing.get("completion")),
            })
        return out

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        # GET /key checks the credential without spending a request of the model's quota.
        t0 = time.monotonic()
        try:
            r = await client.get(f"{self.base_url}/key", headers=self.headers(api_key))
        except httpx.HTTPError as exc:
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model, network_error(exc))
        ms = int((time.monotonic() - t0) * 1000)
        if r.status_code == 200:
            return ConnectionTestResult(True, ms, model)
        return ConnectionTestResult(False, ms, model, self.classify_error(r.status_code, r.content, dict(r.headers)))

    def remaining_from_headers(self, headers) -> list:
        """OpenRouter's `x-ratelimit-limit|remaining|reset` (reset in epoch ms). A limit of 50 or more is the daily one."""
        from app.services.live_quota import Reading
        try:
            remaining = int(float(headers.get("x-ratelimit-remaining")))
        except (TypeError, ValueError):
            return []
        try:
            limit = int(float(headers.get("x-ratelimit-limit")))
        except (TypeError, ValueError):
            limit = None
        try:
            reset = float(headers.get("x-ratelimit-reset"))
            reset = reset / 1000 if reset > 10**11 else reset
        except (TypeError, ValueError):
            reset = None
        return [Reading("rpd" if limit and limit >= 50 else "rpm", limit, remaining, reset, time.time())]

    def classify_error(self, status: int, body, headers: dict | None = None) -> ClassifiedError:
        headers = {k.lower(): v for k, v in (headers or {}).items()}
        err = parse_error(body)
        meta = err.get("metadata") if isinstance(err.get("metadata"), dict) else {}
        message = redact(str(err.get("message", "")))[:500]
        raw_meta = meta.get("raw") if isinstance(meta.get("raw"), str) else ""
        text = f"{message} {redact(raw_meta)[:300]}".lower()
        now = utcnow()

        def result(cls: ErrorClass, **kw) -> ClassifiedError:
            return ClassifiedError(cls, status, message or str(err.get("code") or status), raw={"metadata": meta}, **kw)

        def header_int(name: str) -> int | None:
            try:
                return int(float(headers[name]))
            except (KeyError, TypeError, ValueError):
                return None

        if status == 429:
            limit, reset = header_int("x-ratelimit-limit"), header_int("x-ratelimit-reset")
            reset_at = None
            if reset:  # epoch milliseconds (or seconds)
                reset_at = datetime.fromtimestamp(reset / 1000 if reset > 10**11 else reset, tz=timezone.utc)
            daily = "per-day" in text or "per day" in text or "daily" in text or (limit is not None and limit >= 50)
            if daily:
                return result(ErrorClass.daily_limit, recovery_at=reset_at or next_utc_midnight(now),
                              recovery_estimated=reset_at is None, quota={"dimension": "rpd", "limit": limit})
            try:
                retry = float(headers.get("retry-after"))
            except (TypeError, ValueError):
                retry = None
            if retry is None and reset_at is not None:
                retry = max(1.0, (reset_at - now).total_seconds())
            delay, est = (retry, False) if retry is not None else (60.0, True)
            # A 429 relayed from the model's own provider is a per-minute capacity limit as well.
            return result(ErrorClass.rate_limit_minute, retry_after_s=delay, recovery_at=now + timedelta(seconds=delay),
                          recovery_estimated=est, quota={"dimension": "rpm", "limit": limit})
        if status == 402:
            # No credits left (also blocks free models when the balance is negative). Lasts until the user adds credits.
            if meta.get("limit_source") == "openrouter_in_flight_budget" and headers.get("retry-after"):
                delay = float(headers["retry-after"])
                return result(ErrorClass.rate_limit_minute, retry_after_s=delay, recovery_at=now + timedelta(seconds=delay))
            return result(ErrorClass.quota_exhausted, recovery_at=None, recovery_estimated=True)
        if status == 401:
            return result(ErrorClass.auth_error)
        if "context length" in text or "context_length" in text or "maximum context" in text:
            return result(ErrorClass.context_too_long)
        if status == 404 or "no endpoints found" in text or "not a valid model" in text:
            return result(ErrorClass.model_unavailable)
        return result(ErrorClass.upstream_error)
