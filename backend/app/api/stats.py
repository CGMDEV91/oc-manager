from collections import defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.models import UsageEvent
from app.security.auth import require_admin
from app.services.clients import UNRECORDED
from app.services import subscription_usage
from app.services.error_classifier import TEMPORARY_LIMITS
from app.utils import as_utc, utcnow

router = APIRouter(prefix="/api/stats", tags=["stats"], dependencies=[Depends(require_admin)])


@router.get("")
def stats(days: int = Query(14, ge=1, le=90), db: Session = Depends(get_db),
          settings: Settings = Depends(get_app_settings)):
    """Usage grouped by local day, account and model, plus the history of limit errors."""
    tz = ZoneInfo(settings.timezone)
    today = utcnow().astimezone(tz).date()
    day_list = [(today - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]
    rows: dict[tuple, dict] = defaultdict(lambda: {"requests": 0, "input_tokens": 0, "output_tokens": 0,
                                                   "errors": 0, "rejected_locally": 0, "estimated": 0})
    limit_history, errors_by_class = [], defaultdict(int)
    limit_classes = {c.value for c in TEMPORARY_LIMITS}
    events = db.scalars(select(UsageEvent).where(UsageEvent.ts >= utcnow() - timedelta(days=days + 1))
                        .order_by(UsageEvent.id))
    for e in events:
        day = as_utc(e.ts).astimezone(tz).date().isoformat()
        if day < day_list[0]:
            continue
        r = rows[(day, e.account_id, e.alias_id, e.upstream_model, e.client or UNRECORDED)]
        if e.served_from_state:  # answered by the proxy, never reached the provider
            r["rejected_locally"] += 1
            continue
        r["requests"] += 1
        r["input_tokens"] += e.input_tokens
        r["output_tokens"] += e.output_tokens
        r["estimated"] += int(e.estimated)
        if e.error_class:
            r["errors"] += 1
            errors_by_class[e.error_class] += 1
            if e.error_class in limit_classes:
                limit_history.append({"ts": as_utc(e.ts), "account_id": e.account_id, "alias_id": e.alias_id,
                                      "model": e.upstream_model, "error_class": e.error_class,
                                      "quota": e.quota_info_json, "client": e.client or UNRECORDED})
    return {"timezone": settings.timezone, "days": day_list,
            "rows": [{"day": d, "account_id": a, "alias_id": al, "model": m, "client": c, **v}
                     for (d, a, al, m, c), v in sorted(rows.items())],
            "errors_by_class": errors_by_class, "limit_history": limit_history[::-1][:200],
            "subscription": subscription_usage.by_day(db, day_list, tz)}
