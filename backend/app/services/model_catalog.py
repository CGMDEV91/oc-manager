"""Model limits and capabilities from the public models.dev catalogue (the one OpenCode itself uses).

Only model facts (context/output window, images, reasoning), never account quota (rule 6). Fetched without any
credential and cached in memory; when it cannot be reached, the provider's own data or the user's input is used.
"""
import logging
import time

import httpx

from app.logging_setup import log

logger = logging.getLogger("och.catalog")
_TTL_S = 24 * 3600
_CATALOG_PROVIDER = {"gemini": "google", "anthropic": "anthropic", "openai": "openai", "openrouter": "openrouter", "zai": "zai"}
# Providers whose price of 0 in the catalogue means the model is on their free plan (Z.ai: the GLM Flash models).
# For the others a price is only the pay-as-you-go rate, which says nothing about what the free plan covers.
_FREE_BY_PRICE = {"zai"}
_cache: dict = {"at": 0.0, "data": {}}


async def refresh(client: httpx.AsyncClient, url: str) -> None:
    if _cache["data"] and time.monotonic() - _cache["at"] < _TTL_S:
        return
    try:
        r = await client.get(url, timeout=10)
        r.raise_for_status()
        _cache["data"], _cache["at"] = r.json(), time.monotonic()
    except (httpx.HTTPError, ValueError) as exc:
        log(logger, logging.WARNING, "catalog_unavailable", error=type(exc).__name__)


def lookup(provider: str, model: str) -> dict | None:
    """{'name', 'context', 'output', 'vision', 'reasoning', 'tools'} or None when the catalogue does not know it."""
    models = (_cache["data"].get(_CATALOG_PROVIDER.get(getattr(provider, "value", provider), "")) or {}).get("models") or {}
    m = models.get(model)
    if not isinstance(m, dict):
        return None
    limit = m.get("limit") or {}
    inputs = (m.get("modalities") or {}).get("input") or []
    cost = m.get("cost")
    free = (cost.get("input") == 0 and cost.get("output") == 0) if isinstance(cost, dict) and "input" in cost and "output" in cost else None
    return {"name": m.get("name"), "context": limit.get("context"), "output": limit.get("output"),
            "vision": bool(m.get("attachment")) or "image" in inputs, "reasoning": bool(m.get("reasoning")),
            "tools": m.get("tool_call", True) is not False, "free": free}


def enrich(provider: str, info: dict) -> dict:
    """Fills what the provider did not report. Values the provider reported win."""
    cat = lookup(provider, info["id"]) or {}
    free_by_price = {"free_tier": cat["free"]} if getattr(provider, "value", provider) in _FREE_BY_PRICE and cat.get("free") is not None and "free_tier" not in info else {}
    return {"id": info["id"], "name": info.get("name") if info.get("name") not in (None, info["id"]) else cat.get("name") or info["id"],
            "context": info.get("context") or cat.get("context"), "output": info.get("output") or cat.get("output"),
            "vision": info["vision"] if "vision" in info else cat.get("vision", False),
            "reasoning": info["reasoning"] if "reasoning" in info else cat.get("reasoning", False),
            "tools": info["tools"] if "tools" in info else cat.get("tools", True),
            "known": bool(cat) or bool(info.get("context") and info.get("output")),
            **free_by_price, **{k: info[k] for k in ("free_tier", "price_in", "price_out") if k in info}}
