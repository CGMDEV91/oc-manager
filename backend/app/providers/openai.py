"""OpenAI (including Codex models) through the official API with an API key (ADR-023).

Codex models are served by the Responses API, so the proxy forwards OpenCode's /responses (and
/chat/completions) requests unchanged except for the model name and the credential. Errors:
{"error": {"message", "type", "code"}}; 429 is a rate limit, or `insufficient_quota` when the account
has no credit left. Each response reports limits in `x-ratelimit-*` headers.
"""
import json
import re
import time
from datetime import timedelta

import httpx

from app.models.provider import ErrorClass
from app.providers.base import ConnectionTestResult, ProviderAdapter
from app.security.redaction import redact
from app.services.error_classifier import ClassifiedError, network_error
from app.utils import utcnow

# Text models only: the account's list also holds embeddings, audio, image and moderation models.
_TEXT = re.compile(r"^(gpt-|o\d|codex|chatgpt)")
_NOT_TEXT = ("audio", "realtime", "tts", "transcribe", "image", "embedding", "moderation", "search", "dall-e", "whisper")


def parse_error(body) -> dict:
    if isinstance(body, (bytes, str)):
        try:
            body = json.loads(body or "{}")
        except (ValueError, TypeError):
            return {"message": str(body)[:500]}
    err = body.get("error") if isinstance(body, dict) else None
    return err if isinstance(err, dict) else {}


# A model the plan does not include, or one the provider removed: the alias is switched off (quota_manager.apply_error).
PLAN_ONLY = re.compile(r"requires? (a |an )?(paid |pro )?(subscription|plan|upgrade)|upgrade (your|to a) (plan|subscription)|"
                       r"not (available|included) (on|in) (your|the free) (plan|tier)", re.I)
GONE = re.compile(r"decommission|deprecated and (is )?no longer|has been (removed|retired|deprecated)|no longer (available|supported)|"
                  r"does not exist|model_not_found|not a valid model", re.I)


def _seconds(value: str | None) -> float | None:
    """'1s', '6m0s', '250ms', '20' -> seconds."""
    if not value:
        return None
    try:
        return float(value)
    except ValueError:
        pass
    total, found = 0.0, False
    for num, unit in re.findall(r"([\d.]+)(ms|h|m|s)", value):
        found = True
        total += float(num) * {"ms": 0.001, "s": 1, "m": 60, "h": 3600}[unit]
    return total if found else None


class OpenAIAdapter(ProviderAdapter):
    kind = "openai"
    limits_url = "https://platform.openai.com/settings/organization/limits"
    requires_project_id = False

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    def quota_scope(self, project_id: str | None, key_fingerprint: str = "") -> str:
        # Limits belong to the organization/project; an optional ID lets two keys of one project be recognised.
        if project_id:
            return f"openai-project:{project_id}"
        return f"openai-key:{key_fingerprint[:16]}" if key_fingerprint else "unknown"

    def validate_project_id(self, project_id: str | None) -> str | None:
        return None

    def headers(self, api_key: str) -> dict:
        return {"Authorization": f"Bearer {api_key}", "content-type": "application/json"}

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict, path: str = "/responses") -> httpx.Request:
        return client.build_request("POST", f"{self.base_url}{path}", json=body, headers=self.headers(api_key))

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        r = await client.get(f"{self.base_url}/models", headers=self.headers(api_key))
        r.raise_for_status()
        return sorted(m["id"] for m in r.json().get("data", [])
                      if _TEXT.match(m["id"]) and not any(x in m["id"] for x in _NOT_TEXT))

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        t0 = time.monotonic()
        try:
            r = await client.get(f"{self.base_url}/models/{model}", headers=self.headers(api_key))
        except httpx.HTTPError as exc:
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model, network_error(exc))
        ms = int((time.monotonic() - t0) * 1000)
        if r.status_code == 200:
            return ConnectionTestResult(True, ms, model)
        return ConnectionTestResult(False, ms, model, self.classify_error(r.status_code, r.content, dict(r.headers)))

    def limits_from_headers(self, headers) -> dict[str, int]:
        out = {}
        for dim, name in (("rpm", "x-ratelimit-limit-requests"), ("tpm", "x-ratelimit-limit-tokens")):
            try:
                out[dim] = int(headers.get(name))
            except (TypeError, ValueError):
                pass
        return out

    def remaining_from_headers(self, headers) -> list:
        from app.services.live_quota import Reading
        now, out = time.time(), []
        for dim, suffix in (("rpm", "requests"), ("tpm", "tokens")):
            try:
                remaining = int(headers.get(f"x-ratelimit-remaining-{suffix}"))
            except (TypeError, ValueError):
                continue
            try:
                limit = int(headers.get(f"x-ratelimit-limit-{suffix}"))
            except (TypeError, ValueError):
                limit = None
            reset = _seconds(headers.get(f"x-ratelimit-reset-{suffix}"))
            out.append(Reading(dim, limit, remaining, now + reset if reset is not None else None, now))
        return out

    def classify_error(self, status: int, body, headers: dict | None = None) -> ClassifiedError:
        headers = {k.lower(): v for k, v in (headers or {}).items()}
        err = parse_error(body)
        code, etype = str(err.get("code") or ""), str(err.get("type") or "")
        message = redact(str(err.get("message", "")))[:500]
        now = utcnow()

        def result(cls: ErrorClass, **kw) -> ClassifiedError:
            return ClassifiedError(cls, status, message or code or etype, raw={"code": code, "type": etype}, **kw)

        if status == 429:
            if code == "insufficient_quota" or etype == "insufficient_quota":
                # No credit left or the monthly budget was reached: lasts until billing changes.
                return result(ErrorClass.quota_exhausted, recovery_at=None, recovery_estimated=True)
            tokens = "token" in message.lower() or headers.get("x-ratelimit-remaining-tokens") == "0"
            retry = _seconds(headers.get("retry-after")) or _seconds(
                headers.get("x-ratelimit-reset-tokens" if tokens else "x-ratelimit-reset-requests"))
            dim = "tpm" if tokens else "rpm"
            delay, est = (retry, False) if retry is not None else (60.0, True)
            return result(ErrorClass.rate_limit_minute, retry_after_s=delay, recovery_at=now + timedelta(seconds=delay),
                          recovery_estimated=est, quota={"dimension": dim, "limit": self.limits_from_headers(headers).get(dim)})
        if status == 402:
            # "Add credits or subscribe": the key works, this model is not in its plan (Ollama Cloud, Mistral, Kilo).
            # The model, not the account: the others keep working, and the model is marked in its list.
            return result(ErrorClass.model_unavailable)
        if status in (403, 404) and PLAN_ONLY.search(message):
            # The key works but this model is not in its plan (Ollama Cloud, Kilo): the model, not the account.
            return result(ErrorClass.model_unavailable)
        if status in (401, 403) or etype in ("invalid_api_key", "authentication_error"):
            return result(ErrorClass.auth_error)
        if code == "context_length_exceeded" or "context length" in message.lower():
            return result(ErrorClass.context_too_long)
        if status in (404, 410) or code in ("model_not_found", "model_decommissioned") or (status == 400 and "decommission" in message.lower()):
            return result(ErrorClass.model_unavailable)
        return result(ErrorClass.upstream_error)
