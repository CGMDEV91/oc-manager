"""Tokens of models that do not go through this proxy, reported by the Office plugins (ADR-042, ADR-043):
- the user's own Claude Code on their subscription (scripts/claude-hook.mjs): session totals per model, when a turn ends;
- the user's own Codex on their ChatGPT plan (scripts/codex-hook.mjs): the session's running total, with the model in use;
- OpenCode's own providers (opencode_plugin): session totals, with the model in use.
Only what is new since the previous report of that session is stored, so repeated or late reports never count twice.
Models of this app's own OpenCode providers are left out: the proxy counts them already. Numbers only: no prompt, path or
text ever arrives here (rule 8). Nothing here feeds the Office rewards, which never come from tokens."""
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import ExternalUsage
from app.utils import as_utc, utcnow

SUBSCRIPTION = "claude-subscription"
CODEX_SUBSCRIPTION = "chatgpt-subscription"


def own_providers(settings: Settings) -> set[str]:
    """The OpenCode providers of this app's generated config (see services/sections.py)."""
    return {settings.opencode_provider_id, "fam-claude", "fam-openai", "fam-openrouter", "fam-openrouter-free"}


def _seen(db: Session, *where) -> tuple[int, int, int]:
    return db.execute(select(func.coalesce(func.sum(ExternalUsage.input_tokens), 0),
                             func.coalesce(func.sum(ExternalUsage.output_tokens), 0),
                             func.coalesce(func.sum(ExternalUsage.cached_tokens), 0)).where(*where)).one()


def counted(settings: Settings, event: dict) -> bool:
    """Whether a usage event is one this app keeps. The Claude plugin is installed only with the user's yes, so its
    tokens count unless the setting was turned off; OpenCode's only when the user said yes."""
    if event.get("type") != "usage" or not event.get("tokens") or not event.get("model") or not event.get("provider"):
        return False
    if event.get("client") == "claude-code":
        return event["provider"] == SUBSCRIPTION and settings.external_usage is not False
    if event.get("client") == "codex":
        return event["provider"] == CODEX_SUBSCRIPTION and settings.external_usage is not False
    if event.get("client") == "opencode":
        return settings.external_usage is True and event["provider"] not in own_providers(settings)
    return False


def record(db: Session, settings: Settings, events: list[dict]) -> int:
    """Stores what is new in the usage events this app keeps. Returns how many rows were added."""
    added = 0
    for e in events:
        if not counted(settings, e):
            continue
        t, client, session, model = e["tokens"], e["client"], e["session"], e["model"]
        now = (t["input"], t["output"] + t.get("reasoning", 0), t["cached"])
        # Claude: totals per model. OpenCode and Codex: totals of the session, whatever the model; what is new goes to the
        # model in use now.
        scope = [ExternalUsage.client == client, ExternalUsage.session == session]
        if client == "claude-code":
            scope.append(ExternalUsage.model == model)
        new = [max(0, n - s) for n, s in zip(now, _seen(db, *scope))]
        if not any(new):
            continue
        db.add(ExternalUsage(client=client, provider=e["provider"], session=session, model=model,
                             input_tokens=new[0], output_tokens=new[1], cached_tokens=new[2]))
        db.flush()
        added += 1
    return added


def by_day(db: Session, days: list[str], tz: ZoneInfo) -> list[dict]:
    """Totals by local day, app, provider and model, for the days given (oldest first)."""
    if not days:
        return []
    since: datetime = utcnow() - timedelta(days=len(days) + 1)
    rows: dict[tuple, dict] = defaultdict(lambda: {"turns": 0, "input_tokens": 0, "output_tokens": 0, "cached_tokens": 0})
    for u in db.scalars(select(ExternalUsage).where(ExternalUsage.ts >= since)):
        day = as_utc(u.ts).astimezone(tz).date().isoformat()
        if day < days[0]:
            continue
        r = rows[(day, u.client, u.provider, u.model)]
        r["turns"] += 1
        r["input_tokens"] += u.input_tokens
        r["output_tokens"] += u.output_tokens
        r["cached_tokens"] += u.cached_tokens
    return [{"day": d, "client": c, "provider": p, "model": m, **v} for (d, c, p, m), v in sorted(rows.items())]
