"""Claude and OpenAI accounts (ADR-023): native pass-through routes, OpenCode sections, model listing."""
import json

import httpx
import pytest
import respx

from app.database import session_scope
from app.models import QuotaState, UsageEvent
from app.services import model_catalog
from app.tests.conftest import ADMIN, ANTHROPIC, API_TOKEN, CATALOG, OPENAI, PROXY, make_account

KEY_CLAUDE = "sk-ant-api03-FAKEclaude000000000000000000000000000000004"
KEY_OPENAI = "sk-proj-FAKEopenai00000000000000000000000000000005"
CATALOG_DATA = {
    "anthropic": {"models": {
        "claude-haiku-4-5": {"name": "Claude Haiku 4.5", "attachment": True, "reasoning": True, "tool_call": True,
                             "limit": {"context": 200000, "output": 64000}},
        "claude-sonnet-5": {"name": "Claude Sonnet 5", "attachment": True, "reasoning": True, "tool_call": True,
                            "limit": {"context": 1000000, "output": 128000}}}},
    "openai": {"models": {"gpt-5-codex": {"name": "GPT-5 Codex", "reasoning": True, "tool_call": True,
                                          "limit": {"context": 400000, "output": 128000}}}},
}


@pytest.fixture(autouse=True)
def _fresh_catalog():
    model_catalog._cache.update(at=0.0, data={})
    yield


@pytest.fixture
def upstream():
    with respx.mock(assert_all_called=False) as mock:
        mock.get(CATALOG).mock(return_value=httpx.Response(200, json=CATALOG_DATA))
        yield mock


def create(client, provider, name, key, models):
    r = client.post("/api/accounts", headers=ADMIN, json={
        "provider": provider, "display_name": name, "api_key": key, "models": models})
    assert r.status_code == 201, r.text
    return r.json()


def test_claude_account_with_several_models(client, upstream):
    model_catalog._cache.update(at=1e12, data=CATALOG_DATA)  # as if already fetched
    out = create(client, "anthropic", "Team Claude Code", KEY_CLAUDE, [
        {"model": "claude-haiku-4-5", "display_name": "Team Claude Code Haiku"},
        {"model": "claude-sonnet-5", "display_name": "Team Claude Code Sonnet"}])
    assert out["account"]["tier"] == "paid" and out["account"]["quota_scope"].startswith("anthropic-key:")
    assert len(out["models"]) == 2
    aliases = {a["display_name"]: a for a in client.get("/api/aliases", headers=ADMIN).json()}
    haiku = aliases["Team Claude Code Haiku"]
    assert haiku["qualified_id"].startswith("fam-claude/") and haiku["section"] == "OCH - Claude"
    assert (haiku["context_limit"], haiku["output_limit"], haiku["cap_vision"]) == (200000, 64000, True)


def test_opencode_sections(client, upstream, settings):
    model_catalog._cache.update(at=1e12, data=CATALOG_DATA)
    make_account(client, "Personal", "AIzaSyFAKEpersonal000000000000000000001", "personal-proj-1",
                 model="gemini-3.5-flash")
    create(client, "anthropic", "Claude", KEY_CLAUDE, [{"model": "claude-haiku-4-5"}])
    create(client, "openai", "Codex", KEY_OPENAI, [{"model": "gpt-5-codex"}])
    cfg = json.loads(settings.opencode_config_path.read_text())
    prov = cfg["provider"]
    assert set(prov) == {"free-accounts", "fam-claude", "fam-openai", "fam-autoswitch"}
    assert prov["fam-claude"]["npm"] == "@ai-sdk/anthropic"
    assert prov["fam-claude"]["options"]["baseURL"] == "http://127.0.0.1:8787/anthropic/v1"
    assert prov["fam-openai"]["npm"] == "@ai-sdk/openai"
    assert prov["fam-openai"]["options"]["baseURL"] == "http://127.0.0.1:8787/openai/v1"
    assert prov["free-accounts"]["options"]["baseURL"] == "http://127.0.0.1:8787/v1"
    assert {"free-accounts", "fam-claude", "fam-openai"} <= set(cfg["enabled_providers"])
    text = settings.opencode_config_path.read_text()
    assert KEY_CLAUDE not in text and KEY_OPENAI not in text and "{env:OCH_API_TOKEN}" in text


def test_tier_required_only_for_gemini(client):
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "gemini", "display_name": "X",
                                                          "api_key": "AIzaSyFAKE000000000000000000000000009",
                                                          "project_id": "proj-x", "model": "gemini-3.5-flash"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "tier_required"


