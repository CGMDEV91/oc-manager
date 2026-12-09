import json

from app.services.opencode_sync import build_config, strip_jsonc
from app.tests.conftest import ADMIN, KEY_PERSONAL, make_account, make_alias


def test_sync_writes_own_file_v1_with_provider_union(client, settings, two_accounts):
    cfg = json.loads(settings.opencode_config_path.read_text())
    assert cfg["enabled_providers"] == ["Example AI - Cloud", "free-accounts", "fam-autoswitch"]
    prov = cfg["provider"]["free-accounts"]
    assert prov["npm"] == "@ai-sdk/openai-compatible"
    assert prov["options"] == {"baseURL": "http://127.0.0.1:8787/v1", "apiKey": "{env:OCH_API_TOKEN}"}
    m = prov["models"]["gemini-flash-personal"]
    assert m["name"] == "Gemini Flash (Personal)" and m["limit"] == {"context": 1048576, "output": 65536}
    assert m["tool_call"] is True
    # the user's personal config is untouched
    assert json.loads((settings.opencode_global_config_dir / "opencode.json").read_text()) == {
        "$schema": "https://opencode.ai/config.json", "enabled_providers": ["Example AI - Cloud"]}


def test_disable_removes_model_and_reports_restart(client, settings, two_accounts):
    pk = client.get("/api/aliases", headers=ADMIN).json()[0]["id"]
    r = client.patch(f"/api/aliases/{pk}", headers=ADMIN, json={"enabled": False, "display_name": "Renombrado"}).json()
    assert r["opencode_sync"]["restart_required"]
    models = json.loads(settings.opencode_config_path.read_text())["provider"]["free-accounts"]["models"]
    assert list(models) == ["gemini-flash-work"]


def test_v2_format(client, settings, two_accounts):
    settings.opencode_format = "v2"
    r = client.post("/api/opencode/sync", headers=ADMIN).json()
    assert r["format"] == "v2"
    cfg = json.loads(settings.opencode_config_path.read_text())
    p = cfg["providers"]["free-accounts"]
    assert p["package"] == "@opencode/ai/providers/openai-compatible" and p["env"] == ["OCH_API_TOKEN"]
    assert p["settings"] == {"baseURL": "http://127.0.0.1:8787/v1"}
    assert p["models"]["gemini-flash-work"]["modelID"] == "gemini-flash-work"
    # OpenCode 2 reads plugins from `plugins`; the same plugin directory serves both lines.
    assert cfg["plugins"] == ["./plugins/och-office"] and "plugin" not in cfg
    assert (settings.opencode_config_path.parent / "plugins" / "och-office" / "index.js").is_file()


def test_no_enabled_providers_when_user_has_none(settings):
    cfg = build_config(settings, [], "v1", None, None)
    assert "enabled_providers" not in cfg


def test_user_disabled_providers_excluding_ours(settings):
    cfg = build_config(settings, [], "v1", None, ["free-accounts", "openai"])
    assert cfg["disabled_providers"] == ["openai"]


def test_strip_jsonc():
    text = '{\n // c\n "a": "http://x//y", /* b */ "b": [1,2,],\n}'
    assert json.loads(strip_jsonc(text)) == {"a": "http://x//y", "b": [1, 2]}


def test_preview_endpoint(client, two_accounts):
    r = client.get("/api/opencode/preview", headers=ADMIN).json()
    assert r["format"] == "v1" and "free-accounts" in r["config"]["provider"]


def test_extra_copy_uses_its_own_provider_filters(client, settings, two_accounts, tmp_path):
    other = tmp_path / "other-global"
    other.mkdir()
    (other / "opencode.json").write_text('{"enabled_providers": ["windows-only"]}')
    settings.opencode_extra_config_path = str(tmp_path / "extra" / "opencode.json")
    settings.opencode_extra_global_config_dir = str(other)
    r = client.post("/api/opencode/sync", headers=ADMIN).json()
    assert r["extra_error"] is None
    cfg = json.loads((tmp_path / "extra" / "opencode.json").read_text())
    assert cfg["enabled_providers"] == ["windows-only", "free-accounts", "fam-autoswitch"]
    assert "gemini-flash-work" in cfg["provider"]["free-accounts"]["models"]


def test_allowed_dirs_only_when_configured(settings):
    assert "permission" not in build_config(settings, [], "v1", None, None)
    cfg = build_config(settings, [], "v1", None, None, "/home/u/devel/; \\\\wsl.localhost\\D\\devel ;/;C:\\")
    assert cfg["permission"] == {"external_directory": {
        "/home/u/devel/*": "allow", "\\\\wsl.localhost\\D\\devel\\*": "allow"}}
