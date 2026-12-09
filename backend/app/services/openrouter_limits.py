"""OpenRouter's limits for free models, so their accounts show a usage bar.

Documented (openrouter.ai/docs/api-reference/limits): free models (":free") allow 20 requests per minute and 50 per day,
or 1000 per day once the user has bought at least 10 credits. GET /key says whether the key is still on the free tier
(`is_free_tier`). The limits belong to the user, not to the key or the model: usage is counted that way in quota_manager.
A limit set by hand always wins over these.
"""
import logging

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import session_scope
from app.logging_setup import log
from app.models import Account, AppSetting, ModelAlias
from app.models.provider import ProviderKind
from app.providers.registry import get_adapter
from app.providers.openrouter import is_free_model
from app.security.crypto import CredentialCipher
from app.services import quota_manager

logger = logging.getLogger("ocm.openrouter_limits")

FREE_RPM = 20
FREE_RPD = 50
FREE_RPD_WITH_CREDITS = 1000


def _setting(acc_id: int) -> str:
    return f"openrouter_free_tier:{acc_id}"


def free_limits(is_free_tier: bool | None) -> dict[str, int]:
    """The limits of a free model; the daily one only when the tier is known."""
    limits = {"rpm": FREE_RPM}
    if is_free_tier is not None:
        limits["rpd"] = FREE_RPD if is_free_tier else FREE_RPD_WITH_CREDITS
    return limits


def known_tier(session: Session, acc_id: int) -> bool | None:
    row = session.get(AppSetting, _setting(acc_id))
    return row.value if row is not None and isinstance(row.value, bool) else None


def apply(session: Session, acc: Account, is_free_tier: bool | None = None) -> None:
    """Writes the free limits on each free model of an OpenRouter account. `None` keeps the tier last read."""
    if acc.provider != ProviderKind.openrouter:
        return
    if is_free_tier is None:
        is_free_tier = known_tier(session, acc.id)
    else:
        row = session.get(AppSetting, _setting(acc.id))
        if row is None:
            session.add(AppSetting(key=_setting(acc.id), value=is_free_tier))
        else:
            row.value = is_free_tier
    limits = free_limits(is_free_tier)
    for upstream in {a.upstream_model for a in session.scalars(select(ModelAlias).where(ModelAlias.account_id == acc.id))}:
        if is_free_model(upstream):
            quota_manager.set_provider_limits(session, acc, upstream, limits)
    session.flush()


async def refresh_all(cipher: CredentialCipher, client: httpx.AsyncClient) -> int:
    """Reads the tier of every OpenRouter account (it changes when credits are bought). Returns how many were read."""
    with session_scope() as s:
        keys = [(a.id, cipher.decrypt(a.encrypted_key)) for a in s.scalars(select(Account).where(
            Account.provider == ProviderKind.openrouter, Account.enabled.is_(True), Account.deleted_at.is_(None)))]
    done = 0
    for acc_id, key in keys:
        try:
            info = await get_adapter(ProviderKind.openrouter).key_info(client, key)
        except httpx.HTTPError as exc:
            log(logger, logging.WARNING, "openrouter_tier_unknown", account_id=acc_id, error=type(exc).__name__)
            continue
        tier = info.get("is_free_tier")
        with session_scope() as s:
            acc = s.get(Account, acc_id)
            if acc is not None:
                apply(s, acc, tier if isinstance(tier, bool) else None)
                done += 1
    return done
