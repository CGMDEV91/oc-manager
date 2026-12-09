"""The rename to OpenCode Harbor (0.15.0; before it FAM -> OCM in 0.4.0): an install, a browser tab or a client from
before the update keeps working."""
import json

from app.config import apply_legacy_env
from app.services import clients
from app.tests.conftest import ADMIN, API_TOKEN, PROXY
from app.tests.test_dashboard_api import PASSWORD, logged  # noqa: F401  (fixture)


def test_old_settings_are_read_as_the_new_ones_without_replacing_a_new_one():
    env = {"FAM_MASTER_KEY": "k", "FAM_PORT": "1", "OCM_PORT": "2", "OCH_HOST": "h", "OCM_HOST": "x", "OTHER": "x"}
    assert sorted(apply_legacy_env(env)) == ["OCH_MASTER_KEY", "OCH_PORT"]
    assert env["OCH_MASTER_KEY"] == "k" and env["OCH_PORT"] == "2" and env["OCH_HOST"] == "h"   # OCM_ beats FAM_, OCH_ beats both
    assert "OCH_OPENCODE_TOKEN_ENV" not in env


def test_before_the_rename_the_generated_config_keeps_reading_the_old_token_variable():
    env = {"OCM_API_TOKEN": "t"}
    apply_legacy_env(env)
    assert env["OCH_API_TOKEN"] == "t" and env["OCH_OPENCODE_TOKEN_ENV"] == "OCM_API_TOKEN"
    older = {"FAM_API_TOKEN": "t"}
    apply_legacy_env(older)
    assert older["OCH_OPENCODE_TOKEN_ENV"] == "FAM_API_TOKEN"
    renamed = {"OCH_API_TOKEN": "t", "OCM_API_TOKEN": "t"}
    apply_legacy_env(renamed)
    assert "OCH_OPENCODE_TOKEN_ENV" not in renamed


def test_old_csrf_header_and_session_cookie_still_work(client, logged):  # noqa: F811
    session = client.cookies.get("och_session")
    for cookie, header in (("ocm_session", "x-ocm-csrf"), ("fam_session", "x-fam-csrf")):
        client.cookies.clear()
        client.cookies.set(cookie, session, path="/api")
        assert client.get("/api/auth/me").status_code == 200
        assert client.put("/api/settings", json={"office_plugin": True}, headers={header: "1"}).status_code == 200
        assert client.put("/api/settings", json={"office_plugin": True}).status_code == 403


def test_old_client_header_is_still_recognised():
    assert clients.detect({"x-fam-client": "claude-code"}) == "claude-code"
    assert clients.detect({"x-ocm-client": "codex"}) == "codex"
    assert clients.detect({"x-och-client": "opencode", "x-ocm-client": "claude-code"}) == "opencode"


def test_generated_config_reads_the_token_variable_chosen_by_the_update(client, settings):
    cfg = json.loads(settings.opencode_config_path.read_text())
    assert cfg["provider"]["free-accounts"]["options"]["apiKey"] == "{env:OCH_API_TOKEN}"
    settings.opencode_token_env = "OCM_API_TOKEN"   # set by och start when it could not update OpenCode's environment
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert "{env:OCM_API_TOKEN}" in settings.opencode_config_path.read_text()
    assert API_TOKEN not in settings.opencode_config_path.read_text()


def test_sync_removes_the_old_plugin_folders_but_not_files_of_others(client, settings):
    plugins = settings.opencode_config_path.parent / "plugins"
    olds = [plugins / "fam-office", plugins / "ocm-office"]
    for old in olds:
        old.mkdir()
        for name in ("index.js", "package.json", "config.json"):
            (old / name).write_text("old")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert not any(o.exists() for o in olds) and (plugins / "och-office" / "index.js").is_file()

    olds[1].mkdir()
    (olds[1] / "index.js").write_text("old")
    (olds[1] / "mine.txt").write_text("user file")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert sorted(p.name for p in olds[1].iterdir()) == ["mine.txt"]


def test_proxy_401_names_the_new_variable(client):
    r = client.get("/v1/models", headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401 and "OCH_API_TOKEN" in r.json()["error"]["message"]
    assert client.get("/v1/models", headers=PROXY).status_code == 200
