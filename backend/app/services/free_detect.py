"""Free or paid, for every model a provider lists: what is known, and from where.

Each model of a listing ends with `free_tier` (True, False or None = not confirmed) and `free_why`, the source:
- "listed": the provider's own data (Gemini's pricing page, OpenRouter's prices, Kilo, Pollinations, Z.ai, Vercel's page);
- "plan": the provider's free plan includes every model, with rate limits or credits (Groq, Cerebras, NVIDIA, ...);
- "used": it answered for a free account of this provider in the last 30 days;
- "checked": the person asked to check it, and one tiny request answered;
- "refused": the provider refused it with "add credits or subscribe" (402), in use or when checked.
A refusal wins over everything else: it is what the provider said last about that model.
"""
import asyncio
from datetime import timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Account, AppSetting, UsageEvent
from app.models.provider import Tier
from app.utils import utcnow

# Free plans that cover every model of the provider; the rate limits are what is free, not a list of models.
ALL_MODELS_FREE = {
    "groq": "Groq's free plan includes every model, with rate limits",
    "cerebras": "Cerebras' free tier includes every model, with rate limits",
    "nvidia": "NVIDIA's API catalog is free to try for every model, with credits",
    "cloudflare": "Cloudflare's daily free allocation covers every Workers AI model",
    "cohere": "A Cohere trial key can use every model, with rate limits",
}
CHECKS_KEY = "model_free_checks"
MAX_CHECK = 40
_DAYS = 30


def _kind(provider) -> str:
    return getattr(provider, "value", provider)


def learned(db: Session, provider) -> tuple[set[str], set[str]]:
    """(models that answered, models refused with 402) for free accounts of this provider, last 30 days."""
    since = utcnow() - timedelta(days=_DAYS)
    rows = db.execute(select(UsageEvent.upstream_model, UsageEvent.http_status).join(Account, Account.id == UsageEvent.account_id).where(
        Account.provider == _kind(provider), Account.tier == Tier.free, UsageEvent.ts >= since,
        UsageEvent.http_status.in_((200, 402)))).all()
    return {m for m, s in rows if s == 200}, {m for m, s in rows if s == 402}


def checks(db: Session, provider) -> dict[str, bool]:
    row = db.get(AppSetting, CHECKS_KEY)
    value = row.value if row is not None and isinstance(row.value, dict) else {}
    cutoff = (utcnow() - timedelta(days=_DAYS)).isoformat()
    found = value.get(_kind(provider)) or {}
    return {m: bool(r.get("free")) for m, r in found.items() if isinstance(r, dict) and str(r.get("at", "")) >= cutoff}


def save_checks(db: Session, provider, results: dict[str, bool]) -> None:
    row = db.get(AppSetting, CHECKS_KEY)
    if row is None:
        row = AppSetting(key=CHECKS_KEY, value={})
        db.add(row)
    value = dict(row.value) if isinstance(row.value, dict) else {}
    mine = dict(value.get(_kind(provider)) or {})
    now = utcnow().isoformat()
    for model, free in results.items():
        mine[model] = {"free": free, "at": now}
    value[_kind(provider)] = mine
    row.value = value
    db.flush()


def apply(db: Session | None, provider, models: list[dict]) -> None:
    """Fills `free_tier` and `free_why` on each model of a listing (see the module docstring)."""
    kind = _kind(provider)
    worked, refused = learned(db, provider) if db is not None else (set(), set())
    checked = checks(db, provider) if db is not None else {}
    for m in models:
        if isinstance(m.get("free_tier"), bool):
            m["free_why"] = "listed"
        elif kind in ALL_MODELS_FREE:
            m["free_tier"], m["free_why"] = True, "plan"
        elif checked.get(m["id"]) is True:
            m["free_tier"], m["free_why"] = True, "checked"
        elif m["id"] in worked:
            m["free_tier"], m["free_why"] = True, "used"
        else:
            m["free_tier"], m["free_why"] = None, None
        if m["id"] in refused or checked.get(m["id"]) is False:
            m["free_tier"], m["free_why"], m["needs_plan"] = False, "refused", True


async def check(client: httpx.AsyncClient, adapter, api_key: str, models: list[str]) -> dict[str, str]:
    """One tiny request per model (1 token): "free" when it answers, "paid" when refused for the plan (402 or a
    plan-only message), "limited" when rate limited now, "error" otherwise. Two at a time, 25 s each."""
    gate = asyncio.Semaphore(2)

    async def one(model: str) -> tuple[str, str]:
        body = {"model": model, "messages": [{"role": "user", "content": "Hi"}], "max_tokens": 1, "stream": False}
        async with gate:
            try:
                request = adapter.build_chat_request(client, api_key, body, "/chat/completions")
                request.extensions["timeout"] = httpx.Timeout(25.0, connect=10.0).as_dict()
                r = await client.send(request)
            except httpx.HTTPError:
                return model, "error"
        if r.status_code == 200:
            return model, "free"
        if r.status_code == 429:
            return model, "limited"
        ce = adapter.classify_error(r.status_code, r.content, dict(r.headers))
        if r.status_code == 402 or (ce.error_class.value == "model_unavailable" and r.status_code in (402, 403)):
            return model, "paid"
        return model, "error"

    return dict(await asyncio.gather(*(one(m) for m in models[:MAX_CHECK])))
