"""Settings editable from the dashboard, persisted in app_settings and applied over the env settings."""
from pathlib import Path

from sqlalchemy.orm import Session

from app.config import Settings
from app.models import AppSetting

KEY = "ui_settings"


def load(session: Session) -> dict:
    row = session.get(AppSetting, KEY)
    return dict(row.value) if row and isinstance(row.value, dict) else {}


def apply(settings: Settings, stored: dict, defaults: dict) -> None:
    settings.opencode_format = stored.get("opencode_format") or defaults["opencode_format"]
    base: Path = defaults["opencode_config_path"]
    # Only the file name is editable: the dashboard must not be able to write anywhere on disk.
    settings.opencode_config_path = base.with_name(stored.get("opencode_config_filename") or base.name)
    settings.quota_thresholds = stored.get("quota_thresholds") or defaults["quota_thresholds"]
    settings.office_plugin = stored.get("office_plugin", defaults["office_plugin"])
    # Older installs kept one chosen model instead of a list: it stays enabled.
    older = [stored["claude_model"]] if stored.get("claude_model") else defaults["claude_models"]
    settings.claude_models = list(stored.get("claude_models", older))
    settings.claude_bridge = stored.get("claude_bridge", defaults["claude_bridge"])
    settings.external_usage = stored.get("external_usage", defaults["external_usage"])
    settings.auto_switch_free = stored.get("auto_switch_free", defaults["auto_switch_free"])
    settings.autoswitch_order = list(stored.get("autoswitch_order", defaults["autoswitch_order"]))
    settings.autoswitch_excluded = list(stored.get("autoswitch_excluded", defaults["autoswitch_excluded"]))
    for key in ("autoswitch_smart", "autoswitch_note", "repair_tool_calls"):
        setattr(settings, key, bool(stored.get(key, defaults[key])))


def defaults_from(settings: Settings) -> dict:
    return {"opencode_format": settings.opencode_format, "opencode_config_path": settings.opencode_config_path,
            "quota_thresholds": list(settings.quota_thresholds), "office_plugin": settings.office_plugin,
            "claude_bridge": settings.claude_bridge, "external_usage": settings.external_usage, "claude_models": list(settings.claude_models),
            "auto_switch_free": settings.auto_switch_free, "autoswitch_order": list(settings.autoswitch_order),
            "autoswitch_excluded": list(settings.autoswitch_excluded), "autoswitch_smart": settings.autoswitch_smart,
            "autoswitch_note": settings.autoswitch_note, "repair_tool_calls": settings.repair_tool_calls}


def save(session: Session, values: dict) -> dict:
    row = session.get(AppSetting, KEY)
    if row is None:
        row = AppSetting(key=KEY, value={})
        session.add(row)
    row.value = {**(row.value or {}), **values}
    session.flush()
    return row.value
