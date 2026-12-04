"""Phase 4: no secrets in validation errors or tracebacks, login rate limit, headers, host check, restore."""
import io
import json
import logging

import pytest

from app.database import session_scope
from app.logging_setup import JsonFormatter
from app.security import sessions
from app.security.crypto import CredentialCipher
from app.security.rate_limit import LoginLimiter
from app.services import backup
from app.tests.conftest import ADMIN, KEY_PERSONAL, MASTER_KEY, PROXY

CSRF = {"x-fam-csrf": "1"}


def test_validation_errors_do_not_echo_input(client):
    # missing display_name: the default FastAPI error would echo the whole body, key included
    for body in ({"api_key": KEY_PERSONAL, "tier": "paid"},
                 {"api_key": KEY_PERSONAL, "tier": "nope", "display_name": "x"},
                 [KEY_PERSONAL]):
        r = client.post("/api/accounts", headers=ADMIN, json=body)
        assert r.status_code == 422 and KEY_PERSONAL not in r.text
    r = client.post("/api/auth/login", headers=CSRF, json={"password": "my-secret-password"})
    assert r.status_code == 422 and "my-secret-password" not in r.text


def test_tracebacks_are_redacted():
    buf = io.StringIO()
    handler = logging.StreamHandler(buf)
    handler.setFormatter(JsonFormatter())
    logger = logging.getLogger("fam.test.exc")
    logger.addHandler(handler)
    try:
        try:
            raise RuntimeError(f"upstream said Authorization: Bearer {KEY_PERSONAL}")
        except RuntimeError:
            logger.exception("boom")
    finally:
        logger.removeHandler(handler)
    assert "Traceback" in buf.getvalue() and KEY_PERSONAL not in buf.getvalue()


def test_login_is_rate_limited(client):
    sessions.set_password("admin", "right-password")
    login = lambda pw: client.post("/api/auth/login", headers=CSRF, json={"username": "admin", "password": pw})
    assert [login("bad").status_code for _ in range(5)] == [401] * 5
    r = login("right-password")  # blocked even with the right password
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0


def test_successful_login_resets_the_counter_and_window_expires(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr("app.security.rate_limit.time.monotonic", lambda: now[0])
    lim = LoginLimiter(per_user=2, global_limit=3, window_s=60)
    assert lim.acquire("a") == 0
    lim.success("a")
    assert lim.acquire("a") == 0 and lim.acquire("a") == 0 and lim.acquire("a") == 60
    assert lim.acquire("b") == 0 and lim.acquire("c") > 0  # global limit
    now[0] += 61
    assert lim.acquire("a") == 0


def test_security_headers_and_no_docs(client):
    r = client.get("/health")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    assert r.headers["cache-control"] == "no-store"
    assert client.get("/docs").status_code == 404 and client.get("/openapi.json").status_code == 404


def test_unknown_host_is_rejected(client):
    assert client.get("/health", headers={"host": "evil.example"}).status_code == 400
    assert client.get("/v1/models", headers={**PROXY, "host": "127.0.0.1:8787"}).status_code == 200
    assert client.get("/health", headers={"host": "oc-manager.localhost:8788"}).status_code == 200  # dashboard name


def test_backup_restore_roundtrip(client, two_accounts):
    cipher = CredentialCipher(MASTER_KEY)
    with session_scope() as s:
        blob = backup.export_blob(s, cipher)
    with session_scope() as s, pytest.raises(backup.BackupError, match="--replace"):
        backup.restore_blob(s, cipher, blob)
    client.delete(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN)
    with session_scope() as s:
        counts = backup.restore_blob(s, cipher, blob, replace=True)
    assert counts["accounts"] == 2 and counts["model_aliases"] == 2
    assert len(client.get("/api/accounts", headers=ADMIN).json()) == 2
    assert len(client.get("/v1/models", headers=PROXY).json()["data"]) == 2
    from cryptography.fernet import Fernet
    with session_scope() as s, pytest.raises(backup.BackupError, match="FAM_MASTER_KEY"):
        backup.restore_blob(s, CredentialCipher(Fernet.generate_key().decode()), blob, replace=True)
