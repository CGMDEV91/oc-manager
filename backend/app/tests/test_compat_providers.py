"""Free-tier providers that speak the OpenAI API (Groq, Cerebras, Mistral, NVIDIA), described in providers/compat.py."""
import json
import re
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
    assert set(CATALOG) == {"groq", "cerebras", "mistral", "nvidia", "cohere", "zai", "huggingface", "ollama", "llm7", "kilo", "pollinations", "cloudflare", "vercel"}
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


def test_opencode_gets_real_tool_calls_when_llama_writes_them_as_text(cclient, groq):
    import json
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    tools = {"tools": [{"type": "function", "function": {"name": "bash", "parameters": {"type": "object"}}}]}
    said = '<function=bash>{"command": "ls"}</function>'
    chunks = [{"id": "c", "choices": [{"index": 0, "delta": {"role": "assistant", "content": said[:5]}, "finish_reason": None}]},
              {"id": "c", "choices": [{"index": 0, "delta": {"content": said[5:]}, "finish_reason": None}]},
              {"id": "c", "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}]
    sse = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"}))
    r = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", "stream": True, **tools, **MSG})
    got = [json.loads(line[5:]) for line in r.text.splitlines() if line.startswith("data:") and line[5:].strip() != "[DONE]"]
    deltas = [c["choices"][0]["delta"] for c in got]
    assert "".join(d.get("content") or "" for d in deltas) == ""
    call = [t for d in deltas for t in d.get("tool_calls") or []][0]
    assert call["function"]["name"] == "bash" and json.loads(call["function"]["arguments"]) == {"command": "ls"}
    assert [c["choices"][0]["finish_reason"] for c in got if c["choices"][0]["finish_reason"]] == ["tool_calls"]
    assert r.text.rstrip().endswith("data: [DONE]")
    # Not streamed, and without tools in the request: untouched.
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, json={
        "choices": [{"index": 0, "message": {"role": "assistant", "content": said}, "finish_reason": "stop"}]}))
    whole = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **tools, **MSG}).json()
    assert whole["choices"][0]["message"]["tool_calls"][0]["function"]["name"] == "bash"
    plain = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG}).json()
    assert plain["choices"][0]["message"]["content"] == said


def test_what_the_provider_says_is_left_steers_autoswitch_and_shows_in_usage(cclient, groq):
    a, b = add(cclient, "A", KEY_1), add(cclient, "B", KEY_2)
    alias(cclient, a, "groq-a-llama")
    alias(cclient, b, "groq-b-llama")
    cclient.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True, "autoswitch_order": [a["id"], b["id"]]})
    empty = {"x-ratelimit-limit-requests": "30", "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "40s",
             "x-ratelimit-limit-tokens": "6000", "x-ratelimit-remaining-tokens": "5800", "x-ratelimit-reset-tokens": "2s"}
    route = groq.post(f"{GROQ}/chat/completions")
    route.mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b", "from A"), headers=empty))
    r = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    assert r.status_code == 200 and route.call_count == 1
    # A said it has no request left this minute: Autoswitch goes straight to B, without trying A first.
    route.mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b", "from B")))
    r = cclient.post("/autoswitch/v1/chat/completions", headers=PROXY, json={"model": "och-autoswitch", **MSG})
    assert "B / " in r.headers["x-och-routed-via"] and route.call_count == 2
    assert b"Bearer " + KEY_2.encode() == route.calls[1].request.headers["authorization"].encode()
    live = cclient.get("/api/usage/live", headers=ADMIN).json()
    left = next(m for acc in live["accounts"] if acc["id"] == a["id"] for m in acc["models"])["provider_left"]
    assert [(x["dimension"], x["limit"], x["remaining"]) for x in left] == [("rpm", 30, 0), ("tpm", 6000, 5800)]


def test_a_model_with_little_left_is_tried_after_the_others():
    import time
    from app.services import live_quota
    from app.services.live_quota import Reading
    now = time.time()
    live_quota.observe(1, "m", [Reading("rpd", 1000, 50, now + 3600, now)])
    live_quota.observe(2, "m", [Reading("rpd", 1000, 0, now - 1, now)])   # its reset already passed: full again
    assert live_quota.headroom(1, "m") == 0.05 and live_quota.headroom(2, "m") == 1.0
    assert live_quota.exhausted_until(2, "m") is None and live_quota.headroom(3, "m") is None


