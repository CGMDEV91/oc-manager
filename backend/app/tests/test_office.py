import json
import logging
import socket
import threading
import time
from datetime import datetime, timedelta

import httpx
import uvicorn
from fastapi.testclient import TestClient

from app.main import create_app
from app.services import office_progress
from app.services.office_hub import MAX_SESSIONS, QUEUE_SIZE, SESSION_TTL_S, OfficeHub
from app.tests.conftest import ADMIN, API_TOKEN, KEY_PERSONAL, PROXY, make_account, make_alias

SRC = "0a1b2c3d"


def event(seq, kind="busy", session="ses_1", **extra):
    return {"seq": seq, "ts": 1000 + seq, "type": kind, "session": session, **extra}


def post(client, events, headers=PROXY, src=SRC):
    return client.post("/office/events", json={"v": 1, "src": src, "events": events}, headers=headers)


def data_of(message: str) -> dict:
    return json.loads(message.split("data: ", 1)[1])


def test_events_build_the_state(client):
    r = post(client, [event(1, "session.start", agent="build"), event(2), event(3, "tool.start", tool="read"),
                      event(4, "wait.permission")])
    assert r.status_code == 200 and r.json() == {"accepted": 4}
    state = client.get("/api/office/state", headers=ADMIN).json()["sessions"]
    assert state == [{"session": "ses_1", "ts": 1004, "busy": True, "client": "opencode", "agent": "build", "tool": "read",
                      "wait": "permission"}]
    post(client, [event(5, "error", code=429, retry=True), event(6, "idle")])
    state = client.get("/api/office/state", headers=ADMIN).json()["sessions"][0]
    assert state["busy"] is False and "error" not in state and "wait" not in state
    post(client, [event(7, "error", code="ERR"), event(8, "idle")])
    assert client.get("/api/office/state", headers=ADMIN).json()["sessions"][0]["error"]["code"] == "ERR"
    post(client, [event(9, "session.end")])
    assert client.get("/api/office/state", headers=ADMIN).json() == {"sessions": []}


def test_repeated_and_old_events_are_dropped(client):
    assert post(client, [event(5), event(6, "idle")]).json() == {"accepted": 2}
    assert post(client, [event(5), event(6, "idle")]).json() == {"accepted": 0}
    assert post(client, [event(1)], src="ffffffff").json() == {"accepted": 1}   # another plugin instance


def test_only_the_local_token_can_write_and_only_the_dashboard_can_read(client):
    assert post(client, [event(1)], headers={}).status_code == 401
    assert post(client, [event(1)], headers=ADMIN).status_code == 401
    assert client.get("/api/office/state").status_code == 401
    assert client.get("/api/office/stream").status_code == 401
    assert client.get("/api/office/state", headers=PROXY).status_code == 401
    assert client.get("/office/events", headers=PROXY).status_code == 405


def test_anything_outside_the_contract_is_rejected_without_being_echoed_or_logged(client, caplog):
    secret = "please refactor the billing module"
    bad = [
        [event(1, prompt=secret)],
        [event(1, **{secret: 1})],
        [event(1, "tool.start", tool=secret)],
        [event(1, "error", code=secret)],
        [event(1, "error", code=9999)],
        [event(1, agent=secret)],
        [event(1, "nonsense")],
        [event(1, session="../../etc")],
        [{**event(1), "seq": "1"}],
        [],
        [event(i) for i in range(51)],
    ]
    caplog.set_level(logging.DEBUG)
    for events in bad:
        r = post(client, events)
        assert r.status_code == 422, events
        assert r.json() == {"detail": "Invalid event batch"}
    assert client.post("/office/events", content=secret, headers=PROXY).status_code == 422
    assert secret not in caplog.text
    assert client.get("/api/office/state", headers=ADMIN).json() == {"sessions": []}


def test_size_and_rate_limits(client):
    assert client.post("/office/events", content=b"x" * 20_000, headers=PROXY).status_code == 413
    codes = [post(client, [event(i)]).status_code for i in range(60)]
    assert 429 in codes and codes[0] == 200


