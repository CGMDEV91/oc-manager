"""Which OpenCode provider ("section" in /models) each model goes to (ADR-023).

Gemini accounts (any tier) keep the original `free-accounts` provider, so existing model IDs never change.
Claude and OpenAI use OpenCode's native SDK packages against the proxy, so no format is translated.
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
    package: str     # OpenCode 2.x (V2) package; not verified until 2.x is installed (research §1.1)


def section_for(settings: Settings, provider: ProviderKind | str) -> Section:
    provider = ProviderKind(provider)
    if provider == ProviderKind.anthropic:
        return Section("fam-claude", "Claude", "/anthropic/v1", "@ai-sdk/anthropic", "@opencode/ai/providers/anthropic")
    if provider == ProviderKind.openai:
        return Section("fam-openai", "OpenAI (Codex)", "/openai/v1", "@ai-sdk/openai", "@opencode/ai/providers/openai")
    return Section(settings.opencode_provider_id, settings.opencode_provider_name, "/v1", "@ai-sdk/openai-compatible",
                   "@opencode/ai/providers/openai-compatible")


def of_alias(settings: Settings, alias) -> Section:
    return section_for(settings, alias.account.provider)


def qualified(settings: Settings, alias) -> str:
    """The ID OpenCode shows for a model: <section>/<alias>."""
    return f"{of_alias(settings, alias).provider_id}/{alias.alias_id}"
