"""Own bundles: global or per project, and only files this app wrote are ever touched (ADR-040)."""
import json

import pytest
from fastapi.testclient import TestClient

from app.database import session_scope
from app.main import create_app
from app.models import Bundle, StoreInstall
from app.services import library
from app.tests.conftest import ADMIN

AGENT = "---\nname: reviewer\ndescription: Reviews code\ntools: Read, Grep\n---\nReview carefully.\n"
SKILL = "---\nname: notes\ndescription: Writes release notes\n---\nWrite notes.\n"


@pytest.fixture
def projects(tmp_path):
    root = tmp_path / "devel"
    (root / "shop" / ".git" / "info").mkdir(parents=True)
    (root / "blog").mkdir()
    return root


@pytest.fixture
def app_client(settings, projects):
    settings.projects_dir, settings.projects_host_dir = projects, "/home/me/devel"
    with TestClient(create_app(settings)) as c:
        yield c


def _items():
    with session_scope() as s:
        agent = StoreInstall(name="a/reviewer", kind="agent", key="reviewer", title="reviewer", version="1", risk="low",
                             targets=["opencode", "claude-code"], general=False, spec={"files": [{"path": "reviewer.md", "content": AGENT}]})
        skill = StoreInstall(name="s/notes", kind="skill", key="notes", title="notes", version="1", risk="low",
                             targets=["opencode"], general=False,
                             spec={"files": [{"path": "SKILL.md", "content": SKILL}, {"path": "tpl/a.txt", "content": "x"}]})
        s.add_all([agent, skill])
        s.flush()
        return agent.id, skill.id


def _create(c, ids, scope="projects", targets=("opencode", "claude-code"), name="Shop team"):
    r = c.post("/api/bundles", json={"name": name, "description": "For the shop", "scope": scope, "targets": list(targets), "items": list(ids)}, headers=ADMIN)
    assert r.status_code == 200, r.text
    return next(b for b in r.json()["bundles"] if b["name"] == name)


def test_project_bundle_writes_only_there_and_cleans_up(app_client, projects, settings):
    ids = _items()
    b = _create(app_client, ids)
    assert [a["key"] for a in b["agents"]] == ["reviewer"] and [s["key"] for s in b["skills"]] == ["notes"]
    preview = app_client.post(f"/api/bundles/{b['id']}/projects/preview", json={"path": "/home/me/devel/shop"}, headers=ADMIN).json()
    assert preview["path"] == "shop" and preview["conflicts"] == []
    assert ".opencode/agents/reviewer.md" in preview["files"] and ".claude/skills/notes/SKILL.md" in preview["files"]
    assert app_client.post(f"/api/bundles/{b['id']}/projects", json={"path": "shop"}, headers=ADMIN).status_code == 409   # not confirmed
    app_client.post(f"/api/bundles/{b['id']}/projects", json={"path": "shop", "confirm": True}, headers=ADMIN)
    shop = projects / "shop"
    assert not (shop / ".opencode").exists()   # not installed yet: nothing written
    r = app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN).json()
    assert r["bundles"][0]["projects"][0]["status"] == "ok"
    agent = (shop / ".opencode/agents/reviewer.md").read_text()
    assert "description: Reviews code" in agent and "mode: subagent" in agent and "edit: deny" in agent and "Review carefully." in agent
    assert (shop / ".claude/agents/reviewer.md").read_text() == AGENT
    assert (shop / ".claude/skills/notes/tpl/a.txt").read_text() == "x"
    assert not (shop / ".opencode/skills").exists()   # with both apps, the skill lives once in .claude/skills
    assert "/.claude/agents/reviewer.md" in (shop / ".git/info/exclude").read_text()
    assert not (projects / "blog" / ".opencode").exists()
    # Not global: the generated OpenCode config and the global folders do not have them.
    folder = settings.opencode_config_path.parent
    assert "agent" not in json.loads(settings.opencode_config_path.read_text())
    assert not (folder / "opencode-skills" / "notes").exists()

    app_client.post(f"/api/bundles/{b['id']}/uninstall", headers=ADMIN)
    assert not (shop / ".opencode").exists() and not (shop / ".claude").exists()
    assert "oc-manager" not in (shop / ".git/info/exclude").read_text()


