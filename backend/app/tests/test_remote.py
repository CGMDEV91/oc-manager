"""Remote access: the protocol, the agent against a stand-in relay, and the Remote page's API."""
import asyncio
import json
from datetime import datetime

import httpx
import pytest
from websockets.asyncio.server import serve

from app.services import remote
from app.services import remote_protocol as p
from app.tests.conftest import ADMIN

TOKEN = p.new_token()


# --------------------------------------------------------------------------- protocol
def test_frames_keep_id_flag_and_bytes():
    assert p.unframe(p.frame(4_000_000_000, b"abc", True)) == (4_000_000_000, True, b"abc")
    assert p.unframe(b"1234") is None
    body = bytes(range(256)) * 1100
    parts = [p.unframe(f) for f in p.frames(7, body)]
    assert [len(x[2]) for x in parts] == [p.CHUNK, len(body) - p.CHUNK] and [x[1] for x in parts] == [False, True]
    assert b"".join(x[2] for x in parts) == body
    assert list(p.frames(1, b"", last=False)) == [] and p.unframe(next(p.frames(1, b"")))[1] is True


def test_same_frames_as_the_relay():
    # worker/protocol.mjs: [uint32 big endian id][uint8 flags][bytes]
    assert p.frame(258, b"x", True) == b"\x00\x00\x01\x02\x01x"


def test_only_well_formed_requests_are_accepted():
    req = {"t": "req", "id": 1, "enc": "none", "method": "GET", "url": "/api/x?y=1", "headers": [["a", "b"]], "body": False}
    assert p.parse(json.dumps(req)) == req
    for bad in ({**req, "url": "http://evil.test/"}, {**req, "url": "//evil.test/"}, {**req, "url": "/a b"}, {**req, "url": "/\\evil"},
                {**req, "method": "get"}, {**req, "enc": "e2e"}, {**req, "headers": [["a"]]}, {**req, "id": -1}, {**req, "id": True},
                {"t": "res", "id": 1}, "x"):
        assert p.parse(json.dumps(bad)) is None, bad
    assert p.parse("not json") is None
    assert p.parse('{"t":"abort","id":3}') == {"t": "abort", "id": 3}


def test_headers_for_the_dashboard():
    assert p.forwardable([("Connection", "keep-alive, X-Secret"), ("X-Secret", "1"), ("Host", "a"), ("Set-Cookie", "a=1")]) == [("set-cookie", "a=1")]
    out = remote.local_headers([["origin", "https://site.workers.dev"], ["referer", "https://x/"], ["cookie", "a=1"], ["cookie", "b=2"],
                                ["accept-encoding", "br"], ["x-och-csrf", "1"], ["x-och-remote", "0"]], "och.localhost")
    assert out == {"origin": "http://och.localhost", "cookie": "a=1; b=2", "x-och-csrf": "1", "host": "och.localhost",
                   "accept-encoding": "identity", "x-och-remote": "1"}


def test_tokens_and_addresses():
    a, b = p.new_token(), p.new_token()
    assert a != b and p.is_token(a) and len(a) == 43 and not p.is_token(a + "x") and not p.is_token(None)
    assert p.tunnel_id("abc") == "ba7816bf8f01"
    assert remote.relay_origin(" https://och.me.workers.dev/ ") == "https://och.me.workers.dev"
    assert remote.relay_origin("http://host.docker.internal:8798") == "http://host.docker.internal:8798"
    for bad in ("http://example.com", "https://u:p@x.dev", "https://x.dev/path", "ftp://x.dev", "", "javascript:alert(1)"):
        assert remote.relay_origin(bad) is None, bad
    assert remote.agent_url("https://a.dev") == "wss://a.dev/__ocm/agent"
    assert [round(remote.backoff(n, 1)) for n in (0, 3, 10)] == [1, 8, 60]


# --------------------------------------------------------------------------- the agent
async def streamed(data: bytes):
    for at in range(0, len(data), 1000):
        yield data[at:at + 1000]


