"""Which OpenCode provider ("section" in /models) each model goes to (ADR-023).

Gemini accounts (any tier) keep the original `free-accounts` provider, so existing model IDs never change.
Claude and OpenAI use OpenCode's native SDK packages against the proxy, so no format is translated.
OpenRouter (ADR-024) gets two sections, free and paid models, both on the /openrouter/v1 route.
"""
from dataclasses import dataclass

from app.config import Settings
from app.models.provider import ProviderKind


@dataclass(frozen=True)
class Section:
    provider_id: str
    name: str
    path: str        # proxy path OpenCode calls (baseURL = public_base_url + path)
    npm: str         # OpenCode 1.x (V1) package
    package: str     # OpenCode 2.x (V2) package, checked with OpenCode 2.4.5 (research §8)


AUTOSWITCH = Section("fam-autoswitch", "OpenCode Harbor", "/autoswitch/v1", "@ai-sdk/openai-compatible",
                     "@opencode/ai/providers/openai-compatible")


def section_for(settings: Settings, provider: ProviderKind | str, upstream_model: str | None = None) -> Section:
    provider = ProviderKind(provider)
    if provider == ProviderKind.openrouter:
        # Free and paid models in separate sections, so the price is visible in /models. Same proxy route.
        from app.providers.openrouter import is_free_model
        if upstream_model and is_free_model(upstream_model):
            return Section("fam-openrouter-free", "OCH - OpenRouter Free", "/openrouter/v1", "@ai-sdk/openai-compatible",
                           "@opencode/ai/providers/openai-compatible")
        return Section("fam-openrouter", "OCH - OpenRouter", "/openrouter/v1", "@ai-sdk/openai-compatible",
                       "@opencode/ai/providers/openai-compatible")
    from app.providers.compat import CATALOG
    if provider.value in CATALOG:   # one section and one route per catalog provider
        return Section(f"fam-{provider.value}", f"OCH - {CATALOG[provider.value].name}", f"/p/{provider.value}/v1",
                       "@ai-sdk/openai-compatible", "@opencode/ai/providers/openai-compatible")
    if provider == ProviderKind.anthropic:
        return Section("fam-claude", "OCH - Claude", "/anthropic/v1", "@ai-sdk/anthropic", "@opencode/ai/providers/anthropic")
    if provider == ProviderKind.openai:
        return Section("fam-openai", "OCH - OpenAI (Codex)", "/openai/v1", "@ai-sdk/openai", "@opencode/ai/providers/openai")
    return Section(settings.opencode_provider_id, settings.opencode_provider_name, "/v1", "@ai-sdk/openai-compatible",
                   "@opencode/ai/providers/openai-compatible")


def of_alias(settings: Settings, alias) -> Section:
    return section_for(settings, alias.account.provider, alias.upstream_model)


def qualified(settings: Settings, alias) -> str:
    """The ID OpenCode shows for a model: <section>/<alias>."""
    return f"{of_alias(settings, alias).provider_id}/{alias.alias_id}"