def test_global_bundle_loads_everywhere(app_client, settings):
    ids = _items()
    b = _create(app_client, ids, scope="global", targets=("opencode",))
    with session_scope() as s:
        assert library.installed(s, "agent", "opencode") == []
    app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN)
    cfg = json.loads(settings.opencode_config_path.read_text())
    assert "reviewer" in cfg["agent"]
    assert (settings.opencode_config_path.parent / "opencode-skills/notes/SKILL.md").exists()
    with session_scope() as s:
        assert library.installed(s, "agent", "claude-code") == []   # the bundle is for OpenCode only


def test_files_not_written_here_are_never_touched(app_client, projects):
    ids = _items()
    shop = projects / "shop"
    (shop / ".claude/agents").mkdir(parents=True)
    (shop / ".claude/agents/reviewer.md").write_text("mine")
    b = _create(app_client, ids)
    preview = app_client.post(f"/api/bundles/{b['id']}/projects/preview", json={"path": "shop"}, headers=ADMIN).json()
    assert preview["conflicts"] == [".claude/agents/reviewer.md"]
    app_client.post(f"/api/bundles/{b['id']}/projects", json={"path": "shop", "confirm": True}, headers=ADMIN)
    project = app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN).json()["bundles"][0]["projects"][0]
    assert project["status"] == "conflict" and "not from OC Manager" in project["problems"][0]
    assert (shop / ".claude/agents/reviewer.md").read_text() == "mine"
    # A written file edited by hand is not deleted either.
    (shop / ".opencode/agents/reviewer.md").write_text("edited")
    app_client.delete(f"/api/bundles/{b['id']}", headers=ADMIN)
    assert (shop / ".opencode/agents/reviewer.md").read_text() == "edited"
    assert (shop / ".claude/agents/reviewer.md").read_text() == "mine"
    assert not (shop / ".claude/skills").exists()
    with session_scope() as s:
        assert s.query(Bundle).count() == 0 and s.query(StoreInstall).count() == 2   # items stay unless asked


@pytest.mark.parametrize("path", ["../outside", "/etc", "/home/other/devel/x", "shop/../../x", "C:/Users"])
def test_paths_outside_the_projects_folder_are_refused(app_client, path):
    b = _create(app_client, _items())
    r = app_client.post(f"/api/bundles/{b['id']}/projects/preview", json={"path": path}, headers=ADMIN)
    assert r.status_code == 422


def test_symlink_out_is_refused_and_browse_hides_it(app_client, projects, tmp_path):
    (tmp_path / "secret").mkdir()
    (projects / "link").symlink_to(tmp_path / "secret")
    b = _create(app_client, _items())
    assert app_client.post(f"/api/bundles/{b['id']}/projects/preview", json={"path": "link"}, headers=ADMIN).status_code == 422
    listing = app_client.get("/api/bundles/browse", headers=ADMIN).json()
    assert [d["name"] for d in listing["dirs"]] == ["blog", "shop"]
    assert next(d for d in listing["dirs"] if d["name"] == "shop")["git"] is True
    assert app_client.get("/api/bundles/browse", params={"path": "shop"}, headers=ADMIN).json()["parent"] == ""


def test_missing_project_is_marked(app_client, projects):
    b = _create(app_client, _items())
    (projects / "gone").mkdir()
    app_client.post(f"/api/bundles/{b['id']}/projects", json={"path": "gone", "confirm": True}, headers=ADMIN)
    (projects / "gone").rmdir()
    project = app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN).json()["bundles"][0]["projects"][0]
    assert project["status"] == "missing"


def test_delete_can_remove_items_only_in_that_bundle(app_client):
    ids = _items()
    b = _create(app_client, ids)
    _create(app_client, ids[:1], name="Other")
    app_client.delete(f"/api/bundles/{b['id']}", params={"remove_items": True}, headers=ADMIN)
    with session_scope() as s:
        assert [r.key for r in s.query(StoreInstall)] == ["reviewer"]   # still in "Other"