def test_smart_order_prefers_what_worked_and_keeps_a_conversation_on_its_model(cclient, groq):
    import json
    a, b = add(cclient, "A", KEY_1), add(cclient, "B", KEY_2)
    alias(cclient, a, "groq-a-llama")
    alias(cclient, b, "groq-b-llama")
    cclient.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True, "autoswitch_order": [a["id"], b["id"]]})
    route = groq.post(f"{GROQ}/chat/completions")
    # A fails three times with a server error, B answers well: "your order" still starts with A.
    route.mock(return_value=httpx.Response(500, json={"error": {"message": "boom"}}))
    for _ in range(3):
        cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    route.mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b", "ok")))
    for _ in range(3):
        cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-b-llama", **MSG})
    names = lambda: [x["alias_id"] for x in cclient.get("/api/autoswitch/scores", headers=ADMIN).json()]
    assert names() == ["groq-a-llama", "groq-b-llama"]
    cclient.put("/api/settings", headers=ADMIN, json={"autoswitch_smart": True, "autoswitch_note": True})
    scores = cclient.get("/api/autoswitch/scores", headers=ADMIN).json()
    assert [x["alias_id"] for x in scores] == ["groq-b-llama", "groq-a-llama"] and scores[0]["reliability"] == 1.0
    talk = {"model": "och-autoswitch", "messages": [{"role": "user", "content": "fix the bug"}]}
    r = cclient.post("/autoswitch/v1/chat/completions", headers=PROXY, json=talk)
    assert "B / " in r.headers["x-och-routed-via"]
    # B is then limited: the same conversation moves to A, and A is told it takes over.
    calls = route.call_count
    route.mock(side_effect=[httpx.Response(429, json={"error": {"message": "Rate limit reached for requests"}}, headers={"retry-after": "30"}),
                            httpx.Response(200, json=ok_body("llama-chat-70b", "from A"))])
    r = cclient.post("/autoswitch/v1/chat/completions", headers=PROXY, json={**talk, "messages": [*talk["messages"], {"role": "assistant", "content": "ok"}, {"role": "user", "content": "go on"}]})
    assert "A / " in r.headers["x-och-routed-via"]
    sent = json.loads(route.calls[calls + 1].request.content)["messages"]
    assert sent[0]["role"] == "system" and "taking over this conversation" in sent[0]["content"]
    assert "taking over" not in json.loads(route.calls[calls].request.content)["messages"][0]["content"]


def test_the_switch_note_goes_where_each_api_keeps_its_instructions():
    from app.services.autoswitch import with_note
    assert with_note({"messages": [{"role": "system", "content": "Be brief."}]}, False, "X")["messages"][0]["content"].startswith("Be brief.\n\nNote: you are X")
    assert with_note({"system": [{"type": "text", "text": "s"}]}, True, "X")["system"][-1]["text"].startswith("Note: you are X")
    assert with_note({}, True, "X")["system"].startswith("Note:")


@pytest.mark.asyncio
async def test_cohere_lists_from_its_own_route_and_zai_falls_back_to_its_free_models():
    from app.providers.compat import CompatAdapter
    with respx.mock() as mock:
        mock.get("https://api.cohere.com/v1/models?endpoint=chat&page_size=1000").mock(return_value=httpx.Response(200, json={
            "models": [{"name": "command-a", "context_length": 256000}, {"name": "embed-v4"}]}))
        mock.get("https://api.z.ai/api/paas/v4/models").mock(return_value=httpx.Response(404))
        async with httpx.AsyncClient() as c:
            info = await CompatAdapter(CATALOG["cohere"]).list_model_info(c, "k")
            assert [(m["id"], m["context"]) for m in info] == [("command-a", 256000)]
            assert await CompatAdapter(CATALOG["zai"]).list_models(c, "k") == ["glm-4.7-flash", "glm-4.5-flash"]
    req = CompatAdapter(CATALOG["zai"]).build_chat_request(httpx.AsyncClient(), "k", {})
    assert req.extensions["timeout"]["read"] == 60


