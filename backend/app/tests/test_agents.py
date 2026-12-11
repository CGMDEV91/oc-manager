"""Agents chat: runner socket, folders, Remote switch and a whole request through a fake runner."""
import asyncio
import base64
import json
import threading

import pytest

from app.services import runners as rn
from app.tests.conftest import ADMIN, API_TOKEN

REMOTE = {**ADMIN, "x-och-remote": "1"}
HELLO = {"t": "hello", "v": 1, "token": API_TOKEN, "machine": "wsl", "client": "opencode", "versions": {"opencode": "1.19.6"}}


def test_folders_must_be_full_paths_and_never_a_whole_disk():
    assert rn.clean_dir(" /home/me/code/ ") == "/home/me/code"
    assert rn.clean_dir("C:\\Users\\me\\code\\") == "C:\\Users\\me\\code"
    for bad in ("", "code", "./code", "/", "C:\\", "/home/../etc", "C:\\a\\..\\b", "/a\x00b", "x" * 500):
        assert rn.clean_dir(bad) is None, bad


def test_inside_an_allowed_folder():
    allowed = ["/home/me/code", "C:\\Work"]
    assert rn.inside("/home/me/code", allowed)
    assert rn.inside("/home/me/code/app", allowed)
    assert not rn.inside("/home/me/codex", allowed)
    assert not rn.inside("/home/me", allowed)
    assert rn.inside("c:\\work\\site", allowed)
    assert not rn.inside("C:\\Workshop", allowed)
    assert not rn.inside(None, allowed)
    assert not rn.inside("/home/me/code", [])


def test_hello_is_checked():
    assert rn.hello_info(HELLO)["machine"] == "wsl"
    assert rn.hello_info({**HELLO, "v": 2}) is None
    assert rn.hello_info({**HELLO, "machine": "toaster"}) is None
    assert rn.hello_info({**HELLO, "client": "other"}) is None
    assert rn.hello_info([]) is None


async def test_hub_matches_answers_and_forwards_only_chat_events():
    hub = rn.RunnerHub(timeout_s=1)
    sent = []

    async def send(text):
        sent.append(json.loads(text))
    runner = hub.add(rn.hello_info(HELLO), send)
    stream = hub.stream(heartbeat_s=5)
    assert await stream.__anext__() == "retry: 3000\n\n"   # once, before anything else
    assert "runners" in await stream.__anext__()

    task = asyncio.create_task(hub.request(runner.id, "sessions", {"directory": "/p"}))
    await asyncio.sleep(0)
    assert sent[-1] == {"t": "req", "id": 1, "op": "sessions", "args": {"directory": "/p"}}
    hub.receive(runner, json.dumps({"t": "res", "id": 1, "ok": True, "data": [{"id": "ses_1"}]}))
    assert await task == [{"id": "ses_1"}]

    task = asyncio.create_task(hub.request(runner.id, "abort", {}))
    await asyncio.sleep(0)
    hub.receive(runner, json.dumps({"t": "res", "id": 2, "ok": False, "status": 403, "error": "not allowed"}))
    with pytest.raises(rn.RunnerError) as err:
        await task
    assert err.value.status == 403

    hub.receive(runner, json.dumps({"t": "ev", "directory": "/p", "event": {"type": "pty.created"}}))
    hub.receive(runner, "not json")
    hub.receive(runner, json.dumps({"t": "ev", "directory": "/p", "event": {"type": "session.idle", "properties": {}}}))
    text = await asyncio.wait_for(stream.__anext__(), 1)
    assert "session.idle" in text and "pty.created" not in text

    with pytest.raises(rn.RunnerError):
        await hub.request(runner.id, "rm -rf", {})
    task = asyncio.create_task(hub.request(runner.id, "agents", {}))
    await asyncio.sleep(0)
    hub.remove(runner)
    with pytest.raises(rn.RunnerError) as err:
        await task
    assert err.value.status == 503
    await stream.aclose()