def dashboard(request: httpx.Request) -> httpx.Response:
    if request.url.path == "/big":
        return httpx.Response(200, content=streamed(b"z" * (p.CHUNK + 10)))
    if request.url.path == "/down":
        raise httpx.ConnectError("refused")
    seen = {"url": str(request.url), "host": request.headers["host"], "origin": request.headers.get("origin"), "body": request.content.decode()}
    return httpx.Response(201, headers={"content-type": "application/json", "set-cookie": "s=1", "connection": "close"},
                          content=streamed(json.dumps(seen).encode()))


class Relay:
    """Stands in for the Worker: accepts the agent and sends it requests."""

    def __init__(self, key=None, close_code=None):
        self.key, self.close_code = key, close_code
        self.headers = None
        self.socket = asyncio.get_running_loop().create_future()

    async def handler(self, ws):
        self.headers = dict(ws.request.headers)
        if self.close_code:
            await ws.close(self.close_code)
            return
        self.socket.set_result(ws)
        await ws.wait_closed()

    async def process_request(self, connection, request):
        if self.key and request.headers.get("x-och-key") != self.key:
            return connection.respond(403, "Needs the access key\n")
        return None


async def answer(ws, rid):
    """The response of one request, assembled from its control message and body pieces."""
    head, body = None, b""
    while True:
        msg = await asyncio.wait_for(ws.recv(), 5)
        if isinstance(msg, str):
            m = json.loads(msg)
            if m["id"] == rid and m["t"] == "err":
                return m, b""
            if m["id"] == rid:
                head = m
            continue
        got = p.unframe(msg)
        if got[0] == rid:
            body += got[2]
            if got[1]:
                return head, body


async def until(check, seconds=5):
    for _ in range(int(seconds * 20)):
        if check():
            return
        await asyncio.sleep(0.05)
    raise AssertionError("timed out")


async def test_agent_answers_requests_through_the_relay():
    relay = Relay(key="the-key")
    agent = remote.RemoteAgent("http://och-frontend:80", "och.localhost", transport=httpx.MockTransport(dashboard))
    async with serve(relay.handler, "127.0.0.1", 0, process_request=relay.process_request) as server:
        port = server.sockets[0].getsockname()[1]
        await agent.apply(True, f"http://127.0.0.1:{port}", TOKEN, "the-key")
        ws = await asyncio.wait_for(relay.socket, 5)
        await until(lambda: agent.status()["state"] == "online")
        assert datetime.fromisoformat(agent.status()["since"]).tzinfo is not None   # the page shows "connected 5m ago"
        assert relay.headers["authorization"] == f"Bearer {TOKEN}" and relay.headers["x-och-key"] == "the-key"

        await ws.send(json.dumps({"t": "req", "id": 1, "enc": "none", "method": "POST", "url": "/api/echo?q=1",
                                  "headers": [["origin", "https://site.workers.dev"], ["content-type", "text/plain"]], "body": True}))
        for f in p.frames(1, b"hello"):
            await ws.send(f)
        head, body = await answer(ws, 1)
        assert head["status"] == 201 and ["set-cookie", "s=1"] in head["headers"]
        assert not any(k == "connection" for k, _ in head["headers"])
        seen = json.loads(body)
        assert seen == {"url": "http://och-frontend/api/echo?q=1", "host": "och.localhost", "origin": "http://och.localhost", "body": "hello"}

        await ws.send(json.dumps({"t": "req", "id": 2, "enc": "none", "method": "GET", "url": "/big", "headers": [], "body": False}))
        assert len((await answer(ws, 2))[1]) == p.CHUNK + 10

        await ws.send(json.dumps({"t": "req", "id": 3, "enc": "none", "method": "GET", "url": "/down", "headers": [], "body": False}))
        assert (await answer(ws, 3))[0] == {"t": "err", "id": 3, "status": 502}

        await ws.send(json.dumps({"t": "req", "id": 4, "enc": "none", "method": "GET", "url": "http://evil.test/", "headers": [], "body": False}))
        await ws.send(json.dumps({"t": "req", "id": 5, "enc": "none", "method": "GET", "url": "/ok", "headers": [], "body": False}))
        assert (await answer(ws, 5))[0]["status"] == 201   # the bad one was ignored, the next one answered

        await agent.revoke()
        assert json.loads(await asyncio.wait_for(ws.recv(), 5)) == {"t": "revoke", "id": 0}
        await agent.apply(False, "", None, None)
        assert agent.status() == {"state": "off", "error": None, "since": None}


