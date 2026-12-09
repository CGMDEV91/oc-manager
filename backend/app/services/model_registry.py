"""Alias resolution and alternative recommendations."""
import re

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models import Account, ModelAlias
from app.models.provider import AccountStatus, Tier
from app.services import quota_manager

ALIAS_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,79}$")

# Model limits (context/output), NOT account quota (rule 6). Editable per alias.
KNOWN_MODEL_LIMITS = {
    "gemini-3.5-flash-lite": (1_048_576, 65_536),
    "gemini-flash-lite-latest": (1_048_576, 65_536),
    "gemini-3.5-flash": (1_048_576, 65_536),
    "gemini-flash-latest": (1_048_576, 65_536),
    "gemini-pro-latest": (1_048_576, 65_536),
}


_FAMILIES = {
    "gemini": ("flash-lite", "flash", "pro"),
    "anthropic": ("opus", "sonnet", "haiku"),
    "openai": ("codex-mini", "codex", "nano", "mini", "pro"),
}


def family(upstream_model: str, provider: str = "gemini") -> str:
    """Equivalent-model group used to rank alternatives, e.g. 'gemini:flash' or 'anthropic:sonnet'."""
    provider = getattr(provider, "value", provider)
    m = upstream_model.lower()
    for fam in _FAMILIES.get(provider, ()):
        if fam in m:
            return f"{provider}:{fam}"
    return f"{provider}:{m}"


def resolve(session: Session, alias_id: str) -> ModelAlias | None:
    return session.scalar(select(ModelAlias).options(joinedload(ModelAlias.account)).where(ModelAlias.alias_id == alias_id))


def enabled_aliases(session: Session) -> list[ModelAlias]:
    q = (select(ModelAlias).join(Account).options(joinedload(ModelAlias.account))
         .where(ModelAlias.enabled.is_(True), Account.enabled.is_(True), Account.deleted_at.is_(None))
         .order_by(ModelAlias.alias_id))
    return list(session.scalars(q))


def find_alternatives(session: Session, alias: ModelAlias, needs_tools: bool = False, limit: int = 3,
                      other_families: bool = False) -> list[ModelAlias]:
    """Aliases on a DIFFERENT, known quota scope that are usable now (equivalent model family only, unless
    other_families). Never recommends an alias that shares quota with the failing one. Equivalent models first,
    then paid before free (free → paid). Only recommends: nothing switches automatically (rule 1)."""
    scope = alias.account.quota_scope
    candidates = []
    for other in enabled_aliases(session):
        acc = other.account
        if other.id == alias.id or acc.quota_scope in (scope, "unknown") or scope == "unknown":
            continue
        if acc.status in (AccountStatus.auth_failed, AccountStatus.disabled):
            continue
        if needs_tools and not other.cap_tools:
            continue
        same_family = family(other.upstream_model, acc.provider) == family(alias.upstream_model, alias.account.provider)
        if not same_family and not other_families:
            continue
        if quota_manager.active_block(session, acc.id, other.upstream_model):
            continue
        same_model = other.upstream_model == alias.upstream_model
        candidates.append((not same_family, acc.tier != Tier.paid, not same_model, other.alias_id, other))
    candidates.sort(key=lambda c: c[:4])
    return [c[4] for c in candidates[:limit]]


def free_candidates(session: Session, alias: ModelAlias, needs_tools: bool, has_images: bool, tried_accounts: set[int],
                    tried_scopes: set[str], other_models: bool) -> list[ModelAlias]:
    """Where a request can go when the free account it was meant for is limited, if the person turned switching on.
    Only FREE accounts of the same provider, on a quota nobody tried yet, usable right now. Nothing is ever offered when
    the requested account is paid: a paid account is neither left nor entered. The same model first, then the same
    family, then (if allowed) any other model with what the request needs; the least recently used account first."""
    requested = alias.account
    if requested.tier != Tier.free:
        return []
    mine = family(alias.upstream_model, requested.provider)
    ranked = []
    for other in enabled_aliases(session):
        acc = other.account
        if acc.id in tried_accounts or acc.quota_scope in tried_scopes or acc.quota_scope == "unknown":
            continue
        if acc.tier != Tier.free or acc.provider != requested.provider:
            continue
        if acc.status in (AccountStatus.auth_failed, AccountStatus.disabled):
            continue
        if (needs_tools and not other.cap_tools) or (has_images and not other.cap_vision):
            continue
        same_model = other.upstream_model == alias.upstream_model
        same_family = family(other.upstream_model, acc.provider) == mine
        if not same_model and not same_family and not other_models:
            continue
        if quota_manager.active_block(session, acc.id, other.upstream_model):
            continue
        used = acc.last_used_at.timestamp() if acc.last_used_at else 0.0
        ranked.append((not same_model, not same_family, used, other.alias_id, other))
    ranked.sort(key=lambda c: c[:4])
    return [c[4] for c in ranked]
