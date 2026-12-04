"""Phase 2: quota windows and thresholds, notifications, recovery, discovery, alternatives."""
import asyncio
import json
from datetime import timedelta

import httpx
import respx

from app.database import session_scope
from app.models import Notification, QuotaState
from app.services import notification_service
from app.services.notification_service import WebhookNotifier
from app.tests.conftest import (ADMIN, GEMINI, KEY_PAID, KEY_PERSONAL, KEY_WORK, PROXY, fixture, make_account,
                                make_alias)
from app.utils import utcnow


def ok_body():
    return {"id": "x", "object": "chat.completion", "created": 1, "model": "gemini-3.5-flash-lite",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "ok"}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 1, "total_tokens": 101}}


def chat(client, alias="gemini-flash-personal"):
    return client.post("/v1/chat/completions", headers=PROXY, json={"model": alias, "messages": [{"role": "user", "content": "hi"}]})


def notes(client, kind=None):
    url = "/api/notifications" + (f"?kind={kind}" if kind else "")
    return client.get(url, headers=ADMIN).json()


def limits(client, account_id):
    return {(l["model"], l["dimension"]): l for l in client.get(f"/api/accounts/{account_id}/limits", headers=ADMIN).json()["limits"]}


# ------------------------------------------------------------------ creation notifications
def test_account_and_model_created_notifications(client, two_accounts):
    kinds = [n["kind"] for n in notes(client)]
    assert kinds.count("account_created") == 2 and kinds.count("model_created") == 2
    assert all(KEY_PERSONAL not in json.dumps(n) for n in notes(client))


