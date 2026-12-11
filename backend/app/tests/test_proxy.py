import json

import httpx
import pytest

from app.database import session_scope
from app.models import UsageEvent
from app.tests.conftest import ADMIN, KEY_PAID, KEY_PERSONAL, KEY_WORK, PROXY, fixture, make_account, make_alias


def sse(chunks):
    return "".join(f"data: {c if isinstance(c, str) else json.dumps(c)}\n\n" for c in chunks).encode()


def ok_body(model="gemini-3.5-flash-lite", content="hello"):
    return {"id": "x", "object": "chat.completion", "created": 1, "model": model,
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}],
            "usage": {"prompt_tokens": 9, "completion_tokens": 1, "total_tokens": 10}}


def events():
    with session_scope() as s:
        return [(e.alias_id, e.account_id, e.http_status, e.error_class, e.input_tokens, e.output_tokens, e.estimated,
                 e.tool_calls, e.served_from_state) for e in s.query(UsageEvent).order_by(UsageEvent.id)]


def test_proxy_token_required(client):
    r = client.get("/v1/models")
    assert r.status_code == 401 and "OCH_API_TOKEN" in r.json()["error"]["message"]


def test_models_lists_enabled_aliases(client, two_accounts):
    data = client.get("/v1/models", headers=PROXY).json()["data"]
    assert [m["id"] for m in data] == ["gemini-flash-personal", "gemini-flash-work"]
    assert {m["name"] for m in data} == {"Gemini Flash (Personal)", "Gemini Flash (Work)"}


def test_each_alias_uses_only_its_account(client, two_accounts, gemini):
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    for alias in ("gemini-flash-personal", "gemini-flash-work", "gemini-flash-personal"):
        r = client.post("/v1/chat/completions", headers=PROXY, json={"model": alias, "messages": [{"role": "user", "content": "hi"}]})
        assert r.status_code == 200
    auths = [c.request.headers["authorization"] for c in route.calls]
    assert auths == [f"Bearer {KEY_PERSONAL}", f"Bearer {KEY_WORK}", f"Bearer {KEY_PERSONAL}"]
    sent = [json.loads(c.request.content)["model"] for c in route.calls]
    assert sent == ["gemini-3.5-flash-lite"] * 3
    p, t = two_accounts
    assert [(e[0], e[1]) for e in events()] == [("gemini-flash-personal", p["id"]), ("gemini-flash-work", t["id"]),
                                                ("gemini-flash-personal", p["id"])]


def test_passthrough_keeps_fields(client, two_accounts, gemini):
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    body = {"model": "gemini-flash-personal", "messages": [{"role": "user", "content": "hi"}], "temperature": 0.3,
            "tools": [{"type": "function", "function": {"name": "f", "parameters": {"type": "object"}}}],
            "tool_choice": "auto", "max_tokens": 50, "custom_field": {"a": 1}}
    client.post("/v1/chat/completions", headers=PROXY, json=body)
    sent = json.loads(route.calls[0].request.content)
    assert sent == {**body, "model": "gemini-3.5-flash-lite"}


def test_unknown_and_disabled_alias_404_without_substitution(client, two_accounts, gemini):
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "nope", "messages": []})
    assert r.status_code == 404 and r.json()["error"]["code"] == "model_not_found"
    alias_pk = client.get("/api/aliases", headers=ADMIN).json()[0]["id"]
    client.patch(f"/api/aliases/{alias_pk}", headers=ADMIN, json={"enabled": False})
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 404 and r.json()["error"]["code"] == "model_disabled"
    assert not route.called


def test_tools_on_non_tool_model_is_400(client, gemini):
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, acc["id"], "no-tools", cap_tools=False)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "no-tools", "messages": [],
                                                                  "tools": [{"type": "function", "function": {"name": "f"}}]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "tools_not_supported"


