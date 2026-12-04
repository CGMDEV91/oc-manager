"""Classifies upstream errors into the classes the account state machine understands.

Gemini's OpenAI-compatible endpoint returns errors in *Google* format wrapped in a
JSON array: [{"error": {"code", "message", "status", "details": [...]}}] (research §2.3).
"""
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.models.provider import ErrorClass, QuotaDimension
from app.security.redaction import redact
from app.utils import utcnow

PACIFIC = ZoneInfo("America/Los_Angeles")
TEMPORARY_LIMITS = {ErrorClass.rate_limit_minute, ErrorClass.daily_limit, ErrorClass.monthly_limit, ErrorClass.quota_exhausted}
LONG_LIMITS = {ErrorClass.daily_limit, ErrorClass.monthly_limit, ErrorClass.quota_exhausted}


@dataclass
class ClassifiedError:
    error_class: ErrorClass
    upstream_status: int | None
    provider_message: str
    retry_after_s: float | None = None
    recovery_at: datetime | None = None
    recovery_estimated: bool = False
    quota: dict | None = None
    raw: dict = field(default_factory=dict)

    @property
    def is_limit(self) -> bool:
        return self.error_class in TEMPORARY_LIMITS


def next_pacific_midnight(now: datetime | None = None) -> datetime:
    """Gemini RPD quotas reset at midnight Pacific time (aistudio.google.com/docs/rate-limits)."""
    now_pt = (now or utcnow()).astimezone(PACIFIC)
    nxt = (now_pt + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return nxt.astimezone(ZoneInfo("UTC"))


def next_pacific_month(now: datetime | None = None) -> datetime:
    now_pt = (now or utcnow()).astimezone(PACIFIC)
    year, month = (now_pt.year + 1, 1) if now_pt.month == 12 else (now_pt.year, now_pt.month + 1)
    return datetime(year, month, 1, tzinfo=PACIFIC).astimezone(ZoneInfo("UTC"))


def _parse_duration(value: str | None) -> float | None:
    if not value:
        return None
    m = re.fullmatch(r"\s*([\d.]+)s\s*", str(value))
    return float(m.group(1)) if m else None


def _google_error(body: str | bytes | dict | list | None) -> dict:
    if isinstance(body, (bytes, str)):
        try:
            body = json.loads(body or "{}")
        except (ValueError, TypeError):
            return {"message": str(body)[:500]}
    if isinstance(body, list):
        body = body[0] if body else {}
    if not isinstance(body, dict):
        return {}
    err = body.get("error", body)
    return err if isinstance(err, dict) else {"message": str(err)}


def classify_gemini(status: int, body, headers: dict | None = None, now: datetime | None = None) -> ClassifiedError:
    now = now or utcnow()
    err = _google_error(body)
    message = str(err.get("message", ""))
    gstatus = str(err.get("status", ""))
    msg_l = message.lower()
    details = err.get("details") or []

    violations, retry_delay = [], None
    for d in details:
        t = d.get("@type", "")
        if t.endswith("QuotaFailure"):
            violations.extend(d.get("violations") or [])
        elif t.endswith("RetryInfo"):
            retry_delay = _parse_duration(d.get("retryDelay"))
    if retry_delay is None and headers:
        try:
            retry_delay = float(headers.get("retry-after", ""))
        except ValueError:
            retry_delay = None
    if retry_delay is None:
        m = re.search(r"retry in ([\d.]+)s", msg_l)
        retry_delay = float(m.group(1)) if m else None

    def result(cls: ErrorClass, **kw) -> ClassifiedError:
        return ClassifiedError(cls, status, redact(message)[:500], raw={"status": gstatus}, **kw)

    # --- quota / rate limits -------------------------------------------------
    if status == 429 or gstatus == "RESOURCE_EXHAUSTED":
        v = violations[0] if violations else {}
        quota_id = v.get("quotaId", "")
        metric = v.get("quotaMetric", "")
        text = f"{quota_id} {v.get('description', '')} {message}".lower()
        is_tokens = "token" in metric.lower() or "token" in quota_id.lower()
        limit = None
        try:
            limit = int(v.get("quotaValue")) if v.get("quotaValue") is not None else None
        except ValueError:
            pass
        quota = {
            "quota_id": quota_id or None, "metric": metric or None, "limit": limit,
            "model": (v.get("quotaDimensions") or {}).get("model"),
        }
        if "perday" in text.replace(" ", "") or "per day" in text:
            quota["dimension"] = (QuotaDimension.tpd if is_tokens else QuotaDimension.rpd).value
            return result(ErrorClass.daily_limit, retry_after_s=retry_delay,
                          recovery_at=next_pacific_midnight(now), quota=quota)
        if "permonth" in text.replace(" ", "") or "monthly" in text or "per month" in text:
            quota["dimension"] = QuotaDimension.monthly.value
            return result(ErrorClass.monthly_limit, recovery_at=next_pacific_month(now), recovery_estimated=True, quota=quota)
        if "perminute" in text.replace(" ", "") or "per minute" in text:
            quota["dimension"] = (QuotaDimension.tpm if is_tokens else QuotaDimension.rpm).value
            delay, est = (retry_delay, False) if retry_delay is not None else (60.0, True)
            return result(ErrorClass.rate_limit_minute, retry_after_s=delay,
                          recovery_at=now + timedelta(seconds=delay), recovery_estimated=est, quota=quota)
        if any(w in msg_l for w in ("billing", "prepay", "credit", "spend")) and not violations and retry_delay is None:
            return result(ErrorClass.quota_exhausted, recovery_at=now + timedelta(hours=1), recovery_estimated=True,
                          quota=quota if quota_id else None)
        # Bare 429 with no detail: most likely a short window. Recovery is an estimate.
        delay, est = (retry_delay, False) if retry_delay is not None else (60.0, True)
        return result(ErrorClass.rate_limit_minute, retry_after_s=delay, recovery_at=now + timedelta(seconds=delay),
                      recovery_estimated=est, quota=quota if quota_id else None)

    # --- credentials ---------------------------------------------------------
    if status in (401, 403) or gstatus in ("UNAUTHENTICATED", "PERMISSION_DENIED") or \
            "api key" in msg_l or "api_key_invalid" in msg_l:
        if status == 402 or "prepay" in msg_l:
            return result(ErrorClass.quota_exhausted, recovery_estimated=True)
        return result(ErrorClass.auth_error)
    if status == 402:
        return result(ErrorClass.quota_exhausted, recovery_estimated=True)

    # --- request / model problems -------------------------------------------
    if status == 404 or gstatus == "NOT_FOUND" or "no longer available" in msg_l:
        return result(ErrorClass.model_unavailable)
    if status == 400 and ("token count" in msg_l or "exceeds the maximum number of tokens" in msg_l
                          or "context length" in msg_l or "too long" in msg_l):
        return result(ErrorClass.context_too_long)
    return result(ErrorClass.upstream_error)


def network_error(exc: Exception) -> ClassifiedError:
    return ClassifiedError(ErrorClass.network_error, None, redact(f"{type(exc).__name__}: {exc}")[:300])
