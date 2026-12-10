from datetime import timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings, get_cipher
from app.api.models import add_alias
from app.api.schemas import (AccountCreate, AccountOut, AccountUpdate, AliasCreate, LimitConfig, ModelChoice,
                             ModelCheckRequest, ProviderModelsRequest)
from app.config import Settings
from app.database import get_db
from app.models import Account, NotificationKind, QuotaState, Severity
from app.models.provider import AccountStatus, ErrorClass, QuotaDimension
from app.models.usage_event import UsageEvent
from app.providers.registry import get_adapter
from app.security.auth import require_admin
from app.security.crypto import CredentialCipher
from app.providers.compat import CATALOG
from app.services import free_detect, vercel_free
from app.services import account_manager, free_tier, model_catalog, notification_service, opencode_sync, openrouter_limits, quota_manager
from app.utils import utcnow
from app.services.account_manager import LEGAL_NOTICE_TEXT, LEGAL_NOTICE_VERSION, AccountError

router = APIRouter(prefix="/api/accounts", tags=["accounts"], dependencies=[Depends(require_admin)])


def to_out(session: Session, acc: Account) -> AccountOut:
    quota_manager.refresh_account_status(session, acc)
    return AccountOut(
        id=acc.id, provider=acc.provider, display_name=acc.display_name, slug=acc.slug,
        key_hint=f"...{acc.key_last4}", project_id=acc.project_id, quota_scope=acc.quota_scope, tier=acc.tier,
        legitimacy_ack=acc.legitimacy_ack, legitimacy_ack_at=acc.legitimacy_ack_at,
        legitimacy_ack_reason=acc.legitimacy_ack_reason, enabled=acc.enabled, status=acc.status.value,
        last_used_at=acc.last_used_at, last_error=acc.last_error, last_error_class=acc.last_error_class,
        recovery_at=acc.recovery_at, recovery_estimated=acc.recovery_estimated,
        deleted=acc.deleted_at is not None, created_at=acc.created_at,
    )


def _get(session: Session, account_id: int) -> Account:
    acc = session.get(Account, account_id)
    if not acc:
        raise HTTPException(404, "Account not found")
    return acc


def _raise(exc: AccountError):
    raise HTTPException(exc.status, {"message": exc.message, "code": exc.code})


@router.post("/provider-models")
async def provider_models(payload: ProviderModelsRequest, request: Request, db: Session = Depends(get_db)):
    """Models a key can use, before the account is created (the key is not stored)."""
    out = await _model_infos(request, payload.provider, payload.api_key.get_secret_value().strip())
    free_detect.apply(db, payload.provider, out["models"])
    return out


@router.post("/check-models")
async def check_models(payload: ModelCheckRequest, request: Request, db: Session = Depends(get_db),
                       cipher: CredentialCipher = Depends(get_cipher)):
    """Sends one tiny request (1 token) to each model to learn whether this key's plan includes it. Only for the
    providers that do not say it themselves; it uses a few requests of the key's free limits."""
    if payload.account_id is not None:
        acc = _get(db, payload.account_id)
        provider, key = acc.provider, cipher.decrypt(acc.encrypted_key)
    elif payload.provider is not None and payload.api_key is not None:
        provider, key = payload.provider, payload.api_key.get_secret_value().strip()
    else:
        raise HTTPException(422, "Give an account or a provider and its key.")
    if provider.value not in CATALOG:
        raise HTTPException(422, "This provider says itself which models are free: nothing to check.")
    results = await free_detect.check(request.app.state.http, get_adapter(provider), key, payload.models)
    free_detect.save_checks(db, provider, {m: r == "free" for m, r in results.items() if r in ("free", "paid")})
    db.commit()
    return {"results": results}


@router.get("/legal-notice")
def legal_notice():
    return {"version": LEGAL_NOTICE_VERSION, "text": LEGAL_NOTICE_TEXT,
            "applies_to": {"provider": "gemini", "tier": "free"},
            "texts": {k.value: text for k, (_, text) in account_manager.FREE_TIER_NOTICES.items()}}


@router.get("", response_model=list[AccountOut])
def list_accounts(include_deleted: bool = False, db: Session = Depends(get_db)):
    q = db.query(Account)
    if not include_deleted:
        q = q.filter(Account.deleted_at.is_(None))
    return [to_out(db, a) for a in q.order_by(Account.id)]


async def _openrouter_key(request: Request, api_key: str) -> dict:
    """What OpenRouter says of a key: its owner (limits are per user, so this is the quota scope, read from OpenRouter
    rather than trusted from the form) and whether it is on the free tier (50 or 1000 free requests a day)."""
    try:
        return await get_adapter("openrouter").key_info(request.app.state.http, api_key)
    except httpx.HTTPError:
        return {}


