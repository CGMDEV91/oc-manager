"""Smart order for Autoswitch (0.20.0, ADR-047; idea from FreeLLMAPI, MIT).

With "Smart" picked, Autoswitch tries first the free models that worked best lately instead of the person's own order:
    score = 0.5 * reliability + 0.3 * speed + 0.2 * headroom,   times 0.3 when a limit was hit in the last 10 minutes
- reliability: share of answers without error in the last 24 hours (0.5 when the model has fewer than 3 answers: unknown)
- speed: the fastest median latency among the candidates divided by this one's (0.5 when unknown)
- headroom: what the provider says is left (services/live_quota), 0.5 when it says nothing
Everything is read from usage events already recorded; nothing is sent to measure it.

A conversation also stays on the model that answered it for 30 minutes ("sticky"), so a task does not bounce between
models with different habits on every turn. A conversation is told apart by its first user message and the app.
"""
import hashlib
import json
import statistics
import threading
import time
from collections import deque
from datetime import timedelta

from sqlalchemy import select

from app.models import UsageEvent
from app.models.provider import ErrorClass
from app.services import live_quota
from app.utils import utcnow

WEIGHTS = (0.5, 0.3, 0.2)
LIMIT_PENALTY = 0.3
LIMITS = {ErrorClass.rate_limit_minute.value, ErrorClass.daily_limit.value, ErrorClass.monthly_limit.value,
          ErrorClass.quota_exhausted.value}
STICKY_FOR = 30 * 60
STICKY_MAX = 2000


def stats(session, pairs: list[tuple[int, str]]) -> dict[tuple[int, str], dict]:
    """Per (account, upstream model): answers, errors, median latency and whether a limit was hit lately."""
    now = utcnow()
    since, recent = now - timedelta(hours=24), now - timedelta(minutes=10)
    wanted = set(pairs)
    out = {p: {"answers": 0, "errors": 0, "latencies": [], "limited": False} for p in wanted}
    if not wanted:
        return out
    rows = session.execute(select(UsageEvent.account_id, UsageEvent.upstream_model, UsageEvent.http_status,
                                  UsageEvent.error_class, UsageEvent.latency_ms, UsageEvent.ts)
                           .where(UsageEvent.ts >= since, UsageEvent.served_from_state.is_(False),
                                  UsageEvent.account_id.in_({a for a, _ in wanted})))
    for acc, model, status, error, latency, ts in rows:
        s = out.get((acc, model))
        if s is None:
            continue
        s["answers"] += 1
        if status != 200:
            s["errors"] += 1
            if error in LIMITS and ts and _aware(ts) >= recent:
                s["limited"] = True
        elif latency:
            s["latencies"].append(latency)
    return out


def _aware(ts):
    from datetime import timezone
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def scores(session, candidates: list) -> dict[int, dict]:
    """alias.id -> {score, reliability, speed, headroom, limited, latency_ms, answers} for the given aliases."""
    pairs = [(a.account_id, a.upstream_model) for a in candidates]
    st = stats(session, pairs)
    medians = {p: statistics.median(s["latencies"]) for p, s in st.items() if s["latencies"]}
    fastest = min(medians.values()) if medians else None
    out = {}
    for a in candidates:
        p = (a.account_id, a.upstream_model)
        s = st[p]
        reliability = 1 - s["errors"] / s["answers"] if s["answers"] >= 3 else 0.5
        speed = fastest / medians[p] if p in medians and medians[p] > 0 else 0.5
        left = live_quota.headroom(*p)
        headroom = left if left is not None else 0.5
        score = WEIGHTS[0] * reliability + WEIGHTS[1] * speed + WEIGHTS[2] * headroom
        if s["limited"]:
            score *= LIMIT_PENALTY
        out[a.id] = {"score": round(score, 3), "reliability": round(reliability, 3), "speed": round(speed, 3),
                     "headroom": round(headroom, 3), "limited": s["limited"], "latency_ms": int(medians[p]) if p in medians else None,
                     "answers": s["answers"]}
    return out


# ------------------------------------------------------------------------------------------------------ sticky
_lock = threading.Lock()
_sticky: dict[str, tuple[str, float]] = {}


def conversation_key(body: dict, client: str | None) -> str | None:
    """The first user message and the app, hashed: the same conversation keeps the same key turn after turn."""
    for m in body.get("messages") or []:
        if isinstance(m, dict) and m.get("role") == "user":
            content = json.dumps(m.get("content"), sort_keys=True, ensure_ascii=False)
            return hashlib.sha256(f"{client or ''}\n{content}".encode()).hexdigest()
    return None


def stuck_to(key: str | None) -> str | None:
    if key is None:
        return None
    with _lock:
        found = _sticky.get(key)
        if found and time.time() - found[1] < STICKY_FOR:
            return found[0]
        _sticky.pop(key, None)
        return None


def stick(key: str | None, alias_id: str) -> None:
    if key is None:
        return
    with _lock:
        if len(_sticky) >= STICKY_MAX:
            for k, _ in sorted(_sticky.items(), key=lambda kv: kv[1][1])[:STICKY_MAX // 4]:
                _sticky.pop(k, None)
        _sticky[key] = (alias_id, time.time())


# ---------------------------------------------------------------------------------------------- who answered
_routes: deque = deque(maxlen=50)


def routed(label: str, alias_id: str, client: str | None) -> None:
    """Which account and model answered an Autoswitch request, for the chat to show (newest last)."""
    with _lock:
        _routes.append({"ts": time.time(), "label": label, "alias_id": alias_id, "client": client})


def recent(client: str | None = None) -> list[dict]:
    with _lock:
        return [r for r in _routes if client is None or r["client"] == client]


def clear() -> None:
    with _lock:
        _sticky.clear()
        _routes.clear()