def test_without_projects_folder(client):
    with session_scope() as s:
        s.add(StoreInstall(name="a", kind="agent", key="a", title="a", version="1", risk="low", targets=["opencode"],
                           spec={"files": [{"path": "a.md", "content": AGENT}]}))
    r = client.post("/api/bundles", json={"name": "X", "targets": ["opencode"], "items": [1]}, headers=ADMIN).json()
    assert r["projects_folder"] is None
    assert client.get("/api/bundles/browse", headers=ADMIN).status_code == 404
    assert client.post("/api/bundles/1/projects/preview", json={"path": "a"}, headers=ADMIN).status_code == 409


def test_installed_list_shows_bundles_and_general(app_client):
    ids = _items()
    _create(app_client, ids)
    rows = app_client.get("/api/store/installed", headers=ADMIN).json()["installed"]
    assert {r["key"]: (r["general"], r["bundles"]) for r in rows} == {"reviewer": (False, ["Shop team"]), "notes": (False, ["Shop team"])}
    app_client.delete(f"/api/store/installed/{ids[0]}", headers=ADMIN)
    assert [a["key"] for a in app_client.get("/api/bundles", headers=ADMIN).json()["bundles"][0]["agents"]] == []


def test_backup_keeps_bundles(app_client):
    from app.security.crypto import CredentialCipher
    from app.services import backup
    from app.tests.conftest import MASTER_KEY
    b = _create(app_client, _items())
    app_client.post(f"/api/bundles/{b['id']}/projects", json={"path": "shop", "confirm": True}, headers=ADMIN)
    cipher = CredentialCipher(MASTER_KEY)
    with session_scope() as s:
        blob = backup.export_blob(s, cipher)
    app_client.delete(f"/api/bundles/{b['id']}", headers=ADMIN)
    with session_scope() as s:
        counts = backup.restore_blob(s, cipher, blob, replace=True)
    assert counts["bundles"] == 1 and counts["bundle_projects"] == 1
    restored = app_client.get("/api/bundles", headers=ADMIN).json()["bundles"][0]
    assert restored["name"] == "Shop team" and restored["projects"][0]["path"] == "shop" and len(restored["agents"]) == 1


def _listed(c):
    rows = c.get("/api/store/installed", headers=ADMIN).json()["installed"]
    return {r["key"]: (r["listed"], r["enabled"]) for r in rows}


def _loaded(kind):
    with session_scope() as s:
        return [r.key for r in library.installed(s, kind, "opencode")]


def test_uninstalling_a_bundle_unloads_what_it_holds(app_client, settings):
    ids = _items()
    with session_scope() as s:
        for r in s.query(StoreInstall):
            r.general = True   # installed on their own before going into the bundle
    b = _create(app_client, ids, scope="global", targets=("opencode",))
    assert _loaded("agent") == ["reviewer"]   # creating a bundle changes nothing

    app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN)
    assert _loaded("agent") == ["reviewer"] and _listed(app_client)["reviewer"] == (True, True)

    app_client.post(f"/api/bundles/{b['id']}/uninstall", headers=ADMIN)
    assert _loaded("agent") == [] and _loaded("skill") == []
    assert _listed(app_client)["reviewer"] == (False, True)
    assert "agent" not in json.loads(settings.opencode_config_path.read_text())
    assert not (settings.opencode_config_path.parent / "opencode-skills" / "notes").exists()


def test_installing_enables_again_and_the_card_follows_the_list(app_client):
    ids = _items()
    b = _create(app_client, ids, scope="global", targets=("opencode",))
    app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN)
    app_client.patch(f"/api/store/installed/{ids[0]}", json={"enabled": False}, headers=ADMIN)
    card = app_client.get("/api/bundles", headers=ADMIN).json()["bundles"][0]
    assert card["agents"][0]["enabled"] is False
    app_client.post(f"/api/bundles/{b['id']}/uninstall", headers=ADMIN)
    app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN)
    assert _loaded("agent") == ["reviewer"]


@pytest.mark.parametrize("installed", [True, False])
def test_items_leaving_a_bundle_keep_whether_they_were_loaded(app_client, installed):
    ids = _items()
    b = _create(app_client, ids, scope="global", targets=("opencode",))
    if installed:
        app_client.post(f"/api/bundles/{b['id']}/install", headers=ADMIN)
    app_client.delete(f"/api/bundles/{b['id']}", headers=ADMIN)
    assert _listed(app_client) == {"reviewer": (True, installed), "notes": (True, installed)}
