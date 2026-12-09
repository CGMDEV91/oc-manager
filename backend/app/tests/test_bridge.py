"""Claude Code on other providers: the translation, the switch and what gets counted."""
import json

import httpx
import respx

from app.services import anthropic_bridge as bridge
from app.tests.conftest import ADMIN, KEY_PERSONAL, PROXY, make_account

CHAT = "https://openrouter.test/api/v1/chat/completions"
ASK = {"max_tokens": 64000, "system": [{"type": "text", "text": "x-anthropic-billing-header: a"}, {"type": "text", "text": "Be brief."}],
       "tools": [{"name": "Read", "description": "Reads", "input_schema": {"$schema": "x", "type": "object"}}, {"type": "web_search_20250305", "name": "web_search"}],
       "messages": [{"role": "user", "content": "Read it"},
                    {"role": "assistant", "content": [{"type": "thinking", "thinking": "hm"}, {"type": "tool_use", "id": "t1", "name": "Read", "input": {"p": "a"}}]},
                    {"role": "user", "content": [{"type": "text", "text": "then say"}, {"type": "tool_result", "tool_use_id": "t1", "content": [{"type": "text", "text": "data"}]}]}]}


def test_a_request_is_translated_and_tool_results_come_first():
    out = bridge.to_openai(ASK, "openrouter", 8000)
    assert [m["role"] for m in out["messages"]] == ["system", "user", "assistant", "tool", "user"]
    assert out["messages"][0]["content"] == "Be brief." and out["max_tokens"] == 8000
    assert out["messages"][2]["tool_calls"][0]["function"] == {"name": "Read", "arguments": '{"p": "a"}'}
    assert [t["function"]["parameters"] for t in out["tools"]] == [{"type": "object"}]
    assert "max_completion_tokens" in bridge.to_openai(ASK, "openai") and "temperature" not in bridge.to_openai({**ASK, "temperature": 1}, "openai")


def events(raw: bytes) -> list[dict]:
    return [json.loads(line[6:]) for line in raw.decode().splitlines() if line.startswith("data: ")]


def test_streamed_text_and_interleaved_tool_calls_become_ordered_blocks():
    s = bridge.Stream("m")
    out = s.start()
    for delta in ({"content": "Hi"}, {"tool_calls": [{"index": 0, "id": "a", "function": {"name": "Read", "arguments": "{\"p\":"}}]},
                  {"tool_calls": [{"index": 1, "id": "b", "function": {"name": "Bash", "arguments": "{}"}}]},
                  {"tool_calls": [{"index": 0, "function": {"arguments": "1}"}}]}):
        out += s.chunk({"choices": [{"delta": delta}]})
    out += s.chunk({"choices": [{"delta": {}, "finish_reason": "tool_calls"}], "usage": {"prompt_tokens": 10, "completion_tokens": 3}})
    got = events(out + s.end())
    starts = [e["content_block"] for e in got if e["type"] == "content_block_start"]
    assert [b.get("name", b["type"]) for b in starts] == ["text", "Read", "Bash"]
    assert [e["delta"]["partial_json"] for e in got if e.get("delta", {}).get("type") == "input_json_delta"] == ['{"p": 1}', "{}"]
    assert got[-2]["delta"]["stop_reason"] == "tool_use" and got[-2]["usage"]["input_tokens"] == 10 and got[-1]["type"] == "message_stop"


def add_router_account(client) -> str:
    base = CHAT.rsplit("/chat", 1)[0]
    respx.get(f"{base}/key").mock(return_value=httpx.Response(200, json={"data": {"creator_user_id": "user_1"}}))
    respx.get(f"{base}/models/user").mock(return_value=httpx.Response(200, json={"data": [{"id": "acme/model:free"}]}))
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "openrouter", "display_name": "Router", "api_key": "sk-or-v1-FAKE000000000000000000000001", "tier": "paid"})
    assert r.status_code == 201, r.text
    r = client.post("/api/aliases", headers=ADMIN, json={"account_id": r.json()["account"]["id"], "upstream_model": "acme/model:free", "context_limit": 128000, "output_limit": 8000})
    assert r.status_code == 201, r.text
    return r.json()["alias"]["alias_id"]