def test_silent_and_surplus_sessions_leave():
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest(SRC, [event(1, session="old")])
    now[0] = SESSION_TTL_S + 1
    hub.ingest(SRC, [event(2, session="new")])
    assert [s["session"] for s in hub.snapshot()["sessions"]] == ["new"]
    for i in range(MAX_SESSIONS + 5):
        hub.ingest(SRC, [event(10 + i, session=f"s{i}")])
    assert len(hub.sessions) == MAX_SESSIONS


async def read(stream, n):
    return [await stream.__anext__() for _ in range(n)]


async def test_stream_sends_a_snapshot_then_changes_and_replays_what_was_missed():
    hub = OfficeHub()
    hub.ingest(SRC, [event(1, agent="build")])
    stream = hub.stream()
    retry, snapshot = await read(stream, 2)
    assert retry == "retry: 3000\n\n"
    assert "event: snapshot" in snapshot and data_of(snapshot)["sessions"][0]["agent"] == "build"
    hub.ingest(SRC, [event(2, "tool.start", tool="edit")])
    delta = (await read(stream, 1))[0]
    assert "event: office" in delta and data_of(delta)["tool"] == "edit" and "seq" not in data_of(delta)
    last_id = delta.split("\n")[0].removeprefix("id: ")
    await stream.aclose()
    assert not hub.subscribers

    hub.ingest(SRC, [event(3, "idle")])
    resumed = hub.stream(last_id)
    _, missed = await read(resumed, 2)
    assert data_of(missed)["type"] == "idle"
    await resumed.aclose()

    for stale in ("deadbeef-1", f"{hub.boot}-999", "junk"):   # server restarted, or nonsense
        again = hub.stream(stale)
        _, first = await read(again, 2)
        assert "event: snapshot" in first
        await again.aclose()


async def test_a_slow_reader_gets_a_new_snapshot_instead_of_a_backlog():
    hub = OfficeHub()
    stream = hub.stream()
    await read(stream, 2)
    for i in range(QUEUE_SIZE + 20):
        hub.ingest(SRC, [event(i + 1)])
    message = (await read(stream, 1))[0]
    assert "event: snapshot" in message
    await stream.aclose()


async def test_stream_heartbeats_and_ends_when_access_is_revoked():
    hub = OfficeHub()
    allowed = [True]
    stream = hub.stream(heartbeat_s=0.01, still_allowed=lambda: allowed[0])
    await read(stream, 2)
    assert (await read(stream, 1))[0] == ": ping\n\n"
    allowed[0] = False
    assert [m async for m in stream] == []
    assert not hub.subscribers