@pytest.mark.asyncio
async def test_cloudflare_puts_the_account_id_in_the_url_and_sends_only_the_token():
    from app.providers.compat import adapter_for
    cf = adapter_for(CATALOG["cloudflare"])
    req = cf.build_chat_request(httpx.AsyncClient(), "acc123:tok_SECRET", {"model": "@cf/meta/llama"})
    assert str(req.url) == "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions"
    assert req.headers["authorization"] == "Bearer tok_SECRET"
    with respx.mock() as mock:
        search = mock.get("https://api.cloudflare.com/client/v4/accounts/acc123/ai/models/search").mock(return_value=httpx.Response(
            200, json={"result": [{"name": "@cf/meta/llama", "properties": [{"property_id": "context_window", "value": "8192"}]}]}))
        async with httpx.AsyncClient() as c:
            assert await cf.list_models(c, "acc123:tok_SECRET") == ["@cf/meta/llama"]
            assert (await cf.test_connection(c, "acc123:tok_SECRET", "@cf/meta/llama")).ok
        assert search.calls[0].request.url.params["task"] == "Text Generation"
    with pytest.raises(ValueError):
        cf.build_chat_request(httpx.AsyncClient(), "no-account", {})


def test_a_removed_or_plan_only_model_is_switched_off_not_the_account(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    alias(cclient, a, "groq-a-small", "small-chat-8b")
    route = groq.post(f"{GROQ}/chat/completions")
    route.mock(return_value=httpx.Response(400, json={"error": {"message": "The model `llama-chat-70b` has been decommissioned and is no longer supported.", "code": "model_decommissioned"}}))
    # Groq answers a removed model with a 400 model_decommissioned.
    cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    assert {x["alias_id"]: x["enabled"] for x in cclient.get("/api/aliases", headers=ADMIN).json()}["groq-a-llama"] is False
    route.mock(return_value=httpx.Response(404, json={"error": {"message": "The model `llama-chat-70b` does not exist", "code": "model_not_found"}}))
    cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    aliases = {x["alias_id"]: x["enabled"] for x in cclient.get("/api/aliases", headers=ADMIN).json()}
    assert aliases == {"groq-a-llama": False, "groq-a-small": True}
    route.mock(return_value=httpx.Response(403, json={"error": {"message": "this model requires a subscription, upgrade your plan"}}))
    cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-small", **MSG})
    accounts = cclient.get("/api/accounts", headers=ADMIN).json()
    assert accounts[0]["status"] != "auth_failed"
    assert {x["alias_id"]: x["enabled"] for x in cclient.get("/api/aliases", headers=ADMIN).json()}["groq-a-small"] is False
    notes = cclient.get("/api/notifications", headers=ADMIN).json()
    items = notes["items"] if isinstance(notes, dict) else notes
    assert any("switched off" in n["title"] for n in items)


def test_autoswitch_remembers_who_answered(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    cclient.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True})
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b", "hi")))
    cclient.post("/autoswitch/v1/chat/completions", headers={**PROXY, "x-och-client": "opencode"}, json={"model": "och-autoswitch", **MSG})
    got = cclient.get("/api/autoswitch/recent", params={"client": "opencode"}, headers=ADMIN).json()
    assert got[-1]["alias_id"] == "groq-a-llama" and got[-1]["label"].startswith("A / ")
    assert cclient.get("/api/autoswitch/recent", params={"client": "claude-code"}, headers=ADMIN).json() == []


@pytest.mark.asyncio
async def test_ollama_models_get_their_real_context_and_abilities_from_its_own_api():
    from app.providers.compat import CompatAdapter
    with respx.mock() as mock:
        mock.get("https://ollama.com/v1/models").mock(return_value=httpx.Response(200, json={
            "data": [{"id": "glm-5.4"}, {"id": "mystery"}]}))
        mock.get("https://ollama.com/api/tags").mock(return_value=httpx.Response(200, json={
            "models": [{"name": "glm-5.4", "capabilities": ["completion", "tools", "thinking"]}]}))
        mock.post("https://ollama.com/api/show", json={"model": "glm-5.4"}).mock(
            return_value=httpx.Response(200, json={"model_info": {"glm.context_length": 202752}}))
        mock.post("https://ollama.com/api/show", json={"model": "mystery"}).mock(return_value=httpx.Response(404))
        async with httpx.AsyncClient() as c:
            info = {m["id"]: m for m in await CompatAdapter(CATALOG["ollama"]).list_model_info(c, "k")}
    assert (info["glm-5.4"]["context"], info["glm-5.4"]["output"]) == (202752, 32768)
    assert info["glm-5.4"]["tools"] and info["glm-5.4"]["reasoning"] and not info["glm-5.4"]["vision"]
    assert info["mystery"]["context"] is None   # not answered: left unknown, not made up


