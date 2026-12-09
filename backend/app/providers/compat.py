"""Free-tier providers that speak the OpenAI Chat Completions API, described as data (0.13.0).

Adding one is an entry in CATALOG, a ProviderKind member, and a guide in the dashboard: the adapter is shared. Nothing
here states a free limit: they change without notice, so the account's limit is read from the provider's own response
headers when it sends them, or set by hand, and the guides point to the provider's page for the current ones.
"""
from dataclasses import dataclass

import httpx

from app.providers.openai import OpenAIAdapter

# Models of an account that are not for chat (the lists also hold speech, embeddings, moderation and guard models).
_NOT_CHAT = ("whisper", "tts", "playai", "embed", "moderation", "guard", "rerank", "transcribe", "orpheus", "image", "vision-preview")


@dataclass(frozen=True)
class CatalogEntry:
    id: str            # the ProviderKind value, also the route /p/<id>/v1 and the OpenCode section fam-<id>
    name: str
    base_url: str
    keys_url: str      # where the person creates the API key
    signup_url: str
    terms_url: str
    limits_url: str    # the provider's own page with the current free limits
    free_note: str     # one honest line for the guide: what the free tier asks for


CATALOG: dict[str, CatalogEntry] = {e.id: e for e in (
    CatalogEntry("groq", "Groq", "https://api.groq.com/openai/v1", "https://console.groq.com/keys", "https://console.groq.com/login",
                 "https://groq.com/terms-of-use", "https://console.groq.com/docs/rate-limits",
                 "A free plan with rate limits per model."),
    CatalogEntry("cerebras", "Cerebras", "https://api.cerebras.ai/v1", "https://cloud.cerebras.ai/platform", "https://cloud.cerebras.ai",
                 "https://www.cerebras.ai/terms-of-service", "https://inference-docs.cerebras.ai/support/rate-limits",
                 "A free tier with rate limits."),
    CatalogEntry("mistral", "Mistral", "https://api.mistral.ai/v1", "https://console.mistral.ai/api-keys", "https://console.mistral.ai",
                 "https://mistral.ai/terms", "https://docs.mistral.ai/deployment/laplateforme/tier/",
                 "A free plan with rate limits; it may ask to verify a phone number."),
    CatalogEntry("nvidia", "NVIDIA NIM", "https://integrate.api.nvidia.com/v1", "https://build.nvidia.com/settings/api-keys",
                 "https://build.nvidia.com", "https://www.nvidia.com/en-us/about-nvidia/terms-of-service/",
                 "https://build.nvidia.com/docs",
                 "Free access for development and prototyping; it may ask to verify a phone number."),
)}


class CompatAdapter(OpenAIAdapter):
    """OpenAI Chat Completions on another base URL. Errors, limit headers and request building are OpenAI's."""

    def __init__(self, entry: CatalogEntry, base_url: str | None = None):
        super().__init__(base_url or entry.base_url)
        self.entry = entry
        self.kind = entry.id
        self.limits_url = entry.limits_url

    def quota_scope(self, project_id: str | None, key_fingerprint: str = "") -> str:
        # These providers do not say whose quota a key is. Each key is taken as its own account, which is why a free
        # account needs the person to confirm it has its own legitimate owner or purpose.
        return f"{self.kind}-key:{key_fingerprint[:16]}" if key_fingerprint else "unknown"

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict, path: str = "/chat/completions") -> httpx.Request:
        return super().build_chat_request(client, api_key, body, path)

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        return [i["id"] for i in await self._listing(client, api_key)]

    async def list_model_info(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        out = []
        for m in await self._listing(client, api_key):
            ctx = m.get("context_window") or m.get("max_context_length") or m.get("context_length") or m.get("max_model_len")
            out.append({"id": m["id"], "name": m["id"], "context": int(ctx) if isinstance(ctx, (int, float)) else None,
                        "output": int(m["max_completion_tokens"]) if isinstance(m.get("max_completion_tokens"), (int, float)) else None})
        return out

    async def _listing(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        r = await client.get(f"{self.base_url}/models", headers=self.headers(api_key))
        r.raise_for_status()
        rows = [m for m in r.json().get("data", []) if isinstance(m, dict) and isinstance(m.get("id"), str)]
        rows = [m for m in rows if not any(x in m["id"].lower() for x in _NOT_CHAT)]
        return sorted(rows, key=lambda m: m["id"])
