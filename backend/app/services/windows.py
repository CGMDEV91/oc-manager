"""Quota windows. Gemini resets daily quotas at midnight Pacific time; per-minute windows are
treated as rolling 60 s (the provider does not document alignment, so this is a local estimate)."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.models.provider import QuotaDimension
from app.services.error_classifier import next_pacific_midnight, next_pacific_month

PACIFIC = ZoneInfo("America/Los_Angeles")
UTC = ZoneInfo("UTC")
MINUTE_DIMS = {QuotaDimension.rpm, QuotaDimension.tpm}
TOKEN_DIMS = {QuotaDimension.tpm, QuotaDimension.tpd}


def window_bounds(dim: QuotaDimension, now: datetime) -> tuple[datetime, datetime]:
    """(start, resets_at) of the window that contains `now`."""
    if dim in MINUTE_DIMS:
        return now - timedelta(seconds=60), now + timedelta(seconds=60)
    pt = now.astimezone(PACIFIC)
    if dim == QuotaDimension.monthly:
        start = pt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        return start.astimezone(UTC), next_pacific_month(now)
    start = pt.replace(hour=0, minute=0, second=0, microsecond=0)
    return start.astimezone(UTC), next_pacific_midnight(now)


def window_key(dim: QuotaDimension, now: datetime) -> str:
    """Stable id of the current window, used to send each threshold warning once per window."""
    if dim in MINUTE_DIMS:
        return now.astimezone(UTC).strftime("%Y%m%dT%H%M")
    pt = now.astimezone(PACIFIC)
    return pt.strftime("%Y-%m") if dim == QuotaDimension.monthly else pt.strftime("%Y-%m-%d")