def test_provider_models_lists_with_catalog_and_never_stores_key(client, upstream):
    upstream.get(f"{ANTHROPIC}/models").mock(return_value=httpx.Response(200, json={"data": [
        {"id": "claude-haiku-4-5", "display_name": "Claude Haiku 4.5", "max_input_tokens": 200000, "max_tokens": 64000},
        {"id": "claude-new-x", "display_name": "Claude New X"}]}))
    r = client.post("/api/accounts/provider-models", headers=ADMIN, json={"provider": "anthropic", "api_key": KEY_CLAUDE})
    assert r.status_code == 200, r.text
    models = {m["id"]: m for m in r.json()["models"]}
    assert models["claude-haiku-4-5"]["context"] == 200000 and models["claude-haiku-4-5"]["vision"] is True
    assert models["claude-new-x"]["known"] is False and models["claude-new-x"]["context"] is None
    assert upstream.calls[-1].request.headers["x-api-key"] == KEY_CLAUDE
    assert client.get("/api/accounts", headers=ADMIN).json() == []


def test_provider_models_bad_key(client, upstream):
    upstream.get(f"{OPENAI}/models").mock(return_value=httpx.Response(401, json={"error": {
        "message": "Incorrect API key provided", "type": "invalid_request_error", "code": "invalid_api_key"}}))
    r = client.post("/api/accounts/provider-models", headers=ADMIN, json={"provider": "openai", "api_key": KEY_OPENAI})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "auth_error"


@pytest.fixture
def claude(client, upstream):
    model_catalog._cache.update(at=1e12, data=CATALOG_DATA)
    out = create(client, "anthropic", "Team Claude Code", KEY_CLAUDE, [{"model": "claude-haiku-4-5"}])
    return out["models"][0]


@pytest.fixture
def codex(client, upstream):
    model_catalog._cache.update(at=1e12, data=CATALOG_DATA)
    out = create(client, "openai", "Codex", KEY_OPENAI, [{"model": "gpt-5-codex"}])
    return out["models"][0]


def last_event():
    with session_scope() as s:
        e = s.query(UsageEvent).order_by(UsageEvent.id.desc()).first()
        return {k: getattr(e, k) for k in ("alias_id", "http_status", "input_tokens", "output_tokens", "cached_tokens",
                                           "tool_calls", "error_class", "estimated", "stream")}


def test_anthropic_messages_passthrough(client, upstream, claude):
    route = upstream.post(f"{ANTHROPIC}/messages").mock(return_value=httpx.Response(200, headers={
        "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-input-tokens-limit": "30000"}, json={
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-haiku-4-5",
        "content": [{"type": "text", "text": "hi"}, {"type": "tool_use", "id": "t1", "name": "read", "input": {}}],
        "usage": {"input_tokens": 10, "cache_read_input_tokens": 90, "output_tokens": 5}}))
    body = {"model": claude, "max_tokens": 100, "messages": [{"role": "user", "content": "hi"}],
            "system": "be brief", "tools": [{"name": "read", "input_schema": {"type": "object"}}]}
    r = client.post("/anthropic/v1/messages", json=body, headers={"x-api-key": API_TOKEN, "anthropic-version": "2023-06-01",
                                                                   "anthropic-beta": "some-beta"})
    assert r.status_code == 200 and r.json()["id"] == "msg_1"
    req = route.calls[0].request
    assert req.headers["x-api-key"] == KEY_CLAUDE and req.headers["anthropic-version"] == "2023-06-01"
    assert req.headers["anthropic-beta"] == "some-beta"
    assert json.loads(req.content) == {**body, "model": "claude-haiku-4-5"}
    ev = last_event()
    assert (ev["input_tokens"], ev["cached_tokens"], ev["output_tokens"], ev["tool_calls"]) == (100, 90, 5, 1)
    with session_scope() as s:
        limits = {q.dimension.value: q.provider_limit for q in s.query(QuotaState) if q.provider_limit}
    assert limits == {"rpm": 50, "tpm": 30000}


