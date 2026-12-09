"""Tokens of models outside this app: the own Claude Code (subscription) and OpenCode's own providers."""
from app.tests.conftest import ADMIN, PROXY


def usage(seq, session, model, inp, out, cached, provider="claude-subscription", reasoning=0):
    return {"seq": seq, "ts": 1000 + seq, "type": "usage", "session": session, "provider": provider, "model": model,
            "tokens": {"input": inp, "output": out, "reasoning": reasoning, "cached": cached}}


SRC = iter(f"{i:08x}" for i in range(1, 10_000))


def send(client, events, kind="claude-code"):
    r = client.post("/office/events", json={"v": 1, "src": next(SRC), "client": kind, "events": events}, headers=PROXY)
    assert r.status_code == 200


def external(client):
    r = client.get("/api/stats?days=7", headers=ADMIN)
    assert r.status_code == 200
    return r.json()["external"]


def setting(client, value):
    assert client.put("/api/settings", json={"external_usage": value}, headers=ADMIN).status_code == 200


def test_claude_only_what_is_new_counts_so_reports_never_count_twice(client):
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 100, 10, 1000)])
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 100, 10, 1000)])   # the same totals again
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 150, 30, 1500), usage(2, "ses_a", "claude-sonnet-5-5", 5, 1, 0)])
    send(client, [usage(1, "ses_b", "claude-opus-5-5", 7, 3, 0)])
    rows = {r["model"]: r for r in external(client)}
    assert rows["claude-opus-5-5"] == {**rows["claude-opus-5-5"], "client": "claude-code", "provider": "claude-subscription",
                                       "turns": 3, "input_tokens": 157, "output_tokens": 33, "cached_tokens": 1500}
    assert rows["claude-sonnet-5-5"]["turns"] == 1 and rows["claude-sonnet-5-5"]["input_tokens"] == 5


def test_claude_stops_when_the_setting_is_off(client):
    setting(client, False)
    send(client, [usage(1, "ses_x", "claude-opus-5-5", 100, 10, 0)])
    assert external(client) == []


def test_opencode_own_providers_count_only_with_a_yes_and_never_the_proxy_ones(client):
    send(client, [usage(1, "s1", "qwen3-coder", 100, 10, 0, provider="opencode")], kind="opencode")
    assert external(client) == []   # not asked yet
    setting(client, True)
    send(client, [usage(1, "s1", "qwen3-coder", 100, 10, 0, provider="opencode", reasoning=5)], kind="opencode")
    # The session moves to another model: only the new tokens go to it.
    send(client, [usage(1, "s1", "deepseek-v4", 130, 20, 0, provider="deepseek")], kind="opencode")
    send(client, [usage(1, "s2", "gemini-x", 999, 9, 0, provider="free-accounts"),
                  usage(2, "s3", "claude-a", 999, 9, 0, provider="fam-claude")], kind="opencode")
    rows = {r["model"]: r for r in external(client)}
    assert set(rows) == {"qwen3-coder", "deepseek-v4"}
    assert (rows["qwen3-coder"]["input_tokens"], rows["qwen3-coder"]["output_tokens"]) == (100, 15)
    assert (rows["deepseek-v4"]["input_tokens"], rows["deepseek-v4"]["output_tokens"], rows["deepseek-v4"]["provider"]) == (30, 5, "deepseek")


def test_other_apps_and_events_without_tokens_are_not_counted(client):
    setting(client, True)
    send(client, [usage(1, "ses_c", "claude-opus-5-5", 100, 10, 0, provider="claude-api")])
    send(client, [{"seq": 1, "ts": 1, "type": "usage", "session": "ses_e", "provider": "claude-subscription",
                   "model": "claude-opus-5-5"}])
    assert external(client) == []


def test_the_office_still_shows_the_session(client):
    send(client, [{"seq": 1, "ts": 1, "type": "session.start", "session": "ses_f", "agent": "claude"},
                  usage(2, "ses_f", "claude-opus-5-5", 1, 1, 0)])
    state = client.get("/api/office/state", headers=ADMIN).json()
    assert any(s["session"] == "ses_f" and s["provider"] == "claude-subscription" for s in state["sessions"])


def test_the_setting_is_read_back(client):
    assert client.get("/api/settings", headers=ADMIN).json()["external_usage"] is None
    setting(client, True)
    assert client.get("/api/settings", headers=ADMIN).json()["external_usage"] is True


def test_codex_counts_per_model_and_only_on_the_chatgpt_plan(client):
    chatgpt = "chatgpt-subscription"
    send(client, [usage(1, "ses_c", "gpt-5.5-codex", 200, 20, 100, provider=chatgpt)], kind="codex")
    send(client, [usage(1, "ses_c", "gpt-5.5-codex", 200, 20, 100, provider=chatgpt)], kind="codex")   # again: no double count
    send(client, [usage(1, "ses_c", "gpt-5.5-codex", 260, 50, 150, provider=chatgpt)], kind="codex")
    send(client, [usage(1, "ses_d", "gpt-5.5-codex", 9, 9, 9, provider="openai-api-key")], kind="codex")   # an API key: not the plan
    rows = [r for r in external(client) if r["client"] == "codex"]
    assert len(rows) == 1
    assert rows[0] == {**rows[0], "provider": chatgpt, "model": "gpt-5.5-codex", "turns": 2,
                       "input_tokens": 260, "output_tokens": 50, "cached_tokens": 150}
    setting(client, False)
    send(client, [usage(1, "ses_e", "gpt-5.5-codex", 500, 5, 0, provider=chatgpt)], kind="codex")
    assert sum(r["input_tokens"] for r in external(client) if r["client"] == "codex") == 260
