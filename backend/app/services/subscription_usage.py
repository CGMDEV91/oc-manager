"""Tokens of the user's own Claude Code on their subscription, from the Office plugin (scripts/claude-hook.mjs).

The plugin sends, when a turn ends, the session's totals so far per model; only what is new is stored, so repeated or
late reports never count twice. Numbers only: no prompt, path or text ever arrives here (rule 8). Nothing here feeds
the Office rewards, which never come from tokens."""
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import SubscriptionUsage
from app.utils import as_utc, utcnow

PROVIDER = "claude-subscription"
CLIENT = "claude-code"


def record(db: Session, events: list[dict]) -> int:
    """Stores what is new in the usage events of the subscription. Returns how many rows were added."""
    added = 0
    for e in events:
        tokens = e.get("tokens")
        if e.get("type") != "usage" or e.get("provider") != PROVIDER or e.get("client") != CLIENT or not tokens:
            continue
        session, model = e["session"], e["model"]
        if not model:
            continue
        seen = db.execute(select(func.coalesce(func.sum(SubscriptionUsage.input_tokens), 0),
                                 func.coalesce(func.sum(SubscriptionUsage.output_tokens), 0),
                                 func.coalesce(func.sum(SubscriptionUsage.cached_tokens), 0))
                          .where(SubscriptionUsage.session == session, SubscriptionUsage.model == model)).one()
        new = [max(0, tokens["input"] - seen[0]), max(0, tokens["output"] - seen[1]), max(0, tokens["cached"] - seen[2])]
        if not any(new):
            continue
        db.add(SubscriptionUsage(session=session, model=model, input_tokens=new[0], output_tokens=new[1], cached_tokens=new[2]))
        db.flush()
        added += 1
    return added


def by_day(db: Session, days: list[str], tz: ZoneInfo) -> list[dict]:
    """Totals by local day and model, for the days given (oldest first)."""
    if not days:
        return []
    since: datetime = utcnow() - timedelta(days=len(days) + 1)
    rows: dict[tuple, dict] = defaultdict(lambda: {"turns": 0, "input_tokens": 0, "output_tokens": 0, "cached_tokens": 0})
    for u in db.scalars(select(SubscriptionUsage).where(SubscriptionUsage.ts >= since)):
        day = as_utc(u.ts).astimezone(tz).date().isoformat()
        if day < days[0]:
            continue
        r = rows[(day, u.model)]
        r["turns"] += 1
        r["input_tokens"] += u.input_tokens
        r["output_tokens"] += u.output_tokens
        r["cached_tokens"] += u.cached_tokens
    return [{"day": d, "model": m, **v} for (d, m), v in sorted(rows.items())]
