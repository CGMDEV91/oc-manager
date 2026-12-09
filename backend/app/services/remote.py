"""Remote access: an outgoing WebSocket from here to the relay of the OpenCode Harbor website. The relay passes the
requests of a browser that holds the token; they are answered by the dashboard on this computer (nginx, which also
serves /api). Nothing listens for incoming connections, and only the dashboard is reachable, never the model proxy.

Off until the user turns it on in the Remote page. The token and the relay's access key are stored encrypted."""
import asyncio
import json
import logging
import random
import time
from datetime import datetime, timezone
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx
from sqlalchemy.orm import Session
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from app.logging_setup import log
from app.models.settings import AppSetting
from app.security.crypto import CredentialCipher, CryptoError
from app.services import remote_protocol as p

logger = logging.getLogger("och.remote")
KEY = "remote"
HEARTBEAT_S = 25
SILENCE_S = 60
MAX_BACKOFF_S = 60
LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]", "host.docker.internal"}


def relay_origin(text: str) -> str | None:
    """The origin of a relay address: https, or http only on this computer (trying a local relay)."""
    try:
        url = urlsplit((text or "").strip())
    except ValueError:
        return None
    host = (url.hostname or "").lower()
    if url.username or url.password or not host or (url.path not in ("", "/")) or url.query:
        return None
    if url.scheme == "https" or (url.scheme == "http" and host in LOCAL_HOSTS):
        return f"{url.scheme}://{url.netloc.lower()}"
    return None


OLD_SITES = ("opencodemanager.dev",)   # the website before the rename to OpenCode Harbor


def effective_relay(stored: str | None, default: str) -> str:
    """The website to connect to: the default unless the person saved another address. An address saved for the old
    website is replaced, on the Remote page and also when the server starts."""
    stored = stored or ""
    return default if not stored or any(site in stored for site in OLD_SITES) else stored


def agent_url(relay: str) -> str:
    return ("wss" if relay.startswith("https:") else "ws") + relay[relay.index(":"):] + "/__ocm/agent"


def local_headers(pairs, host: str) -> dict[str, str]:
    """What the dashboard receives: it only answers to its own name, so Host and Origin are its own."""
    out: dict[str, str] = {}
    for name, value in p.forwardable(pairs):
        if name in ("referer", "accept-encoding", "x-och-remote"):
            continue
        v = f"http://{host}" if name == "origin" else value
        out[name] = f"{out[name]}{'; ' if name == 'cookie' else ', '}{v}" if name in out else v
    out["host"] = host
    out["accept-encoding"] = "identity"   # bytes pass through as they are
    out["x-och-remote"] = "1"             # the dashboard treats it as remote: no Remote page, sessions of their own
    return out


def backoff(attempt: int, rnd: float | None = None) -> float:
    rnd = random.random() if rnd is None else rnd
    return min(MAX_BACKOFF_S, 2 ** attempt) * (0.5 + rnd / 2)


# --------------------------------------------------------------------------- stored settings
def load(db: Session, cipher: CredentialCipher) -> dict:
    row = db.get(AppSetting, KEY)
    v = row.value if row is not None and isinstance(row.value, dict) else {}

    def secret(name):
        try:
            return cipher.decrypt(v[name]) if v.get(name) else None
        except CryptoError:
            return None
    return {"enabled": bool(v.get("enabled")), "relay_url": v.get("relay_url") or "", "token": secret("token"),
            "access_key": secret("access_key")}


def save(db: Session, cipher: CredentialCipher, cfg: dict) -> None:
    value = {"enabled": cfg["enabled"], "relay_url": cfg["relay_url"],
             "token": cipher.encrypt(cfg["token"]) if cfg.get("token") else None,
             "access_key": cipher.encrypt(cfg["access_key"]) if cfg.get("access_key") else None}
    row = db.get(AppSetting, KEY)
    if row is None:
        db.add(AppSetting(key=KEY, value=value))
    else:
        row.value = value
    db.commit()


# --------------------------------------------------------------------------- the agent
@dataclass
class _Request:
    head: dict
    body: bytearray = field(default_factory=bytearray)
    task: asyncio.Task | None = None