@pytest.mark.asyncio
async def test_kilo_pollinations_and_zai_say_which_models_are_free():
    from app.providers.compat import CompatAdapter
    from app.services import model_catalog
    with respx.mock() as mock:
        mock.get("https://api.kilo.ai/api/gateway/models").mock(return_value=httpx.Response(200, json={"data": [
            {"id": "meta/muse:free", "isFree": True}, {"id": "openai/big", "isFree": False}]}))
        mock.get("https://gen.pollinations.ai/v1/models").mock(return_value=httpx.Response(200, json={"data": [
            {"id": "openai-fast", "paid_only": False}, {"id": "gpt-pro", "paid_only": True}, {"id": "no-flag"}]}))
        async with httpx.AsyncClient() as c:
            kilo = {m["id"]: m.get("free_tier") for m in await CompatAdapter(CATALOG["kilo"]).list_model_info(c, "k")}
            poll = {m["id"]: m.get("free_tier", "unsaid") for m in await CompatAdapter(CATALOG["pollinations"]).list_model_info(c, "k")}
    assert kilo == {"meta/muse:free": True, "openai/big": False}
    assert poll == {"openai-fast": True, "gpt-pro": False, "no-flag": "unsaid"}   # nothing is guessed when the flag is missing
    # Z.ai: a price of 0 in the catalogue is its free plan; other providers' prices say nothing about their free plan.
    model_catalog._cache["data"] = {"zai": {"models": {"glm-4.5-flash": {"cost": {"input": 0, "output": 0}}, "glm-5": {"cost": {"input": 1, "output": 2}}}},
                                    "groq": {"models": {"x": {"cost": {"input": 0, "output": 0}}}}}
    try:
        assert model_catalog.enrich("zai", {"id": "glm-4.5-flash"})["free_tier"] is True
        assert model_catalog.enrich("zai", {"id": "glm-5"})["free_tier"] is False
        assert "free_tier" not in model_catalog.enrich("groq", {"id": "x"})
    finally:
        model_catalog._cache["data"] = {}


@pytest.mark.asyncio
async def test_vercel_lists_only_language_models_with_their_prices_and_abilities():
    from app.providers.compat import CompatAdapter
    with respx.mock() as mock:
        mock.get("https://ai-gateway.vercel.sh/v1/models").mock(return_value=httpx.Response(200, json={"data": [
            {"id": "openai/gpt-5.4-nano", "name": "GPT-5.4 Nano", "type": "language", "context_window": 400000, "max_tokens": 128000,
             "tags": ["tool-use", "vision", "reasoning"], "pricing": {"input": "0.00000005", "output": "0.0000004"}},
            {"id": "alibaba/happywan", "type": "video", "context_window": 0, "pricing": {}},
            {"id": "voice/x", "type": "speech"}]}))
        async with httpx.AsyncClient() as c:
            info = await CompatAdapter(CATALOG["vercel"]).list_model_info(c, "k")
    assert [m["id"] for m in info] == ["openai/gpt-5.4-nano"]   # no video or voice models
    m = info[0]
    assert (m["name"], m["context"], m["output"], m["vision"], m["reasoning"], m["tools"]) == ("GPT-5.4 Nano", 400000, 128000, True, True, True)
    assert (m["price_in"], m["price_out"]) == (0.05, 0.4)   # USD per 1M tokens
    assert "free_tier" not in m   # the free-tier subset is not in the API: nothing is guessed


def test_a_402_switches_that_model_off_and_marks_it_as_needing_a_plan_not_the_account(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    alias(cclient, a, "groq-a-small", "small-chat-8b")
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(402, json={"error": {"message": "Add usage credits or subscribe"}}))
    r = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    assert r.status_code == 402 and "needs a paid plan" in r.json()["error"]["message"]
    assert {x["alias_id"]: x["enabled"] for x in cclient.get("/api/aliases", headers=ADMIN).json()} == {"groq-a-llama": False, "groq-a-small": True}
    assert cclient.get("/api/accounts", headers=ADMIN).json()[0]["status"] == "available"
    groq.get(f"{GROQ}/models").mock(return_value=httpx.Response(200, json={"data": [{"id": "llama-chat-70b"}, {"id": "small-chat-8b"}]}))
    models = {m["id"]: m for m in cclient.get(f"/api/accounts/{a['id']}/models", headers=ADMIN).json()["models"]}
    assert (models["llama-chat-70b"]["refused"], models["llama-chat-70b"]["needs_plan"]) == (True, True)
    assert (models["small-chat-8b"]["refused"], models["small-chat-8b"]["needs_plan"]) == (False, False)


