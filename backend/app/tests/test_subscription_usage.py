"""Tokens of the user's own Claude Code (subscription), sent by the Office plugin when a turn ends."""
from app.tests.conftest import ADMIN, PROXY


def usage(seq, session, model, inp, out, cached, provider="claude-subscription"):
    return {"seq": seq, "ts": 1000 + seq, "type": "usage", "session": session, "provider": provider, "model": model,
            "tokens": {"input": inp, "output": out, "reasoning": 0, "cached": cached}}


def send(client, events, src="0a1b2c3d", kind="claude-code"):
    r = client.post("/office/events", json={"v": 1, "src": src, "client": kind, "events": events}, headers=PROXY)
    assert r.status_code == 200


def subscription(client):
    r = client.get("/api/stats?days=7", headers=ADMIN)
    assert r.status_code == 200
    return r.json()["subscription"]


def test_only_what_is_new_counts_so_reports_never_count_twice(client):
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 100, 10, 1000)])
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 100, 10, 1000)], src="11111111")   # the same totals again
    send(client, [usage(1, "ses_a", "claude-opus-5-5", 150, 30, 1500), usage(2, "ses_a", "claude-sonnet-5-5", 5, 1, 0)],
         src="22222222")
    send(client, [usage(1, "ses_b", "claude-opus-5-5", 7, 3, 0)], src="33333333")
    rows = {r["model"]: r for r in subscription(client)}
    assert rows["claude-opus-5-5"] == {**rows["claude-opus-5-5"], "turns": 3, "input_tokens": 157, "output_tokens": 33,
                                       "cached_tokens": 1500}
    assert rows["claude-sonnet-5-5"]["turns"] == 1 and rows["claude-sonnet-5-5"]["input_tokens"] == 5


def test_other_providers_and_apps_are_not_counted_here(client):
    send(client, [usage(1, "ses_c", "claude-opus-5-5", 100, 10, 0, provider="claude-api")])
    send(client, [usage(1, "ses_d", "claude-opus-5-5", 100, 10, 0)], src="44444444", kind="opencode")
    send(client, [{"seq": 1, "ts": 1, "type": "usage", "session": "ses_e", "provider": "claude-subscription",
                   "model": "claude-opus-5-5"}], src="55555555")   # no tokens: just the model of the session
    assert subscription(client) == []


def test_the_office_still_shows_the_session(client):
    send(client, [{"seq": 1, "ts": 1, "type": "session.start", "session": "ses_f", "agent": "claude"},
                  usage(2, "ses_f", "claude-opus-5-5", 1, 1, 0)])
    state = client.get("/api/office/state", headers=ADMIN).json()
    assert any(s["session"] == "ses_f" and s["provider"] == "claude-subscription" for s in state["sessions"])
