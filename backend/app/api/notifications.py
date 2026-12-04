from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Account, Notification, UsageEvent
from app.security.auth import require_admin
from app.utils import utcnow

router = APIRouter(prefix="/api/notifications", tags=["notifications"], dependencies=[Depends(require_admin)])


def to_dict(n: Notification) -> dict:
    return {"id": n.id, "ts": n.ts, "kind": n.kind.value, "severity": n.severity.value, "account_id": n.account_id,
            "alias_id": n.alias_id, "title": n.title, "message": n.message, "data": n.data, "read": n.read_at is not None}


@router.get("")
def list_notifications(unread: bool = False, kind: str | None = None, account_id: int | None = None,
                       severity: str | None = Query(None, pattern="^(info|warning|error)$"),
                       limit: int = Query(100, le=1000), db: Session = Depends(get_db)):
    q = select(Notification).order_by(Notification.id.desc()).limit(limit)
    if unread:
        q = q.where(Notification.read_at.is_(None))
    if kind:
        q = q.where(Notification.kind == kind)
    if account_id:
        q = q.where(Notification.account_id == account_id)
    if severity:
        q = q.where(Notification.severity == severity)
    return [to_dict(n) for n in db.scalars(q)]


@router.get("/unread-count")
def unread_count(db: Session = Depends(get_db)):
    return {"unread": db.scalar(select(func.count(Notification.id)).where(Notification.read_at.is_(None)))}


@router.post("/{notification_id}/read")
def mark_read(notification_id: int, db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n:
        raise HTTPException(404, "Notification not found")
    n.read_at = n.read_at or utcnow()
    return to_dict(n)


@router.post("/read-all")
def mark_all_read(db: Session = Depends(get_db)):
    res = db.execute(update(Notification).where(Notification.read_at.is_(None)).values(read_at=utcnow()))
    return {"marked": res.rowcount}


@router.delete("")
def clear_all(db: Session = Depends(get_db)):
    """Deletes every notification and resets the error data shown in the dashboard (counters per account and model,
    limit history, last error). Successful requests and their tokens are kept, and so are active limit blocks:
    they are real limits of the provider."""
    notifications = db.execute(delete(Notification)).rowcount
    failed = db.execute(delete(UsageEvent).where(UsageEvent.error_class.is_not(None), UsageEvent.http_status != 200)).rowcount
    # Answered 200 and failed halfway: the tokens were consumed, only the error mark goes.
    midway = db.execute(update(UsageEvent).where(UsageEvent.error_class.is_not(None))
                        .values(error_class=None, quota_info_json=None)).rowcount
    db.execute(update(Account).values(last_error=None, last_error_class=None))
    return {"notifications": notifications, "errors": failed + midway}