def test_anthropic_stream_relayed_byte_for_byte(client, upstream, claude):
    stream = (
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1}}}\n\n'
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t","name":"x","input":{}}}\n\n'
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}\n\n'
        'event: message_stop\ndata: {"type":"message_stop"}\n\n')
    upstream.post(f"{ANTHROPIC}/messages").mock(return_value=httpx.Response(
        200, headers={"content-type": "text/event-stream"}, content=stream.encode()))
    r = client.post("/anthropic/v1/messages", headers={"x-api-key": API_TOKEN}, json={
        "model": claude, "max_tokens": 10, "stream": True, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 200 and r.text == stream
    ev = last_event()
    assert (ev["input_tokens"], ev["output_tokens"], ev["tool_calls"], ev["stream"]) == (20, 7, 1, True)


def test_anthropic_rate_limit_in_native_format_with_alternatives(client, upstream, claude):
    upstream.post(f"{ANTHROPIC}/messages").mock(return_value=httpx.Response(429, headers={"retry-after": "20"}, json={
        "type": "error", "error": {"type": "rate_limit_error", "message": "Number of request tokens has exceeded your rate limit"}}))
    r = client.post("/anthropic/v1/messages", headers={"x-api-key": API_TOKEN}, json={
        "model": claude, "max_tokens": 10, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 429 and r.headers["retry-after"]
    body = r.json()
    assert body["type"] == "error" and body["error"]["type"] == "rate_limit_error"
    assert "per-minute" in body["error"]["message"]
    # Served from state now: no second upstream call while blocked.
    r2 = client.post("/anthropic/v1/messages", headers={"x-api-key": API_TOKEN}, json={
        "model": claude, "max_tokens": 10, "messages": [{"role": "user", "content": "x"}]})
    assert r2.status_code == 429
    assert sum(1 for c in upstream.calls if c.request.url.path.endswith("/messages")) == 1


def test_anthropic_spend_cap_is_long_limit(client, upstream, claude):
    upstream.post(f"{ANTHROPIC}/messages").mock(return_value=httpx.Response(429, json={
        "type": "error", "error": {"type": "rate_limit_error", "message": "You have reached your specified API usage limits",
                                   "details": {"error_code": "enforced_spend_limit_reached"}}}))
    r = client.post("/anthropic/v1/messages", headers={"x-api-key": API_TOKEN}, json={
        "model": claude, "max_tokens": 10, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 403 and "retry-after" not in r.headers


def test_openai_responses_passthrough(client, upstream, codex):
    route = upstream.post(f"{OPENAI}/responses").mock(return_value=httpx.Response(200, json={
        "id": "resp_1", "output": [{"type": "function_call", "name": "f", "arguments": "{}", "call_id": "c"}],
        "usage": {"input_tokens": 50, "output_tokens": 8, "input_tokens_details": {"cached_tokens": 10},
                  "output_tokens_details": {"reasoning_tokens": 3}}}))
    body = {"model": codex, "input": [{"role": "user", "content": "hi"}], "reasoning": {"effort": "low"}}
    r = client.post("/openai/v1/responses", headers=PROXY, json=body)
    assert r.status_code == 200
    req = route.calls[0].request
    assert req.headers["authorization"] == f"Bearer {KEY_OPENAI}"
    assert json.loads(req.content) == {**body, "model": "gpt-5-codex"}
    ev = last_event()
    assert (ev["input_tokens"], ev["output_tokens"], ev["cached_tokens"], ev["tool_calls"]) == (50, 8, 10, 1)


def test_openai_responses_stream_usage(client, upstream, codex):
    stream = ('event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"type":"function_call"}}\n\n'
              'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":12,"output_tokens":4}}}\n\n')
    upstream.post(f"{OPENAI}/responses").mock(return_value=httpx.Response(
        200, headers={"content-type": "text/event-stream"}, content=stream.encode()))
    r = client.post("/openai/v1/responses", headers=PROXY, json={"model": codex, "input": "x", "stream": True})
    assert r.text == stream
    ev = last_event()
    assert (ev["input_tokens"], ev["output_tokens"], ev["tool_calls"]) == (12, 4, 1)


def test_openai_insufficient_quota_is_not_retried(client, upstream, codex):
    upstream.post(f"{OPENAI}/responses").mock(return_value=httpx.Response(429, json={"error": {
        "message": "You exceeded your current quota", "type": "insufficient_quota", "code": "insufficient_quota"}}))
    r = client.post("/openai/v1/responses", headers=PROXY, json={"model": codex, "input": "x"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "quota_exhausted"


def test_routes_reject_models_of_another_section(client, upstream, claude, codex):
    r = client.post("/openai/v1/responses", headers=PROXY, json={"model": claude, "input": "x"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "wrong_section"
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": codex, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 400 and "OCH - OpenAI (Codex)" in r.json()["error"]["message"]


def test_native_routes_need_local_token(client, claude):
    r = client.post("/anthropic/v1/messages", headers={"x-api-key": KEY_CLAUDE}, json={"model": claude, "messages": []})
    assert r.status_code == 401 and r.json()["type"] == "error"
    assert client.post("/openai/v1/responses", json={"model": "x", "input": "x"}).status_code == 401