async def test_agent_says_why_the_relay_refused_it():
    relay = Relay(key="the-key")
    agent = remote.RemoteAgent("http://x", "h", transport=httpx.MockTransport(dashboard))
    async with serve(relay.handler, "127.0.0.1", 0, process_request=relay.process_request) as server:
        await agent.apply(True, f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}", TOKEN, "wrong")
        await until(lambda: agent.status()["error"] is not None)
        assert agent.status()["state"] == "connecting" and "access key" in agent.status()["error"]
        await agent.stop()


async def test_agent_reports_an_unreachable_relay_and_never_crashes():
    agent = remote.RemoteAgent("http://x", "h")
    await agent.apply(True, "http://127.0.0.1:9", TOKEN, None)
    await until(lambda: agent.status()["error"] is not None)
    assert agent.status()["error"].startswith("Cannot reach the website")
    await agent.apply(True, "", TOKEN, None)
    assert agent.status()["error"] == "Add the website address first."
    await agent.stop()


# --------------------------------------------------------------------------- the Remote page
@pytest.fixture
def offline(settings):
    settings.remote_relay_url = "http://127.0.0.1:9"   # nothing listens: the agent keeps trying quietly
    return settings


def test_remote_is_off_until_turned_on(client, offline):
    r = client.get("/api/remote", headers=ADMIN).json()
    assert r["enabled"] is False and r["state"] == "off" and r["has_token"] is False and r["relay_url"] == "http://127.0.0.1:9"
    assert client.get("/api/remote/token", headers=ADMIN).status_code == 404
    assert client.get("/api/remote").status_code == 401


def test_turning_on_makes_a_token_and_a_new_one_replaces_it(client, offline):
    r = client.put("/api/remote", json={"enabled": True}, headers=ADMIN).json()
    assert r["enabled"] is True and r["has_token"] is True and r["state"] == "connecting"
    token = client.get("/api/remote/token", headers=ADMIN).json()["token"]
    assert p.is_token(token) and r["tunnel"] == p.tunnel_id(token)
    assert token not in json.dumps(r)                      # only shown when asked for
    again = client.put("/api/remote", json={"enabled": False}, headers=ADMIN).json()
    assert again["state"] == "off"
    assert client.put("/api/remote", json={"enabled": True}, headers=ADMIN).status_code == 200
    assert client.get("/api/remote/token", headers=ADMIN).json()["token"] == token   # kept while not renewed
    new = client.post("/api/remote/token", headers=ADMIN).json()
    assert p.is_token(new["token"]) and new["token"] != token and new["tunnel"] == p.tunnel_id(new["token"])
    client.put("/api/remote", json={"enabled": False}, headers=ADMIN)


def test_address_and_access_key(client, settings):
    assert client.put("/api/remote", json={"relay_url": "http://evil.example"}, headers=ADMIN).status_code == 422
    r = client.put("/api/remote", json={"relay_url": "https://och.me.workers.dev/", "access_key": "k1"}, headers=ADMIN).json()
    assert r["relay_url"] == "https://och.me.workers.dev" and r["has_access_key"] is True and r["enabled"] is False
    assert "k1" not in json.dumps(r)
    assert client.put("/api/remote", json={"access_key": ""}, headers=ADMIN).json()["has_access_key"] is False


def test_secrets_are_stored_encrypted(client, offline):
    from app.database import session_scope
    from app.models.settings import AppSetting
    client.put("/api/remote", json={"enabled": True, "access_key": "a-relay-key"}, headers=ADMIN)
    token = client.get("/api/remote/token", headers=ADMIN).json()["token"]
    with session_scope() as s:
        stored = json.dumps(s.get(AppSetting, "remote").value)
    assert token not in stored and "a-relay-key" not in stored
    client.put("/api/remote", json={"enabled": False}, headers=ADMIN)


