"""Gemini via its OpenAI-compatible endpoint (research §2)."""
import re
import threading
import time
from collections import OrderedDict

import httpx

from app.providers.base import ConnectionTestResult, ProviderAdapter
from app.services.error_classifier import ClassifiedError, classify_gemini, network_error

# Google Cloud project IDs: 6-30 chars, lowercase letters/digits/hyphens, start with a letter.
# Project numbers (digits only) are accepted too.
PROJECT_ID_RE = re.compile(r"^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$")


class ThoughtSignatureCache:
    """tool_call_id -> extra_content, per account (ADR-006). Opaque metadata, not prompts."""

    def __init__(self, max_entries: int = 20000, ttl_s: float = 24 * 3600):
        self._data: OrderedDict[tuple[int, str], tuple[float, dict]] = OrderedDict()
        self._max, self._ttl = max_entries, ttl_s
        self._lock = threading.Lock()

    def put(self, account_id: int, tool_call_id: str, extra: dict) -> None:
        with self._lock:
            self._data[(account_id, tool_call_id)] = (time.monotonic(), extra)
            self._data.move_to_end((account_id, tool_call_id))
            while len(self._data) > self._max:
                self._data.popitem(last=False)

    def get(self, account_id: int, tool_call_id: str) -> dict | None:
        with self._lock:
            key = (account_id, tool_call_id)
            item = self._data.get(key)
            if not item:
                # The call may have been answered by another of the person's accounts (the jump to another free account
                # in a conversation that has already used tools): a call ID is unique, so any account's entry is it.
                key, item = next((k, v) for k, v in reversed(self._data.items()) if k[1] == tool_call_id) \
                    if any(k[1] == tool_call_id for k in self._data) else (None, None)
            if not item:
                return None
            if time.monotonic() - item[0] > self._ttl:
                del self._data[key]
                return None
            return item[1]


class GeminiAdapter(ProviderAdapter):
    kind = "gemini"
    limits_url = "https://aistudio.google.com/docs/rate-limits"
    requires_project_id = True

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")
        self.signatures = ThoughtSignatureCache()

    def quota_scope(self, project_id: str | None, key_fingerprint: str = "") -> str:
        # "Rate limits are applied per project, not per API key."
        return f"project:{project_id}" if project_id else "unknown"

    def normalize_project_id(self, project_id: str | None) -> str | None:
        # AI Studio shows the project as a resource name ("projects/123456789012"): keep the ID/number only.
        pid = (project_id or "").strip()
        return pid.removeprefix("projects/").strip("/") or None

    def validate_project_id(self, project_id: str | None) -> str | None:
        if not project_id:
            return "Gemini enforces quota per Google Cloud project: project_id is required (it is never guessed)."
        if not PROJECT_ID_RE.match(project_id):
            return "Invalid project_id: 6-30 lowercase letters, digits or hyphens, starting with a letter (or the numeric project number)."
        return None

    def _headers(self, api_key: str) -> dict:
        return {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict) -> httpx.Request:
        return client.build_request("POST", f"{self.base_url}/chat/completions", json=body, headers=self._headers(api_key))

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        r = await client.get(f"{self.base_url}/models", headers=self._headers(api_key))
        r.raise_for_status()
        return sorted(m["id"].removeprefix("models/") for m in r.json().get("data", []))

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        # A listed model is not necessarily usable (research §2.1): send a real 1-token call.
        t0 = time.monotonic()
        body = {"model": model, "max_tokens": 1, "messages": [{"role": "user", "content": "ping"}]}
        try:
            r = await client.send(self.build_chat_request(client, api_key, body))
        except httpx.HTTPError as exc:
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model, network_error(exc))
        ms = int((time.monotonic() - t0) * 1000)
        if r.status_code == 200:
            return ConnectionTestResult(True, ms, model)
        return ConnectionTestResult(False, ms, model, self.classify_error(r.status_code, r.content, dict(r.headers)))

    def classify_error(self, status: int, body, headers: dict | None = None) -> ClassifiedError:
        return classify_gemini(status, body, headers)

    def prepare_body(self, account_id: int, body: dict) -> int:
        """Re-inject thought signatures OpenCode drops from assistant tool_calls (research §2.2)."""
        injected = 0
        for msg in body.get("messages") or []:
            if msg.get("role") != "assistant":
                continue
            for tc in msg.get("tool_calls") or []:
                if "extra_content" not in tc and tc.get("id"):
                    extra = self.signatures.get(account_id, tc["id"])
                    if extra:
                        tc["extra_content"] = extra
                        injected += 1
        return injected

    def observe_message(self, account_id: int, message_or_delta: dict) -> None:
        for tc in message_or_delta.get("tool_calls") or []:
            if tc.get("id") and tc.get("extra_content"):
                self.signatures.put(account_id, tc["id"], tc["extra_content"])
