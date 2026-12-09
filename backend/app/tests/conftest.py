import json
from pathlib import Path

import pytest
import respx
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

FIXTURES = Path(__file__).parent / "fixtures" / "gemini"
GEMINI = "https://gemini.test/v1beta/openai"
ANTHROPIC = "https://anthropic.test/v1"
OPENAI = "https://openai.test/v1"
OPENROUTER = "https://openrouter.test/api/v1"
CATALOG = "https://catalog.test/api.json"
PRICING = "https://pricing.test/pricing.md.txt"
# Fictitious keys shaped like real ones (the no-leak test greps for these exact values).
KEY_PERSONAL = "AIzaSyFAKEpersonal000000000000000000001"
KEY_WORK = "AQ.FAKEwork_____0000000000000000000000000002"
KEY_PAID = "AIzaSyFAKEpaid0000000000000000000000000003"
API_TOKEN = "och-test-api-token-123456"
ADMIN_TOKEN = "och-test-admin-token-654321"
MASTER_KEY = Fernet.generate_key().decode()


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text())


@pytest.fixture(autouse=True)
def _fresh_live_quota():
    """What providers said is left lives in memory: each test starts without it."""
    from app.services import autoswitch_score, live_quota
    live_quota.clear()
    autoswitch_score.clear()
    yield
    live_quota.clear()
    autoswitch_score.clear()


@pytest.fixture
def settings(tmp_path) -> Settings:
    (tmp_path / "global").mkdir()
    (tmp_path / "global" / "opencode.json").write_text(json.dumps(
        {"$schema": "https://opencode.ai/config.json", "enabled_providers": ["Example AI - Cloud"]}))
    return Settings(master_key=MASTER_KEY, api_token=API_TOKEN, admin_token=ADMIN_TOKEN,
                    db_url=f"sqlite:///{tmp_path}/fam.db", gemini_base_url=GEMINI,
                    anthropic_base_url=ANTHROPIC, openai_base_url=OPENAI, openrouter_base_url=OPENROUTER, models_catalog_url=CATALOG, gemini_pricing_url=PRICING,
                    opencode_config_path=tmp_path / "out" / "opencode.json",
                    opencode_global_config_dir=tmp_path / "global", opencode_format="v1",
                    public_base_url="http://127.0.0.1:8787", allowed_hosts=["testserver"],
                    recovery_interval_s=0, model_discovery_interval_s=0)  # tests call the tasks directly


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as c:
        yield c


ADMIN = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
PROXY = {"Authorization": f"Bearer {API_TOKEN}"}


def make_account(client, name, key, project, tier="free", **kw):
    payload = {"provider": "gemini", "display_name": name, "api_key": key, "project_id": project, "tier": tier,
               "legitimacy_ack": tier == "free", "legitimacy_reason": f"{name.lower()} account" if tier == "free" else None}
    payload.update(kw)
    r = client.post("/api/accounts", json=payload, headers=ADMIN)
    assert r.status_code == 201, r.text
    return r.json()["account"]


def make_alias(client, account_id, alias_id, upstream="gemini-3.5-flash-lite", name=None, **kw):
    r = client.post("/api/aliases", headers=ADMIN, json={"account_id": account_id, "alias_id": alias_id,
                                                          "upstream_model": upstream, "display_name": name, **kw})
    assert r.status_code == 201, r.text
    return r.json()["alias"]


@pytest.fixture
def two_accounts(client):
    p = make_account(client, "Personal", KEY_PERSONAL, "personal-proj-1")
    t = make_account(client, "Work", KEY_WORK, "work-proj-2")
    make_alias(client, p["id"], "gemini-flash-personal", name="Gemini Flash (Personal)")
    make_alias(client, t["id"], "gemini-flash-work", name="Gemini Flash (Work)")
    return p, t


@pytest.fixture
def gemini():
    with respx.mock(base_url=GEMINI, assert_all_called=False) as mock:
        yield mock