@router.post("", status_code=201)
async def create_account(payload: AccountCreate, request: Request, db: Session = Depends(get_db),
                         cipher: CredentialCipher = Depends(get_cipher), settings: Settings = Depends(get_app_settings)):
    project_id, key_info = payload.project_id, {}
    if payload.provider.value == "openrouter":
        key_info = await _openrouter_key(request, payload.api_key.get_secret_value())
        project_id = key_info.get("creator_user_id") or project_id
    try:
        acc = account_manager.create_account(
            db, cipher, provider=payload.provider, display_name=payload.display_name,
            api_key=payload.api_key.get_secret_value(), project_id=project_id, tier=payload.tier,
            legitimacy_ack=payload.legitimacy_ack, legitimacy_reason=payload.legitimacy_reason, slug=payload.slug,
            enabled=payload.enabled)
    except AccountError as exc:
        _raise(exc)
    notification_service.emit(
        db, NotificationKind.account_created, Severity.info, f"New account: {acc.display_name}",
        f"{acc.display_name} ({acc.provider.value}, {acc.tier.value}, {acc.quota_scope}, key ...{acc.key_last4}) was added.",
        account_id=acc.id, data={"tier": acc.tier.value, "quota_scope": acc.quota_scope})
    choices = list(payload.models)
    if payload.model:
        choices.insert(0, ModelChoice(model=payload.model, display_name=payload.model_display_name))
    # An error here rolls back the whole request, so no account is left half created.
    aliases = [add_alias(db, settings, acc, alias_request(acc, c)) for c in choices]
    tier = key_info.get("is_free_tier")
    openrouter_limits.apply(db, acc, tier if isinstance(tier, bool) else None)
    return {"account": to_out(db, acc), "model": aliases[0].alias_id if aliases else None,
            "models": [a.alias_id for a in aliases], "opencode_sync": opencode_sync.sync(db, settings).as_dict()}


def alias_request(acc: Account, c: ModelChoice) -> AliasCreate:
    """Capabilities from the catalogue unless the dashboard sent them."""
    cat = model_catalog.lookup(acc.provider, c.model) or {}
    return AliasCreate(account_id=acc.id, upstream_model=c.model, display_name=c.display_name,
                       context_limit=c.context_limit, output_limit=c.output_limit,
                       cap_vision=c.cap_vision if c.cap_vision is not None else cat.get("vision", False),
                       cap_reasoning=c.cap_reasoning if c.cap_reasoning is not None else cat.get("reasoning", False),
                       cap_tools=c.cap_tools if c.cap_tools is not None else cat.get("tools", True))


@router.get("/{account_id}", response_model=AccountOut)
def get_account(account_id: int, db: Session = Depends(get_db)):
    return to_out(db, _get(db, account_id))


@router.patch("/{account_id}")
async def update_account(account_id: int, payload: AccountUpdate, request: Request, db: Session = Depends(get_db),
                         cipher: CredentialCipher = Depends(get_cipher), settings: Settings = Depends(get_app_settings)):
    acc = _get(db, account_id)
    if acc.deleted_at:
        raise HTTPException(409, "Account has been deleted")
    changes = payload.model_dump(exclude_unset=True)
    if acc.provider.value == "openrouter":
        changes.pop("project_id", None)  # the owner always comes from OpenRouter
    if payload.api_key is not None:
        changes["api_key"] = payload.api_key.get_secret_value()
        if acc.provider.value == "openrouter":
            owner = (await _openrouter_key(request, changes["api_key"])).get("creator_user_id")
            if owner:
                changes["project_id"] = owner
    try:
        account_manager.update_account(db, cipher, acc, **changes)
    except AccountError as exc:
        _raise(exc)
    return {"account": to_out(db, acc), "opencode_sync": opencode_sync.sync(db, settings).as_dict()}