def test_a_provider_saying_no_tools_marks_the_model_without_tools_for_opencode(client, gemini, settings):
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, acc["id"], "small")
    gemini.post("/chat/completions").mock(return_value=httpx.Response(400, json={"error": {"message": "`tool calling` is not supported with this model"}}))
    tools = {"model": "small", "messages": [{"role": "user", "content": "hi"}], "tools": [{"type": "function", "function": {"name": "f"}}]}
    r = client.post("/v1/chat/completions", headers=PROXY, json=tools)
    assert r.status_code == 400 and r.json()["error"]["code"] == "tools_not_supported"
    assert "send the message again" in r.json()["error"]["message"]
    alias = next(a for a in client.get("/api/aliases", headers=ADMIN).json() if a["alias_id"] == "small")
    assert alias["cap_tools"] is False
    cfg = json.loads(settings.opencode_config_path.read_text())
    assert any(m.get("tool_call") is False for p in cfg["provider"].values() for k, m in p.get("models", {}).items() if k == "small")
    r = client.post("/v1/chat/completions", headers=PROXY, json=tools)   # next time: refused here, nothing sent upstream
    assert r.status_code == 400 and r.json()["error"]["code"] == "tools_not_supported"


def test_stream_relays_and_records_usage(client, two_accounts, gemini):
    f = fixture("200_stream_text.json")
    gemini.post("/chat/completions").mock(return_value=httpx.Response(200, content="\n\n".join(f["sse"]).encode() + b"\n\n",
                                                                      headers={"content-type": "text/event-stream"}))
    with client.stream("POST", "/v1/chat/completions", headers=PROXY, json={
            "model": "gemini-flash-personal", "stream": True, "stream_options": {"include_usage": True},
            "messages": [{"role": "user", "content": "cuenta"}]}) as r:
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
        lines = [l for l in r.iter_lines() if l]
    assert lines[-1] == "data: [DONE]" and len(lines) == len(f["sse"])
    ev = events()[-1]
    assert ev[2] == 200 and ev[4] > 0 and ev[5] > 0 and ev[6] is False  # real usage, not estimated


def test_tool_call_signature_roundtrip(client, two_accounts, gemini):
    """OpenCode drops extra_content.google.thought_signature; the proxy must re-inject it (ADR-006)."""
    f = fixture("200_stream_tool_call.json")
    route = gemini.post("/chat/completions").mock(side_effect=[
        httpx.Response(200, content="\n\n".join(f["sse"]).encode() + b"\n\n", headers={"content-type": "text/event-stream"}),
        httpx.Response(200, json=ok_body(content="14°C")),
    ])
    tools = [{"type": "function", "function": {"name": "get_weather", "parameters": {"type": "object"}}}]
    with client.stream("POST", "/v1/chat/completions", headers=PROXY, json={
            "model": "gemini-flash-personal", "stream": True, "tools": tools,
            "messages": [{"role": "user", "content": "tiempo"}]}) as r:
        chunks = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: {")]
    tc = chunks[0]["choices"][0]["delta"]["tool_calls"][0]
    tc_id, sig = tc["id"], tc["extra_content"]
    # second turn as OpenCode sends it: tool_call WITHOUT extra_content
    stripped = {k: v for k, v in tc.items() if k != "extra_content"}
    msgs = [{"role": "user", "content": "tiempo"}, {"role": "assistant", "tool_calls": [stripped]},
            {"role": "tool", "tool_call_id": tc_id, "content": "{\"temp\": 14}"}]
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "tools": tools, "messages": msgs})
    assert r.status_code == 200
    sent = json.loads(route.calls[1].request.content)
    assert sent["messages"][1]["tool_calls"][0]["extra_content"] == sig
    assert sent["messages"][2]["tool_call_id"] == tc_id
    assert events()[0][7] == 1  # tool_calls counted