def test_live_stream_over_http(settings):
    """A real server: the test client cannot read an endless response."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    settings.allowed_hosts = ["127.0.0.1"]
    server = uvicorn.Server(uvicorn.Config(create_app(settings), host="127.0.0.1", port=port, log_config=None,
                                           access_log=False, timeout_graceful_shutdown=1))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 20
        while not server.started and time.monotonic() < deadline:
            time.sleep(0.02)
        base = f"http://127.0.0.1:{port}"
        with httpx.stream("GET", f"{base}/api/office/stream", headers=ADMIN, timeout=10) as r:
            assert r.status_code == 200
            assert r.headers["content-type"].startswith("text/event-stream")
            assert r.headers["x-accel-buffering"] == "no"
            assert r.headers["x-content-type-options"] == "nosniff"
            lines = r.iter_lines()
            while next(lines) != "event: snapshot":
                pass
            sent = time.monotonic()
            httpx.post(f"{base}/office/events", json={"v": 1, "src": SRC, "events": [event(1, agent="plan")]},
                       headers={"Authorization": f"Bearer {API_TOKEN}"}).raise_for_status()
            while next(lines) != "event: office":
                pass
            assert json.loads(next(lines).removeprefix("data: "))["agent"] == "plan"
            assert time.monotonic() - sent < 0.2
    finally:
        server.should_exit = True
        thread.join(10)
    assert not thread.is_alive()


def test_sync_installs_the_plugin_next_to_the_generated_config_and_can_switch_it_off(client, settings):
    path = settings.opencode_config_path
    folder = path.parent / "plugins" / "och-office"
    assert json.loads(path.read_text())["plugin"] == ["./plugins/och-office"]
    assert (folder / "index.js").read_text().startswith("// OpenCode plugin")
    assert json.loads((folder / "package.json").read_text())["main"] == "index.js"
    assert json.loads((folder / "config.json").read_text()) == {"url": "http://127.0.0.1:8787/office/events"}
    assert API_TOKEN not in "".join(p.read_text() for p in folder.iterdir())

    assert client.put("/api/settings", json={"office_plugin": False}, headers=ADMIN).json()["office_plugin"] is False
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert "plugin" not in json.loads(path.read_text())
    client.put("/api/settings", json={"office_plugin": True}, headers=ADMIN)
    client.post("/api/opencode/sync", headers=ADMIN)
    assert "plugin" in json.loads(path.read_text())


def test_a_config_whose_plugin_cannot_be_written_does_not_name_it(client, settings):
    blocked = settings.opencode_config_path.parent / "plugins"
    for p in sorted(blocked.rglob("*"), reverse=True):
        p.unlink() if p.is_file() else p.rmdir()
    blocked.rmdir()
    blocked.write_text("not a folder")
    assert client.post("/api/opencode/sync", headers=ADMIN).json()["ok"]
    assert "plugin" not in json.loads(settings.opencode_config_path.read_text())


LOOK = {"skin": "#f4cfa8", "hair": "#2c2333", "top": "#d9524f", "pants": "#3b405e", "shoes": "#3a2a2a",
        "accent": "#ffd23f", "hairStyle": "long", "accessory": "cap"}


def test_preferences_are_saved_and_validated(client, settings):
    assert client.get("/api/office/prefs", headers=ADMIN).json() == {"scene": "office", "looks": {}, "pet": True, "petKind": "critter",
                                                                    "petName": "", "decor": {}, "removed": {}}
    saved = {"scene": "night", "looks": {"build": LOOK}, "pet": False, "petKind": "cat", "petName": "Pixel",
             "decor": {"night": [{"item": "cup", "x": 5, "y": 3}, {"item": "pine", "x": 0, "y": 5}]},
             "removed": {"night": ["plant:0:5", "window:2:0"]}}
    full = {**saved, "looks": {"build": {**LOOK, "beard": "none", "accessories": [], "costume": "none"}}}
    assert client.put("/api/office/prefs", json=saved, headers=ADMIN).json() == full
    # 0.7.0: several accessories, a beard, eye colour and a costume.
    new = {**LOOK, "eyes": "#3d6fb8", "beard": "goatee", "accessories": ["cap", "headphones", "tie"], "costume": "frog"}
    new.pop("accessory", None)
    assert client.put("/api/office/prefs", json={**saved, "looks": {"build": new}}, headers=ADMIN).json()["looks"]["build"] == new
    assert client.put("/api/office/prefs", json=saved, headers=ADMIN).status_code == 200
    for bad in ({"scene": "../x"}, {"looks": {"Bad Name": LOOK}}, {"looks": {"build": {**LOOK, "top": "red"}}},
                {"looks": {"build": {**LOOK, "accessory": "wings"}}}, {"extra": 1},
                {"looks": {"build": {**LOOK, "accessories": ["wings"]}}}, {"looks": {"build": {**LOOK, "costume": "dragon"}}},
                {"looks": {"build": {**LOOK, "beard": "huge"}}}, {"looks": {"build": {**LOOK, "accessories": ["cap"] * 5}}},
                {"decor": {"night": [{"item": "tank", "x": 1, "y": 1}]}}, {"decor": {"night": [{"item": "cup", "x": 99, "y": 1}]}},
                {"decor": {"night": [{"item": "cup", "x": 1, "y": 1}] * 13}}, {"removed": {"night": ["../x"]}},
                {"looks": {f"a{i}": LOOK for i in range(51)}}, {"petKind": "dragon"}, {"petName": "<b>"}):
        assert client.put("/api/office/prefs", json=bad, headers=ADMIN).status_code == 422, bad
    assert client.get("/api/office/prefs").status_code == 401
    assert client.put("/api/office/prefs", json=saved, headers=PROXY).status_code == 401
    with TestClient(create_app(settings)) as restarted:
        assert restarted.get("/api/office/prefs", headers=ADMIN).json() == full


def test_the_plugin_reports_agent_names_and_nothing_else(client):
    def report(agents, headers=PROXY, **extra):
        return client.post("/office/agents", json={"v": 1, "agents": agents, **extra}, headers=headers)

    assert client.get("/api/office/agents", headers=ADMIN).json() == {"agents": []}
    assert report(["build", "architect"]).json() == {"accepted": 2}
    assert report(["build", "tester"]).status_code == 200   # another project: names add up
    assert client.get("/api/office/agents", headers=ADMIN).json() == {"agents": ["architect", "build", "tester"]}
    for bad in (report(["SECRET text"]), report([]), report(["a"], prompt="SECRET"), report([f"a{i}" for i in range(51)])):
        assert bad.status_code == 422 and bad.json() == {"detail": "Invalid agent list"}
    assert report(["x"], headers={}).status_code == 401
    assert report(["x"], headers=ADMIN).status_code == 401
    assert client.get("/api/office/agents").status_code == 401
    assert client.get("/api/office/agents", headers=PROXY).status_code == 401


def test_the_status_line_reports_the_claude_plan_limits_and_nothing_else(client):
    def report(headers=PROXY, **body):
        return client.post("/office/limits", json={"v": 1, **body}, headers=headers)

    assert client.get("/api/office/claude-limits", headers=ADMIN).json() is None
    assert report(five_hour={"used_percentage": 9, "resets_at": 1796745000},
                  seven_day={"used_percentage": 41.5, "resets_at": 1797000000}).json() == {"ok": True}
    got = client.get("/api/office/claude-limits", headers=ADMIN).json()
    assert got["five_hour"] == {"used_percentage": 9.0, "resets_at": 1796745000}
    assert got["seven_day"]["used_percentage"] == 41.5 and "at" in got
    assert report(five_hour={"used_percentage": 12}).status_code == 200   # only the last one is kept
    assert client.get("/api/office/claude-limits", headers=ADMIN).json().keys() == {"five_hour", "at", "side"}
    for bad in (report(), report(five_hour={"used_percentage": 140}), report(five_hour={"used_percentage": "9"}),
                report(five_hour={"used_percentage": 9}, prompt="SECRET"), report(five_hour={"used_percentage": 9, "x": 1})):
        assert bad.status_code == 422 and bad.json() == {"detail": "Invalid limits"}
    assert report(headers={}, five_hour={"used_percentage": 9}).status_code == 401
    assert report(headers=ADMIN, five_hour={"used_percentage": 9}).status_code == 401
    assert client.get("/api/office/claude-limits", headers=PROXY).status_code == 401


def test_a_login_that_cannot_be_read_keeps_the_figures_and_says_why(client):
    def report(**body):
        return client.post("/office/limits", json={"v": 1, **body}, headers=PROXY)

    def got():
        return client.get("/api/office/claude-limits", headers=ADMIN).json()

    assert report(five_hour={"used_percentage": 30}, account="old@example.com").status_code == 200
    assert got()["account"] == "old@example.com" and "problem" not in got()
    assert report(account="old@example.com", problem="expired").status_code == 200
    kept = got()
    assert kept["five_hour"]["used_percentage"] == 30.0 and kept["problem"] == "expired" and "problem_at" in kept
    assert report(account="new@example.com", problem="refused").status_code == 200   # another account: old figures go
    assert got().keys() == {"account", "problem", "problem_at", "side"}
    assert report(five_hour={"used_percentage": 5}, account="new@example.com").status_code == 200
    assert got().keys() == {"five_hour", "account", "at", "side"}   # fresh figures clear the problem
    assert report(problem="stale").status_code == 422
    assert report(account="x@example.com").status_code == 422   # neither figures nor a problem


def test_each_side_keeps_its_own_plan_figures_and_settings_choose_which_one_shows(client):
    def report(**body):
        return client.post("/office/limits", json={"v": 1, **body}, headers=PROXY)

    def shown(app="claude"):
        return client.get(f"/api/office/{app}-limits", headers=ADMIN).json()

    assert report(five_hour={"used_percentage": 10}, account="wsl@example.com", side="wsl").status_code == 200
    assert report(five_hour={"used_percentage": 70}, account="win@example.com", side="windows").status_code == 200
    assert shown()["side"] == "windows" and shown()["account"] == "win@example.com"   # auto: the freshest
    assert client.put("/api/settings", json={"claude_plan_side": "wsl"}, headers=ADMIN).json()["claude_plan_side"] == "wsl"
    assert shown()["side"] == "wsl" and shown()["five_hour"]["used_percentage"] == 10.0
    assert report(account="wsl@example.com", problem="expired", side="wsl").status_code == 200
    assert shown()["problem"] == "expired" and shown()["five_hour"]["used_percentage"] == 10.0
    sources = client.get("/api/office/plan-sources", headers=ADMIN).json()
    assert sources["claude-code"]["chosen"] == "wsl"
    assert {s["side"]: s["problem"] for s in sources["claude-code"]["sides"]} == {"wsl": "expired", "windows": None}
    assert sources["codex"] == {"chosen": "auto", "sides": []}
    assert client.put("/api/settings", json={"claude_plan_side": "mac"}, headers=ADMIN).status_code == 200
    assert shown() is None   # nothing read on that side
    assert client.put("/api/settings", json={"codex_plan_side": "dos"}, headers=ADMIN).status_code == 422
    assert report(five_hour={"used_percentage": 5}, side="android").status_code == 422
    assert report(app="codex", five_hour={"used_percentage": 30}, side="windows").status_code == 200
    assert shown("codex")["side"] == "windows"


def test_agents_no_longer_reported_are_forgotten(client, monkeypatch):
    client.post("/office/agents", json={"v": 1, "agents": ["old"]}, headers=PROXY)
    later = time.time() + 31 * 24 * 3600
    monkeypatch.setattr(time, "time", lambda: later)
    assert client.get("/api/office/agents", headers=ADMIN).json() == {"agents": []}


TOKENS = {"input": 100, "output": 20, "reasoning": 0, "cached": 5}


def test_model_and_tokens_of_a_session(client):
    assert post(client, [event(1, "usage", provider="free-accounts", model="m-one", tokens=TOKENS),
                         event(2, "error", code=429), event(3, "busy"),
                         event(4, "usage", provider="other", model="vendor/m-two", tokens=TOKENS)]).status_code == 200
    state = client.get("/api/office/state", headers=ADMIN).json()["sessions"][0]
    assert (state["provider"], state["model"], state["tokens"], state["last_code"]) == ("other", "vendor/m-two", TOKENS, 429)
    assert "error" not in state
    assert post(client, [event(5, "usage", provider="Example AI - OnPremise", model="qwen-coder")]).status_code == 200
    assert client.get("/api/office/model", params={"provider": "Example AI - OnPremise", "model": "qwen-coder"},
                      headers=ADMIN).json() == {"known": False}
    for bad in ({"provider": "a/b"}, {"provider": "C:\\x"}, {"model": "/home/someone/model.gguf"}, {"model": "../x"}, {"model": "a b"}, {"model": "a/b/c"},
                {"tokens": {**TOKENS, "text": "SECRET"}}, {"tokens": {**TOKENS, "input": -1}}):
        assert post(client, [event(9, "usage", **bad)]).status_code == 422, bad


def test_a_model_of_the_app_leads_to_its_account_and_quota(client):
    account = make_account(client, "Personal", KEY_PERSONAL, "project-a")
    alias = "gemini-test-personal"
    make_alias(client, account["id"], alias, upstream="gemini-test", context_limit=1000, output_limit=100)

    def lookup(provider, model, headers=ADMIN):
        return client.get("/api/office/model", params={"provider": provider, "model": model}, headers=headers)

    data = lookup("free-accounts", alias).json()
    assert data["known"] and data["account"] == "Personal" and data["upstream_model"] == "gemini-test"
    assert data["blocked_until"] is None
    assert [(w["dimension"], w["limit"], w["percent"]) for w in data["windows"]] == [("rpm", None, None), ("tpm", None, None), ("rpd", None, None)]
    client.put(f"/api/accounts/{account['id']}/limits", headers=ADMIN, json={"model": "gemini-test", "dimension": "rpd", "limit": 50})
    rpd = lookup("free-accounts", alias).json()["windows"][2]
    assert (rpd["limit"], rpd["used"], rpd["percent"], rpd["limit_source"]) == (50, 0, 0.0, "configured")
    assert lookup("someone-else", alias).json() == {"known": False}
    assert lookup("free-accounts", "unknown").json() == {"known": False}
    assert KEY_PERSONAL not in lookup("free-accounts", alias).text
    assert lookup("free-accounts", alias, headers=PROXY).status_code == 401


def test_an_agent_stuck_retrying_a_limit_stops_and_then_leaves_like_one_that_finished():
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest(SRC, [{"seq": 1, "ts": 1, "type": "busy", "session": "a"},
                     {"seq": 2, "ts": 2, "type": "error", "session": "a", "code": 429, "retry": True}])
    seq = 2
    for step in range(1, 4):   # OpenCode keeps retrying and pinging
        now[0] = step * 30.0
        seq += 2
        hub.ingest(SRC, [{"seq": seq - 1, "ts": seq, "type": "ping", "session": "a"},
                         {"seq": seq, "ts": seq, "type": "error", "session": "a", "code": 429, "retry": True}])
    assert hub.snapshot()["sessions"][0] == {"session": "a", "ts": seq, "busy": True, "error": {"code": 429, "retry": True}, "last_code": 429}
    now[0] = 95.0
    assert hub.snapshot()["sessions"][0]["busy"] is False
    assert hub.snapshot()["sessions"][0]["error"] == {"code": 429, "retry": False}
    assert [json.loads(m.split("data: ")[1])["type"] for _, m in list(hub.ring)[-2:]] == ["error", "idle"]
    for step in range(1, 6):   # its pings and retries no longer keep it here
        now[0] = 95.0 + step * 30
        seq += 2
        hub.ingest(SRC, [{"seq": seq - 1, "ts": seq, "type": "ping", "session": "a"},
                         {"seq": seq, "ts": seq, "type": "error", "session": "a", "code": 429, "retry": True}])
    assert hub.snapshot() == {"sessions": []}
    hub.ingest(SRC, [{"seq": seq + 1, "ts": seq + 1, "type": "busy", "session": "a"}])   # back to work: it comes back
    assert hub.snapshot()["sessions"][0]["busy"] is True


def test_a_retry_that_works_in_time_keeps_the_agent_working():
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest(SRC, [{"seq": 1, "ts": 1, "type": "error", "session": "a", "code": 429, "retry": True}])
    now[0] = 60.0
    hub.ingest(SRC, [{"seq": 2, "ts": 2, "type": "tool.start", "session": "a", "tool": "read"}])
    now[0] = 150.0   # past the limit since the first error, but the retry worked
    hub.ingest(SRC, [{"seq": 3, "ts": 3, "type": "ping", "session": "a"}])
    assert hub.snapshot()["sessions"][0]["busy"] is True


def test_an_unused_session_leaves_after_two_minutes_and_a_working_one_stays_while_it_pings():
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest(SRC, [{"seq": 1, "ts": 1, "type": "idle", "session": "done"},
                     {"seq": 2, "ts": 2, "type": "busy", "session": "working"}])
    for step in range(1, 5):
        now[0] = step * 30.0
        hub.ingest(SRC, [{"seq": 2 + step, "ts": 2 + step, "type": "ping", "session": "working"}])
    now[0] = 121.0
    assert [(s["session"], s["busy"]) for s in hub.snapshot()["sessions"]] == [("working", True)]
    now[0] = 241.0   # OpenCode was closed: no more pings
    assert hub.snapshot() == {"sessions": []}
    hub.ingest(SRC, [{"seq": 99, "ts": 99, "type": "ping", "session": "gone"}])
    assert hub.snapshot() == {"sessions": []}


def test_progress_counts_work_and_unlocks_achievements(client):
    post(client, [event(1, "session.start", agent="build"), event(2), event(3, "tool.start", tool="read"),
                  event(4, "error", code=429, retry=True), event(5), event(6, "idle"), event(7, "idle"),
                  event(8, "session.start", "ses_2", parent="ses_1", agent="explore"),
                  event(9, "busy", "ses_2", parent="ses_1"), event(10, "error", "ses_2", code=500),
                  event(11, "idle", "ses_2")])
    progress = client.get("/api/office/progress", headers=ADMIN).json()
    got = {a["id"]: a for a in progress["achievements"]}
    assert progress["since"]
    for key in ("first_tool", "first_sub", "survivor"):
        assert got[key]["unlocked_at"], key
    assert got["finisher"]["value"] == 1      # the failed turn and the repeated idle do not count
    assert got["manager"]["value"] == 1       # one subagent, however many events name its parent
    assert got["full_house"]["unlocked_at"] is None
    assert got["cast"]["value"] == 1          # explore only failed
    assert client.delete("/api/office/progress", headers=ADMIN).json()["since"] is None
    assert all(a["value"] == 0 for a in client.get("/api/office/progress", headers=ADMIN).json()["achievements"])


def test_progress_is_only_for_the_dashboard(client):
    assert client.get("/api/office/progress").status_code == 401
    assert client.delete("/api/office/progress", headers=PROXY).status_code == 401


def test_progress_stores_counts_only_and_keeps_the_best_day():
    day = datetime(2026, 1, 1)
    data = office_progress.apply(None, [("tools", "build", 1)] * 100, day)
    assert data["unlocked"]["busy_day"]
    for i in range(1, office_progress.KEEP_DAYS + 5):
        data = office_progress.apply(data, [("tools", "build", 1)], day + timedelta(days=i))
    assert len(data["days"]) == office_progress.KEEP_DAYS and data["unlocked"]["busy_day"]
    assert set(data) == {"since", "totals", "days", "agents", "unlocked"}
    shown = {a["id"]: a for a in office_progress.public(data, day)["achievements"]}
    assert shown["busy_day"]["value"] == 100


def test_agents_level_up_with_work_and_never_with_errors():
    assert office_progress.level_of({}) == {"xp": 0, "level": 1, "floor": 0, "next": 50}
    assert office_progress.level_of({"tools": 49, "errors": 99, "permissions": 99})["level"] == 1
    assert office_progress.level_of({"turns": 10})["level"] == 2
    assert office_progress.level_of({"tools": 150})["level"] == 3
    data = office_progress.apply(None, [("turns", "plan", 1), ("tools", "build", 60)], datetime(2026, 1, 1))
    assert [(a["agent"], a["level"]) for a in office_progress.public(data, datetime(2026, 1, 1))["agents"]] == [("build", 2), ("plan", 1)]


def test_new_looks_can_be_saved(client):
    look = {**{k: "#112233" for k in ("skin", "hair", "top", "pants", "shoes", "accent")},
            "hairStyle": "afro", "accessory": "wizard"}
    assert client.put("/api/office/prefs", json={"scene": "arcade", "looks": {"build": look}},
                      headers=ADMIN).status_code == 200


def test_the_pet_is_shown_unless_switched_off(client):
    assert client.get("/api/office/prefs", headers=ADMIN).json()["pet"] is True
    client.put("/api/office/prefs", json={"scene": "office", "looks": {}, "pet": False}, headers=ADMIN)
    assert client.get("/api/office/prefs", headers=ADMIN).json()["pet"] is False


def test_the_week_adds_up_the_last_seven_days_only():
    today = datetime(2026, 3, 10)
    data = office_progress.apply(None, [("tools", "build", 5), ("tool:read", None, 5)], today - timedelta(days=7))
    data = office_progress.apply(data, [("tools", "plan", 2), ("tool:grep", None, 2)], today - timedelta(days=6))
    before = data
    data = office_progress.apply(data, [("turns", "build", 1), ("tools", "build", 1), ("tool:grep", None, 1)], today)
    assert "2026-03-10" not in before["days"]       # the stored value is never changed in place
    week = office_progress.week(data, today)
    assert (week["from"], week["tools"], week["turns"], week["active_days"]) == ("2026-03-04", 3, 1, 2)
    assert week["agents"] == [
        {"agent": "build", "xp": 6, "tools": 1, "skills": 0, "subagents": 0, "turns": 1, "active_days": 1},
        {"agent": "plan", "xp": 2, "tools": 2, "skills": 0, "subagents": 0, "turns": 0, "active_days": 1},
    ]
    assert week["favourites"] == [{"tool": "grep", "count": 3}]
    assert week["achievements"] == []              # "First steps" was earned eight days ago
    assert office_progress.week(None, today)["tools"] == 0


def test_tool_names_reach_the_week(client):
    post(client, [event(1, "busy", agent="build"), event(2, "tool.start", tool="read"), event(3, "idle")])
    week = client.get("/api/office/progress", headers=ADMIN).json()["week"]
    assert week["favourites"] == [{"tool": "read", "count": 1}] and week["agents"][0]["agent"] == "build"


def test_claude_code_sessions_are_labelled(client):
    body = {"v": 1, "src": SRC, "client": "claude-code", "events": [event(1, agent="claude")]}
    assert client.post("/office/events", json=body, headers=PROXY).status_code == 200
    assert client.get("/api/office/state", headers=ADMIN).json()["sessions"][0]["client"] == "claude-code"
    assert client.post("/office/events", json={**body, "client": "something"}, headers=PROXY).status_code == 422


def test_a_silent_claude_code_session_stays_while_it_works():
    """Its hooks run once per event, so nothing pings during a long command."""
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest("a", [{**event(1, "tool.start", session="cc_busy", tool="bash"), "client": "claude-code"},
                     {**event(2, "idle", session="cc_idle"), "client": "claude-code"},
                     {**event(3, session="oc_busy"), "client": "opencode"}])
    now[0] = SESSION_TTL_S + 1
    assert [s["session"] for s in hub.snapshot()["sessions"]] == ["cc_busy"]
    now[0] = 16 * 60
    assert hub.snapshot()["sessions"] == []


def test_a_late_closing_hook_does_not_bring_a_session_back():
    hub = OfficeHub()
    hub.ingest("a", [{**event(1, kind, session="gone"), "seq": i, "client": "claude-code"}
                     for i, kind in enumerate(("idle", "tool.end", "skill.end", "wait.done"))])
    assert hub.snapshot()["sessions"] == []


def test_a_claude_code_closed_while_thinking_leaves_soon():
    """Ctrl+C ends Claude Code without its last hooks; no request to the model means it is not thinking."""
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest("a", [{**event(1, "usage", session="cc", provider="fam-claude", model="m"), "client": "claude-code"},
                     {**event(2, session="cc"), "client": "claude-code"}])
    hub.claude_request(True)
    now[0] = 100
    assert len(hub.snapshot()["sessions"]) == 1   # a slow answer is still on its way
    hub.claude_request(False)
    now[0] = 130
    assert len(hub.snapshot()["sessions"]) == 1
    now[0] = 150
    assert hub.snapshot()["sessions"] == []


def test_the_own_claude_code_keeps_thinking_without_requests_through_the_proxy():
    """The user's own Claude Code talks to Anthropic directly: a long think must not send it away."""
    now = [0.0]
    hub = OfficeHub(clock=lambda: now[0])
    hub.ingest("a", [{**event(1, "usage", session="own", provider="claude-subscription", model="m"), "client": "claude-code"},
                     {**event(2, session="own"), "client": "claude-code"},
                     {**event(3, session="old"), "client": "claude-code"}])   # provider unknown (plugin loaded mid-session)
    now[0] = 600
    assert len(hub.snapshot()["sessions"]) == 2


