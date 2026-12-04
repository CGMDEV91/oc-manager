"""Claude through Anthropic's own Messages API with an API key (ADR-023).

The proxy forwards OpenCode's Messages API requests unchanged except for the model name and the credential:
no format translation. Errors: {"type": "error", "error": {"type", "message"}}; 429 rate_limit_error with
`retry-after`, 529 overloaded_error. Each response reports the organization's limits in
`anthropic-ratelimit-*` headers.
"""
import json
import time
from datetime import timedelta

import httpx

from app.models.provider import ErrorClass, QuotaDimension
from app.providers.base import ConnectionTestResult, ProviderAdapter
from app.security.redaction import redact
from app.services.error_classifier import ClassifiedError, network_error
from app.utils import utcnow

API_VERSION = "2026-10-21"  # only for our own calls (model list, test); OpenCode's requests keep their own header


def parse_error(body) -> dict:
    if isinstance(body, (bytes, str)):
        try:
            body = json.loads(body or "{}")
        except (ValueError, TypeError):
            return {"message": str(body)[:500]}
    err = body.get("error") if isinstance(body, dict) else None
    return err if isinstance(err, dict) else {}


def _int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


class AnthropicAdapter(ProviderAdapter):
    kind = "anthropic"
    limits_url = "https://console.anthropic.com/settings/limits"
    requires_project_id = False

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    def quota_scope(self, project_id: str | None, key_fingerprint: str = "") -> str:
        # Limits belong to the organization; an optional organization ID lets two keys of one org be recognised.
        if project_id:
            return f"anthropic-org:{project_id}"
        return f"anthropic-key:{key_fingerprint[:16]}" if key_fingerprint else "unknown"

    def validate_project_id(self, project_id: str | None) -> str | None:
        return None

    def headers(self, api_key: str, client_headers: dict | None = None) -> dict:
        h = {"x-api-key": api_key, "content-type": "application/json",
             "anthropic-version": (client_headers or {}).get("anthropic-version") or API_VERSION}
        if beta := (client_headers or {}).get("anthropic-beta"):
            h["anthropic-beta"] = beta
        return h

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict,
                           client_headers: dict | None = None) -> httpx.Request:
        return client.build_request("POST", f"{self.base_url}/messages", json=body, headers=self.headers(api_key, client_headers))

    async def list_model_info(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        r = await client.get(f"{self.base_url}/models", params={"limit": 1000}, headers=self.headers(api_key))
        r.raise_for_status()
        return [{"id": m["id"], "name": m.get("display_name") or m["id"],
                 "context": m.get("max_input_tokens"), "output": m.get("max_tokens")} for m in r.json().get("data", [])]

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        return sorted(m["id"] for m in await self.list_model_info(client, api_key))

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        # Checks the key and that this model is available to it, without spending tokens.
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
        if (v := _int(headers.get("anthropic-ratelimit-requests-limit"))) is not None:
            out["rpm"] = v
        if (v := _int(headers.get("anthropic-ratelimit-input-tokens-limit"))) is not None:
            out["tpm"] = v
        return out

    def classify_error(self, status: int, body, headers: dict | None = None) -> ClassifiedError:
        headers = {k.lower(): v for k, v in (headers or {}).items()}
        err = parse_error(body)
        etype, message = str(err.get("type", "")), redact(str(err.get("message", "")))[:500]
        details = err.get("details") if isinstance(err.get("details"), dict) else {}
        now = utcnow()

        def result(cls: ErrorClass, **kw) -> ClassifiedError:
            return ClassifiedError(cls, status, message or etype, raw={"type": etype}, **kw)

        if status == 429 or etype == "rate_limit_error":
            retry = None
            try:
                retry = float(headers["retry-after"]) if "retry-after" in headers else None
            except ValueError:
                pass
            if details.get("error_code") == "enforced_spend_limit_reached" or (retry is None and "spend" in message.lower()):
                # Monthly spend cap of the usage tier: no retry-after, it lasts until the cap changes or the month ends.
                return result(ErrorClass.monthly_limit, quota={"dimension": QuotaDimension.monthly.value},
                              recovery_at=None, recovery_estimated=True)
            tokens = headers.get("anthropic-ratelimit-input-tokens-remaining") == "0" or "token" in message.lower()
            limits = self.limits_from_headers(headers)
            dim = "tpm" if tokens else "rpm"
            delay, est = (retry, False) if retry is not None else (60.0, True)
            return result(ErrorClass.rate_limit_minute, retry_after_s=delay, recovery_at=now + timedelta(seconds=delay),
                          recovery_estimated=est, quota={"dimension": dim, "limit": limits.get(dim)})
        if status in (401, 403) or etype in ("authentication_error", "permission_error"):
            return result(ErrorClass.auth_error)
        if status == 402 or etype == "billing_error":
            return result(ErrorClass.quota_exhausted, recovery_estimated=True)
        if status == 404 or etype == "not_found_error":
            return result(ErrorClass.model_unavailable)
        if status in (400, 413) and ("too long" in message.lower() or "context" in message.lower() or status == 413):
            return result(ErrorClass.context_too_long)
        return result(ErrorClass.upstream_error)
