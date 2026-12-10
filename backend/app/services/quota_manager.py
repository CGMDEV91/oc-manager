"""Account/model quota state. Never disables or rotates accounts (rule 1).

- Limit errors from the provider block (account, model) until recovery (ADR-012).
- Local consumption per window is computed from UsageEvent and is always an estimate.
- Threshold warnings (80 % / 95 %) fire only against a KNOWN limit: configured by hand or
  reported by the provider. Without a limit there is no percentage (rule 5).
"""
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Account, NotificationKind, QuotaState, Severity, UsageEvent
from app.models.provider import AccountStatus, ErrorClass, QuotaDimension, QuotaSource
from app.services import notification_service
from app.services.error_classifier import LONG_LIMITS, ClassifiedError
from app.providers.openrouter import FREE_IDS, is_free_model
from app.services.windows import MINUTE_DIMS, PACIFIC, TOKEN_DIMS, UTC, window_bounds, window_key
from app.utils import as_utc, utcnow

_DIM_BY_CLASS = {
    ErrorClass.rate_limit_minute: QuotaDimension.rpm,
    ErrorClass.daily_limit: QuotaDimension.rpd,
    ErrorClass.monthly_limit: QuotaDimension.monthly,
    ErrorClass.quota_exhausted: QuotaDimension.monthly,
}
# Dimensions tracked for every (account, model) that receives traffic.
TRACKED_DIMS = (QuotaDimension.rpm, QuotaDimension.tpm, QuotaDimension.rpd)


def get_or_create(session: Session, account_id: int, model: str, dim: QuotaDimension) -> QuotaState:
    qs = session.scalar(select(QuotaState).where(QuotaState.account_id == account_id, QuotaState.model == model,
                                                 QuotaState.dimension == dim))
    if not qs:
        qs = QuotaState(account_id=account_id, model=model, dimension=dim, used=0, source=QuotaSource.local_estimate)
        session.add(qs)
        session.flush()
    return qs


def active_block(session: Session, account_id: int, model: str, now: datetime | None = None) -> QuotaState | None:
    now = now or utcnow()
    rows = session.scalars(select(QuotaState).where(QuotaState.account_id == account_id, QuotaState.model == model,
                                                    QuotaState.blocked_until.is_not(None)))
    blocks = [r for r in rows if as_utc(r.blocked_until) > now]
    return max(blocks, key=lambda r: as_utc(r.blocked_until)) if blocks else None


def refresh_account_status(session: Session, acc: Account, now: datetime | None = None) -> Account:
    """Derives account.status/recovery_at from its per-model blocks."""
    if acc.status in (AccountStatus.auth_failed, AccountStatus.disabled):
        return acc
    now = now or utcnow()
    rows = session.scalars(select(QuotaState).where(QuotaState.account_id == acc.id, QuotaState.blocked_until.is_not(None)))
    blocks = [r for r in rows if as_utc(r.blocked_until) > now]
    if blocks:
        soonest = min(blocks, key=lambda r: as_utc(r.blocked_until))
        acc.status, acc.recovery_at, acc.recovery_estimated = AccountStatus.limited, soonest.blocked_until, soonest.blocked_estimated
    else:
        acc.status, acc.recovery_at, acc.recovery_estimated = AccountStatus.available, None, False
    return acc


# --------------------------------------------------------------------------- consumption
def day_zone(acc: Account | None):
    """Where the provider's day starts: OpenRouter counts in UTC, Gemini (and the rest, by default) in Pacific."""
    return UTC if acc is not None and acc.provider.value == "openrouter" else PACIFIC


def _shared_free(acc: Account | None, model: str) -> bool:
    """OpenRouter's free limits belong to the user: every free model of every key of that user counts together."""
    return acc is not None and acc.provider.value == "openrouter" and is_free_model(model)


def _consumed(session: Session, account_id: int, model: str, dim: QuotaDimension, start: datetime) -> int:
    """Requests that reached the provider and succeeded (or input tokens for token dimensions)."""
    col = func.coalesce(func.sum(UsageEvent.input_tokens), 0) if dim in TOKEN_DIMS else func.count(UsageEvent.id)
    acc = session.get(Account, account_id)
    if _shared_free(acc, model):
        same_user = select(Account.id).where(Account.provider == acc.provider, Account.quota_scope == acc.quota_scope)
        where = [UsageEvent.account_id.in_(same_user),
                 UsageEvent.upstream_model.like("%:free") | UsageEvent.upstream_model.in_(FREE_IDS)]
    else:
        where = [UsageEvent.account_id == account_id, UsageEvent.upstream_model == model]
    return int(session.scalar(select(col).where(
        *where, UsageEvent.ts >= start, UsageEvent.served_from_state.is_(False), UsageEvent.http_status == 200)) or 0)


def live_used(session: Session, account_id: int, model: str, dim: QuotaDimension,
              now: datetime | None = None) -> tuple[int, datetime]:
    """Consumption in the window that contains `now` (never a stale stored value) and when it resets."""
    start, resets = window_bounds(dim, now or utcnow(), day_zone(session.get(Account, account_id)))
    return _consumed(session, account_id, model, dim, start), resets


