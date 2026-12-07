"""Which Gemini models have a free tier, read from Google's public pricing page when models are listed.

The API does not say it, and a fixed list would go stale. Nothing here is hardcoded per model: the page's markdown
version is parsed and cached for an hour. When it cannot be read or understood, the answer is "unknown".
"""
import logging
import re
import time

import httpx

from app.logging_setup import log

logger = logging.getLogger("ocm.free_tier")
_TTL_S = 3600
_SECTION = re.compile(r"^## .*?\{% id=\"([^\"]+)\" %\}\s*$", re.M)
_MODEL_ID = re.compile(r"\[`([a-z0-9][a-z0-9.\-]*)`\]\(/docs/models")
# First pricing table of a section is the Standard one; its first value under "Input price" is the Free Tier column.
_INPUT_PRICE = re.compile(r"\*\s*Input price[^\n]*\n\s*\*\s*([^\n]+)")
_cache: dict = {"at": 0.0, "models": {}, "families": {}}


def parse(page: str) -> tuple[dict[str, bool], dict[str, bool]]:
    """({model id: free?}, {family prefix: free?}). Families are sections that name no model id (e.g. Gemma)."""
    models, families = {}, {}
    parts = _SECTION.split(page)
    for section, body in zip(parts[1::2], parts[2::2]):
        price = _INPUT_PRICE.search(body)
        value = price.group(1).strip().lower() if price else ""
        if value.startswith("free of charge"):
            free = True
        elif value.startswith("not available"):
            free = False
        else:
            continue
        ids = _MODEL_ID.findall(body.split("{% table %}")[0])
        for model in ids:
            models[model] = free
        if not ids:
            families[section] = free
    return models, families


async def refresh(client: httpx.AsyncClient, url: str) -> bool:
    """True when pricing data is available. A failed or unreadable page is never replaced by old data past the TTL."""
    if _cache["models"] and time.monotonic() - _cache["at"] < _TTL_S:
        return True
    models, families = {}, {}
    try:
        r = await client.get(url, timeout=10, follow_redirects=True)
        r.raise_for_status()
        models, families = parse(r.text)
    except httpx.HTTPError as exc:
        log(logger, logging.WARNING, "pricing_unavailable", error=type(exc).__name__)
    _cache.update(at=time.monotonic(), models=models, families=families)
    return bool(models)


def lookup(model: str) -> bool | None:
    if model in _cache["models"]:
        return _cache["models"][model]
    return next((free for prefix, free in _cache["families"].items() if model.startswith(f"{prefix}-")), None)