# ------------------------------------------------------------------ usage windows / thresholds
def test_usage_tracked_without_inventing_percentages(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    for _ in range(3):
        chat(client)
    l = limits(client, two_accounts[0]["id"])
    rpd, tpm = l[("gemini-3.5-flash-lite", "rpd")], l[("gemini-3.5-flash-lite", "tpm")]
    assert rpd["used"] == 3 and rpd["used_source"] == "local_estimate"
    assert rpd["limit"] is None and rpd["percent"] is None and rpd["limit_source"] is None  # no known limit
    assert tpm["used"] == 300  # input tokens in the rolling minute
    assert notes(client, "quota_threshold") == []


def test_thresholds_80_and_95_once_per_window(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    acc_id = two_accounts[0]["id"]
    r = client.put(f"/api/accounts/{acc_id}/limits", headers=ADMIN,
                   json={"model": "gemini-3.5-flash-lite", "dimension": "rpd", "limit": 10})
    assert r.json()["limit_source"] == "configured" and r.json()["limits_url"].startswith("https://")
    for _ in range(7):
        chat(client)
    assert notes(client, "quota_threshold") == []
    chat(client)  # 8/10 = 80 %
    chat(client)  # 9/10: still 80 %, no repeat
    th = notes(client, "quota_threshold")
    assert [n["data"]["threshold"] for n in th] == [80] and th[0]["data"]["limit_source"] == "configured"
    chat(client)  # 10/10 = 100 % -> 95 % warning (never blocks by itself: the provider decides)
    assert [n["data"]["threshold"] for n in notes(client, "quota_threshold")] == [95, 80]
    assert chat(client).status_code == 200  # local estimate never blocks requests (rule 1)
    assert limits(client, acc_id)[("gemini-3.5-flash-lite", "rpd")]["percent"] == 110.0


def test_provider_reported_limit_enables_thresholds(client, two_accounts, gemini):
    route = gemini.post("/chat/completions")
    route.mock(return_value=httpx.Response(429, json=fixture("429_rpm_free_tier.json")["body"]))
    chat(client)
    q = limits(client, two_accounts[0]["id"])[("gemini-3.5-flash-lite", "rpm")]
    assert q["limit"] == 15 and q["limit_source"] == "provider"
    # configured limit wins over the provider one; removing it falls back to the provider value
    acc = two_accounts[0]["id"]
    assert client.put(f"/api/accounts/{acc}/limits", headers=ADMIN, json={"model": "gemini-3.5-flash-lite", "dimension": "rpm", "limit": 10}).json()["limit"] == 10
    r = client.put(f"/api/accounts/{acc}/limits", headers=ADMIN, json={"model": "gemini-3.5-flash-lite", "dimension": "rpm", "limit": None}).json()
    assert r["limit"] == 15 and r["limit_source"] == "provider"


def test_limit_config_validation(client, two_accounts):
    acc = two_accounts[0]["id"]
    assert client.put(f"/api/accounts/{acc}/limits", headers=ADMIN, json={"model": "m", "dimension": "rph", "limit": 5}).status_code == 422
    assert client.put(f"/api/accounts/{acc}/limits", headers=ADMIN, json={"model": "m", "dimension": "rpd", "limit": 0}).status_code == 422


# ------------------------------------------------------------------ limit / auth / provider notifications
def test_limit_errors_notify_once(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    chat(client)
    chat(client)  # served from state: no new notification
    ex = notes(client, "quota_exhausted")
    assert len(ex) == 1 and ex[0]["severity"] == "error" and ex[0]["alias_id"] == "gemini-flash-personal"
    assert ex[0]["data"]["dimension"] == "rpd"


def test_rpm_limit_is_info_level(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpm_free_tier.json")["body"]))
    chat(client)
    assert [n["severity"] for n in notes(client, "rate_limited")] == ["info"]


def test_auth_and_provider_error_notifications(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(side_effect=[
        httpx.Response(400, json=fixture("400_invalid_api_key.json")["body"]),
        httpx.Response(503, json=fixture("503_unavailable.json")["body"]),
        httpx.Response(503, json=fixture("503_unavailable.json")["body"]),
        httpx.Response(400, json=fixture("400_context_too_long.synthetic.json")["body"]),
    ])
    chat(client)
    chat(client)  # short-circuited: auth_failed, no second notification
    chat(client, "gemini-flash-work")
    chat(client, "gemini-flash-work")
    chat(client, "gemini-flash-work")
    assert len(notes(client, "auth_failed")) == 1
    assert len(notes(client, "provider_error")) == 1  # deduplicated per hour
    assert "context" not in json.dumps(notes(client, "provider_error"))  # context_too_long is not a provider error


def test_muted_kinds_are_not_stored(client, two_accounts, gemini):
    acc = two_accounts[0]["id"]
    client.patch(f"/api/accounts/{acc}", headers=ADMIN, json={"notification_prefs": {"muted": ["rate_limited"]}})
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpm_free_tier.json")["body"]))
    chat(client)
    assert notes(client, "rate_limited") == []


def test_notifications_api(client, two_accounts):
    assert client.get("/api/notifications/unread-count", headers=ADMIN).json()["unread"] == 4
    first = notes(client)[0]["id"]
    assert client.post(f"/api/notifications/{first}/read", headers=ADMIN).json()["read"] is True
    assert client.get("/api/notifications/unread-count", headers=ADMIN).json()["unread"] == 3
    assert client.post("/api/notifications/read-all", headers=ADMIN).json()["marked"] == 3
    assert notes(client) and client.get("/api/notifications?unread=true", headers=ADMIN).json() == []


# ------------------------------------------------------------------ recovery task
def _expire_blocks():
    with session_scope() as s:
        for q in s.query(QuotaState).filter(QuotaState.blocked_until.is_not(None)):
            q.blocked_until = utcnow() - timedelta(seconds=1)


def test_recovery_task_restores_account_and_notifies(client, settings, two_accounts, gemini):
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    gemini.get("/models").mock(return_value=httpx.Response(200, json={"data": [{"id": "models/gemini-3.5-flash-lite"}]}))
    chat(client)
    acc = two_accounts[0]["id"]
    assert client.get(f"/api/accounts/{acc}", headers=ADMIN).json()["status"] == "limited"
    app = client.app
    # not expired yet: nothing happens
    assert asyncio.run(_recover(app)) == []
    _expire_blocks()
    assert asyncio.run(_recover(app)) == [acc]
    a = client.get(f"/api/accounts/{acc}", headers=ADMIN).json()
    assert a["status"] == "available" and a["recovery_at"] is None
    rec = notes(client, "recovered")
    assert len(rec) == 1 and rec[0]["data"]["previous_error_class"] == "daily_limit"
    route.mock(return_value=httpx.Response(200, json=ok_body()))
    assert chat(client).status_code == 200  # goes upstream again


async def _recover(app):
    from app.services.background import run_recovery_once
    return await run_recovery_once(app.state.settings, app.state.cipher, app.state.http)


def test_recovery_probe_detects_revoked_key(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    gemini.get("/models").mock(return_value=httpx.Response(400, json=fixture("400_invalid_api_key.json")["body"]))
    chat(client)
    _expire_blocks()
    assert asyncio.run(_recover(client.app)) == []
    acc = client.get(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN).json()
    assert acc["status"] == "auth_failed" and len(notes(client, "auth_failed")) == 1


def test_recovery_survives_network_error_in_probe(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    gemini.get("/models").mock(side_effect=httpx.ConnectError("down"))
    chat(client)
    _expire_blocks()
    assert asyncio.run(_recover(client.app)) == [two_accounts[0]["id"]]


# ------------------------------------------------------------------ discovery
def test_model_discovery_baseline_then_new(client, two_accounts, gemini):
    from app.services.background import run_discovery_once
    route = gemini.get("/models")
    route.mock(return_value=httpx.Response(200, json={"data": [{"id": "models/gemini-3.5-flash-lite"}]}))
    assert asyncio.run(run_discovery_once(client.app.state.cipher, client.app.state.http)) == {"gemini": []}
    assert notes(client, "upstream_model_discovered") == []  # first run = baseline
    route.mock(return_value=httpx.Response(200, json={"data": [{"id": "models/gemini-3.5-flash-lite"}, {"id": "models/gemini-9-flash"}]}))
    assert asyncio.run(run_discovery_once(client.app.state.cipher, client.app.state.http)) == {"gemini": ["gemini-9-flash"]}
    assert asyncio.run(run_discovery_once(client.app.state.cipher, client.app.state.http)) == {"gemini": []}
    assert [n["data"]["model"] for n in notes(client, "upstream_model_discovered")] == ["gemini-9-flash"]


# ------------------------------------------------------------------ alternatives endpoint
def test_alternatives_endpoint(client, gemini):
    a = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, a["id"], "flash-personal")
    w = make_account(client, "Work", KEY_WORK, "work-proj-2")
    make_alias(client, w["id"], "flash-work")
    make_alias(client, w["id"], "pro-work", upstream="gemini-pro-latest")  # other family: not equivalent
    pk = next(x["id"] for x in client.get("/api/aliases", headers=ADMIN).json() if x["alias_id"] == "flash-personal")
    assert [x["alias_id"] for x in client.get(f"/api/aliases/{pk}/alternatives", headers=ADMIN).json()] == ["flash-work"]
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    chat(client, "flash-work")  # work is now limited on flash-lite
    assert client.get(f"/api/aliases/{pk}/alternatives", headers=ADMIN).json() == []


# ------------------------------------------------------------------ webhook
def test_webhook_disabled_by_default_and_redacted_when_enabled(client, two_accounts):
    assert WebhookNotifier("", enabled=True).enabled is False
    assert WebhookNotifier("http://hook.test/x").enabled is False
    with respx.mock(assert_all_called=False) as mock:
        hook = mock.post("http://hook.test/x").mock(return_value=httpx.Response(204))
        notifier = WebhookNotifier("http://hook.test/x", enabled=True)
        notification_service.configure([notifier])
        try:
            with session_scope() as s:
                from app.models import NotificationKind, Severity
                notification_service.emit(s, NotificationKind.provider_error, Severity.warning, "t",
                                          f"leaked {KEY_PERSONAL} here")
            import time
            for _ in range(50):
                if hook.called:
                    break
                time.sleep(0.02)
        finally:
            notification_service.configure([])
        assert hook.called
        body = hook.calls[0].request.content.decode()
        assert KEY_PERSONAL not in body and "[REDACTED]" in body


def test_block_applies_to_alias_model_even_if_provider_reports_another_name(client, gemini):
    a = make_account(client, "Paid", KEY_PAID, "paid-proj-9", tier="paid")
    make_alias(client, a["id"], "flash-latest", upstream="gemini-flash-latest")
    # the fixture's quotaDimensions.model is "gemini-3.5-flash-lite"
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    chat(client, "flash-latest")
    r = chat(client, "flash-latest")
    assert route.call_count == 1 and r.json()["error"]["served_from_state"]


def test_background_tasks_start_and_stop(settings):
    from fastapi.testclient import TestClient

    from app.main import create_app
    settings.recovery_interval_s, settings.model_discovery_interval_s = 3600, 3600
    with TestClient(create_app(settings)) as c:
        assert c.get("/health").status_code == 200