def window_status(session: Session, account_id: int, model: str, dim: QuotaDimension, qs: QuotaState | None,
                  now: datetime) -> dict:
    """One quota window as the dashboard shows it. A percentage exists only against a known limit (rule 5)."""
    used, resets = live_used(session, account_id, model, dim, now)
    limit = qs.effective_limit if qs else None
    blocked = qs.blocked_until if qs and qs.blocked_until and as_utc(qs.blocked_until) > now else None
    return {"dimension": dim.value, "window": "minute" if dim in MINUTE_DIMS else "quota_day",
            "used": used, "limit": limit, "limit_source": qs.source.value if qs and limit else None,
            "percent": round(used * 100 / limit, 1) if limit else None,
            "resets_at": blocked or (None if dim in MINUTE_DIMS else resets), "blocked_until": blocked}


def record_usage(session: Session, acc: Account, model: str, thresholds: list[int], now: datetime | None = None) -> None:
    """Recomputes local consumption for the model's windows and emits threshold warnings."""
    now = now or utcnow()
    dims = set(TRACKED_DIMS) | {r.dimension for r in session.scalars(
        select(QuotaState).where(QuotaState.account_id == acc.id, QuotaState.model == model))}
    for dim in dims:
        qs = get_or_create(session, acc.id, model, dim)
        start, resets = window_bounds(dim, now, day_zone(acc))
        qs.window_start, qs.used = start, _consumed(session, acc.id, model, dim, start)
        if not qs.blocked_until:
            qs.resets_at = resets
        qs.refresh_source()
        _check_thresholds(session, acc, qs, thresholds, now)
    session.flush()


def _check_thresholds(session: Session, acc: Account, qs: QuotaState, thresholds: list[int], now: datetime) -> None:
    limit = qs.effective_limit
    if not limit:
        return  # no known limit -> no percentage, no warning (rule 5)
    pct = qs.used * 100 / limit
    crossed = [t for t in sorted(thresholds) if pct >= t]
    if not crossed:
        return
    t = crossed[-1]  # only the highest threshold crossed in this window
    dim = qs.dimension.value.upper()
    notification_service.emit(
        session, NotificationKind.quota_threshold, Severity.warning,
        f"{acc.display_name}: {t} % of {dim} on {qs.model}",
        f"{acc.display_name} has used {qs.used} of {limit} {dim} on {qs.model} ({pct:.0f} %, "
        f"limit {qs.source.value}, consumption is a local estimate).",
        account_id=acc.id, data={"model": qs.model, "dimension": qs.dimension.value, "used": qs.used, "limit": limit,
                                 "limit_source": qs.source.value, "threshold": t},
        dedup_key=f"quota:{acc.id}:{qs.model}:{qs.dimension.value}:{t}:{window_key(qs.dimension, now, day_zone(acc))}")


# --------------------------------------------------------------------------- errors
def apply_error(session: Session, acc: Account, upstream_model: str, ce: ClassifiedError, limits_url: str | None,
                alias_id: str | None = None) -> None:
    acc.last_error = ce.provider_message[:500]
    acc.last_error_class = ce.error_class.value
    if ce.is_limit:
        dim = QuotaDimension((ce.quota or {}).get("dimension") or _DIM_BY_CLASS[ce.error_class].value)
        # Key on the model we send (what the alias uses), not the provider-reported name: for
        # "-latest" aliases they differ and the block would never be found.
        model = upstream_model
        qs = get_or_create(session, acc.id, model, dim)
        if (ce.quota or {}).get("limit") is not None:
            qs.provider_limit = ce.quota["limit"]
        qs.refresh_source()
        qs.limits_url = limits_url
        qs.resets_at = ce.recovery_at
        qs.blocked_until = ce.recovery_at
        qs.blocked_estimated = ce.recovery_estimated
        qs.last_error_class = ce.error_class.value
        session.flush()
        refresh_account_status(session, acc)
        _notify_limit(session, acc, model, dim, ce, alias_id)
    elif ce.error_class == ErrorClass.auth_error:
        first = acc.status != AccountStatus.auth_failed
        acc.status = AccountStatus.auth_failed
        if first:
            notification_service.emit(
                session, NotificationKind.auth_failed, Severity.error, f"{acc.display_name}: credential rejected",
                f"The provider rejected the API key of '{acc.display_name}' (...{acc.key_last4}). Update it in the manager. "
                f"Detail: {ce.provider_message}", account_id=acc.id, alias_id=alias_id,
                data={"error_class": ce.error_class.value})
    elif ce.error_class == ErrorClass.model_unavailable and _gone(ce):
        _switch_off(session, acc, upstream_model, ce, alias_id)
    elif ce.error_class in (ErrorClass.upstream_error, ErrorClass.model_unavailable):
        # context_too_long is the client's problem and network_error is ours: neither is a provider error.
        hour = utcnow().strftime("%Y%m%dT%H")
        notification_service.emit(
            session, NotificationKind.provider_error, Severity.warning,
            f"{acc.display_name}: provider error on {upstream_model}",
            f"{ce.error_class.value} ({ce.upstream_status}): {ce.provider_message}", account_id=acc.id, alias_id=alias_id,
            data={"error_class": ce.error_class.value, "status": ce.upstream_status, "model": upstream_model},
            dedup_key=f"provider:{acc.id}:{upstream_model}:{ce.error_class.value}:{ce.upstream_status}:{hour}")
    session.flush()