def test_rpm_429_returns_429_with_retry_after(client, two_accounts, gemini):
    f = fixture("429_rpm_free_tier.json")
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=f["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 429 and 25 <= int(r.headers["retry-after"]) <= 34
    err = r.json()["error"]
    assert err["code"] == "rate_limit_minute" and "per-minute limit (RPM)" in err["message"]
    assert err["alternatives"] == ["free-accounts/gemini-flash-work"]
    # second request is answered from state, without hitting Gemini (OpenCode retries 429s)
    r2 = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r2.status_code == 429 and route.call_count == 1 and r2.json()["error"]["served_from_state"]
    acc = client.get(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN).json()
    assert acc["status"] == "limited" and acc["enabled"] is True  # limited, never disabled
    q = client.get("/api/usage/quota", headers=ADMIN).json()[0]
    assert q["limit"] == 15 and q["limit_source"] == "provider" and q["dimension"] == "rpm"


def test_daily_429_message_recovery_and_alternative(client, two_accounts, gemini):
    f = fixture("429_rpd_free_tier.synthetic.json")
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=f["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 403  # ADR-004: long limits use a non-retryable status (configurable)
    msg = r.json()["error"]["message"]
    assert msg.startswith("Gemini Flash (Personal) has used up its daily quota (RPD). Waiting a minute will not help. "
                          "You can use it again ")
    assert "(Europe/Madrid)" in msg and "still have quota: Gemini Flash (Work) (free-accounts/gemini-flash-work)." in msg
    assert ":00 (Europe/Madrid)" in msg  # Pacific midnight is always on the hour in Madrid


def test_limit_status_configurable(settings, gemini):
    from fastapi.testclient import TestClient

    from app.main import create_app
    settings.limit_error_status_long = 429
    with TestClient(create_app(settings)) as c:
        acc = make_account(c, "Personal", KEY_PERSONAL, "proj-one-1")
        make_alias(c, acc["id"], "gemini-flash-personal")
        gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
        assert c.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []}).status_code == 429


def test_alternatives_never_share_quota(client, gemini):
    a = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, a["id"], "flash-personal")
    make_alias(client, a["id"], "flash-personal-bis")  # same account => same quota scope
    p = make_account(client, "Paid", KEY_PAID, "paid-proj-9", tier="paid")
    make_alias(client, p["id"], "flash-paid")
    t = make_account(client, "Work", KEY_WORK, "work-proj-2")
    make_alias(client, t["id"], "flash-work")
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "flash-personal", "messages": []})
    alts = r.json()["error"]["alternatives"]
    assert "free-accounts/flash-personal-bis" not in alts
    assert alts == ["free-accounts/flash-paid", "free-accounts/flash-work"]  # paid first (free → paid)


def test_other_model_families_are_listed_after_equivalent_ones(client, gemini):
    a = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, a["id"], "flash-personal", name="Gemini Flash (Personal)")
    t = make_account(client, "Work", KEY_WORK, "work-proj-2")
    make_alias(client, t["id"], "pro-work", upstream="gemini-pro-latest", name="Gemini Pro (Work)")
    make_alias(client, t["id"], "flash-work", name="Gemini Flash (Work)")
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    err = client.post("/v1/chat/completions", headers=PROXY, json={"model": "flash-personal", "messages": []}).json()["error"]
    assert err["alternatives"] == ["free-accounts/flash-work", "free-accounts/pro-work"]
    assert "Gemini Flash (Work) (free-accounts/flash-work), Gemini Pro (Work) (free-accounts/pro-work)" in err["message"]