# --------------------------------------------------------------------------- browsers connected from outside
FROM_OUTSIDE = {"x-och-remote": "1", "x-och-csrf": "1"}


def sign_in(client, headers):
    r = client.post("/api/auth/login", json={"username": "admin", "password": "a long test password"}, headers=headers)
    assert r.status_code == 200
    return r.headers["set-cookie"].split("och_session=")[1].split(";")[0]


def test_remote_sessions_are_apart_and_cannot_manage_remote(client, offline):
    from app.security import sessions
    sessions.set_password("admin", "a long test password")
    outside = {**FROM_OUTSIDE, "cookie": f"och_session={sign_in(client, FROM_OUTSIDE)}"}
    local = {"x-och-csrf": "1", "cookie": f"och_session={sign_in(client, {'x-och-csrf': '1'})}"}
    client.cookies.clear()
    assert client.get("/api/auth/me", headers=outside).json() == {"username": "admin", "remote": True}
    assert client.get("/api/auth/me", headers=local).json() == {"username": "admin", "remote": False}
    assert client.get("/api/auth/me", headers={"x-och-remote": "1"}).json()["detail"]["remote"] is True
    # A session works only the way it was opened.
    assert client.get("/api/auth/me", headers={"cookie": outside["cookie"]}).status_code == 401
    assert client.get("/api/auth/me", headers={**FROM_OUTSIDE, "cookie": local["cookie"]}).status_code == 401
    for method, path in (("GET", "/api/remote"), ("PUT", "/api/remote"), ("GET", "/api/remote/token"), ("POST", "/api/remote/token")):
        assert client.request(method, path, headers=outside, json={} if method == "PUT" else None).status_code == 403, path
    assert client.get("/api/remote", headers={**ADMIN, "x-och-remote": "1"}).status_code == 403
    assert client.get("/api/remote", headers=local).status_code == 200


@pytest.mark.parametrize("change", ["new token", "turn off", "another website"])
def test_changing_remote_access_signs_out_the_browsers_outside(client, offline, change):
    from app.security import sessions
    sessions.set_password("admin", "a long test password")
    client.put("/api/remote", json={"enabled": True}, headers=ADMIN)
    outside = {**FROM_OUTSIDE, "cookie": f"och_session={sign_in(client, FROM_OUTSIDE)}"}
    local = {"cookie": f"och_session={sign_in(client, {'x-och-csrf': '1'})}"}
    client.cookies.clear()
    if change == "new token":
        client.post("/api/remote/token", headers=ADMIN)
    else:
        body = {"enabled": False} if change == "turn off" else {"relay_url": "https://other.workers.dev"}
        assert client.put("/api/remote", json=body, headers=ADMIN).status_code == 200
    assert client.get("/api/auth/me", headers=outside).status_code == 401
    assert client.get("/api/auth/me", headers=local).status_code == 200
    client.put("/api/remote", json={"enabled": False}, headers=ADMIN)


def test_the_website_is_opencodeharbor_dev_and_an_address_saved_for_the_old_site_is_replaced(client, settings):
    from app.api.remote import _relay
    from app.config import Settings
    assert Settings.model_fields["remote_relay_url"].default == "https://opencodeharbor.dev"
    settings.remote_relay_url = "https://opencodeharbor.dev"
    assert _relay({"relay_url": ""}, settings) == "https://opencodeharbor.dev"
    assert _relay({"relay_url": "https://opencodemanager.dev"}, settings) == "https://opencodeharbor.dev"
    assert _relay({"relay_url": "http://localhost:8798"}, settings) == "http://localhost:8798"   # a local test website


def test_an_address_saved_for_the_old_website_is_replaced_also_at_startup():
    from app.services.remote import effective_relay
    new = "https://opencodeharbor.dev"
    assert effective_relay("https://www.opencodemanager.dev", new) == new
    assert effective_relay("", new) == new and effective_relay(None, new) == new
    assert effective_relay("https://my-test.example.com", new) == "https://my-test.example.com"
