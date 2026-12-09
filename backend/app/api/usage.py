from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Integer, cast, func, select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.models import Account, ModelAlias, QuotaState, UsageEvent
from app.models.provider import QuotaDimension
from app.services.error_classifier import TEMPORARY_LIMITS
from app.services import live_quota, quota_manager
from app.services.clients import UNRECORDED
from app.services.windows import MINUTE_DIMS, window_bounds
from app.utils import utcnow
from app.security.auth import require_admin

router = APIRouter(prefix="/api/usage", tags=["usage"], dependencies=[Depends(require_admin)])

_FIELDS = ("id", "ts", "account_id", "alias_id", "upstream_model", "stream", "input_tokens", "output_tokens",
           "reasoning_tokens", "cached_tokens", "tool_calls", "latency_ms", "http_status", "error_class",
           "quota_info_json", "estimated", "client_disconnected", "served_from_state", "client")


@router.get("/events")
def events(account_id: int | None = None, alias_id: str | None = None, limit: int = Query(100, le=1000),
           db: Session = Depends(get_db)):
    q = select(UsageEvent).order_by(UsageEvent.id.desc()).limit(limit)
    if account_id:
        q = q.where(UsageEvent.account_id == account_id)
    if alias_id:
        q = q.where(UsageEvent.alias_id == alias_id)
    return [{f: getattr(e, f) for f in _FIELDS} for e in db.scalars(q)]


@router.get("/errors")
def errors(period: str = Query("quota_day", pattern="^(quota_day|7d|30d|all)$"), db: Session = Depends(get_db)):
    """The failed requests behind the "Errors" figures (same counting: requests that reached the provider).
    Limits are warnings, because they clear by themselves or with the provider's reset. Anything else is an error."""
    now = utcnow()
    since = {"quota_day": window_bounds(QuotaDimension.rpd, now)[0], "7d": now - timedelta(days=7),
             "30d": now - timedelta(days=30), "all": None}[period]
    q = (select(UsageEvent, Account.display_name).join(Account, Account.id == UsageEvent.account_id)
         .where(UsageEvent.error_class.is_not(None), UsageEvent.served_from_state.is_(False))
         .order_by(UsageEvent.id.desc()).limit(500))
    if since:
        q = q.where(UsageEvent.ts >= since)
    limits = {c.value for c in TEMPORARY_LIMITS}
    return [{"id": e.id, "ts": e.ts, "account_id": e.account_id, "account_name": name, "model": e.upstream_model,
             "alias_id": e.alias_id, "error_class": e.error_class, "http_status": e.http_status,
             "severity": "warning" if e.error_class in limits else "error",
             "dimension": (e.quota_info_json or {}).get("dimension"), "limit": (e.quota_info_json or {}).get("limit")}
            for e, name in db.execute(q)]


@router.get("/summary")
def summary(db: Session = Depends(get_db)):
    q = (select(UsageEvent.account_id, UsageEvent.alias_id, func.count(), func.sum(UsageEvent.input_tokens),
                func.sum(UsageEvent.output_tokens), func.count(UsageEvent.error_class),
                func.max(cast(UsageEvent.estimated, Integer)))
         .group_by(UsageEvent.account_id, UsageEvent.alias_id))
    return [{"account_id": a, "alias_id": al, "requests": n, "input_tokens": i or 0, "output_tokens": o or 0,
             "errors": e or 0, "any_estimated": bool(est)} for a, al, n, i, o, e, est in db.execute(q)]


@router.get("/quota")
def quota(account_id: int | None = None, db: Session = Depends(get_db)):
    q = select(QuotaState)
    if account_id:
        q = q.where(QuotaState.account_id == account_id)
    from app.api.accounts import limit_out
    return [{"account_id": s.account_id, **limit_out(s, db)} for s in db.scalars(q)]


LIVE_DIMS = (QuotaDimension.rpm, QuotaDimension.tpm, QuotaDimension.rpd, QuotaDimension.tpd)


def _totals(db: Session, since, *group) -> dict[tuple, dict]:
    """Request, token and error totals since a moment (None = all time), grouped by the given columns."""
    q = (select(*group, func.count(), func.sum(UsageEvent.input_tokens), func.sum(UsageEvent.output_tokens),
                func.count(UsageEvent.error_class))
         .where(UsageEvent.served_from_state.is_(False)).group_by(*group))
    if since is not None:
        q = q.where(UsageEvent.ts >= since)
    n = len(group)
    return {tuple(r[:n]): {"requests": r[n], "input_tokens": r[n + 1] or 0, "output_tokens": r[n + 2] or 0, "errors": r[n + 3] or 0}
            for r in db.execute(q)}


