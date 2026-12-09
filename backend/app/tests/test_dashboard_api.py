"""Phase 3 backend: login sessions, CSRF, CORS, settings, stats and encrypted backup."""
import json

import httpx
import pytest

from app.security import sessions
from app.security.crypto import CredentialCipher
from app.tests.conftest import ADMIN, KEY_PERSONAL, MASTER_KEY, PROXY, fixture

PASSWORD = "test-password-123"
CSRF = {"x-och-csrf": "1"}


@pytest.fixture
def logged(client):
    sessions.set_password("admin", PASSWORD)
    r = client.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}, headers=CSRF)
    assert r.status_code == 200
    return r


def test_login_cookie_flags_and_session(client, logged):
    cookie = logged.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api" in cookie
    assert client.get("/api/auth/me").json() == {"username": "admin", "remote": False}
    assert client.get("/api/accounts").status_code == 200
    client.post("/api/auth/logout", headers=CSRF)
    assert client.get("/api/accounts").status_code == 401


def test_wrong_password_and_unknown_user(client):
    sessions.set_password("admin", PASSWORD)
    for user, pw in (("admin", "nope-nope-nope"), ("ghost", PASSWORD)):
        assert client.post("/api/auth/login", json={"username": user, "password": pw}, headers=CSRF).status_code == 401
    assert client.get("/api/accounts").status_code == 401


def test_setup_required_flag_and_empty_password(client):
    assert client.get("/api/auth/me").json()["detail"]["setup_required"] is True
    with pytest.raises(ValueError):
        sessions.set_password("admin", "")
    sessions.set_password("admin", "abc")  # no minimum length


def test_csrf_header_required_for_cookie_writes(client, logged):
    assert client.post("/api/opencode/sync").status_code == 403
    assert client.post("/api/opencode/sync", headers=CSRF).status_code == 200
    # the bearer token (scripts) does not need it
    client.cookies.clear()
    assert client.post("/api/opencode/sync", headers=ADMIN).status_code == 200


def test_session_cookie_does_not_open_the_proxy(client, logged):
    assert client.get("/v1/models").status_code == 401


def test_cors_only_for_dashboard_origin(client, settings):
    def preflight(origin):
        return client.options("/api/accounts", headers={"origin": origin, "access-control-request-method": "GET"})
    assert preflight(settings.frontend_origin).headers["access-control-allow-origin"] == settings.frontend_origin
    assert "access-control-allow-origin" not in preflight("http://127.0.0.1:3000").headers


def test_settings_update_and_validation(client, settings, two_accounts):
    r = client.put("/api/settings", headers=ADMIN, json={"opencode_format": "v2", "opencode_config_filename": "other.json",
                                                         "quota_thresholds": [95, 50], "muted_kinds": ["model_created"]})
    body = r.json()
    assert body["effective_format"] == "v2" and body["quota_thresholds"] == [50, 95]
    assert body["opencode_config_path"].endswith("/out/other.json")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["format"] == "v2"
    for bad in ({"opencode_config_filename": "../x.json"}, {"quota_thresholds": [0]}, {"opencode_format": "v3"}):
        assert client.put("/api/settings", headers=ADMIN, json=bad).status_code == 422
    # '' restores the env value
    assert client.put("/api/settings", headers=ADMIN, json={"opencode_format": ""}).json()["effective_format"] == "v1"
    before = len(client.get("/api/notifications", headers=ADMIN).json())
    client.post("/api/aliases", headers=ADMIN, json={"account_id": two_accounts[0]["id"], "upstream_model": "gemini-3.5-flash-lite", "alias_id": "muted-one"})
    assert len(client.get("/api/notifications", headers=ADMIN).json()) == before


def test_stats(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(side_effect=[
        httpx.Response(200, json={"choices": [{"message": {"content": "x"}}], "usage": {"prompt_tokens": 5, "completion_tokens": 2}}),
        httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"])])
    for _ in range(3):
        client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    d = client.get("/api/stats?days=7", headers=ADMIN).json()
    assert len(d["days"]) == 7
    row = d["rows"][0]
    assert (row["requests"], row["errors"], row["rejected_locally"], row["input_tokens"]) == (2, 1, 1, 5)
    assert d["errors_by_class"] == {"daily_limit": 1} and d["limit_history"][0]["error_class"] == "daily_limit"


def test_encrypted_backup(client, two_accounts, logged):
    r = client.post("/api/backup/export", headers=CSRF)
    assert r.status_code == 200 and "och-backup-" in r.headers["content-disposition"]
    assert b"Personal" not in r.content and KEY_PERSONAL.encode() not in r.content
    data = json.loads(CredentialCipher(MASTER_KEY).decrypt_bytes(r.content))
    assert len(data["tables"]["accounts"]) == 2
    assert "dashboard_users" not in data["tables"] and "dashboard_sessions" not in data["tables"]
    assert KEY_PERSONAL not in json.dumps(data)  # still encrypted per credential
