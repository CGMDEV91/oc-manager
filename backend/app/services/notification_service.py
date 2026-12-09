"""Notifications: dashboard (DB), structured log, and an optional webhook (off by default).

OpenCode does not show external notifications: inside OpenCode the error message of the
proxy response is the main channel. These notifications are for the dashboard.
"""
import json
import logging
import threading
from typing import Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.logging_setup import log
from app.models import Account, Notification, NotificationKind, Severity
from app.security.redaction import redact
from app.services import ui_settings

logger = logging.getLogger("och.notifications")


class Notifier(Protocol):
    def send(self, payload: dict) -> None: ...


class WebhookNotifier:
    """POSTs the notification as JSON. Prepared but disabled unless OCH_WEBHOOK_ENABLED=true."""

    def __init__(self, url: str, enabled: bool = False, timeout_s: float = 5.0):
        self.url, self.enabled, self.timeout_s = url, enabled and bool(url), timeout_s

    def send(self, payload: dict) -> None:
        if not self.enabled:
            return
        body = redact(json.dumps(payload, ensure_ascii=False, default=str))

        def _post():
            try:
                httpx.post(self.url, content=body, headers={"content-type": "application/json"}, timeout=self.timeout_s)
            except httpx.HTTPError as exc:
                log(logger, logging.WARNING, "webhook_failed", error=type(exc).__name__)

        threading.Thread(target=_post, daemon=True).start()


_notifiers: list[Notifier] = []


def configure(notifiers: list[Notifier]) -> None:
    _notifiers.clear()
    _notifiers.extend(notifiers)


def emit(session: Session, kind: NotificationKind, severity: Severity, title: str, message: str, *,
         account_id: int | None = None, alias_id: str | None = None, data: dict | None = None,
         dedup_key: str | None = None) -> Notification | None:
    """Stores a notification unless an identical one (same dedup_key) exists or the account muted the kind."""
    message, title = redact(message)[:1000], redact(title)[:200]
    if dedup_key and session.scalar(select(Notification.id).where(Notification.dedup_key == dedup_key)):
        return None
    if account_id is not None:
        acc = session.get(Account, account_id)
        muted = set((acc.notification_prefs or {}).get("muted", [])) if acc else set()
        if kind.value in muted:
            log(logger, logging.INFO, "notification_muted", kind=kind.value, account_id=account_id)
            return None
    if kind.value in ui_settings.load(session).get("muted_kinds", []):
        return None
    n = Notification(kind=kind, severity=severity, title=title, message=message, account_id=account_id,
                     alias_id=alias_id, data=data or {}, dedup_key=dedup_key)
    session.add(n)
    session.flush()
    level = {Severity.info: logging.INFO, Severity.warning: logging.WARNING, Severity.error: logging.ERROR}[severity]
    log(logger, level, "notification", kind=kind.value, title=title, account_id=account_id, alias=alias_id, data=data or {})
    payload = {"id": n.id, "ts": n.ts, "kind": kind.value, "severity": severity.value, "title": title,
               "message": message, "account_id": account_id, "alias_id": alias_id, "data": data or {}}
    for notifier in _notifiers:
        notifier.send(payload)
    return n
