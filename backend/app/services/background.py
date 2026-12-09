"""Periodic tasks: limit recovery and upstream model discovery. Both only observe and
notify — they never switch the account a model uses (rule 1)."""
import asyncio
import logging
from datetime import datetime

import httpx
from sqlalchemy import select

from app.config import Settings
from app.database import session_scope
from app.logging_setup import log
from app.models import Account, AppSetting, NotificationKind, QuotaState, Severity
from app.models.provider import AccountStatus
from app.providers.registry import get_adapter
from app.security.crypto import CredentialCipher
from app.services import notification_service, openrouter_limits, quota_manager, retention
from app.utils import as_utc, utcnow

logger = logging.getLogger("och.background")


async def run_recovery_once(settings: Settings, cipher: CredentialCipher, client: httpx.AsyncClient,
                            now: datetime | None = None) -> list[int]:
    """Clears expired limit blocks; returns the ids of accounts that became available again."""
    now = now or utcnow()
    with session_scope() as s:
        expired = [(q.id, q.account_id, q.model, q.dimension.value, q.last_error_class, as_utc(q.blocked_until))
                   for q in quota_manager.expired_blocks(s, now)]
        keys = {}
        for _, acc_id, *_ in expired:
            acc = s.get(Account, acc_id)
            if acc and acc.enabled and acc.status != AccountStatus.auth_failed:
                keys[acc_id] = (acc.provider, cipher.decrypt(acc.encrypted_key))

    # Optional light probe (GET /models does not consume generation quota) outside the DB session.
    probe_errors = {}
    if settings.recovery_probe:
        for acc_id, (provider, key) in keys.items():
            try:
                await get_adapter(provider).list_models(client, key)
            except httpx.HTTPStatusError as exc:
                probe_errors[acc_id] = get_adapter(provider).classify_error(exc.response.status_code, exc.response.content)
            except httpx.HTTPError:
                pass  # network trouble is not the account's fault: recover anyway

    recovered = []
    with session_scope() as s:
        for qs_id, acc_id, model, dim, err_class, blocked_until in expired:
            qs = s.get(QuotaState, qs_id)
            if qs is None or qs.blocked_until is None or as_utc(qs.blocked_until) > now:
                continue  # changed meanwhile
            acc = s.get(Account, acc_id)
            ce = probe_errors.get(acc_id)
            if ce is not None and ce.error_class.value == "auth_error":
                quota_manager.apply_error(s, acc, model, ce, get_adapter(acc.provider).limits_url)
                continue
            quota_manager.clear_block(s, qs)
            before = acc.status
            quota_manager.refresh_account_status(s, acc, now)
            notification_service.emit(
                s, NotificationKind.recovered, Severity.info, f"{acc.display_name}: {dim.upper()} available again on {model}",
                f"The {err_class or 'limit'} block on {model} expired at {blocked_until.isoformat()}."
                + (" The account is available." if acc.status == AccountStatus.available else ""),
                account_id=acc.id, data={"model": model, "dimension": dim, "previous_error_class": err_class},
                dedup_key=f"recovered:{acc.id}:{model}:{dim}:{blocked_until.isoformat()}")
            if before == AccountStatus.limited and acc.status == AccountStatus.available:
                recovered.append(acc.id)
    if recovered:
        log(logger, logging.INFO, "accounts_recovered", account_ids=recovered)
    return recovered


async def run_discovery_once(cipher: CredentialCipher, client: httpx.AsyncClient) -> dict[str, list[str]]:
    """Lists upstream models with one healthy account per provider and notifies new ones.
    The first run only records a baseline (no notifications)."""
    found: dict[str, list[str]] = {}
    with session_scope() as s:
        probes = {}
        for acc in s.scalars(select(Account).where(Account.enabled.is_(True), Account.deleted_at.is_(None),
                                                   Account.status != AccountStatus.auth_failed).order_by(Account.id)):
            probes.setdefault(acc.provider, (acc.id, cipher.decrypt(acc.encrypted_key)))
    for provider, (acc_id, key) in probes.items():
        try:
            models = await get_adapter(provider).list_models(client, key)
        except httpx.HTTPError as exc:
            log(logger, logging.WARNING, "model_discovery_failed", provider=provider.value, error=type(exc).__name__)
            continue
        with session_scope() as s:
            setting_key = f"known_models:{provider.value}"
            row = s.get(AppSetting, setting_key)
            if row is None:
                s.add(AppSetting(key=setting_key, value=sorted(models)))
                found[provider.value] = []
                continue
            new = sorted(set(models) - set(row.value or []))
            for m in new:
                notification_service.emit(
                    s, NotificationKind.upstream_model_discovered, Severity.info, f"New {provider.value} model: {m}",
                    f"{provider.value} now lists '{m}'. Listed does not mean usable: test it before adding an alias.",
                    data={"provider": provider.value, "model": m}, dedup_key=f"discovered:{provider.value}:{m}")
            row.value = sorted(set(row.value or []) | set(models))
            found[provider.value] = new
    return found


async def _loop(interval_s: int, fn, name: str, initial_delay_s: int | None = None):
    delay = interval_s if initial_delay_s is None else initial_delay_s
    while True:
        await asyncio.sleep(delay)
        delay = interval_s
        try:
            await fn()
        except Exception as exc:  # a failing iteration must not kill the loop
            log(logger, logging.ERROR, "background_task_failed", task=name, error=f"{type(exc).__name__}: {exc}")


async def run_prune_once() -> dict:
    with session_scope() as s:
        return retention.prune(s)


def start(settings: Settings, cipher: CredentialCipher, client: httpx.AsyncClient) -> list[asyncio.Task]:
    tasks = []
    if settings.recovery_interval_s > 0:
        tasks.append(asyncio.create_task(_loop(settings.recovery_interval_s,
                                               lambda: run_recovery_once(settings, cipher, client), "recovery")))
    if settings.model_discovery_interval_s > 0:
        tasks.append(asyncio.create_task(_loop(settings.model_discovery_interval_s,
                                               lambda: run_discovery_once(cipher, client), "discovery",
                                               initial_delay_s=30)))
    if settings.model_discovery_interval_s > 0:
        # OpenRouter free models: read whether each key is on the free tier (50 or 1000 requests a day).
        tasks.append(asyncio.create_task(_loop(settings.model_discovery_interval_s,
                                               lambda: openrouter_limits.refresh_all(cipher, client), "openrouter_limits",
                                               initial_delay_s=20)))
    tasks.append(asyncio.create_task(_loop(3600, run_prune_once, "log_retention")))
    return tasks