def test_groq_gets_no_earlier_reasoning_in_the_history(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    route = groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(200, json=ok_body("llama-chat-70b")))
    msgs = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello", "reasoning_content": "thinking"}, {"role": "user", "content": "again"}]
    assert cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", "messages": msgs}).status_code == 200
    sent = json.loads(route.calls[0].request.content)
    assert sent["messages"][1] == {"role": "assistant", "content": "hello"}


def test_free_or_paid_comes_from_the_provider_its_plan_what_answered_or_a_check(cclient, groq):
    from app.database import session_scope
    from app.services import free_detect
    with session_scope() as s:
        listed = [{"id": "a", "free_tier": False}]
        free_detect.apply(s, "kilo", listed)
        assert (listed[0]["free_tier"], listed[0]["free_why"]) == (False, "listed")
        plan = [{"id": "any"}]
        free_detect.apply(s, "groq", plan)
        assert (plan[0]["free_tier"], plan[0]["free_why"]) == (True, "plan")
        free_detect.save_checks(s, "ollama", {"glm": True, "big": False})
        found = [{"id": "glm"}, {"id": "big"}, {"id": "other"}]
        free_detect.apply(s, "ollama", found)
        assert [(m["free_tier"], m["free_why"]) for m in found] == [(True, "checked"), (False, "refused"), (None, None)]
    # A 402 in use on a free account makes it paid, even for a provider whose plan covers every model.
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(402, json={"error": {"message": "Add usage credits"}}))
    cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    with session_scope() as s:
        m = [{"id": "llama-chat-70b"}]
        free_detect.apply(s, "groq", m)
        assert (m[0]["free_tier"], m[0]["free_why"], m[0]["needs_plan"]) == (False, "refused", True)


def test_check_models_sends_one_tiny_request_each_and_remembers(cclient, groq):
    a = add(cclient, "A", KEY_1)
    def answer(request):
        body = json.loads(request.content)
        assert body["max_tokens"] == 1
        return {"free-m": httpx.Response(200, json=ok_body("free-m")), "paid-m": httpx.Response(402, json={"error": {"message": "subscribe"}}),
                "busy-m": httpx.Response(429, json={"error": {"message": "slow down"}})}[body["model"]]
    groq.post(f"{GROQ}/chat/completions").mock(side_effect=answer)
    r = cclient.post("/api/accounts/check-models", headers=ADMIN, json={"account_id": a["id"], "models": ["free-m", "paid-m", "busy-m"]})
    assert r.status_code == 200 and r.json()["results"] == {"free-m": "free", "paid-m": "paid", "busy-m": "limited"}
    assert cclient.post("/api/accounts/check-models", headers=ADMIN, json={"provider": "gemini", "api_key": "x", "models": ["m"]}).status_code == 422
    from app.database import session_scope
    from app.services import free_detect
    with session_scope() as s:
        assert free_detect.checks(s, "groq") == {"free-m": True, "paid-m": False}   # a rate limit is not an answer


def test_vercel_free_tier_is_read_from_its_models_page():
    from app.services.vercel_free import parse
    page = ('<script>self.__next_f.push([1,"{\\"availableToFreeTier\\":true,\\"isFree\\":false,\\"metrics\\":{\\"model\\":\\"alibaba/qwen-3-14b\\"}},'
            '{\\"availableToFreeTier\\":false,\\"metrics\\":{\\"model\\":\\"openai/o3-pro\\"}}"])</script>')
    assert parse(page) == {"alibaba/qwen-3-14b": True, "openai/o3-pro": False}
    assert parse("<html>changed</html>") == {}


def test_a_413_for_the_plan_allowance_is_not_passed_on_as_a_full_context(cclient, groq):
    a = add(cclient, "A", KEY_1)
    alias(cclient, a, "groq-a-llama")
    groq.post(f"{GROQ}/chat/completions").mock(return_value=httpx.Response(413, json={"error": {
        "message": "Request too large for model `openai/gpt-oss-20b` on tokens per minute (TPM): Limit 8000, Requested 14012", "type": "tokens"}}))
    r = cclient.post("/p/groq/v1/chat/completions", headers=PROXY, json={"model": "groq-a-llama", **MSG})
    err = r.json()["error"]
    assert r.status_code == 400 and err["code"] == "request_over_plan_allowance"
    # Nothing OpenCode reads as "the context is full" (it would compact the session and try again, over and over).
    assert not re.search(r"too large|too long|context|tokens|overflow", err["message"], re.I)
