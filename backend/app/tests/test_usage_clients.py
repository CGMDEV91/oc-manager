"""Which app sent each request, the per-app totals, and what Claude Code needs from the proxy."""
import json

import httpx

from app.services import clients
from app.tests.conftest import ADMIN, ANTHROPIC, PROXY
from app.tests.test_multi_provider import _fresh_catalog, claude, upstream  # noqa: F401 (fixtures)

REPLY = {"id": "msg_1", "type": "message", "role": "assistant", "content": [], "usage": {"input_tokens": 10, "output_tokens": 5}}


def test_client_is_detected_from_our_header_then_the_user_agent():
    assert clients.detect({"user-agent": "opencode/1.19.6 ai-sdk/provider-utils/4.0.23"}) == "opencode"
    assert clients.detect({"user-agent": "opencode/latest/2.4.5/cli"}) == "opencode"
    assert clients.detect({"user-agent": "codex_cli_rs/0.80.0 (Linux)"}) == "codex"
    assert clients.detect({"x-och-client": "codex"}) == "codex"
    assert clients.detect({"user-agent": "claude-cli/2.1.335 (external, sdk-cli)"}) == "claude-code"
    assert clients.detect({"x-och-client": "claude-code", "user-agent": "node"}) == "claude-code"
    assert clients.detect({"x-och-client": "<script>", "user-agent": "curl/8"}) == "other"
    assert clients.detect({}) == "other"


def test_usage_is_split_by_app(client, upstream, claude):  # noqa: F811
    upstream.post(f"{ANTHROPIC}/messages").mock(return_value=httpx.Response(200, json=REPLY))
    body = {"model": claude, "max_tokens": 10, "messages": [{"role": "user", "content": "x"}]}
    for agent in ("claude-cli/2.1.335", "claude-cli/2.1.335", "opencode/1.19.6"):
        assert client.post("/anthropic/v1/messages", json=body, headers={**PROXY, "user-agent": agent}).status_code == 200

    assert [e["client"] for e in client.get("/api/usage/events", headers=ADMIN).json()] == ["opencode", "claude-code", "claude-code"]
    live = client.get("/api/usage/live", headers=ADMIN).json()
    for scope in (live, live["accounts"][0], live["accounts"][0]["models"][0], live["models"][0]):
        split = scope["clients"]["quota_day"]
        assert (split["claude-code"]["requests"], split["opencode"]["requests"]) == (2, 1)
        assert split["claude-code"]["input_tokens"] == 20 and scope["totals"]["quota_day"]["requests"] == 3
    rows = client.get("/api/stats", headers=ADMIN).json()["rows"]
    assert {r["client"]: r["requests"] for r in rows} == {"claude-code": 2, "opencode": 1}


def test_count_tokens_is_forwarded_and_not_counted_as_usage(client, upstream, claude):  # noqa: F811
    route = upstream.post(f"{ANTHROPIC}/messages/count_tokens").mock(return_value=httpx.Response(200, json={"input_tokens": 42}))
    body = {"model": claude, "messages": [{"role": "user", "content": "x"}]}
    r = client.post("/anthropic/v1/messages/count_tokens?beta=true", json=body, headers=PROXY)
    assert r.status_code == 200 and r.json() == {"input_tokens": 42}
    assert json.loads(route.calls[0].request.content)["model"] == "claude-haiku-4-5"
    assert client.get("/api/usage/events", headers=ADMIN).json() == []
    assert client.post("/anthropic/v1/messages/count_tokens", json={**body, "model": "nope"}, headers=PROXY).status_code == 404
    assert client.post("/anthropic/v1/messages/count_tokens", json=body).status_code == 401
