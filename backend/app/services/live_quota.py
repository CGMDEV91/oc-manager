"""What is left of a provider's rate limits, as it says on every answer (0.19.0; idea from FreeLLMAPI, MIT).

OpenAI-compatible providers (Groq, Cerebras, Mistral, NVIDIA, OpenAI) send `x-ratelimit-remaining-requests|tokens` and
`x-ratelimit-reset-requests|tokens`; OpenRouter sends `x-ratelimit-remaining` and `x-ratelimit-reset`. Before, these were
read only after a 429. Now each answer updates this small store, kept in memory only (the numbers are good for a minute
or so), and Autoswitch skips a model that has nothing left until its reset instead of spending a request to find out.
Nothing is invented: a model the provider says nothing about has no entry.
"""
import threading
import time
from dataclasses import dataclass

STALE_AFTER = 15 * 60   # seconds: older readings are forgotten


@dataclass
class Reading:
    dimension: str          # "rpm" | "tpm" | "rpd" | "tpd"
    limit: int | None
    remaining: int
    resets_at: float | None  # epoch seconds
    seen_at: float

    def left(self, now: float | None = None) -> float | None:
        """Share left, 0..1, or None when the limit is unknown. A reading past its reset counts as full again."""
        now = now or time.time()
        if self.resets_at is not None and now >= self.resets_at:
            return 1.0
        if not self.limit:
            return 0.0 if self.remaining <= 0 else None
        return max(0.0, min(1.0, self.remaining / self.limit))


_lock = threading.Lock()
_store: dict[tuple[int, str], dict[str, Reading]] = {}


def observe(account_id: int, model: str, readings: list[Reading]) -> None:
    if not readings:
        return
    with _lock:
        slot = _store.setdefault((account_id, model), {})
        for r in readings:
            slot[r.dimension] = r


def readings(account_id: int, model: str, now: float | None = None) -> list[Reading]:
    now = now or time.time()
    with _lock:
        slot = _store.get((account_id, model), {})
        return [r for r in slot.values() if now - r.seen_at < STALE_AFTER]


def exhausted_until(account_id: int, model: str, now: float | None = None) -> float | None:
    """Epoch seconds until which the provider said nothing is left, or None."""
    now = now or time.time()
    until = [r.resets_at for r in readings(account_id, model, now) if r.remaining <= 0 and r.resets_at and r.resets_at > now]
    return max(until) if until else None


def headroom(account_id: int, model: str, now: float | None = None) -> float | None:
    """The smallest share left over the known dimensions (0..1), or None when the provider said nothing."""
    shares = [s for s in (r.left(now) for r in readings(account_id, model, now)) if s is not None]
    return min(shares) if shares else None


def view(account_id: int, model: str) -> list[dict]:
    return [{"dimension": r.dimension, "limit": r.limit, "remaining": r.remaining, "resets_at": r.resets_at}
            for r in sorted(readings(account_id, model), key=lambda r: r.dimension)]


def clear() -> None:
    with _lock:
        _store.clear()
