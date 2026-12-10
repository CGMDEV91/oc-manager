"""Free-tier providers that speak the OpenAI Chat Completions API, described as data (0.13.0).

Adding one is an entry in CATALOG, a ProviderKind member, and a guide in the dashboard: the adapter is shared. Nothing
here states a free limit: they change without notice, so the account's limit is read from the provider's own response
headers when it sends them, or set by hand, and the guides point to the provider's page for the current ones.
"""
import asyncio
import time
from dataclasses import dataclass

import httpx

from app.providers.base import ConnectionTestResult
from app.providers.openai import OpenAIAdapter
from app.services.error_classifier import network_error

# Models of an account that are not for chat (the lists also hold speech, embeddings, moderation and guard models).
# Providers that refuse earlier reasoning sent back in the history.
NO_REASONING_HISTORY = {"groq"}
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
    timeout_s: float | None = None    # some think for long before the first byte (Z.ai) or queue (Ollama Cloud)
    models_url: str | None = None     # a listing outside the OpenAI routes (Cohere's own /v1/models)
    fixed_models: tuple[str, ...] = ()   # offered when the provider has no listing (Z.ai's free Flash models)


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
    # 0.21.0, each checked against the provider's own docs in 2026-12; free tiers change, the guides link the current page.
    CatalogEntry("cohere", "Cohere", "https://api.cohere.ai/compatibility/v1", "https://dashboard.cohere.com/api-keys",
                 "https://dashboard.cohere.com", "https://cohere.com/terms-of-use", "https://docs.cohere.com/docs/rate-limits",
                 "A trial key, free with a monthly cap on calls; trial keys are not for production use.",
                 models_url="https://api.cohere.com/v1/models?endpoint=chat&page_size=1000"),
    CatalogEntry("zai", "Z.ai", "https://api.z.ai/api/paas/v4", "https://z.ai/manage-apikey/apikey-list", "https://z.ai",
                 "https://docs.z.ai/legal-agreement/terms-of-use", "https://docs.z.ai/guides/overview/pricing",
                 "The GLM Flash models are free; the others are paid. They think before answering, so the first word takes a while.",
                 timeout_s=60, fixed_models=("glm-4.7-flash", "glm-4.5-flash")),
    CatalogEntry("huggingface", "Hugging Face", "https://router.huggingface.co/v1", "https://huggingface.co/settings/tokens",
                 "https://huggingface.co/join", "https://huggingface.co/terms-of-service",
                 "https://huggingface.co/docs/inference-providers/pricing",
                 "A small monthly credit on the free plan (cents); once it is spent, free accounts stop until next month."),
    CatalogEntry("ollama", "Ollama Cloud", "https://ollama.com/v1", "https://ollama.com/settings/keys", "https://ollama.com/signup",
                 "https://ollama.com/terms", "https://ollama.com/pricing",
                 "A free plan measured in GPU time, with limits per session (5 hours) and per week; some models need a paid plan.",
                 timeout_s=120),
    CatalogEntry("llm7", "LLM7", "https://api.llm7.io/v1", "https://token.llm7.io", "https://token.llm7.io",
                 "https://llm7.io", "https://docs.llm7.io",
                 "A free token from your email gives higher limits; it is a shared community service, so limits are not guaranteed."),
    CatalogEntry("kilo", "Kilo Gateway", "https://api.kilo.ai/api/gateway", "https://app.kilo.ai", "https://app.kilo.ai",
                 "https://kilo.ai/terms", "https://kilo.ai/docs/gateway",
                 "A free plan with the models marked :free; the others use credit you buy."),
    CatalogEntry("pollinations", "Pollinations", "https://gen.pollinations.ai/v1", "https://enter.pollinations.ai",
                 "https://enter.pollinations.ai", "https://pollinations.ai/terms", "https://enter.pollinations.ai",
                 "Free text models with a key from enter.pollinations.ai, limited by its own credit system."),
    CatalogEntry("vercel", "Vercel AI Gateway", "https://ai-gateway.vercel.sh/v1", "https://vercel.com/~/ai-gateway/api-keys",
                 "https://vercel.com/signup", "https://vercel.com/legal/terms", "https://vercel.com/docs/ai-gateway/pricing",
                 "A monthly free credit for a subset of models, rate limited per model; buying credits ends the free credit. No markup on tokens."),
    CatalogEntry("cloudflare", "Cloudflare Workers AI", "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
                 "https://dash.cloudflare.com/profile/api-tokens", "https://dash.cloudflare.com/sign-up",
                 "https://www.cloudflare.com/website-terms/", "https://developers.cloudflare.com/workers-ai/platform/pricing/",
                 "A daily free allocation (Neurons) that resets at 00:00 UTC. The token needs the Workers AI permission."),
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
        if self.entry.id in NO_REASONING_HISTORY and isinstance(body.get("messages"), list):
            # OpenCode sends earlier reasoning back as reasoning_content; Groq refuses the whole request for it (400).
            body = {**body, "messages": [{k: v for k, v in m.items() if k not in ("reasoning_content", "reasoning", "reasoning_details")}
                                         if isinstance(m, dict) and m.get("role") == "assistant" else m for m in body["messages"]]}
        request = super().build_chat_request(client, api_key, body, path)
        if self.entry.timeout_s:
            request.extensions["timeout"] = httpx.Timeout(self.entry.timeout_s, connect=10.0).as_dict()
        return request

    async def list_models(self, client: httpx.AsyncClient, api_key: str) -> list[str]:
        return [i["id"] for i in await self._listing(client, api_key)]

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        """GET /models/{model}, or the listing for providers without that route."""
        result = await super().test_connection(client, api_key, model)
        if result.ok or result.error is None or result.error.upstream_status not in (404, 405):
            return result
        t0 = time.monotonic()
        try:
            found = model in await self.list_models(client, api_key)
        except httpx.HTTPError as exc:
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model, network_error(exc))
        return ConnectionTestResult(True, int((time.monotonic() - t0) * 1000), model) if found else result

    async def list_model_info(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        out = []
        for m in await self._listing(client, api_key):
            ctx = m.get("context_window") or m.get("max_context_length") or m.get("context_length") or m.get("max_model_len")
            out_max = m.get("max_completion_tokens") if isinstance(m.get("max_completion_tokens"), (int, float)) else m.get("max_tokens")
            info = {"id": m["id"], "name": m["id"], "context": int(ctx) if isinstance(ctx, (int, float)) and ctx else None,
                    "output": int(out_max) if isinstance(out_max, (int, float)) and out_max else None}
            if self.entry.id == "vercel":   # its listing carries tags and a price per token for each model
                tags = m.get("tags") or []
                info.update(name=m.get("name") or m["id"], vision="vision" in tags, reasoning="reasoning" in tags, tools="tool-use" in tags)
                for key, field in (("price_in", "input"), ("price_out", "output")):
                    try:
                        info[key] = round(float((m.get("pricing") or {})[field]) * 1_000_000, 4)
                    except (KeyError, TypeError, ValueError):
                        pass
            # Two providers say in their own listing which models their free plan includes.
            if self.entry.id == "kilo" and "isFree" in m:
                info["free_tier"] = bool(m["isFree"]) or m["id"].endswith(":free")
            elif self.entry.id == "pollinations" and "paid_only" in m:
                info["free_tier"] = not m["paid_only"]
            out.append(info)
        if self.entry.id == "ollama":
            await _ollama_details(client, self.base_url.removesuffix("/v1"), out)
        return out

    async def _listing(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        r = await client.get(self.entry.models_url or f"{self.base_url}/models", headers=self.headers(api_key))
        if r.status_code in (404, 405) and self.entry.fixed_models:
            return [{"id": m} for m in self.entry.fixed_models]
        r.raise_for_status()
        data = r.json()
        rows = data.get("data") or [{**m, "id": m.get("name")} for m in data.get("models") or [] if isinstance(m, dict)]
        rows = [m for m in rows if isinstance(m, dict) and isinstance(m.get("id"), str)]
        rows = [m for m in rows if not any(x in m["id"].lower() for x in _NOT_CHAT)]
        rows = [m for m in rows if m.get("type") in (None, "language")]   # Vercel also lists image, video and voice models
        return sorted(rows, key=lambda m: m["id"])


class CloudflareAdapter(CompatAdapter):
    """Workers AI: the base URL carries the Cloudflare account id. The dashboard stores it with the token as
    "<account_id>:<api_token>" (the account id is not secret, but every request needs both)."""

    @staticmethod
    def _split(api_key: str) -> tuple[str, str]:
        account, sep, token = api_key.partition(":")
        if not sep or not account or not token:
            raise ValueError("Cloudflare needs the account id and the API token")
        return account, token

    def _base(self, api_key: str) -> str:
        return self.base_url.replace("{account_id}", self._split(api_key)[0])

    def headers(self, api_key: str) -> dict:
        return super().headers(self._split(api_key)[1] if ":" in api_key else api_key)

    def build_chat_request(self, client: httpx.AsyncClient, api_key: str, body: dict, path: str = "/chat/completions") -> httpx.Request:
        return client.build_request("POST", f"{self._base(api_key)}{path}", json=body, headers=self.headers(api_key))

    async def _listing(self, client: httpx.AsyncClient, api_key: str) -> list[dict]:
        # Workers AI has no OpenAI model list: its own search, text generation models only.
        root = self._base(api_key).rsplit("/ai/v1", 1)[0]
        r = await client.get(f"{root}/ai/models/search", params={"task": "Text Generation", "per_page": 1000},
                             headers=self.headers(api_key))
        r.raise_for_status()
        rows = [{"id": m["name"], **{p["property_id"]: p.get("value") for p in m.get("properties") or [] if isinstance(p, dict) and "property_id" in p}}
                for m in r.json().get("result") or [] if isinstance(m, dict) and isinstance(m.get("name"), str)]
        return sorted(rows, key=lambda m: m["id"])

    async def test_connection(self, client: httpx.AsyncClient, api_key: str, model: str) -> ConnectionTestResult:
        t0 = time.monotonic()
        try:
            found = model in await self.list_models(client, api_key)
        except httpx.HTTPStatusError as exc:
            r = exc.response
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model,
                                        self.classify_error(r.status_code, r.content, dict(r.headers)))
        except (httpx.HTTPError, ValueError) as exc:
            return ConnectionTestResult(False, int((time.monotonic() - t0) * 1000), model, network_error(exc))
        return ConnectionTestResult(found, int((time.monotonic() - t0) * 1000), model)


def adapter_for(entry: CatalogEntry, base_url: str | None = None) -> CompatAdapter:
    return (CloudflareAdapter if entry.id == "cloudflare" else CompatAdapter)(entry, base_url)


OLLAMA_OUTPUT = 32768   # Ollama has no separate output cap: a model writes until its context is full


async def _ollama_details(client: httpx.AsyncClient, root: str, models: list[dict]) -> None:
    """Ollama's OpenAI listing has no sizes, but its own API tells each model's context and what it can do
    (/api/tags and /api/show answer without a key). Whatever it does not answer is left unknown."""
    try:
        r = await client.get(f"{root}/api/tags", timeout=10)
        caps = {m.get("name"): m.get("capabilities") or [] for m in r.json().get("models") or [] if isinstance(m, dict)}
    except (httpx.HTTPError, ValueError, AttributeError):
        caps = {}
    gate = asyncio.Semaphore(8)

    async def show(m: dict) -> None:
        if m["id"] in caps:
            c = caps[m["id"]]
            m.update(tools="tools" in c, vision="vision" in c, reasoning="thinking" in c)
        if m.get("context"):
            return
        async with gate:
            try:
                r = await client.post(f"{root}/api/show", json={"model": m["id"]}, timeout=10)
                info = r.json().get("model_info") or {} if r.status_code == 200 else {}
            except (httpx.HTTPError, ValueError, AttributeError):
                return
        ctx = next((v for k, v in info.items() if k.endswith("context_length") and isinstance(v, int) and v > 0), None)
        if ctx:
            m["context"], m["output"] = ctx, m.get("output") or min(OLLAMA_OUTPUT, ctx)

    await asyncio.gather(*(show(m) for m in models))