def test_auth_error_marks_account_and_short_circuits(client, two_accounts, gemini):
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(400, json=fixture("400_invalid_api_key.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 403 and r.json()["error"]["code"] == "upstream_auth_failed"
    assert client.get(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN).json()["status"] == "auth_failed"
    client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert route.call_count == 1
    # rotating the key clears auth_failed
    client.patch(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN, json={"api_key": KEY_PAID})
    assert client.get(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN).json()["status"] == "available"


def test_context_too_long_does_not_touch_account(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(400, json=fixture("400_context_too_long.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 400 and r.json()["error"]["code"] == "context_length_exceeded"
    assert client.get(f"/api/accounts/{two_accounts[0]['id']}", headers=ADMIN).json()["status"] == "available"


def test_error_before_stream_is_json(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(503, json=fixture("503_unavailable.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "stream": True, "messages": []})
    assert r.status_code == 503 and r.json()["error"]["code"] == "upstream_error"


def test_midstream_error_emits_sse_error_chunk(client, two_accounts, gemini):
    first = fixture("200_stream_text.json")["sse"][0]
    err = json.dumps(fixture("429_rpd_free_tier.synthetic.json")["body"])
    gemini.post("/chat/completions").mock(return_value=httpx.Response(
        200, content=f"{first}\n\ndata: {err}\n\n".encode(), headers={"content-type": "text/event-stream"}))
    with client.stream("POST", "/v1/chat/completions", headers=PROXY, json={
            "model": "gemini-flash-personal", "stream": True, "messages": []}) as r:
        lines = [l for l in r.iter_lines() if l]
    last = json.loads(lines[-1][6:])
    assert last["error"]["code"] == "daily_limit" and "mid-response" in last["error"]["message"]
    assert events()[-1][3] == "daily_limit"


def test_network_error(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(side_effect=httpx.ConnectError("boom"))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": []})
    assert r.status_code == 502 and r.json()["error"]["code"] == "network_error"


@pytest.mark.asyncio
async def test_client_disconnect_still_records_usage(settings, gemini):
    """Closing the stream early (client gone) must still log a usage event."""
    from fastapi.testclient import TestClient

    from app.main import create_app
    app = create_app(settings)
    with TestClient(app) as c:
        acc = make_account(c, "Personal", KEY_PERSONAL, "proj-one-1")
        make_alias(c, acc["id"], "gemini-flash-personal")
        f = fixture("200_stream_text.json")
        gemini.post("/chat/completions").mock(return_value=httpx.Response(
            200, content="\n\n".join(f["sse"]).encode() + b"\n\n", headers={"content-type": "text/event-stream"}))
        resp = await app.state.proxy.chat({"model": "gemini-flash-personal", "stream": True, "messages": []})
        it = resp.body_iterator
        await it.__anext__()          # client reads one chunk…
        await it.aclose()             # …and disconnects
    ev = events()[-1]
    with session_scope() as s:
        e = s.query(UsageEvent).order_by(UsageEvent.id.desc()).first()
        assert e.client_disconnected and e.http_status == 200


def test_conversation_bigger_than_tpm_is_not_retried(client, two_accounts, gemini):
    """A 429 TPM whose request alone fills the per-minute limit: 403 with a clear message, no retry loop."""
    gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json={**ok_body(), "usage": {
        "prompt_tokens": 249_000, "completion_tokens": 5, "total_tokens": 249_005}}))
    client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": [{"role": "user", "content": "x" * 1_000_000}]})
    gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_tpm_free_tier.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": [{"role": "user", "content": "x" * 1_000_000}]})
    assert r.status_code == 403 and "retry-after" not in r.headers
    assert "Waiting will not help" in r.json()["error"]["message"]
    # After /compact the request is much smaller: the usual per-minute message, retried by OpenCode.
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", "messages": [{"role": "user", "content": "short"}]})
    assert r.status_code == 429 and "Waiting will not help" not in r.json()["error"]["message"]


def test_clearing_notifications_resets_error_data(client, two_accounts, gemini):
    gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body()))
    body = {"model": "gemini-flash-personal", "messages": [{"role": "user", "content": "hi"}]}
    assert client.post("/v1/chat/completions", headers=PROXY, json=body).status_code == 200
    gemini.post("/chat/completions").mock(return_value=httpx.Response(500, json={"error": {"message": "boom"}}))
    client.post("/v1/chat/completions", headers=PROXY, json=body)
    assert [e[3] is not None for e in events()] == [False, True]

    r = client.delete("/api/notifications", headers=ADMIN)
    assert r.status_code == 200 and r.json()["errors"] == 1 and r.json()["notifications"] > 0
    assert client.get("/api/notifications", headers=ADMIN).json() == []
    assert [(e[2], e[3]) for e in events()] == [(200, None)]  # the successful request and its tokens stay
    assert client.get("/api/stats", headers=ADMIN).json()["errors_by_class"] == {}
    assert all(a["last_error"] is None for a in client.get("/api/accounts", headers=ADMIN).json())
