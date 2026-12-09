from app.config import Settings
from app.models.provider import ProviderKind
from app.providers.base import ProviderAdapter
from app.providers.anthropic import AnthropicAdapter
from app.providers.compat import CATALOG, CompatAdapter
from app.providers.gemini import GeminiAdapter
from app.providers.openai import OpenAIAdapter
from app.providers.openrouter import OpenRouterAdapter

_ADAPTERS: dict[ProviderKind, ProviderAdapter] = {}


def configure_adapters(settings: Settings) -> None:
    _ADAPTERS.clear()
    _ADAPTERS[ProviderKind.gemini] = GeminiAdapter(settings.gemini_base_url)
    _ADAPTERS[ProviderKind.anthropic] = AnthropicAdapter(settings.anthropic_base_url)
    _ADAPTERS[ProviderKind.openai] = OpenAIAdapter(settings.openai_base_url)
    _ADAPTERS[ProviderKind.openrouter] = OpenRouterAdapter(settings.openrouter_base_url)
    for entry in CATALOG.values():   # tests point these at a fake upstream through compat_base_urls
        _ADAPTERS[ProviderKind(entry.id)] = CompatAdapter(entry, settings.compat_base_urls.get(entry.id))


def get_adapter(kind: ProviderKind | str) -> ProviderAdapter:
    return _ADAPTERS[ProviderKind(kind)]
