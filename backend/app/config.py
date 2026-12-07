"""Application settings, read from environment variables (prefix FAM_)."""
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FAM_", env_file=".env", extra="ignore")

    # Secrets — never logged, never returned by the API.
    master_key: SecretStr = Field(..., description="Fernet key used to encrypt provider credentials")
    api_token: SecretStr = Field(..., description="Local token OpenCode sends as API key to /v1/*")
    admin_token: SecretStr = Field(..., description="Bearer token for the management API (/api/*)")

    db_url: str = "sqlite:///./data/fam.db"
    host: str = "127.0.0.1"
    port: int = 8787
    # URL OpenCode uses to reach the proxy (may differ from bind host inside Docker).
    public_base_url: str = "http://127.0.0.1:8787"

    timezone: str = "Europe/Madrid"
    # ADR-004: HTTP status for long limits (daily/monthly/exhausted). 429 makes OpenCode retry/hang.
    limit_error_status_long: int = 403

    @field_validator("limit_error_status_long")
    @classmethod
    def _long_status(cls, v: int) -> int:
        if v not in (402, 403, 429):
            raise ValueError("FAM_LIMIT_ERROR_STATUS_LONG must be 402, 403 or 429")
        return v

    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    anthropic_base_url: str = "https://api.anthropic.com/v1"
    openai_base_url: str = "https://api.openai.com/v1"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    # Public model catalogue OpenCode itself uses; only read for context/output limits the provider does not report.
    models_catalog_url: str = "https://models.dev/api.json"
    # Official MCP Registry, read only when the Store page is used.
    mcp_registry_url: str = "https://registry.modelcontextprotocol.io"
    gemini_pricing_url: str = "https://ai.google.dev/gemini-api/docs/pricing.md.txt"
    upstream_timeout_s: float = 300.0

    opencode_config_path: Path = Path("~/.config/opencode-accounts-manager/opencode.json")
    opencode_global_config_dir: Path = Path("~/.config/opencode")
    # Folder of the generated config as OpenCode sees it (differs inside Docker). Empty = same as here.
    opencode_host_config_dir: str = ""
    # Optional second copy for another OpenCode install (e.g. Windows when the server runs in WSL),
    # built with that install's own provider filters. Empty = disabled.
    opencode_extra_config_path: str = ""
    opencode_extra_global_config_dir: str = ""
    opencode_extra_host_config_dir: str = ""    # where that copy lives, to point it at the installed skills
    # Folders OpenCode may use outside the open project without asking (';' separated; empty = keep asking).
    opencode_allowed_dirs: str = ""
    opencode_extra_allowed_dirs: str = ""   # same, for the second copy (that side's path syntax)
    opencode_format: Literal["auto", "v1", "v2"] = "auto"
    # Own bundles (ADR-040): the projects folder as the user sees it (empty = not set up), and where it is mounted here.
    projects_host_dir: str = ""
    projects_dir: Path = Path("/projects")
    claude_models: list[str] = Field(default_factory=list)   # non-Claude models the user enabled for Claude Code
    claude_bridge: bool = False   # translate for Claude Code on non-Claude models (ADR-034)
    office_plugin: bool = True               # add the Office tab's plugin to the generated config
    opencode_bin: str = "opencode"
    opencode_provider_id: str = "free-accounts"
    opencode_provider_name: str = "Free Accounts"

    store_prompts: bool = False  # rule 8: prompts are never stored by default

    # Phase 2: quota tracking, recovery and notifications.
    quota_thresholds: list[int] = [80, 95]            # % of a KNOWN limit (never of an estimate)
    recovery_interval_s: int = 30                     # 0 disables the background recovery task
    recovery_probe: bool = True                       # GET /models before declaring an account recovered
    model_discovery_interval_s: int = 6 * 3600        # 0 disables upstream model discovery
    webhook_enabled: bool = False                     # WebhookNotifier is prepared but off by default
    webhook_url: str = ""

    # Phase 3: dashboard.
    frontend_origin: str = "http://127.0.0.1:8788"    # the only origin CORS allows
    session_ttl_s: int = 12 * 3600
    # Host header allow-list (blocks DNS rebinding). The host of public_base_url is added automatically.
    allowed_hosts: list[str] = ["127.0.0.1", "localhost", "fam-backend"]
    dashboard_host: str = "oc-manager.localhost"     # local name of the dashboard, also allowed as Host
    cookie_secure: bool = False                       # set true if served over HTTPS


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
