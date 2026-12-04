"""Human-readable error messages shown in OpenCode's TUI (the main in-OpenCode channel)."""
import math
from datetime import datetime
from zoneinfo import ZoneInfo

from app.models.provider import ErrorClass
from app.services.error_classifier import next_pacific_midnight
from app.utils import next_utc_midnight
from app.utils import as_utc, utcnow

_DIM_LABEL = {"rpm": "RPM", "tpm": "TPM", "rpd": "RPD", "tpd": "TPD", "monthly": "monthly"}


def _reset_cycle(dimension: str | None, error_class: ErrorClass, tz: str, provider: str = "gemini") -> str:
    """How often this kind of quota refills, in the user's time zone."""
    if dimension in ("rpm", "tpm") or error_class == ErrorClass.rate_limit_minute:
        return "Per-minute quotas refill every minute"
    if dimension == "monthly" or error_class == ErrorClass.monthly_limit:
        return "Monthly quotas refill on the 1st of each month (midnight Pacific time)"
    if provider == "openrouter":
        local = as_utc(next_utc_midnight()).astimezone(ZoneInfo(tz))
        return f"Daily quotas refill every 24 h at {local:%H:%M} {tz} (midnight UTC)"
    local = as_utc(next_pacific_midnight()).astimezone(ZoneInfo(tz))
    return f"Daily quotas refill every 24 h at {local:%H:%M} {tz} (midnight Pacific time)"


def _left(recovery_at: datetime) -> str:
    mins = max(1, math.ceil((as_utc(recovery_at) - utcnow()).total_seconds() / 60))
    h, m = divmod(mins, 60)
    return f"{h} h {m} min" if h else f"{m} min"


def _when(recovery_at: datetime, tz: str) -> str:
    """'at 09:00 (Europe/Madrid), in 22 h 40 min': the clock time and how long is left."""
    local = as_utc(recovery_at).astimezone(ZoneInfo(tz))
    today = utcnow().astimezone(ZoneInfo(tz)).date()
    day = "" if local.date() == today else f"on {local:%d/%m} "
    return f"{day}at {local:%H:%M} ({tz}), in {_left(recovery_at)}"


def request_too_big(dimension: str | None, limit: int | None, request_tokens: int | None) -> bool:
    """True when one request alone is (about) as large as the per-minute token limit: waiting cannot help."""
    return dimension == "tpm" and bool(limit) and bool(request_tokens) and request_tokens >= 0.95 * limit


def limit_message(name: str, error_class: ErrorClass, dimension: str | None, recovery_at: datetime | None,
                  estimated: bool, tz: str, alternatives: list[str], free: bool = True,
                  limit: int | None = None, request_tokens: int | None = None, provider: str = "gemini") -> str:
    dim = _DIM_LABEL.get(dimension or "", (dimension or "").upper() or "?")
    est = " (estimate)" if estimated else ""
    if error_class == ErrorClass.rate_limit_minute and request_too_big(dimension, limit, request_tokens):
        # Retrying cannot work: say so instead of "retry in N s" (which OpenCode would repeat forever).
        head = (f"{name}: this conversation now sends about {request_tokens:,} input tokens per request, as much as the "
                f"model's per-minute limit on this account ({limit:,} tokens per minute). Waiting will not help. "
                "Compact the conversation (/compact), start a new session, or select another model with /models.")
    elif error_class == ErrorClass.rate_limit_minute:
        secs = max(1, math.ceil((as_utc(recovery_at) - utcnow()).total_seconds())) if recovery_at else 60
        head = f"{name} has reached its per-minute limit ({dim}). It can be used again in {secs} s{est}. OpenCode retries by itself."
        if dimension == "tpm" and limit and request_tokens and request_tokens * 2 > limit:
            head += (f" This conversation sends about {request_tokens:,} input tokens per request and the limit is "
                     f"{limit:,} per minute, so only one request fits per minute: each step will wait. "
                     "To go faster, compact the conversation (/compact) or select another model with /models.")
    elif error_class == ErrorClass.daily_limit:
        head = f"{name} has used up its daily quota ({dim}). Waiting a minute will not help."
        head += f" You can use it again {_when(recovery_at, tz)}{est}." if recovery_at else " The provider did not say when it refills."
    elif error_class == ErrorClass.monthly_limit:
        head = f"{name} has used up its monthly quota. Waiting a minute will not help."
        head += f" You can use it again {_when(recovery_at, tz)}{est}." if recovery_at else ""
    else:
        head = f"{name} has exhausted its quota. Waiting a minute will not help."
        head += f" It should work again {_when(recovery_at, tz)}{est}." if recovery_at else " The provider did not say when."
    if alternatives:
        # Recommendation only: nothing switches automatically (rule 1).
        return (f"{head} Other models in your dashboard still have quota: {', '.join(alternatives)}. "
                f"To keep working, select one with /models. {_reset_cycle(dimension, error_class, tz, provider)}.")
    # Nothing switches automatically (rule 1): say so plainly and tell the user what they can do.
    kind = "free models" if free else "models"
    return (f"{head} No {kind} with quota left: every other account with an equivalent model has also used up its quota. "
            f"Select another model manually with /models, or wait for the next refill. {_reset_cycle(dimension, error_class, tz, provider)}.")