def _last_limit(db: Session, account_id: int, since) -> dict | None:
    """The latest limit the provider reported in this quota day. A per-minute block is over within seconds, so
    without this the dashboard would look as if the account had never hit anything."""
    e = db.scalar(select(UsageEvent).where(
        UsageEvent.account_id == account_id, UsageEvent.ts >= since, UsageEvent.served_from_state.is_(False),
        UsageEvent.http_status != 200, UsageEvent.error_class.in_([c.value for c in TEMPORARY_LIMITS]))
        .order_by(UsageEvent.id.desc()).limit(1))
    if e is None:
        return None
    quota = e.quota_info_json or {}
    return {"ts": e.ts, "model": e.upstream_model, "error_class": e.error_class,
            "dimension": quota.get("dimension"), "limit": quota.get("limit")}


@router.get("/live")
def live(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """Current windows per account and model (rolling minute, quota day) plus totals per period.
    Consumption is a local estimate; a percentage exists only against a known limit (rule 5)."""
    now = utcnow()
    day_start, day_reset = window_bounds(QuotaDimension.rpd, now)
    periods = {"quota_day": day_start, "7d": now - timedelta(days=7), "30d": now - timedelta(days=30), "all": None}
    by_pair = {k: _totals(db, since, UsageEvent.account_id, UsageEvent.upstream_model) for k, since in periods.items()}
    empty = {"requests": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0}
    app_of = func.coalesce(UsageEvent.client, UNRECORDED)
    by_app = {k: _totals(db, since, UsageEvent.account_id, UsageEvent.upstream_model, app_of) for k, since in periods.items()}

    def apps(match) -> dict:
        """The same totals split by the app that sent the requests, per period."""
        return {k: {c: add(v for key, v in by_app[k].items() if key[2] == c and match(key))
                    for c in sorted({key[2] for key in by_app[k] if match(key)})} for k in periods}

    def add(rows) -> dict:
        rows = list(rows)
        return {f: sum(r[f] for r in rows) for f in empty}
    accounts = []
    for acc in db.scalars(select(Account).where(Account.deleted_at.is_(None)).order_by(Account.id)):
        states = {(q.model, q.dimension): q for q in db.scalars(select(QuotaState).where(QuotaState.account_id == acc.id))}
        aliases = [a for a in db.scalars(select(ModelAlias).where(ModelAlias.account_id == acc.id).order_by(ModelAlias.alias_id))]
        models = sorted({a.upstream_model for a in aliases} | {m for m, _ in states})
        out_models = []
        for model in models:
            windows = []
            for dim in LIVE_DIMS:
                windows.append(quota_manager.window_status(db, acc.id, model, dim, states.get((model, dim)), now))
            out_models.append({"model": model, "aliases": [a.alias_id for a in aliases if a.upstream_model == model],
                               "windows": windows, "provider_left": live_quota.view(acc.id, model),
                               "totals": {k: by_pair[k].get((acc.id, model), empty) for k in periods},
                               "clients": apps(lambda key, a=acc.id, m=model: key[:2] == (a, m))})
        quota_manager.refresh_account_status(db, acc, now)
        accounts.append({"id": acc.id, "display_name": acc.display_name, "provider": acc.provider.value, "tier": acc.tier.value, "status": acc.status.value,
                         "enabled": acc.enabled, "quota_scope": acc.quota_scope, "recovery_at": acc.recovery_at,
                         "recovery_estimated": acc.recovery_estimated, "last_used_at": acc.last_used_at,
                         "models": out_models, "last_limit": _last_limit(db, acc.id, day_start),
                         "totals": {k: add(v for (a, _), v in by_pair[k].items() if a == acc.id) for k in periods},
                         "clients": apps(lambda key, a=acc.id: key[0] == a)})
    # Summary per upstream model across accounts (deleted accounts still count in history).
    model_names = sorted({m for t in by_pair.values() for _, m in t} | {m["model"] for a in accounts for m in a["models"]})
    by_model = [{"model": m,
                 "accounts": [a["id"] for a in accounts if any(x["model"] == m and x["aliases"] for x in a["models"])],
                 "totals": {k: add(v for (_, mm), v in by_pair[k].items() if mm == m) for k in periods},
                 "clients": apps(lambda key, m=m: key[1] == m)}
                for m in model_names]
    return {"now": now, "timezone": settings.timezone, "quota_day": {"start": day_start, "resets_at": day_reset},
            "accounts": accounts, "models": by_model,
            "totals": {k: add(t.values()) for k, t in by_pair.items()},
            "clients": apps(lambda key: True)}