async def test_a_runner_that_does_not_answer_times_out():
    hub = rn.RunnerHub(timeout_s=0.05)

    async def send(_):
        pass
    runner = hub.add(rn.hello_info(HELLO), send)
    with pytest.raises(rn.RunnerError) as err:
        await hub.request(runner.id, "projects", {})
    assert err.value.status == 504 and not runner.pending


def test_runner_socket_needs_the_local_token(client):
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps({**HELLO, "token": "wrong"}))
        with pytest.raises(Exception):
            ws.receive_text()
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps({**HELLO, "machine": "toaster"}))
        with pytest.raises(Exception):
            ws.receive_text()
    assert client.get("/api/agents/runners", headers=ADMIN).json() == {"runners": []}


def test_settings_are_changed_only_on_the_computer(client):
    view = client.get("/api/agents/settings", headers=ADMIN).json()
    assert view["remote"] is False and view["allowed_dirs"] == []
    r = client.put("/api/agents/settings", headers=REMOTE, json={"remote": True})
    assert r.status_code == 403
    r = client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code/", "/home/me/code", "C:\\Work"]})
    assert r.json()["allowed_dirs"] == ["/home/me/code", "C:\\Work"]
    assert client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/"]}).status_code == 422
    assert client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["code"]}).status_code == 422
    assert client.get("/api/agents/settings", headers=REMOTE).json()["from_remote"] is True


def test_remote_is_off_until_turned_on_locally(client):
    assert client.get("/api/agents/runners", headers=REMOTE).status_code == 403
    assert client.get("/api/agents/runners", headers=ADMIN).status_code == 200
    client.put("/api/agents/settings", headers=ADMIN, json={"remote": True})
    assert client.get("/api/agents/runners", headers=REMOTE).status_code == 200


