from datetime import timedelta

from app.database import session_scope
from app.models import QuotaState, UsageEvent
from app.models.provider import QuotaDimension, QuotaSource
from app.services import usage_tracker
from app.services.usage_tracker import UsageRecord
from app.tests.conftest import ADMIN, make_account
from app.utils import utcnow


def _event(account_id, alias, age, tokens, status=200):
    return UsageEvent(ts=utcnow() - age, account_id=account_id, alias_id=alias, upstream_model="gemini-3.5-flash-lite",
                      input_tokens=tokens, output_tokens=10, http_status=status)


def test_live_windows_and_totals(client, two_accounts):
    p, _ = two_accounts
    with session_scope() as s:
        s.add_all([_event(p["id"], "gemini-flash-personal", timedelta(seconds=5), 1000),
                   _event(p["id"], "gemini-flash-personal", timedelta(minutes=10), 500),
                   _event(p["id"], "gemini-flash-personal", timedelta(days=40), 7)])
        s.add(QuotaState(account_id=p["id"], model="gemini-3.5-flash-lite", dimension=QuotaDimension.tpm, used=999999,
                         provider_limit=250000, source=QuotaSource.provider))
    body = client.get("/api/usage/live", headers=ADMIN).json()
    acc = next(a for a in body["accounts"] if a["id"] == p["id"])
    win = {w["dimension"]: w for w in acc["models"][0]["windows"]}
    assert win["tpm"]["used"] == 1000 and win["tpm"]["limit"] == 250000 and win["tpm"]["percent"] == 0.4
    assert win["rpm"]["used"] == 1 and win["rpm"]["percent"] is None  # unknown limit: no percentage
    assert acc["totals"]["all"]["requests"] == 3 and acc["totals"]["30d"]["requests"] == 2
    assert body["totals"]["all"]["input_tokens"] == 1507
    assert acc["models"][0]["totals"]["all"]["requests"] == 3
    summary = {m["model"]: m for m in body["models"]}["gemini-3.5-flash-lite"]
    assert summary["totals"]["30d"] == {"requests": 2, "input_tokens": 1500, "output_tokens": 20, "errors": 0}
    assert p["id"] in summary["accounts"]


def test_stored_used_of_a_finished_window_reads_zero(client, two_accounts):
    p, _ = two_accounts
    with session_scope() as s:
        s.add(_event(p["id"], "gemini-flash-personal", timedelta(minutes=5), 400))
        s.add(QuotaState(account_id=p["id"], model="gemini-3.5-flash-lite", dimension=QuotaDimension.tpm, used=400,
                         source=QuotaSource.local_estimate))
    rows = client.get(f"/api/accounts/{p['id']}/limits", headers=ADMIN).json()["limits"]
    assert next(r for r in rows if r["dimension"] == "tpm")["used"] == 0


def test_summary_endpoint(client, two_accounts):
    p, _ = two_accounts
    with session_scope() as s:
        s.add(_event(p["id"], "gemini-flash-personal", timedelta(seconds=5), 100, status=429))
    row = client.get("/api/usage/summary", headers=ADMIN).json()[0]
    assert row["requests"] == 1 and row["any_estimated"] is False


def test_live_reports_the_last_limit_hit_even_after_it_refilled(client):
    acc = make_account(client, "Hit", "AIzaSyFAKEhit00000000000000000000000007", "hit-proj-1", model="gemini-3.5-flash")
    usage_tracker.record(UsageRecord(acc["id"], "x", "gemini-3.5-flash", False, 429, error_class="rate_limit_minute",
                                     quota_info={"dimension": "tpm", "limit": 250000}))
    hit = client.get("/api/usage/live", headers=ADMIN).json()["accounts"][0]["last_limit"]
    assert (hit["dimension"], hit["limit"], hit["error_class"]) == ("tpm", 250000, "rate_limit_minute")


def test_errors_list_and_severity_filter(client):
    acc = make_account(client, "Err", "AIzaSyFAKEerr00000000000000000000000008", "err-proj-1", model="gemini-3.5-flash")
    for cls, status in (("rate_limit_minute", 429), ("upstream_error", 500)):
        usage_tracker.record(UsageRecord(acc["id"], "x", "gemini-3.5-flash", False, status, error_class=cls))
    usage_tracker.record(UsageRecord(acc["id"], "x", "gemini-3.5-flash", False, 200))
    got = client.get("/api/usage/errors", headers=ADMIN).json()
    assert [(e["error_class"], e["severity"], e["account_name"]) for e in got] == [
        ("upstream_error", "error", "Err"), ("rate_limit_minute", "warning", "Err")]
    assert client.get("/api/usage/errors?period=nope", headers=ADMIN).status_code == 422
    infos = client.get("/api/notifications?severity=info", headers=ADMIN).json()
    assert infos and {n["severity"] for n in infos} == {"info"}
    assert client.get("/api/notifications?severity=error", headers=ADMIN).json() == []
