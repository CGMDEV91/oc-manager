import enum


class ProviderKind(str, enum.Enum):
    gemini = "gemini"
    anthropic = "anthropic"   # Claude, Messages API with an API key (ADR-023)
    openai = "openai"         # OpenAI / Codex, Responses API with an API key (ADR-023)
    openrouter = "openrouter" # OpenRouter, Chat Completions with an API key (ADR-024)
    # Free-tier providers with an OpenAI-compatible Chat Completions API, described in providers/compat.py (0.13.0).
    groq = "groq"
    cerebras = "cerebras"
    mistral = "mistral"
    nvidia = "nvidia"
    cohere = "cohere"
    zai = "zai"
    huggingface = "huggingface"
    ollama = "ollama"
    llm7 = "llm7"
    kilo = "kilo"
    pollinations = "pollinations"
    cloudflare = "cloudflare"
    vercel = "vercel"


class Tier(str, enum.Enum):
    free = "free"
    paid = "paid"


class AccountStatus(str, enum.Enum):
    available = "available"
    limited = "limited"
    auth_failed = "auth_failed"
    error = "error"
    disabled = "disabled"


class ErrorClass(str, enum.Enum):
    rate_limit_minute = "rate_limit_minute"
    daily_limit = "daily_limit"
    monthly_limit = "monthly_limit"
    quota_exhausted = "quota_exhausted"
    auth_error = "auth_error"
    model_unavailable = "model_unavailable"
    context_too_long = "context_too_long"
    network_error = "network_error"
    upstream_error = "upstream_error"


class QuotaDimension(str, enum.Enum):
    rpm = "rpm"
    tpm = "tpm"
    rpd = "rpd"
    tpd = "tpd"
    monthly = "monthly"


class QuotaSource(str, enum.Enum):
    provider = "provider"
    configured = "configured"
    local_estimate = "local_estimate"
