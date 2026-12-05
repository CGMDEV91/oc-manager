import re
from datetime import timedelta

from app.models.provider import ErrorClass
from app.services.limit_messages import limit_message
from app.utils import utcnow

TZ = "Europe/Madrid"


def test_alternatives_are_listed():
    msg = limit_message("Gemini Flash (Personal)", ErrorClass.daily_limit, "rpd", utcnow() + timedelta(hours=3), False, TZ,
                        ["Gemini Flash (Work) (free-accounts/gemini-flash-work)"])
    assert "Other models in your dashboard still have quota: Gemini Flash (Work) (free-accounts/gemini-flash-work)." in msg
    assert "select one with /models" in msg and "Daily quotas refill every 24 h at" in msg


def test_no_free_models_left_daily():
    msg = limit_message("Gemini Flash (Work)", ErrorClass.daily_limit, "rpd", utcnow() + timedelta(hours=3), False, TZ, [])
    assert "No free models with quota left" in msg and "Select another model manually with /models" in msg
    assert "Daily quotas refill every 24 h at" in msg and "midnight Pacific time" in msg


def test_no_models_left_per_minute_and_paid_wording():
    msg = limit_message("Pro (Paid)", ErrorClass.rate_limit_minute, "tpm", utcnow() + timedelta(seconds=20), False, TZ, [],
                        free=False)
    assert "No models with quota left" in msg and "Per-minute quotas refill every minute" in msg


def test_daily_says_when_and_how_long():
    msg = limit_message("Flash", ErrorClass.daily_limit, "rpd", utcnow() + timedelta(hours=3, minutes=10), False, TZ, [])
    # After about 20:50 local time the moment is tomorrow, and the message names the day.
    assert re.search(r"Waiting a minute will not help\. You can use it again (on \d\d/\d\d )?at ", msg) and ", in 3 h 10 min" in msg


def test_request_bigger_than_tpm_says_waiting_will_not_help():
    msg = limit_message("Flash", ErrorClass.rate_limit_minute, "tpm", utcnow() + timedelta(seconds=50), False, TZ, [],
                        limit=250_000, request_tokens=260_000)
    assert "about 260,000 input tokens per request" in msg and "Waiting will not help" in msg and "/compact" in msg
    assert "Retry in" not in msg and "can be used again in" not in msg


def test_one_request_per_minute_is_explained():
    msg = limit_message("Flash", ErrorClass.rate_limit_minute, "tpm", utcnow() + timedelta(seconds=50), False, TZ, [],
                        limit=250_000, request_tokens=185_099)
    assert "can be used again in 50 s" in msg or "can be used again in 49 s" in msg
    assert "only one request fits per minute" in msg