def _gone(ce: ClassifiedError) -> bool:
    from app.providers.openai import GONE, PLAN_ONLY
    # 402 "add credits or subscribe" on a model: the plan does not include it, like the plan-only messages.
    return ce.upstream_status == 402 or bool(GONE.search(ce.provider_message) or PLAN_ONLY.search(ce.provider_message))


def _switch_off(session: Session, acc: Account, upstream_model: str, ce: ClassifiedError, alias_id: str | None) -> None:
    """The provider removed the model, or the plan does not include it: its models in this account are switched off
    (not blocked for a while), so Autoswitch and the model lists stop offering it. Switching it on again is one click."""
    from app.models import ModelAlias
    off = [a for a in session.scalars(select(ModelAlias).where(ModelAlias.account_id == acc.id,
                                                              ModelAlias.upstream_model == upstream_model)) if a.enabled]
    for a in off:
        a.enabled = False
    if off:
        notification_service.emit(
            session, NotificationKind.provider_error, Severity.warning, f"{acc.display_name}: {upstream_model} switched off",
            f"The provider says this model is not available to this account ({ce.provider_message}). "
            f"{', '.join(a.alias_id for a in off)} {'was' if len(off) == 1 else 'were'} switched off; switch "
            f"{'it' if len(off) == 1 else 'them'} on again in Models if that changes, then sync OpenCode.",
            account_id=acc.id, alias_id=alias_id, data={"error_class": ce.error_class.value, "model": upstream_model, "switched_off": True},
            dedup_key=f"gone:{acc.id}:{upstream_model}")


def _notify_limit(session: Session, acc: Account, model: str, dim: QuotaDimension, ce: ClassifiedError,
                  alias_id: str | None) -> None:
    when = as_utc(ce.recovery_at).isoformat() if ce.recovery_at else "unknown"
    est = " (estimated)" if ce.recovery_estimated else ""
    data = {"model": model, "dimension": dim.value, "error_class": ce.error_class.value,
            "recovery_at": when, "recovery_estimated": ce.recovery_estimated, "limit": (ce.quota or {}).get("limit")}
    key = f"limit:{acc.id}:{model}:{dim.value}:{when}"
    if ce.error_class in LONG_LIMITS:
        notification_service.emit(
            session, NotificationKind.quota_exhausted, Severity.error, f"{acc.display_name}: {dim.value.upper()} exhausted on {model}",
            f"{acc.display_name} reached its {ce.error_class.value.replace('_', ' ')} on {model}. Recovers at {when}{est}.",
            account_id=acc.id, alias_id=alias_id, data=data, dedup_key=key)
    else:
        minute = utcnow().strftime("%Y%m%dT%H%M")
        notification_service.emit(
            session, NotificationKind.rate_limited, Severity.info, f"{acc.display_name}: {dim.value.upper()} limit on {model}",
            f"{acc.display_name} hit its per-minute limit on {model}. Recovers at {when}{est}.",
            account_id=acc.id, alias_id=alias_id, data=data, dedup_key=f"limit:{acc.id}:{model}:{dim.value}:{minute}")


def apply_success(session: Session, acc: Account) -> None:
    acc.last_used_at = utcnow()
    if acc.status == AccountStatus.limited:
        refresh_account_status(session, acc)


# --------------------------------------------------------------------------- recovery
def expired_blocks(session: Session, now: datetime | None = None) -> list[QuotaState]:
    now = now or utcnow()
    rows = session.scalars(select(QuotaState).where(QuotaState.blocked_until.is_not(None)))
    return [r for r in rows if as_utc(r.blocked_until) <= now]


def clear_block(session: Session, qs: QuotaState) -> None:
    qs.blocked_until, qs.blocked_estimated, qs.last_error_class = None, False, None
    session.flush()


def set_configured_limit(session: Session, acc: Account, model: str, dim: QuotaDimension, limit: int | None,
                         limits_url: str | None) -> QuotaState:
    qs = get_or_create(session, acc.id, model, dim)
    qs.configured_limit = limit
    if limits_url:
        qs.limits_url = limits_url
    qs.refresh_source()
    session.flush()
    return qs


def set_provider_limits(session: Session, acc: Account, model: str, limits: dict[str, int]) -> None:
    """Limits the provider reports on every response (Anthropic/OpenAI headers): real values, not estimates."""
    for dim, value in limits.items():
        qs = get_or_create(session, acc.id, model, QuotaDimension(dim))
        if qs.provider_limit != value:
            qs.provider_limit = value
            qs.refresh_source()
