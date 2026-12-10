"""Application settings, read from environment variables (prefix OCH_; OCM_ and FAM_ are read too until 1.0)."""
import os
from collections.abc import MutableMapping
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="OCH_", env_file=".env", extra="ignore")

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
            raise ValueError("OCH_LIMIT_ERROR_STATUS_LONG must be 402, 403 or 429")
        return v

    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    anthropic_base_url: str = "https://api.anthropic.com/v1"
    openai_base_url: str = "https://api.openai.com/v1"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    compat_base_urls: dict[str, str] = Field(default_factory=dict)   # id -> URL, for tests (see providers/compat.py)
    # Public model catalogue OpenCode itself uses; only read for context/output limits the provider does not report.
    models_catalog_url: str = "https://models.dev/api.json"
    # Official MCP Registry, read only when the Store page is used.
    mcp_registry_url: str = "https://registry.modelcontextprotocol.io"
    gemini_pricing_url: str = "https://ai.google.dev/gemini-api/docs/pricing.md.txt"
    vercel_models_url: str = "https://vercel.com/ai-gateway/models"
    # Host used for "localhost" in the address of the person's own OpenCode providers. Empty: host.docker.internal
    # inside Docker (the providers listen on the computer, not in the container), localhost otherwise.
    own_provider_localhost: str = ""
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
    # Count the tokens of models outside this app (own Claude subscription, OpenCode's own providers). None: not asked.
    external_usage: bool | None = None
    # Switch to another FREE account when a free one hits a limit (opt-in, never to or from a paid one).
    auto_switch_free: bool = False
    autoswitch_order: list[int] = Field(default_factory=list)      # account ids, first tried first; others follow by id
    autoswitch_excluded: list[int] = Field(default_factory=list)   # account ids left out of Autoswitch
    autoswitch_smart: bool = False           # Autoswitch order by success, speed and quota left instead of the person's order
    autoswitch_note: bool = False            # one system line for the new model when Autoswitch moves a conversation
    repair_tool_calls: bool = True           # tool calls written as text become real tool calls (ADR-046)
    office_plugin: bool = True               # add the Office tab's plugin to the generated config
    opencode_bin: str = "opencode"
    opencode_provider_id: str = "free-accounts"
    opencode_provider_name: str = "OCH - Gemini"
    # Variable the generated config reads the proxy token from. `och start` sets it to the old name when it
    # could not give OpenCode's environment the new one (0.4.0 rename).
    opencode_token_env: str = "OCH_API_TOKEN"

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
    allowed_hosts: list[str] = ["127.0.0.1", "localhost", "och-backend", "ocm-backend"]
    dashboard_host: str = "och.localhost"     # local name of the dashboard, also allowed as Host
    cookie_secure: bool = False                       # set true if served over HTTPS

    # Remote access (off until turned on in the Remote page).
    remote_relay_url: str = "https://opencodeharbor.dev"                        # the OpenCode Harbor website, prefilled in the Remote page
    remote_target: str = "http://och-frontend:80"     # the dashboard as this container reaches it; never the proxy


PREFIX = "OCH_"
LEGACY_PREFIXES = ("OCM_", "FAM_")   # OCM_ before 0.15.0 (OpenCode Harbor), FAM_ before 0.4.0


def apply_legacy_env(environ: MutableMapping[str, str]) -> list[str]:
    """Each OCM_X or FAM_X without an OCH_X is read as OCH_X, so a .env written before the rename still works until
    `och start` renames it. Returns the names it filled in (not the token variable it chooses)."""
    filled = []
    for legacy in LEGACY_PREFIXES:          # OCM_ wins over FAM_, as it was the newer name
        for name, value in list(environ.items()):
            new = PREFIX + name[len(legacy):]
            if name.startswith(legacy) and new not in environ:
                environ[new] = value
                filled.append(new)
    # Not renamed yet: OpenCode's environment still has only the old token name.
    if "OCH_API_TOKEN" in filled and "OCH_OPENCODE_TOKEN_ENV" not in environ:
        environ["OCH_OPENCODE_TOKEN_ENV"] = "OCM_API_TOKEN" if "OCM_API_TOKEN" in environ else "FAM_API_TOKEN"
    return filled


@lru_cache
def get_settings() -> Settings:
    apply_legacy_env(os.environ)
    return Settings()  # type: ignore[call-arg]