def test_folders_outside_the_allowed_ones_never_reach_a_runner(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    r = client.get("/api/agents/0123abcd/sessions", params={"directory": "/etc"}, headers=ADMIN)
    assert r.status_code == 403
    r = client.get("/api/agents/0123abcd/sessions", params={"directory": "/home/me/code/../../etc"}, headers=ADMIN)
    assert r.status_code == 403
    r = client.get("/api/agents/0123abcd/sessions", params={"directory": "/home/me/code/app"}, headers=ADMIN)
    assert r.status_code == 404   # allowed, but no such runner
    assert client.get("/api/agents/NOTHEX!!/sessions", params={"directory": "/home/me/code"}, headers=ADMIN).status_code == 422
    assert client.get("/api/agents/runners").status_code == 401


def test_a_whole_turn_through_a_fake_runner(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        welcome = json.loads(ws.receive_text())
        assert welcome["t"] == "welcome" and welcome["allowed_dirs"] == ["/home/me/code"]
        assert welcome["config_file"] == "opencode.json"
        runner = welcome["id"]

        def fake_runner():
            for _ in range(4):
                req = json.loads(ws.receive_text())
                seen.append(req)
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": {"echo": req["op"]}}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        prompt = {"directory": "/home/me/code", "text": "hello", "agent": "build", "provider": "fam-autoswitch", "model": "och-autoswitch"}
        r = client.post(f"/api/agents/{runner}/sessions/ses_abc/prompt", headers=REMOTE, json=prompt)
        assert r.status_code == 202, r.text
        r = client.post(f"/api/agents/{runner}/permissions/per_x1", headers=REMOTE, json={"directory": "/home/me/code", "reply": "always"})
        assert r.status_code == 403   # never "always" through Remote
        r = client.post(f"/api/agents/{runner}/permissions/per_x1", headers=REMOTE, json={"directory": "/home/me/code", "reply": "once"})
        assert r.status_code == 200
        r = client.patch(f"/api/agents/{runner}/sessions/ses_abc", headers=ADMIN, json={"directory": "/home/me/code", "title": "Fix the login"})
        assert r.status_code == 200
        r = client.get(f"/api/agents/{runner}/agents", params={"directory": "/home/me/code"}, headers=ADMIN)
        assert r.json() == {"echo": "agents"}
        thread.join(5)
    assert [s["op"] for s in seen] == ["prompt", "reply", "rename", "agents"]
    assert seen[0]["args"] == {"directory": "/home/me/code", "session": "ses_abc", "text": "hello", "agent": "build", "client": "opencode",
                               "model": {"providerID": "fam-autoswitch", "modelID": "och-autoswitch"}, "no_bypass": True}   # Remote, bypass not allowed
    assert client.get("/api/agents/runners", headers=ADMIN).json() == {"runners": []}


CLAUDE_SESSION = "11111111-2222-3333-4444-555555555555"


def test_claude_sessions_modes_and_delete_through_a_fake_runner(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True})
    client.put("/api/settings", headers=ADMIN, json={"auto_switch_free": True})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 7:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":   # a "config" frame after the settings change
                    continue
                seen.append(req)
                data = {"own": [{"id": "", "name": "Default"}, {"id": "claude-opus-5-5", "name": "Opus 5.5", "efforts": ["low", "max", "Bad One"]},
                                {"id": "x; rm -rf", "name": "bad"}]} \
                    if req["op"] == "models" else {"ok": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        where = {"directory": "/home/me/code", "client": "claude"}
        # A Claude session id is a UUID; an OpenCode id there is refused before reaching the runner.
        assert client.post(f"/api/agents/{runner}/sessions/ses_abc/prompt", headers=ADMIN, json={**where, "text": "hi"}).status_code == 422
        r = client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN,
                        json={**where, "text": "hi", "model": "och-autoswitch", "mode": "acceptEdits", "agent": "reviewer"})
        assert r.status_code == 202, r.text
        r = client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN, json={**where, "text": "hi", "model": "nope"})
        assert r.status_code == 422   # not a model enabled for Claude Code
        # Bypass through Remote only after the person allows it on the computer.
        assert client.patch(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}", headers=REMOTE, json={**where, "mode": "bypass"}).status_code == 403
        assert client.put("/api/agents/settings", headers=REMOTE, json={"remote_bypass": True}).status_code == 403
        client.put("/api/agents/settings", headers=ADMIN, json={"remote_bypass": True})
        assert client.patch(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}", headers=REMOTE, json={**where, "mode": "bypass"}).status_code == 200
        assert client.patch(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}", headers=ADMIN, json={**where, "mode": "yolo"}).status_code == 422
        r = client.delete(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}", params=where, headers=ADMIN)
        assert r.status_code == 200
        r = client.delete(f"/api/agents/{runner}/sessions/ses_abc", params={"directory": "/home/me/code"}, headers=REMOTE)
        assert r.status_code == 200
        r = client.post(f"/api/agents/{runner}/sessions", headers=ADMIN, json=where)
        assert r.status_code == 200
        models = client.get(f"/api/agents/{runner}/models", params=where, headers=ADMIN).json()
        assert [(g["name"], [m["id"] for m in g["models"]]) for g in models["providers"][:2]] == [
            ("OpenCode Harbor", ["och-autoswitch"]), ("Your Claude account", ["own:claude-opus-5-5"])]   # no "Default", the bad name dropped
        assert models["providers"][1]["models"][0]["efforts"] == ["low", "max"]   # effort levels for the own models only
        assert "efforts" not in models["providers"][0]["models"][0]
        # A model of the person's own plan goes to the runner by name, never through this app.
        assert client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN,
                           json={**where, "text": "hi", "model": "own:claude-opus-5-5", "effort": "max"}).status_code == 202
        assert client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN,
                           json={**where, "text": "hi", "model": "own:Bad Name"}).status_code == 422
        thread.join(5)
    assert [s["op"] for s in seen] == ["prompt", "mode", "remove", "remove", "create", "models", "prompt"]
    assert seen[6]["args"]["claude_model"] == {"own": "claude-opus-5-5"}
    assert seen[6]["args"]["effort"] == "max"
    assert seen[0]["args"] == {"directory": "/home/me/code", "session": CLAUDE_SESSION, "text": "hi", "client": "claude", "agent": "reviewer",
                               "mode": "acceptEdits", "claude_model": {"id": "och-autoswitch", "context": 128000}}
    assert seen[1]["args"]["mode"] == "bypass"
    assert seen[3]["args"] == {"directory": "/home/me/code", "session": "ses_abc", "client": "opencode"}


