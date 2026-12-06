"""How long the Logs page keeps events and failed requests. 7 days by default; the user can pick 30 days, or clear
them every time the app starts ("session"). Successful requests and their tokens are usage data and always stay."""
from datetime import datetime, timedelta

from sqlalchemy import delete, update
from sqlalchemy.orm import Session

from app.models import Notification, UsageEvent
from app.services import ui_settings
from app.utils import utcnow

MODES = {"session": None, "7d": 7, "30d": 30}
DEFAULT = "7d"


def mode_of(session: Session) -> str:
    mode = ui_settings.load(session).get("log_retention")
    return mode if mode in MODES else DEFAULT


def prune(session: Session, *, at_start: bool = False, now: datetime | None = None) -> dict:
    """Deletes what is past the chosen time. "session" clears everything, but only when the app starts."""
    mode = mode_of(session)
    days = MODES[mode]
    if days is None and not at_start:
        return {"notifications": 0, "errors": 0}
    cutoff = None if days is None else (now or utcnow()) - timedelta(days=days)

    def old(column):
        return [] if cutoff is None else [column < cutoff]

    notifications = session.execute(delete(Notification).where(*old(Notification.ts))).rowcount
    failed = session.execute(delete(UsageEvent).where(UsageEvent.error_class.is_not(None), UsageEvent.http_status != 200,
                                                      *old(UsageEvent.ts))).rowcount
    # Answered 200 and failed halfway: the tokens were used, only the error mark goes.
    midway = session.execute(update(UsageEvent).where(UsageEvent.error_class.is_not(None), *old(UsageEvent.ts))
                             .values(error_class=None, quota_info_json=None)).rowcount
    return {"notifications": notifications, "errors": failed + midway}
