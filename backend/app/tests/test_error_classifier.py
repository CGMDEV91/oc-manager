from datetime import datetime, timezone

import pytest

from app.models.provider import ErrorClass
from app.services.error_classifier import classify_gemini, next_pacific_midnight
from app.tests.conftest import fixture

NOW = datetime(2026, 12, 3, 13, 0, tzinfo=timezone.utc)


def classify(name):
    f = fixture(name)
    return classify_gemini(f["status"], f["body"], now=NOW)


def test_real_rpm_429():
    ce = classify("429_rpm_free_tier.json")
    assert ce.error_class == ErrorClass.rate_limit_minute
    assert ce.retry_after_s == 33
    assert ce.quota == {"quota_id": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                        "metric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                        "limit": 15, "model": "gemini-3.5-flash-lite", "dimension": "rpm"}
    assert (ce.recovery_at - NOW).total_seconds() == 33 and not ce.recovery_estimated


def test_rpd_resets_at_pacific_midnight():
    ce = classify("429_rpd_free_tier.synthetic.json")
    assert ce.error_class == ErrorClass.daily_limit and ce.quota["dimension"] == "rpd" and ce.quota["limit"] == 1000
    # 13:00 UTC = 05:00 PST -> next midnight PST = 08:00 UTC next day (= 09:00 Europe/Madrid)
    assert ce.recovery_at == datetime(2026, 12, 4, 8, 0, tzinfo=timezone.utc)
    assert next_pacific_midnight(NOW) == ce.recovery_at


def test_tpm_is_token_dimension():
    ce = classify("429_tpm_free_tier.synthetic.json")
    assert ce.error_class == ErrorClass.rate_limit_minute and ce.quota["dimension"] == "tpm" and ce.retry_after_s == 12


def test_bare_429_is_estimated():
    ce = classify("429_bare.synthetic.json")
    assert ce.error_class == ErrorClass.rate_limit_minute and ce.recovery_estimated


@pytest.mark.parametrize("name,cls", [
    ("400_invalid_api_key.json", ErrorClass.auth_error),          # real: 400 INVALID_ARGUMENT, not 401
    ("403_key_leaked.synthetic.json", ErrorClass.auth_error),
    ("404_model_unavailable_new_users.json", ErrorClass.model_unavailable),
    ("400_context_too_long.synthetic.json", ErrorClass.context_too_long),
    ("503_unavailable.json", ErrorClass.upstream_error),
    ("400_missing_thought_signature.json", ErrorClass.upstream_error),
])
def test_other_classes(name, cls):
    assert classify(name).error_class == cls


def test_monthly_and_exhausted():
    body = [{"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Your prepayment credits are depleted. Check billing."}}]
    assert classify_gemini(429, body, now=NOW).error_class == ErrorClass.quota_exhausted
    body = [{"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "x", "details": [
        {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": "RequestsPerMonthPerProject"}]}]}}]
    assert classify_gemini(429, body, now=NOW).error_class == ErrorClass.monthly_limit


def test_unparseable_body_is_upstream_error():
    assert classify_gemini(500, b"<html>oops</html>").error_class == ErrorClass.upstream_error
