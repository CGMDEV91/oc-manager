"""Free-tier providers that speak the OpenAI API (Groq, Cerebras, Mistral, NVIDIA), described in providers/compat.py."""
import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.compat import CATALOG
from app.tests.conftest import ADMIN, CATALOG as MODELS_CATALOG, PROXY, fixture
from app.tests.test_proxy import ok_body

GROQ = "https://groq.test/openai/v1"
KEY_1 = "gsk_FAKEgroqaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"
KEY_2 = "gsk_FAKEgroqbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2"
MSG = {"messages": [{"role": "user", "content": "hi"}]}
LISTING = {"object": "list", "data": [
    {"id": "llama-chat-70b", "context_window": 131072, "max_completion_tokens": 32768},
    {"id": "whisper-large-v3", "context_window": 448},
    {"id": "llama-guard-4", "context_window": 131072},
    {"id": "small-chat-8b"},
]}


@pytest.fixture
def cclient(settings):
    settings.compat_base_urls = {"groq": GROQ}
    with TestClient(create_app(settings)) as c:
        yield c


@pytest.fixture
def groq():
    with respx.mock(assert_all_called=False) as mock:
        mock.get(MODELS_CATALOG).mock(return_value=httpx.Response(200, json={}))
        yield mock


def add(client, name, key, tier="free"):
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "groq", "display_name": name, "api_key": key, "tier": tier,
                                                          "legitimacy_ack": tier == "free", "legitimacy_reason": f"{name} is mine" if tier == "free" else None})
    assert r.status_code == 201, r.text
    return r.json()["account"]


def alias(client, acc, alias_id, model="llama-chat-70b"):
    r = client.post("/api/aliases", headers=ADMIN, json={"account_id": acc["id"], "alias_id": alias_id, "upstream_model": model,
                                                         "display_name": alias_id, "context_limit": 131072, "output_limit": 8192})
    assert r.status_code == 201, r.text


def test_the_catalog_has_each_provider_with_what_a_guide_needs():
    assert set(CATALOG) == {"groq", "cerebras", "mistral", "nvidia"}
    for e in CATALOG.values():
        assert e.base_url.startswith("https://") and e.keys_url.startswith("https://") and e.terms_url.startswith("https://")
        assert e.free_note and e.limits_url.startswith("https://")


def test_models_list_skips_speech_and_guard_models_and_reads_the_context(cclient, groq):
    groq.get(f"{GROQ}/models").mock(return_value=httpx.Response(200, json=LISTING))
    r = cclient.post("/api/accounts/provider-models", headers=ADMIN, json={"provider": "groq", "api_key": KEY_1})
    assert r.status_code == 200
    models = {m["id"]: m for m in r.json()["models"]}
    assert set(models) == {"llama-chat-70b", "small-chat-8b"}
    assert models["llama-chat-70b"]["context"] == 131072 and models["llama-chat-70b"]["known"] is True
    assert models["small-chat-8b"]["known"] is False   # the person is asked for its limits, nothing is invented


def test_a_free_account_needs_the_notice_and_each_key_is_its_own_quota(cclient):
    r = cclient.post("/api/accounts", headers=ADMIN, json={"provider": "groq", "display_name": "A", "api_key": KEY_1, "tier": "free"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "legitimacy_ack_required"
    a, b = add(cclient, "A", KEY_1), add(cclient, "B", KEY_2)
    assert a["quota_scope"] != b["quota_scope"] and a["quota_scope"].startswith("groq-key:")
    notices = cclient.get("/api/accounts/legal-notice", headers=ADMIN)
    if notices.status_code == 200:
        assert "groq" in notices.json()["texts"] and "groq.com/terms" in notices.json()["texts"]["groq"]


def test_its_own_section_and_route_in_the_opencode_config(cclient):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    preview = cclient.get("/api/opencode/preview", headers=ADMIN).json()["config"]
    provider = next(p for k, p in preview["provider"].items() if k == "fam-groq")
    assert provider["name"] == "OCH - Groq" and provider["options"]["baseURL"].endswith("/p/groq/v1")
    assert "groq-a-llama" in provider["models"]


def test_chat_goes_to_the_provider_with_the_accounts_key(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    route = groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b")))
    r = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    assert r.status_code == 200
    assert route.calls[0].request.headers["authorization"] == f"Bearer {KEY_1}"
    assert route.calls[0].request.content and b'"llama-chat-70b"' in route.calls[0].request.content
    assert cclient.post("/p/nowhere/v1/chat/completions", headers=PROXY, json={"model": "x", **MSG}).status_code == 404
    assert cclient.post("/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG}).status_code == 400  # wrong section


def test_autoswitch_goes_from_a_limited_gemini_account_to_a_groq_one(cclient, groq):
    from app.tests.conftest import GEMINI, KEY_PERSONAL, make_account, make_alias
    g = make_account(cclient, "Personal", KEY_PERSONAL, "personal-proj-1")
    make_alias(cclient, g["id"], "gemini-flash-personal")
    b = add(cclient, "B", KEY_2)
    alias(cclient, b, "groq-b-llama")
    cclient.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True})
    groq.post(f"{GEMINI}/chat/completions").mock(return_value=httpx.Response(
        429, json={"error": {"message": "quota", "status": "RESOURCE_EXHAUSTED"}}, headers={"retry-after": "30"}))
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b", "from groq")))
    r = cclient.post("/autoswitch/v1/chat/completions", headers=PROXY, json={"model": "och-autoswitch", **MSG})
    assert r.status_code == 200 and r.json()["choices"][0]["message"]["content"] == "from groq"
    assert "B / " in r.headers["x-och-routed-via"]


def test_a_paid_groq_account_is_never_a_destination(cclient, groq):
    a, b = add(cclient, "A", KEY_1), add(cclient, "Paid", KEY_2, tier="paid")
    alias(cclient, a, "groq-a-llama")
    alias(cclient, b, "groq-paid-llama")
    cclient.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True})
    route = groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(
        429, json={"error": {"message": "Rate limit reached", "code": "rate_limit_exceeded"}}, headers={"retry-after": "30"}))
    r = cclient.post("/autoswitch/v1/chat/completions", headers=PROXY, json={"model": "och-autoswitch", **MSG})
    assert r.status_code == 429 and route.call_count == 1