@router.delete("/{account_id}")
def delete_account(account_id: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    acc = _get(db, account_id)
    account_manager.delete_account(db, acc)
    return {"deleted": True, "history_kept": False, "opencode_sync": opencode_sync.sync(db, settings).as_dict()}


@router.post("/{account_id}/test")
async def test_connection(account_id: int, request: Request, model: str | None = None,
                          db: Session = Depends(get_db), cipher: CredentialCipher = Depends(get_cipher)):
    acc = _get(db, account_id)
    model = model or next((a.upstream_model for a in acc.aliases if a.enabled), None) or "gemini-flash-lite-latest"
    adapter = get_adapter(acc.provider)
    res = await adapter.test_connection(request.app.state.http, cipher.decrypt(acc.encrypted_key), model)
    if res.ok and acc.status == AccountStatus.auth_failed:
        acc.status, acc.last_error, acc.last_error_class = AccountStatus.available, None, None
    elif res.error and res.error.error_class.value == "auth_error":
        quota_manager.apply_error(db, acc, model, res.error, adapter.limits_url)
    return {"ok": res.ok, "model": res.model, "latency_ms": res.latency_ms,
            "error_class": res.error.error_class.value if res.error else None,
            "error": res.error.provider_message if res.error else None,
            "project_id_note": "Gemini does not expose the project_id behind an API key: the format is validated, not ownership."}


@router.get("/{account_id}/models")
async def upstream_models(account_id: int, request: Request, db: Session = Depends(get_db),
                          cipher: CredentialCipher = Depends(get_cipher)):
    acc = _get(db, account_id)
    out = await _model_infos(request, acc.provider, cipher.decrypt(acc.encrypted_key))
    # Google may list a model, even as free, and still refuse it ("no longer available to new users"). The only
    # source is that refusal: a model refused for this quota scope in the last 30 days is flagged.
    since = utcnow() - timedelta(days=30)
    rows = db.execute(select(UsageEvent.upstream_model, UsageEvent.http_status).join(Account, Account.id == UsageEvent.account_id).where(
        Account.quota_scope == acc.quota_scope, UsageEvent.error_class == ErrorClass.model_unavailable.value,
        UsageEvent.ts >= since)).all()
    refused = {model for model, _ in rows}
    paid = {model for model, status in rows if status == 402}   # "add credits or subscribe"
    free_detect.apply(db, acc.provider, out["models"])
    for m in out["models"]:
        m["refused"] = m["id"] in refused
        m["needs_plan"] = m.get("needs_plan", False) or m["id"] in paid
    return out


async def _model_infos(request: Request, provider, api_key: str) -> dict:
    settings = request.app.state.settings
    await model_catalog.refresh(request.app.state.http, settings.models_catalog_url)
    try:
        infos = await get_adapter(provider).list_model_info(request.app.state.http, api_key)
    except httpx.HTTPStatusError as exc:
        ce = get_adapter(provider).classify_error(exc.response.status_code, exc.response.content, dict(exc.response.headers))
        raise HTTPException(400, {"message": f"The provider rejected the request: {ce.provider_message}",
                                  "code": ce.error_class.value})
    except httpx.HTTPError as exc:
        raise HTTPException(502, {"message": f"Could not reach the provider ({type(exc).__name__}).", "code": "network_error"})
    models = sorted((model_catalog.enrich(provider, i) for i in infos), key=lambda m: m["id"])
    if getattr(provider, "value", provider) == "zai":   # the catalogue could not be read: the app's own list of its free models
        for m in models:
            m.setdefault("free_tier", m["id"] in CATALOG["zai"].fixed_models)
    # Only Gemini has a free tier to tell apart. None = Google's pricing page does not say (or could not be read).
    pricing_checked = None
    if getattr(provider, "value", provider) == "gemini":
        pricing_checked = await free_tier.refresh(request.app.state.http, settings.gemini_pricing_url)
        for m in models:
            m["free_tier"] = free_tier.lookup(m["id"]) if pricing_checked else None
    if getattr(provider, "value", provider) == "vercel":
        # Which models the free monthly credit covers is only on Vercel's models page.
        pricing_checked = await vercel_free.refresh(request.app.state.http, settings.vercel_models_url)
        for m in models:
            m["free_tier"] = vercel_free.lookup(m["id"]) if pricing_checked else None
    owner = None
    if getattr(provider, "value", provider) == "openrouter":
        # Prices come with the list; the key's owner is the quota scope (limits are per user, not per key).
        pricing_checked = True
        owner = (await _openrouter_key(request, api_key)).get("creator_user_id")
    return {"models": models, "pricing_checked": pricing_checked, "owner": owner,
            "note": "A listed model is not necessarily usable: use 'test'."}


def limit_out(q: QuotaState, db: Session | None = None) -> dict:
    """With a session, `used` is recomputed for the current window (a finished window reads 0)."""
    limit = q.effective_limit
    used, resets = q.used, q.resets_at
    if db is not None and q.dimension != QuotaDimension.monthly:
        used, live_resets = quota_manager.live_used(db, q.account_id, q.model, q.dimension)
        resets = q.blocked_until or live_resets
    return {"model": q.model, "dimension": q.dimension.value, "used": used, "used_source": "local_estimate",
            "limit": limit, "limit_source": q.source.value if limit else None,
            "provider_limit": q.provider_limit, "configured_limit": q.configured_limit,
            # A percentage only exists against a known limit (rule 5).
            "percent": round(used * 100 / limit, 1) if limit else None,
            "window_start": q.window_start, "resets_at": resets,
            "blocked_until": q.blocked_until, "blocked_estimated": q.blocked_estimated,
            "limits_url": q.limits_url}


@router.get("/{account_id}/limits")
def get_limits(account_id: int, db: Session = Depends(get_db)):
    acc = _get(db, account_id)
    rows = db.query(QuotaState).filter(QuotaState.account_id == acc.id).order_by(QuotaState.model, QuotaState.dimension)
    return {"account_id": acc.id, "quota_scope": acc.quota_scope,
            "official_limits_url": get_adapter(acc.provider).limits_url, "limits": [limit_out(q, db) for q in rows]}


@router.put("/{account_id}/limits")
def set_limit(account_id: int, payload: LimitConfig, db: Session = Depends(get_db)):
    acc = _get(db, account_id)
    qs = quota_manager.set_configured_limit(db, acc, payload.model.removeprefix("models/"), payload.dimension,
                                            payload.limit, payload.limits_url or get_adapter(acc.provider).limits_url)
    return limit_out(qs)
