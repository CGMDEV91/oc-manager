from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.models.provider import ProviderKind, QuotaDimension, Tier


class ModelChoice(BaseModel):
    model: str = Field(min_length=1, max_length=120)
    display_name: str | None = Field(default=None, max_length=120)
    context_limit: int | None = Field(default=None, gt=0)
    output_limit: int | None = Field(default=None, gt=0)
    cap_vision: bool | None = None
    cap_reasoning: bool | None = None
    cap_tools: bool | None = None


class AccountCreate(BaseModel):
    provider: ProviderKind = ProviderKind.gemini
    display_name: str = Field(min_length=1, max_length=120)
    slug: str | None = Field(default=None, max_length=64)
    api_key: SecretStr
    project_id: str | None = None
    tier: Tier | None = None  # Gemini only; Claude and OpenAI accounts are always paid
    legitimacy_ack: bool = False
    legitimacy_reason: str | None = Field(default=None, max_length=300,
                                          description="Legitimate owner or purpose of the account (e.g. personal vs work)")
    enabled: bool = True
    # Without a model the account is not listed in OpenCode, so the dashboard always sends one.
    model: str | None = Field(default=None, max_length=120, description="Upstream model to expose in OpenCode")
    model_display_name: str | None = Field(default=None, max_length=120, description="Name shown in OpenCode /models")
    # Several models of the same key at once, e.g. "Team Claude - Claude Haiku 4.5" and "Team Claude - Claude Sonnet 5".
    models: list[ModelChoice] = Field(default_factory=list, max_length=50)


class ProviderModelsRequest(BaseModel):
    """Lists a key's models before the account exists. The key is used once and never stored or logged."""
    provider: ProviderKind
    api_key: SecretStr


class ModelCheckRequest(BaseModel):
    """Which of these models answer for a key (one tiny request each). The key is used once and never stored."""
    provider: ProviderKind | None = None
    api_key: SecretStr | None = None
    account_id: int | None = None
    models: list[str] = Field(min_length=1, max_length=40)


class AccountUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    api_key: SecretStr | None = None
    project_id: str | None = None
    tier: Tier | None = None
    legitimacy_ack: bool | None = None
    legitimacy_reason: str | None = Field(default=None, max_length=300)
    enabled: bool | None = None
    notification_prefs: dict | None = None


class AccountOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    provider: ProviderKind
    display_name: str
    slug: str
    key_hint: str
    project_id: str | None
    project_id_verified: bool = False
    quota_scope: str
    tier: Tier
    legitimacy_ack: bool
    legitimacy_ack_at: datetime | None
    legitimacy_ack_reason: str | None
    enabled: bool
    status: str
    last_used_at: datetime | None
    last_error: str | None
    last_error_class: str | None
    recovery_at: datetime | None
    recovery_estimated: bool
    deleted: bool
    created_at: datetime


class AliasCreate(BaseModel):
    account_id: int
    upstream_model: str = Field(min_length=1, max_length=120)
    alias_id: str | None = Field(default=None, max_length=80)
    display_name: str | None = Field(default=None, max_length=120)
    context_limit: int | None = Field(default=None, gt=0)
    output_limit: int | None = Field(default=None, gt=0)
    cap_tools: bool = True
    cap_vision: bool = False
    cap_reasoning: bool = False
    enabled: bool = True


class AliasUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    upstream_model: str | None = Field(default=None, max_length=120)
    context_limit: int | None = Field(default=None, gt=0)
    output_limit: int | None = Field(default=None, gt=0)
    cap_tools: bool | None = None
    cap_vision: bool | None = None
    cap_reasoning: bool | None = None
    enabled: bool | None = None


class AliasOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    alias_id: str
    qualified_id: str
    section: str
    account_id: int
    account_name: str
    quota_scope: str
    upstream_model: str
    display_name: str
    context_limit: int
    output_limit: int
    cap_tools: bool
    cap_vision: bool
    cap_reasoning: bool
    enabled: bool
    # Whether each app can use it as configured here (the apps themselves are not inspected).
    opencode: str = "ready"         # ready | disabled | key_rejected
    claude_code: str = "ready"      # ready | disabled | key_rejected | off (translation) | unsupported


class LimitConfig(BaseModel):
    """A limit configured by hand for (account, model, dimension). Limits change: link the official page."""
    model: str = Field(min_length=1, max_length=120)
    dimension: QuotaDimension
    limit: int | None = Field(default=None, gt=0, description="null removes the configured limit")
    limits_url: str | None = Field(default=None, max_length=300)