def test_commands_shell_compact_and_undo_reach_the_runner(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True, "remote_bypass": False})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 5:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                data = [{"name": "review", "description": "", "source": "command"}] if req["op"] == "commands" else {"ok": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        where = {"directory": "/home/me/code"}
        base = f"/api/agents/{runner}"
        assert client.get(f"{base}/commands", params=where, headers=ADMIN).json()[0]["name"] == "review"
        r = client.post(f"{base}/sessions/ses_abc/command", headers=ADMIN,
                        json={**where, "command": "/review", "arguments": "last commit", "provider": "p", "model": "m", "agent": "build", "effort": "high"})
        assert r.status_code == 202, r.text
        assert client.post(f"{base}/sessions/ses_abc/command", headers=ADMIN, json={**where, "command": "rm -rf"}).status_code == 422
        # "!ls" runs without asking: through Remote only once bypass is allowed there.
        assert client.post(f"{base}/sessions/ses_abc/shell", headers=REMOTE, json={**where, "text": "ls"}).status_code == 403
        assert client.post(f"{base}/sessions/ses_abc/shell", headers=ADMIN, json={**where, "text": "ls"}).status_code == 202
        assert client.post(f"{base}/sessions/ses_abc/compact", headers=ADMIN, json={**where, "provider": "p", "model": "m", "effort": "low"}).status_code == 202
        assert client.post(f"{base}/sessions/ses_abc/undo", headers=ADMIN, json={**where, "redo": True}).status_code == 200
        thread.join(5)
    assert [s["op"] for s in seen] == ["commands", "command", "shell", "compact", "undo"]
    assert seen[1]["args"] == {"directory": "/home/me/code", "session": "ses_abc", "client": "opencode", "agent": "build",
                               "model": {"providerID": "p", "modelID": "m"}, "command": "review", "arguments": "last commit", "effort": "high"}
    assert seen[4]["args"]["redo"] is True
    assert seen[3]["args"]["effort"] == "low"


def test_effort_is_checked_and_opencode_variants_come_back_as_efforts(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 2:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                data = {"default": {}, "providers": [{"id": "p", "name": "P", "models": [
                    {"id": "m", "name": "M", "variants": ["low", "medium", "high", "<script>"]}, {"id": "n", "name": "N"}, {"id": "o", "variants": []}]},
                    "junk"]} if req["op"] == "models" else {"ok": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        base = f"/api/agents/{runner}"
        turn = {"directory": "/home/me/code", "text": "hi", "provider": "p", "model": "m"}
        for bad in ("HIGH", "x", "a" * 13, "hi gh", "high;"):
            assert client.post(f"{base}/sessions/ses_abc/prompt", headers=ADMIN, json={**turn, "effort": bad}).status_code == 422, bad
        assert client.post(f"{base}/sessions/ses_abc/prompt", headers=ADMIN, json={**turn, "effort": "xhigh"}).status_code == 202
        models = client.get(f"{base}/models", params={"directory": "/home/me/code"}, headers=ADMIN).json()
        thread.join(5)
    assert seen[0]["op"] == "prompt" and seen[0]["args"]["effort"] == "xhigh"
    assert models["providers"][0]["models"] == [{"id": "m", "name": "M", "efforts": ["low", "medium", "high"]}, {"id": "n", "name": "N"}, {"id": "o"}]


def test_the_runners_own_folder_for_general_chats_is_allowed_and_nothing_next_to_it(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps({**HELLO, "chats": "/home/me/.config/och/chats"}))
        runner = json.loads(ws.receive_text())["id"]
        listed = client.get("/api/agents/runners", headers=ADMIN).json()["runners"]
        assert listed[0]["chats"] == "/home/me/.config/och/chats"

        def fake_runner():
            req = json.loads(ws.receive_text())
            while req["t"] != "req":
                req = json.loads(ws.receive_text())
            seen.append(req)
            ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": []}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        ok = client.get(f"/api/agents/{runner}/sessions", params={"directory": "/home/me/.config/och/chats"}, headers=ADMIN)
        thread.join(5)
        assert ok.status_code == 200, ok.text
        assert client.get(f"/api/agents/{runner}/sessions", params={"directory": "/home/me/.config/och"}, headers=ADMIN).status_code == 403
    assert seen[0]["args"]["directory"] == "/home/me/.config/och/chats"


def test_own_opencode_providers_can_be_left_out_of_the_chat_list(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True})
    r = client.put("/api/agents/hidden-providers", headers=REMOTE, json={"providers": ["Feniks AI - Cloud", "Feniks AI - Cloud"]})
    assert r.status_code == 200 and r.json()["hidden_providers"] == ["Feniks AI - Cloud"]
    # Changing the allowed folders keeps the choice.
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/other"]})
    assert client.get("/api/agents/settings", headers=ADMIN).json()["hidden_providers"] == ["Feniks AI - Cloud"]
    assert client.put("/api/agents/hidden-providers", headers=ADMIN, json={"providers": [""]}).status_code == 422
    client.put("/api/agents/settings", headers=ADMIN, json={"remote": False})
    assert client.put("/api/agents/hidden-providers", headers=REMOTE, json={"providers": []}).status_code == 403


def test_attachments_reach_the_runner_and_files_download_in_pieces(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True})
    seen = []
    content = b"x" * 10 + b"y" * 5
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 3:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                if req["op"] == "file":
                    at = req["args"]["offset"]
                    piece = content[at:at + 10]
                    data = {"name": "réport.pdf", "mime": "application/pdf", "size": len(content), "offset": at,
                            "data": base64.b64encode(piece).decode(), "done": at + len(piece) >= len(content)}
                else:
                    data = {"ok": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        where = {"directory": "/home/me/code", "client": "opencode"}
        files = [{"name": "shot.png", "mime": "image/png", "data": base64.b64encode(b"PNG").decode()}]
        assert client.post(f"/api/agents/{runner}/sessions/ses_abc/prompt", headers=ADMIN, json={**where, "text": ""}).status_code == 422
        assert client.post(f"/api/agents/{runner}/sessions/ses_abc/prompt", headers=ADMIN,
                           json={**where, "files": [{"name": "a", "data": "not base64!"}]}).status_code == 422
        r = client.post(f"/api/agents/{runner}/sessions/ses_abc/prompt", headers=REMOTE, json={**where, "text": "", "files": files})
        assert r.status_code == 202, r.text
        r = client.get(f"/api/agents/{runner}/file", params={"directory": "/home/me/code", "path": "docs/report.pdf"}, headers=REMOTE)
        assert r.status_code == 200 and r.content == content
        assert r.headers["content-type"] == "application/pdf"
        assert "filename*=UTF-8''r%C3%A9port.pdf" in r.headers["content-disposition"]
        assert client.get(f"/api/agents/{runner}/file", params={"directory": "/etc", "path": "passwd"}, headers=ADMIN).status_code == 403
        thread.join(5)
    assert seen[0]["args"]["files"] == files and seen[0]["args"]["text"] == ""
    assert [s["args"]["offset"] for s in seen[1:]] == [0, 10]


def test_own_opencode_providers_reach_the_chats_claude_code_through_this_app(client):
    import httpx
    import respx
    from app.tests.conftest import PROXY
    client.app.state.settings.own_provider_localhost = "localhost"   # not inside Docker here
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    seen = []
    own = {"t": "own", "providers": [
        {"id": "Team OnPremise", "slug": "team-onpremise", "name": "Team OnPremise", "baseURL": "http://localhost:4666/v1",
         "key": "secret-key-1", "models": [{"id": "qwen3-coder", "name": "Qwen3 Coder"}, {"id": "bad id", "name": "x"}]},
        {"id": "Evil", "slug": "Bad Slug", "baseURL": "file:///etc", "models": [{"id": "m"}]}]}
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]
        ws.send_text(json.dumps(own))

        def fake_runner():
            while len(seen) < 2:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                data = {"own": []} if req["op"] == "models" else {"ok": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        where = {"directory": "/home/me/code", "client": "claude"}
        models = client.get(f"/api/agents/{runner}/models", params=where, headers=ADMIN).json()["providers"]
        assert models[-1] == {"id": "Team OnPremise", "name": "Team OnPremise", "models": [{"id": "oc:team-onpremise/qwen3-coder", "name": "Qwen3 Coder"}]}
        assert "secret-key-1" not in json.dumps(client.get("/api/agents/runners", headers=ADMIN).json())   # never listed
        r = client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN, json={**where, "text": "hi", "model": "oc:team-onpremise/qwen3-coder"})
        assert r.status_code == 202, r.text
        assert client.post(f"/api/agents/{runner}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN,
                           json={**where, "text": "hi", "model": "oc:team-onpremise/nope"}).status_code == 422
        thread.join(5)
        # Claude Code's own request then reaches the provider as Chat Completions, with the person's key.
        with respx.mock(assert_all_called=True) as mock:
            route = mock.post("http://localhost:4666/v1/chat/completions").mock(return_value=httpx.Response(200, json={
                "id": "c1", "object": "chat.completion", "model": "qwen3-coder",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "Hola"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 3, "completion_tokens": 1, "total_tokens": 4}}))
            r = client.post("/anthropic/v1/messages", headers=PROXY, json={"model": "oc:team-onpremise/qwen3-coder", "max_tokens": 50,
                                                                          "messages": [{"role": "user", "content": "hi"}]})
        assert r.status_code == 200 and r.json()["content"][0]["text"] == "Hola"
        sent = route.calls[0].request
        assert sent.headers["authorization"] == "Bearer secret-key-1" and json.loads(sent.content)["model"] == "qwen3-coder"
    assert seen[1]["args"]["claude_model"] == {"id": "oc:team-onpremise/qwen3-coder", "context": 128000}
    # The runner gone, its providers go with it.
    r = client.post("/anthropic/v1/messages", headers=PROXY, json={"model": "oc:team-onpremise/qwen3-coder", "max_tokens": 5,
                                                                  "messages": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 404


def test_own_provider_addresses_reach_the_computer_from_docker():
    from app.services.anthropic_bridge import own_url
    assert own_url("http://localhost:4666/v1/", "host.docker.internal") == "http://host.docker.internal:4666/v1"
    assert own_url("http://127.0.0.1:4666/v1", "host.docker.internal") == "http://host.docker.internal:4666/v1"
    assert own_url("https://api.example.com/v1", "host.docker.internal") == "https://api.example.com/v1"
    assert own_url("http://localhostile.com/v1", "host.docker.internal") == "http://localhostile.com/v1"


def test_open_chats_and_slow_runner_calls_never_use_up_the_database(client):
    """Each open chat page keeps an event stream, and chat calls wait on the runner: 15 of them used to take every
    pooled connection, so the rest of the dashboard waited 30 s and failed (seen through Remote)."""
    import inspect
    from sqlalchemy import text
    from app.api.agents import access
    from app.database import get_engine, session_scope
    assert "db" not in inspect.signature(access).parameters   # the stream's access check holds no session
    held = []
    try:
        for _ in range(40):   # more than the old pool (5 + 10 overflow)
            cm = session_scope()
            db = cm.__enter__()
            db.execute(text("select 1"))
            held.append(cm)
        assert client.get("/api/agents/settings", headers=ADMIN).status_code == 200
    finally:
        for cm in held:
            cm.__exit__(None, None, None)
    assert get_engine().pool.__class__.__name__ == "NullPool"


async def test_model_reloads_reach_the_chat_and_the_stream_check_can_wait():
    hub = rn.RunnerHub(timeout_s=1)

    async def send(_):
        pass
    runner = hub.add(rn.hello_info(HELLO), send)
    allowed = [True]

    async def still_allowed():
        return allowed[0]
    stream = hub.stream(heartbeat_s=5, still_allowed=still_allowed)
    assert (await stream.__anext__()).startswith("retry:")
    await stream.__anext__()   # runners
    hub.receive(runner, json.dumps({"t": "models", "client": "toaster", "state": "ready"}))
    hub.receive(runner, json.dumps({"t": "models", "client": "claude", "state": "exploded"}))
    hub.receive(runner, json.dumps({"t": "models", "client": "claude", "state": "reloading"}))
    text = await asyncio.wait_for(stream.__anext__(), 1)
    assert text.startswith("event: models") and json.loads(text.split("data: ", 1)[1]) == {"runner": runner.id, "client": "claude", "state": "reloading"}
    allowed[0] = False
    with pytest.raises(StopAsyncIteration):   # an async check that turns false ends the stream
        await asyncio.wait_for(stream.__anext__(), 1)


async def test_the_chat_stream_checks_the_login_off_the_event_loop(monkeypatch):
    """The login check reads the database: run on the event loop, every open chat held all the others."""
    from types import SimpleNamespace
    from starlette.requests import Request
    from app.api import agents as ag
    from app.security.auth import SESSION_COOKIE
    threads = []

    def user_for_token(token, remote):
        threads.append(threading.current_thread())
        return None   # logged out meanwhile
    monkeypatch.setattr(ag.sessions, "user_for_token", user_for_token)
    monkeypatch.setattr(ag, "RECHECK_S", 0.0)
    assert ag.RECHECK_S == 0.0
    app = SimpleNamespace(state=SimpleNamespace(runners=rn.RunnerHub()))
    request = Request({"type": "http", "method": "GET", "path": "/api/agents/stream", "app": app, "query_string": b"",
                       "headers": [(b"cookie", f"{SESSION_COOKIE}=abc".encode())]})
    response = await ag.stream(request, {})
    assert response.headers["cache-control"] == "no-store, no-transform"
    chunks = [c async for c in response.body_iterator]
    assert chunks[0] == "retry: 3000\n\n" and "runners" in chunks[1] and len(chunks) == 2
    assert threads and threads[0] is not threading.main_thread()


def test_rechecked_every_15_seconds():
    from app.api import agents as ag
    assert ag.RECHECK_S == 15.0


def test_restart_reaches_the_runner_for_opencode_or_claude(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    seen = []
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 2:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": {"ok": True}}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        assert client.post(f"/api/agents/{runner}/reload", headers=ADMIN).status_code == 200   # no body: OpenCode, as before
        assert client.post(f"/api/agents/{runner}/reload", headers=ADMIN, json={"client": "claude"}).status_code == 200
        assert client.post(f"/api/agents/{runner}/reload", headers=ADMIN, json={"client": "other"}).status_code == 422
        thread.join(5)
    assert [(s["op"], s["args"]) for s in seen] == [("reload", {"client": "opencode"}), ("reload", {"client": "claude"})]


def test_a_file_shown_in_the_chat_never_runs_as_a_page(client):
    from app.api.agents import inline_type
    for unsafe in ("text/html", "image/svg+xml", "application/xml", "text/xml", "application/xhtml+xml", "text/javascript",
                   "application/javascript", "application/x-sh", "text/css", "Bad Type"):
        assert inline_type(unsafe) == "text/plain; charset=utf-8", unsafe
    for safe in ("image/png", "application/pdf", "text/plain", "text/markdown", "application/json", "application/zip"):
        assert inline_type(safe) == safe
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"]})
    files = {"page.html": "text/html", "shot.png": "image/png"}
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            done = 0
            while done < 3:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                done += 1
                name = req["args"]["path"]
                data = {"name": name, "mime": files[name], "size": 4, "offset": 0, "data": base64.b64encode(b"<b/>").decode(), "done": True}
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": data}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        base = f"/api/agents/{runner}/file"
        r = client.get(base, params={"directory": "/home/me/code", "path": "page.html", "inline": "1"}, headers=ADMIN)
        assert r.status_code == 200 and r.content == b"<b/>"
        assert r.headers["content-type"] == "text/plain; charset=utf-8"
        assert r.headers["content-disposition"].startswith("inline;")
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["content-security-policy"] == "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'"
        r = client.get(base, params={"directory": "/home/me/code", "path": "shot.png", "inline": "1"}, headers=ADMIN)
        assert r.headers["content-type"] == "image/png" and r.headers["content-disposition"].startswith("inline;")
        r = client.get(base, params={"directory": "/home/me/code", "path": "page.html"}, headers=ADMIN)   # a download, as before
        assert r.headers["content-type"].startswith("text/html") and r.headers["content-disposition"].startswith("attachment;")
        assert "sandbox" not in r.headers.get("content-security-policy", "")   # the app's usual policy
        thread.join(5)


def test_a_stored_bypass_never_runs_through_remote_without_permission(client):
    client.put("/api/agents/settings", headers=ADMIN, json={"allowed_dirs": ["/home/me/code"], "remote": True})
    seen = []
    listed = [{"id": "ses_abc", "mode": "bypass"}, {"id": "ses_def", "mode": "acceptEdits"}]
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        runner = json.loads(ws.receive_text())["id"]

        def fake_runner():
            while len(seen) < 9:
                req = json.loads(ws.receive_text())
                if req["t"] != "req":
                    continue
                seen.append(req)
                ws.send_text(json.dumps({"t": "res", "id": req["id"], "ok": True, "data": listed if req["op"] == "sessions" else {"ok": True}}))
        thread = threading.Thread(target=fake_runner)
        thread.start()
        where = {"directory": "/home/me/code"}
        base = f"/api/agents/{runner}"
        assert [s["mode"] for s in client.get(f"{base}/sessions", params=where, headers=REMOTE).json()] == ["ask", "acceptEdits"]
        assert [s["mode"] for s in client.get(f"{base}/sessions", params=where, headers=ADMIN).json()] == ["bypass", "acceptEdits"]
        client.post(f"{base}/sessions/ses_abc/prompt", headers=REMOTE, json={**where, "text": "hi"})
        client.post(f"{base}/sessions/ses_abc/command", headers=REMOTE, json={**where, "command": "review"})
        client.post(f"{base}/sessions/ses_abc/compact", headers=REMOTE, json={**where, "provider": "p", "model": "m"})
        client.post(f"{base}/sessions/ses_abc/prompt", headers=ADMIN, json={**where, "text": "hi"})
        client.put("/api/agents/settings", headers=ADMIN, json={"remote_bypass": True})
        assert [s["mode"] for s in client.get(f"{base}/sessions", params=where, headers=REMOTE).json()] == ["bypass", "acceptEdits"]
        client.post(f"{base}/sessions/ses_abc/prompt", headers=REMOTE, json={**where, "text": "hi"})
        client.post(f"{base}/sessions/{CLAUDE_SESSION}/prompt", headers=ADMIN, json={**where, "client": "claude", "text": "hi"})
        thread.join(5)
    assert [(s["op"], s["args"].get("no_bypass")) for s in seen] == [
        ("sessions", None), ("sessions", None), ("prompt", True), ("command", True), ("compact", True), ("prompt", None),
        ("sessions", None), ("prompt", None), ("prompt", None)]


def test_the_chat_modes_end_with_the_login_and_with_each_start_of_the_app(client):
    with client.websocket_connect("/runner/ws") as ws:
        ws.send_text(json.dumps(HELLO))
        welcome = json.loads(ws.receive_text())
        assert welcome["boot"] == rn.BOOT and len(rn.BOOT) == 16   # a new id each time the app starts
        assert client.post("/api/auth/logout", headers={"x-ocm-csrf": "1"}).status_code == 200
        assert json.loads(ws.receive_text()) == {"t": "reset_modes"}