@respx.mock
def test_off_by_default_then_answers_and_counts(client):
    alias = add_router_account(client)
    upstream = respx.post(CHAT).mock(return_value=httpx.Response(200, json={
        "choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 7, "completion_tokens": 2}}))
    body = {"model": alias, "max_tokens": 10, "messages": [{"role": "user", "content": "hi"}]}
    off = client.post("/anthropic/v1/messages", json=body, headers=PROXY)
    assert off.status_code == 400 and "Claude Code page" in off.json()["error"]["message"] and not upstream.called

    pk = client.get("/api/aliases", headers=ADMIN).json()[0]["id"]
    assert client.put(f"/api/aliases/{pk}/claude-code", json={"enabled": True}, headers=ADMIN).json()["claude_code"] == "ready"
    on = client.post("/anthropic/v1/messages", json=body, headers=PROXY).json()
    assert on["content"] == [{"type": "text", "text": "ok"}] and on["stop_reason"] == "end_turn" and on["usage"]["output_tokens"] == 2
    assert json.loads(upstream.calls[0].request.content)["model"] == "acme/model:free"
    assert client.post("/anthropic/v1/messages/count_tokens", json=body, headers=PROXY).json()["input_tokens"] > 0

    upstream.mock(return_value=httpx.Response(429, json={"error": {"code": 429, "message": "Rate limit exceeded"}}))
    limited = client.post("/anthropic/v1/messages", json=body, headers=PROXY)
    assert limited.status_code in (403, 429) and limited.json()["error"]["type"] == "rate_limit_error"
    assert upstream.call_count == 2   # one try, no retry and no other account


@respx.mock
def test_enabling_a_model_for_claude_code(client):
    add_router_account(client)
    row = lambda: client.get("/api/aliases", headers=ADMIN).json()[0]
    use = lambda on: client.put(f"/api/aliases/{row()['id']}/claude-code", json={"enabled": on}, headers=ADMIN)
    assert (row()["opencode"], row()["claude_code"]) == ("ready", "off")
    assert use(True).status_code == 200 and row()["claude_code"] == "ready"
    assert client.get("/api/settings", headers=ADMIN).json()["claude_bridge"] is True
    client.put("/api/settings", json={"claude_bridge": False}, headers=ADMIN)
    assert row()["claude_code"] == "off"
    client.put("/api/settings", json={"claude_bridge": True}, headers=ADMIN)
    assert row()["claude_code"] == "ready"   # the choice was kept
    use(False)
    assert row()["claude_code"] == "off"


def test_launcher_paths_are_only_given_when_safe_to_write_into_a_script(client, settings):
    file = settings.opencode_config_path.parent / "app.json"
    ask = lambda: client.get("/api/claude/launcher", headers=ADMIN).json()
    assert ask() == {}
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps({"dir": "/home/a/app", "node": "/usr/bin/node", "distro": "Ubuntu-24.04"}))
    assert ask()["dir"] == "/home/a/app"
    file.write_text(json.dumps({"dir": "/home/a/$(reboot)", "node": "/usr/bin/node"}))
    assert ask() == {}


@respx.mock
def test_a_tool_call_written_as_text_reaches_claude_code_as_a_tool_use(client):
    alias = add_router_account(client)
    pk = client.get("/api/aliases", headers=ADMIN).json()[0]["id"]
    client.put(f"/api/aliases/{pk}/claude-code", json={"enabled": True}, headers=ADMIN)
    said = '<tool_call>{"name": "Read", "arguments": {"file_path": "a.py"}}</tool_call>'
    chunks = [{"choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]}]
    chunks += [{"choices": [{"index": 0, "delta": {"content": said[i:i + 9]}, "finish_reason": None}]} for i in range(0, len(said), 9)]
    chunks += [{"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}]
    sse = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
    respx.post(CHAT).mock(return_value=httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"}))
    body = {"model": alias, "max_tokens": 10, "stream": True, "tools": [{"name": "Read", "input_schema": {"type": "object"}}],
            "messages": [{"role": "user", "content": "read a.py"}]}
    events = [json.loads(line[5:]) for line in client.post("/anthropic/v1/messages", json=body, headers=PROXY).text.splitlines() if line.startswith("data:")]
    blocks = [e["content_block"] for e in events if e["type"] == "content_block_start"]
    assert [b["type"] for b in blocks] == ["tool_use"] and blocks[0]["name"] == "Read"
    assert json.loads("".join(e["delta"]["partial_json"] for e in events if e.get("delta", {}).get("type") == "input_json_delta")) == {"file_path": "a.py"}
    assert [e["delta"]["stop_reason"] for e in events if e["type"] == "message_delta"] == ["tool_use"]

    client.put("/api/settings", headers=ADMIN, json={"repair_tool_calls": False})   # off: the text goes through as it came
    events = [json.loads(line[5:]) for line in client.post("/anthropic/v1/messages", json=body, headers=PROXY).text.splitlines() if line.startswith("data:")]
    assert "".join(e["delta"].get("text", "") for e in events if e["type"] == "content_block_delta") == said