class RemoteAgent:
    """Keeps one connection to the relay while turned on, reconnecting with backoff."""

    def __init__(self, target: str, host: str, transport: httpx.AsyncBaseTransport | None = None):
        self.target = target.rstrip("/")
        self.host = host
        self._transport = transport
        self._task: asyncio.Task | None = None
        self._ws = None   # the open connection to the website
        self._cfg: tuple[str, str, str | None] | None = None
        self.state, self.error, self.since = "off", None, None

    async def revoke(self) -> None:
        """Tells the website to forget the browsers connected with the current token. Call before changing it."""
        ws = self._ws
        if ws is not None:
            try:
                await ws.send(json.dumps({"t": "revoke", "id": 0}))
            except Exception:
                pass   # not connected: their dashboard sessions are signed out anyway

    def status(self) -> dict:
        return {"state": self.state, "error": self.error, "since": self.since}

    async def apply(self, enabled: bool, relay: str, token: str | None, key: str | None) -> None:
        """Connects, reconnects with new settings, or disconnects."""
        cfg = (relay, token, key) if enabled and relay and p.is_token(token) else None
        if cfg == self._cfg and (cfg is None or (self._task and not self._task.done())):
            return
        await self.stop()
        self._cfg = cfg
        if cfg:
            self.state, self.error, self.since = "connecting", None, None
            self._task = asyncio.create_task(self._run(*cfg))
        elif enabled:
            self.state, self.error = "error", "Add the website address first."

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        self._cfg = None
        self.state, self.error, self.since = "off", None, None

    async def _run(self, relay: str, token: str, key: str | None) -> None:
        attempt = 0
        headers = {"authorization": f"Bearer {token}", **({"x-och-key": key} if key else {})}
        while True:
            wait = backoff(attempt)
            try:
                async with connect(agent_url(relay), additional_headers=headers, open_timeout=15, ping_interval=None,
                                   max_size=2 * 1024 * 1024, close_timeout=2) as ws:
                    attempt = 0
                    self._ws = ws
                    self.state, self.error, self.since = "online", None, datetime.now(timezone.utc).isoformat()
                    log(logger, logging.INFO, "remote_connected", relay=relay)
                    await self._session(ws)
                self.error = "The website closed the connection."
            except asyncio.CancelledError:
                raise
            except InvalidStatus as e:
                code = e.response.status_code
                self.error = {401: "The website refused this token.",
                              403: "The website needs its access key (or the key is wrong)."}.get(code, f"The website answered {code}.")
                if code in (401, 403):
                    wait = MAX_BACKOFF_S   # retrying will not help soon: say so and wait
            except ConnectionClosed as e:
                self.error = ("Another computer is using this token." if e.rcvd and e.rcvd.code == 4000
                              else "The connection to the website was lost.")
                if e.rcvd and e.rcvd.code == 4000:
                    wait = MAX_BACKOFF_S
            except (OSError, asyncio.TimeoutError) as e:
                self.error = f"Cannot reach the website ({type(e).__name__})."
            except Exception as e:  # never let the loop die
                self.error = f"Unexpected error ({type(e).__name__})."
            finally:
                self._ws = None
            self.state, self.since = "connecting", None
            log(logger, logging.WARNING, "remote_disconnected", reason=self.error, retry_s=round(wait))
            attempt += 1
            await asyncio.sleep(wait)

    async def _session(self, ws) -> None:
        requests: dict[int, _Request] = {}
        heard = time.monotonic()
        send_lock = asyncio.Lock()

        async def send(data) -> None:
            async with send_lock:
                await ws.send(data)

        async def heartbeat():
            while True:
                await asyncio.sleep(HEARTBEAT_S)
                if time.monotonic() - heard > SILENCE_S:
                    await ws.close(1001)
                    return
                await send(p.PING)

        timeout = httpx.Timeout(30.0, read=None)   # the Office stream stays open
        async with httpx.AsyncClient(transport=self._transport, timeout=timeout, follow_redirects=False) as http:
            beat = asyncio.create_task(heartbeat())
            try:
                async for message in ws:
                    heard = time.monotonic()
                    if isinstance(message, str):
                        if message == p.PONG:
                            continue
                        m = p.parse(message)
                        if not m:
                            continue
                        if m["t"] == "abort":
                            r = requests.pop(m["id"], None)
                            if r and r.task:
                                r.task.cancel()
                            continue
                        if len(requests) >= p.MAX_IN_FLIGHT:
                            await send(json.dumps({"t": "err", "id": m["id"], "status": 429}))
                            continue
                        requests[m["id"]] = r = _Request(m)
                        if not m.get("body"):
                            r.task = asyncio.create_task(self._serve(http, send, requests, m["id"]))
                        continue
                    part = p.unframe(message)
                    r = requests.get(part[0]) if part else None
                    if not r or r.task:
                        continue
                    r.body += part[2]
                    if len(r.body) > p.MAX_REQUEST_BODY:
                        requests.pop(part[0], None)
                        await send(json.dumps({"t": "err", "id": part[0], "status": 413}))
                    elif part[1]:
                        r.task = asyncio.create_task(self._serve(http, send, requests, part[0]))
            finally:
                beat.cancel()
                for r in list(requests.values()):
                    if r.task:
                        r.task.cancel()

    async def _serve(self, http: httpx.AsyncClient, send, requests: dict[int, _Request], rid: int) -> None:
        r = requests[rid]
        head = r.head
        started = False
        try:
            req = http.build_request(head["method"], self.target + head["url"], headers=local_headers(head["headers"], self.host),
                                     content=bytes(r.body) if r.body or head["method"] not in ("GET", "HEAD") else None)
            res = await http.send(req, stream=True)
            try:
                raw = [(k.decode("latin-1"), v.decode("latin-1")) for k, v in res.headers.raw]
                await send(json.dumps({"t": "res", "id": rid, "enc": "none", "status": res.status_code, "headers": p.forwardable(raw)}))
                started = True
                async for chunk in res.aiter_raw():
                    for piece in p.frames(rid, chunk, last=False):
                        await send(piece)
                await send(p.frame(rid, b"", True))
            finally:
                await res.aclose()
        except asyncio.CancelledError:
            raise
        except Exception:
            try:
                await send(json.dumps({"t": "err", "id": rid, "status": 502}))
            except Exception:
                pass
            if not started:
                log(logger, logging.WARNING, "remote_request_failed", method=head["method"])
        finally:
            requests.pop(rid, None)
