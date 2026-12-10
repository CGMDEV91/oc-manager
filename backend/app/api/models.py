from fastapi import Request, APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.api.schemas import AliasCreate, AliasOut, AliasUpdate
from app.config import Settings
from app.database import get_db
from app.models import Account, ModelAlias, NotificationKind, Severity
from app.models.provider import AccountStatus
from app.security.auth import require_admin
from app.services import ui_settings, account_manager, model_catalog, model_names, model_registry, notification_service, opencode_sync, openrouter_limits, sections
from app.services.account_manager import slugify
from app.services.model_registry import ALIAS_RE, KNOWN_MODEL_LIMITS

router = APIRouter(prefix="/api/aliases", tags=["models"], dependencies=[Depends(require_admin)])


def readiness(a: ModelAlias, settings: Settings) -> dict:
    if not a.enabled or not a.account.enabled:
        base = "disabled"
    elif a.account.status == AccountStatus.auth_failed:
        base = "key_rejected"
    else:
        base = "ready"
    claude = base
    provider = a.account.provider.value
    if base == "ready" and provider != "anthropic":
        if provider == "openai" and "codex" in a.upstream_model:
            claude = "unsupported"
        elif not (settings.claude_bridge and a.alias_id in settings.claude_models):
            claude = "off"
    return {"opencode": base, "claude_code": claude}


def to_out(a: ModelAlias, settings: Settings) -> AliasOut:
    return AliasOut(**readiness(a, settings), id=a.id, alias_id=a.alias_id, qualified_id=sections.qualified(settings, a), section=sections.of_alias(settings, a).name,
                    account_id=a.account_id, account_name=a.account.display_name, quota_scope=a.account.quota_scope,
                    upstream_model=a.upstream_model, display_name=a.display_name, context_limit=a.context_limit,
                    output_limit=a.output_limit, cap_tools=a.cap_tools, cap_vision=a.cap_vision,
                    cap_reasoning=a.cap_reasoning, enabled=a.enabled)


@router.get("", response_model=list[AliasOut])
def list_aliases(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    return [to_out(a, settings) for a in db.scalars(select(ModelAlias).order_by(ModelAlias.alias_id))]


DEFAULT_CONTEXT, DEFAULT_OUTPUT = 128000, 8192


def add_alias(db: Session, settings: Settings, acc: Account, p: AliasCreate) -> ModelAlias:
    """Creates a model alias for an account (shared by POST /api/aliases and account creation). Does not sync."""
    upstream = p.upstream_model.removeprefix("models/")
    alias_id = p.alias_id or slugify(f"{upstream}-{acc.slug}")
    if not ALIAS_RE.match(alias_id):
        raise HTTPException(422, "alias_id: lowercase letters, digits, '.', '_' or '-' (2-80 chars)")
    if db.scalar(select(ModelAlias).where(ModelAlias.alias_id == alias_id)):
        raise HTTPException(409, f"Alias '{alias_id}' already exists")
    cat = model_catalog.lookup(acc.provider, upstream) or {}
    ctx, out = KNOWN_MODEL_LIMITS.get(upstream, (cat.get("context"), cat.get("output")))
    ctx, out = p.context_limit or ctx, p.output_limit or out
    # Nobody said: a common size rather than a refusal. OpenCode only uses it to decide when to compact a long chat.
    ctx, out = ctx or DEFAULT_CONTEXT, out or min(DEFAULT_OUTPUT, ctx or DEFAULT_CONTEXT)
    a = ModelAlias(alias_id=alias_id, account_id=acc.id, upstream_model=upstream,
                   display_name=(p.display_name or model_names.compose(acc.display_name, cat.get("name") or model_names.pretty(upstream)))[:120],
                   context_limit=ctx, output_limit=out,
                   cap_tools=p.cap_tools, cap_vision=p.cap_vision, cap_reasoning=p.cap_reasoning, enabled=p.enabled)
    db.add(a)
    db.flush()
    db.refresh(a)
    openrouter_limits.apply(db, acc)   # a free OpenRouter model gets its documented limits
    notification_service.emit(
        db, NotificationKind.model_created, Severity.info, f"New model: {a.display_name}",
        f"{sections.qualified(settings, a)} -> {a.upstream_model} on {acc.display_name}. Restart OpenCode to see it.",
        account_id=acc.id, alias_id=a.alias_id, data={"upstream_model": a.upstream_model})
    return a


class ClaudeUse(BaseModel):
    enabled: bool


@router.put("/{alias_pk}/claude-code", response_model=AliasOut)
def use_in_claude_code(alias_pk: int, payload: ClaudeUse, request: Request, db: Session = Depends(get_db),
                       settings: Settings = Depends(get_app_settings)):
    """Enables a non-Claude model for Claude Code (translation is turned on with the first one) or disables it."""
    a = db.get(ModelAlias, alias_pk)
    if not a or a.account.deleted_at:
        raise HTTPException(404, "Model not found")
    if a.account.provider.value == "anthropic":
        raise HTTPException(400, "Claude models are always available in Claude Code.")
    if payload.enabled and readiness(a, settings)["claude_code"] not in ("ready", "off"):
        raise HTTPException(400, "Claude Code cannot use this model.")
    chosen = [m for m in settings.claude_models if m != a.alias_id] + ([a.alias_id] if payload.enabled else [])
    values = {"claude_models": chosen, **({"claude_bridge": True} if payload.enabled else {})}
    ui_settings.apply(settings, ui_settings.save(db, values), request.app.state.setting_defaults)
    return to_out(a, settings)


@router.post("", status_code=201)
def create_alias(p: AliasCreate, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    acc = db.get(Account, p.account_id)
    if not acc or acc.deleted_at:
        raise HTTPException(404, "Account not found")
    a = add_alias(db, settings, acc, p)
    return {"alias": to_out(a, settings), "opencode_sync": opencode_sync.sync(db, settings).as_dict()}


@router.get("/{alias_pk}/alternatives")
def alternatives(alias_pk: int, needs_tools: bool = False, db: Session = Depends(get_db),
                 settings: Settings = Depends(get_app_settings)):
    """Equivalent models on a different quota scope that are usable now. You choose; nothing switches automatically."""
    a = db.get(ModelAlias, alias_pk)
    if not a:
        raise HTTPException(404, "Alias not found")
    return [to_out(x, settings) for x in model_registry.find_alternatives(db, a, needs_tools, limit=10)]


@router.patch("/{alias_pk}")
def update_alias(alias_pk: int, p: AliasUpdate, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    a = db.get(ModelAlias, alias_pk)
    if not a:
        raise HTTPException(404, "Alias not found")
    changes = p.model_dump(exclude_unset=True)
    if changes.get("enabled") and (a.account.deleted_at or not a.account.enabled):
        raise HTTPException(409, "The alias's account is disabled or deleted")
    if "upstream_model" in changes and changes["upstream_model"]:
        changes["upstream_model"] = changes["upstream_model"].removeprefix("models/")
    for k, v in changes.items():
        if v is not None:
            setattr(a, k, v)
    db.flush()
    return {"alias": to_out(a, settings), "opencode_sync": opencode_sync.sync(db, settings).as_dict()}


@router.delete("/{alias_pk}")
def delete_alias(alias_pk: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    a = db.get(ModelAlias, alias_pk)
    if not a:
        raise HTTPException(404, "Alias not found")
    # Deleting removes its usage, errors, limits and notifications too. To keep them, disable it (PATCH enabled).
    account_manager.purge_alias(db, a)
    return {"deleted": True, "opencode_sync": opencode_sync.sync(db, settings).as_dict()}