def test_the_proxy_tells_the_office_when_a_claude_request_ends(client):
    hub = client.app.state.office
    client.post("/anthropic/v1/messages", json={"model": "x"}, headers=PROXY)
    assert hub.claude_requests == 0 and hub.claude_last > float("-inf")


def test_codex_limits_are_kept_apart_from_claudes(client):
    def report(**body):
        return client.post("/office/limits", json={"v": 1, **body}, headers=PROXY)

    assert client.get("/api/office/codex-limits", headers=ADMIN).json() is None
    assert report(app="codex", five_hour={"used_percentage": 30, "resets_at": 1796745000, "window_minutes": 300},
                  seven_day={"used_percentage": 8.5, "window_minutes": 10080}).json() == {"ok": True}
    got = client.get("/api/office/codex-limits", headers=ADMIN).json()
    assert got["five_hour"] == {"used_percentage": 30.0, "resets_at": 1796745000, "window_minutes": 300}
    assert got["seven_day"]["window_minutes"] == 10080 and "at" in got
    assert client.get("/api/office/claude-limits", headers=ADMIN).json() is None   # Claude's is untouched
    assert report(five_hour={"used_percentage": 9}).status_code == 200            # no app: Claude's status line
    assert client.get("/api/office/claude-limits", headers=ADMIN).json()["five_hour"]["used_percentage"] == 9.0
    assert client.get("/api/office/codex-limits", headers=ADMIN).json()["five_hour"]["used_percentage"] == 30.0
    assert report(app="other", five_hour={"used_percentage": 9}).status_code == 422
