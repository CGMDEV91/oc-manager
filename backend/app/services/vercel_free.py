"""Which Vercel AI Gateway models the free monthly credit covers, read from Vercel's public models page.

The gateway's API does not say it; the page does, per model ("availableToFreeTier"). It is parsed, not trusted blindly:
a model the page does not mark is "unknown", and a page that cannot be read gives no answer at all (cached for an hour).
"""
import logging
import re
import time

import httpx

from app.logging_setup import log

logger = logging.getLogger("och.vercel_free")
_TTL_S = 3600
# The page embeds its data escaped inside a script: …\"availableToFreeTier\":true,…\"metrics\":{\"model\":\"<id>\"
_ENTRY = re.compile(r'\\?"availableToFreeTier\\?":(true|false).{0,600}?\\?"metrics\\?":\{\\?"model\\?":\\?"([a-z0-9][A-Za-z0-9._:/-]{1,160})\\?"', re.S)
_cache: dict = {"at": 0.0, "models": {}}


def parse(page: str) -> dict[str, bool]:
    return {model: flag == "true" for flag, model in _ENTRY.findall(page)}


async def refresh(client: httpx.AsyncClient, url: str) -> bool:
    if _cache["models"] and time.monotonic() - _cache["at"] < _TTL_S:
        return True
    models: dict[str, bool] = {}
    try:
        r = await client.get(url, timeout=20, follow_redirects=True, headers={"accept": "text/html"})
        r.raise_for_status()
        models = parse(r.text)
    except httpx.HTTPError as exc:
        log(logger, logging.WARNING, "vercel_free_unavailable", error=type(exc).__name__)
    if not models:
        log(logger, logging.WARNING, "vercel_free_unreadable")
    _cache.update(at=time.monotonic(), models=models)
    return bool(models)


def lookup(model: str) -> bool | None:
    return _cache["models"].get(model)
