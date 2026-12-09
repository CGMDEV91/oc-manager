"""ProviderAdapter: the contract every provider implements (ADR-010)."""
from abc import ABC, abstractmethod
from dataclasses import dataclass

import httpx

from app.services.error_classifier import ClassifiedError


@dataclass
class ConnectionTestResult:
    ok: bool
    latency_ms: int
    model: str
    error: ClassifiedError | None = None


class ProviderAdapter(ABC):
    kind: str
    limits_url: str
    requires_project_id: bool = False

    @abstractmethod
    def quota_scope(self, project_id: str | None, key_fingerprint: str) -> str: ...

    def normalize_project_id(self, project_id: str | None) -> str | None:
        return (project_id or "").strip() or None

    @abstractmethod
    def validate_project_id(self, project_id: str | None) -> str | None:
        """Return an error message, or None if acceptable."""

    @abstractmethod
    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict) -> httpx.Request: ...

    @abstractmethod
    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]: ...

    async def list_model_info(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        """[{id, name, context, output}] for the dashboard's model picker. Limits are None when unknown."""
        return [{"id": m, "name": m, "context": None, "output": None} for m in await self.list_models(client, api_key)]

    def limits_from_headers(self, headers) -> dict[str, int]:
        """Rate limits the provider reports on every response ({'rpm': n, 'tpm': n}), if any."""
        return {}

    def remaining_from_headers(self, headers) -> list:
        """What is left of those limits (services/live_quota.Reading), if the provider says it."""
        return []

    @abstractmethod
    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult: ...

    @abstractmethod
    def classify_error(self, status: int, body, headers: dict | None = None) -> ClassifiedError: ...

    # Hooks to keep provider-specific fields that clients drop (e.g. Gemini thought signatures).
    def prepare_body(self, account_id: int, body: dict) -> int:
        return 0

    def observe_message(self, account_id: int, message_or_delta: dict) -> None:
        return None
