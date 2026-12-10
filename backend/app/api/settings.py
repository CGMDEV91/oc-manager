import json
import re
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings, get_cipher
from app.config import Settings
from app.database import get_db
from app.models import NotificationKind
from app.security.auth import require_admin
from app.security.crypto import CredentialCipher
from app.services import backup, opencode_sync, retention, ui_settings
from app.utils import utcnow

router = APIRouter(prefix="/api", tags=["settings"], dependencies=[Depends(require_admin)])


class SettingsUpdate(BaseModel):
    opencode_format: Literal["auto", "v1", "v2", ""] | None = Field(None, description="'' restores the env value")
    opencode_config_filename: str | None = None
    quota_thresholds: list[int] | None = None
    muted_kinds: list[NotificationKind] | None = None
    office_plugin: bool | None = Field(None, description="takes effect on the next OpenCode sync")
    claude_bridge: bool | None = None
    external_usage: bool | None = Field(None, description="count the tokens of models outside this app")
    auto_switch_free: bool | None = Field(None, description="switch to another FREE account when one is limited")
    autoswitch_order: list[int] | None = Field(None, description="account ids in the order Autoswitch tries them")
    autoswitch_excluded: list[int] | None = Field(None, description="account ids Autoswitch must not use")
    autoswitch_smart: bool | None = Field(None, description="order by success, speed and quota left")
    autoswitch_note: bool | None = Field(None, description="tell the new model when Autoswitch moves a conversation")
    repair_tool_calls: bool | None = Field(None, description="turn tool calls written as text into real ones")
    log_retention: Literal["session", "7d", "30d"] | None = Field(None, description="how long Logs keeps entries")
    claude_plan_side: Literal["auto", "wsl", "windows", "linux", "mac"] | None = Field(
        None, description="where the Claude plan's usage shown is read: the freshest, or one side's Claude Code")
    codex_plan_side: Literal["auto", "wsl", "windows", "linux", "mac"] | None = Field(
        None, description="where the ChatGPT plan's usage shown is read: the freshest, or one side's Codex")

    @field_validator("opencode_config_filename")
    @classmethod
    def _filename(cls, v):
        if v and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,60}\.json", v):
            raise ValueError("A plain file name ending in .json (no folders)")
        return v

    @field_validator("quota_thresholds")
    @classmethod
    def _thresholds(cls, v):
        if v is not None and (not v or any(t < 1 or t > 100 for t in v)):
            raise ValueError("Thresholds are percentages between 1 and 100")
        return sorted(set(v)) if v else v


def _current(settings: Settings, db: Session) -> dict:
    stored = ui_settings.load(db)
    fmt, source = opencode_sync.detect_format(settings)
    return {"host": settings.host, "port": settings.port, "public_base_url": settings.public_base_url,
            "timezone": settings.timezone, "limit_error_status_long": settings.limit_error_status_long,
            "webhook_enabled": settings.webhook_enabled, "frontend_origin": settings.frontend_origin,
            "opencode_config_path": str(settings.opencode_config_path.expanduser()),
            "opencode_config_filename": settings.opencode_config_path.name,
            "opencode_format": stored.get("opencode_format") or "", "effective_format": fmt, "format_source": source,
            "quota_thresholds": settings.quota_thresholds, "office_plugin": settings.office_plugin,
            "claude_bridge": settings.claude_bridge, "external_usage": settings.external_usage,
            "auto_switch_free": settings.auto_switch_free, "autoswitch_order": settings.autoswitch_order,
            "autoswitch_excluded": settings.autoswitch_excluded, "autoswitch_smart": settings.autoswitch_smart,
            "autoswitch_note": settings.autoswitch_note, "repair_tool_calls": settings.repair_tool_calls,
            "muted_kinds": stored.get("muted_kinds", []),
            "claude_plan_side": stored.get("claude_plan_side", "auto"), "codex_plan_side": stored.get("codex_plan_side", "auto"),
            "log_retention": retention.mode_of(db),
            "notification_kinds": [k.value for k in NotificationKind]}


_SAFE_PATH = re.compile(r"/[A-Za-z0-9 _.+@()/-]{1,300}")   # it is written into scripts: nothing a shell reads


@router.get("/claude/launcher")
def launcher_info(settings: Settings = Depends(get_app_settings)):
    """Where the app lives on the computer, as `och` noted it. {} until it has run once."""
    try:
        info = json.loads((settings.opencode_config_path.expanduser().parent / "app.json").read_text())
        folder, node, distro = str(info["dir"]), str(info["node"]), str(info.get("distro") or "")
    except (OSError, ValueError, KeyError, TypeError):
        return {}
    if not (_SAFE_PATH.fullmatch(folder) and _SAFE_PATH.fullmatch(node) and re.fullmatch(r"[A-Za-z0-9_.-]{0,60}", distro)):
        return {}
    return {"dir": folder, "node": node, "distro": distro}


@router.get("/settings")
def read_settings(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    return _current(settings, db)


@router.put("/settings")
def update_settings(payload: SettingsUpdate, request: Request, db: Session = Depends(get_db),
                    settings: Settings = Depends(get_app_settings)):
    values = payload.model_dump(exclude_unset=True, exclude_none=True, mode="json")
    stored = ui_settings.save(db, values)
    ui_settings.apply(settings, stored, request.app.state.setting_defaults)
    return _current(settings, db)


@router.get("/autoswitch/scores")
def autoswitch_scores(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """The free models Autoswitch can use, in the order it would try them now, with the smart score of each."""
    from app.services import autoswitch, autoswitch_score
    found = autoswitch.pool(db, False, False, set(), set(), settings.autoswitch_order, settings.autoswitch_excluded,
                            settings.autoswitch_smart)
    score = autoswitch_score.scores(db, found)
    return [{"alias_id": a.alias_id, "display_name": a.display_name, "account": a.account.display_name, **score[a.id]}
            for a in found]


@router.get("/autoswitch/recent")
def autoswitch_recent(client: str | None = None):
    """The last accounts and models that answered for Autoswitch (kept in memory, newest last)."""
    from app.services import autoswitch_score
    return autoswitch_score.recent(client)


@router.get("/opencode/preview")
def preview(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    cfg, fmt, src = opencode_sync.preview(db, settings)
    return {"format": fmt, "format_source": src, "path": str(settings.opencode_config_path.expanduser()), "config": cfg}


@router.post("/opencode/sync")
def sync(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    return opencode_sync.sync(db, settings).as_dict()


@router.post("/backup/export")
def export_backup(db: Session = Depends(get_db), cipher: CredentialCipher = Depends(get_cipher)):
    """All data, encrypted as a whole with OCH_MASTER_KEY. Credentials stay individually encrypted inside."""
    return Response(content=backup.export_blob(db, cipher), media_type="application/octet-stream",
                    headers={"content-disposition": f'attachment; filename="och-backup-{utcnow():%Y%m%d-%H%M%S}.enc"'})
