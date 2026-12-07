"""0.4.0 renamed FAM to OCM: an install, a browser tab or a client from before the update keeps working."""
import json

from app.config import apply_legacy_env
from app.services import clients
from app.tests.conftest import ADMIN, API_TOKEN, PROXY
from app.tests.test_dashboard_api import PASSWORD, logged  # noqa: F401  (fixture)


def test_old_settings_are_read_as_the_new_ones_without_replacing_a_new_one():
    env = {"FAM_MASTER_KEY": "k", "FAM_PORT": "1", "OCM_PORT": "2", "OTHER": "x"}
    assert apply_legacy_env(env) == ["OCM_MASTER_KEY"]
    assert env["OCM_MASTER_KEY"] == "k" and env["OCM_PORT"] == "2"
    assert "OCM_OPENCODE_TOKEN_ENV" not in env


def test_before_the_rename_the_generated_config_keeps_reading_the_old_token_variable():
    env = {"FAM_API_TOKEN": "t"}
    apply_legacy_env(env)
    assert env["OCM_API_TOKEN"] == "t" and env["OCM_OPENCODE_TOKEN_ENV"] == "FAM_API_TOKEN"
    renamed = {"OCM_API_TOKEN": "t", "FAM_API_TOKEN": "t"}
    apply_legacy_env(renamed)
    assert "OCM_OPENCODE_TOKEN_ENV" not in renamed


def test_old_csrf_header_and_session_cookie_still_work(client, logged):  # noqa: F811
    session = client.cookies.get("ocm_session")
    client.cookies.clear()
    client.cookies.set("fam_session", session, path="/api")
    assert client.get("/api/auth/me").status_code == 200
    assert client.put("/api/settings", json={"office_plugin": True}, headers={"x-fam-csrf": "1"}).status_code == 200
    assert client.put("/api/settings", json={"office_plugin": True}).status_code == 403


def test_old_client_header_is_still_recognised():
    assert clients.detect({"x-fam-client": "claude-code"}) == "claude-code"
    assert clients.detect({"x-ocm-client": "opencode", "x-fam-client": "claude-code"}) == "opencode"


def test_generated_config_reads_the_token_variable_chosen_by_the_update(client, settings):
    cfg = json.loads(settings.opencode_config_path.read_text())
    assert cfg["provider"]["free-accounts"]["options"]["apiKey"] == "{env:OCM_API_TOKEN}"
    settings.opencode_token_env = "FAM_API_TOKEN"   # set by oc-manager start when it could not update OpenCode's environment
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert "{env:FAM_API_TOKEN}" in settings.opencode_config_path.read_text()
    assert API_TOKEN not in settings.opencode_config_path.read_text()


def test_sync_removes_the_old_plugin_folder_but_not_files_of_others(client, settings):
    plugins = settings.opencode_config_path.parent / "plugins"
    old = plugins / "fam-office"
    old.mkdir()
    for name in ("index.js", "package.json", "config.json"):
        (old / name).write_text("old")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert not old.exists() and (plugins / "ocm-office" / "index.js").is_file()

    old.mkdir()
    (old / "index.js").write_text("old")
    (old / "mine.txt").write_text("user file")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert sorted(p.name for p in old.iterdir()) == ["mine.txt"]


def test_proxy_401_names_the_new_variable(client):
    r = client.get("/v1/models", headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401 and "OCM_API_TOKEN" in r.json()["error"]["message"]
    assert client.get("/v1/models", headers=PROXY).status_code == 200
