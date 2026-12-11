"""Agents chat: runners on this computer (WSL, Linux or Windows) connect here over a WebSocket and run OpenCode for the
dashboard. The connection goes from the runner to this server, never the other way, so nothing new listens.

A runner only answers a closed list of operations and only inside the folders allowed in the dashboard. The browser
reaches them through /api/agents (cookie session), locally or through Remote when the person allowed it.
Everything runs on the event loop: no locks are needed."""
import asyncio
import inspect
import json
import re
import ntpath
import posixpath
import secrets
import time
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from app.models import AppSetting
from app.services.office_hub import Subscriber, sse

KEY = "agents"
PROTOCOL = 1
# One id per start of the app: runners put the chat modes back to Ask when it changes.
BOOT = secrets.token_hex(8)
OPS = ("projects", "sessions", "messages", "create", "rename", "remove", "mode", "prompt", "abort", "agents", "models", "permissions", "reply", "reload", "commands", "command", "shell", "compact", "undo", "file")
REPLIES = ("once", "always", "reject")
MAX_DIRS = 20
MAX_DIR_LEN = 400
MAX_FRAME = 4 * 1024 * 1024
REQUEST_TIMEOUT_S = 30.0
MAX_RUNNERS = 8
RETRY_MS = 3000                  # a browser that lost the stream comes back after this
MODEL_STATES = ("reloading", "ready")
CLIENTS = ("opencode", "claude")
# Only what the chat draws. Anything else from OpenCode stays on the runner.
EVENT_TYPES = ("message.updated", "message.removed", "message.part.updated", "message.part.removed", "message.part.delta",
               "session.created", "session.updated", "session.deleted", "session.status", "session.idle", "session.error",
               "permission.asked", "permission.replied", "todo.updated")


# ------------------------------------------------------------------ settings
def load(db: Session, default_dirs: list[str] | None = None) -> dict:
    row = db.get(AppSetting, KEY)
    value = row.value if row is not None and isinstance(row.value, dict) else {}
    dirs = value.get("allowed_dirs")
    hidden = value.get("hidden_providers")
    return {"remote": bool(value.get("remote", False)), "remote_bypass": bool(value.get("remote_bypass", False)),
            "allowed_dirs": list(dirs) if isinstance(dirs, list) else list(default_dirs or []),
            "hidden_providers": [str(h) for h in hidden] if isinstance(hidden, list) else []}


def save(db: Session, cfg: dict) -> None:
    row = db.get(AppSetting, KEY)
    if row is None:
        row = AppSetting(key=KEY, value={})
        db.add(row)
    row.value = {"remote": bool(cfg["remote"]), "remote_bypass": bool(cfg.get("remote_bypass")), "allowed_dirs": list(cfg["allowed_dirs"]),
                 "hidden_providers": list(cfg.get("hidden_providers") or [])}
    db.flush()


def _flavour(path: str):
    return ntpath if (len(path) > 2 and path[1] == ":") or path.startswith("\\\\") else posixpath


def clean_dir(text: str) -> str | None:
    """An absolute folder written the way its own computer writes it (/home/me/code or C:\\code), without '..'."""
    text = (text or "").strip()
    if not text or len(text) > MAX_DIR_LEN or "\x00" in text:
        return None
    mod = _flavour(text)
    if not mod.isabs(text) or ".." in text.replace("\\", "/").split("/"):
        return None
    norm = mod.normpath(text).rstrip("\\/")
    # A whole disk is never allowed: "/" or "C:\".
    return None if not norm or (mod is ntpath and len(norm) <= 2) else norm


def inside(path: str | None, allowed: list[str]) -> bool:
    """Whether a folder is one of the allowed ones or inside one. Windows paths compare without case."""
    if not path:
        return False
    mod = _flavour(path)
    norm = mod.normpath(path)
    for root in allowed:
        if _flavour(root) is not mod:
            continue
        a, b = (norm.lower(), mod.normpath(root).lower()) if mod is ntpath else (norm, mod.normpath(root))
        if a == b or a.startswith(b.rstrip(mod.sep) + mod.sep):
            return True
    return False


# ------------------------------------------------------------------ runners
class RunnerError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass
class Runner:
    id: str
    machine: str
    client: str
    versions: dict
    send: object                     # async callable(str)
    since: float = field(default_factory=time.time)
    pending: dict[int, asyncio.Future] = field(default_factory=dict)
    counter: int = 0
    server: bool = False             # its OpenCode server is up
    chats: str | None = None         # its folder for general conversations (not about a project), always allowed
    # The person's own OpenCode providers, for the chat's Claude Code: address, models and key. In memory only: never
    # stored, logged or listed (public() leaves it out).
    own: list = field(default_factory=list, repr=False)

    def public(self) -> dict:
        return {"id": self.id, "machine": self.machine, "client": self.client, "versions": self.versions,
                "since": self.since, "server": self.server, "chats": self.chats}


_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}$")
_URL = re.compile(r"^https?://[^\s/?#]+(/[^\s?#]*)?$")


def own_providers(raw: list) -> list[dict]:
    """The runner's list of the person's own OpenCode providers, checked and trimmed (20 providers, 200 models)."""
    out = []
    for p in raw[:20]:
        if not isinstance(p, dict) or not _SLUG.match(str(p.get("slug", ""))) or not _URL.match(str(p.get("baseURL", ""))):
            continue
        models = [{"id": str(m["id"])[:160], "name": str(m.get("name") or m["id"])[:120]} for m in (p.get("models") or [])[:200]
                  if isinstance(m, dict) and isinstance(m.get("id"), str) and m["id"] and not any(c.isspace() for c in m["id"])]
        if models:
            out.append({"id": str(p.get("id") or p["slug"])[:120], "slug": p["slug"], "name": str(p.get("name") or p["slug"])[:120],
                        "baseURL": str(p["baseURL"]).rstrip("/"), "key": str(p.get("key") or "")[:4096], "models": models})
    return out


def hello_info(frame: dict) -> dict | None:
    """The fields of a runner's hello, or None when it is not one."""
    if not isinstance(frame, dict) or frame.get("t") != "hello" or frame.get("v") != PROTOCOL:
        return None
    machine = str(frame.get("machine", ""))[:20]
    client = str(frame.get("client", ""))[:20]
    if machine not in ("wsl", "linux", "windows", "mac") or client not in ("opencode",):
        return None
    versions = frame.get("versions") if isinstance(frame.get("versions"), dict) else {}
    chats = clean_dir(frame.get("chats")) if isinstance(frame.get("chats"), str) else None
    return {"machine": machine, "client": client, "chats": chats,
            "versions": {k: str(v)[:40] for k, v in list(versions.items())[:4] if isinstance(k, str)}}


class RunnerHub:
    def __init__(self, timeout_s: float = REQUEST_TIMEOUT_S):
        self.runners: dict[str, Runner] = {}
        self.subscribers: set[Subscriber] = set()
        self.timeout_s = timeout_s

    # -- runners
    def add(self, info: dict, send) -> Runner:
        if len(self.runners) >= MAX_RUNNERS:
            raise RunnerError(503, "Too many runners connected.")
        runner = Runner(id=secrets.token_hex(4), send=send, **info)
        self.runners[runner.id] = runner
        self._publish("runners", {"runners": self.listing()})
        return runner

    def remove(self, runner: Runner) -> None:
        if self.runners.get(runner.id) is runner:
            del self.runners[runner.id]
        for fut in runner.pending.values():
            if not fut.done():
                fut.set_exception(RunnerError(503, "The runner disconnected."))
        runner.pending.clear()
        self._publish("runners", {"runners": self.listing()})

    def listing(self) -> list[dict]:
        return [r.public() for r in self.runners.values()]

    def get(self, runner_id: str) -> Runner:
        runner = self.runners.get(runner_id)
        if runner is None:
            raise RunnerError(404, "That runner is not connected. Run och start on that computer.")
        return runner

    async def reset_modes(self) -> None:
        """Logged out: every chat session goes back to Ask."""
        for runner in list(self.runners.values()):
            try:
                await runner.send(json.dumps({"t": "reset_modes"}))
            except Exception:   # noqa: BLE001 - a dead socket is removed by its own loop
                pass

    async def push_config(self, allowed_dirs: list[str]) -> None:
        for runner in list(self.runners.values()):
            try:
                await runner.send(json.dumps({"t": "config", "allowed_dirs": allowed_dirs}))
            except Exception:   # noqa: BLE001 - a dead socket is removed by its own loop
                pass

    async def request(self, runner_id: str, op: str, args: dict) -> object:
        if op not in OPS:
            raise RunnerError(400, "Unknown operation.")
        runner = self.get(runner_id)
        runner.counter += 1
        rid = runner.counter
        fut = asyncio.get_running_loop().create_future()
        runner.pending[rid] = fut
        try:
            await runner.send(json.dumps({"t": "req", "id": rid, "op": op, "args": args}))
            return await asyncio.wait_for(fut, self.timeout_s)
        except asyncio.TimeoutError as exc:
            raise RunnerError(504, "The runner did not answer in time.") from exc
        finally:
            runner.pending.pop(rid, None)

    def receive(self, runner: Runner, raw: str) -> None:
        """A frame from a runner: an answer, an OpenCode event or its server state. Malformed frames are ignored."""
        if len(raw) > MAX_FRAME:
            return
        try:
            frame = json.loads(raw)
        except ValueError:
            return
        if not isinstance(frame, dict):
            return
        kind = frame.get("t")
        if kind == "res" and isinstance(frame.get("id"), int):
            fut = runner.pending.get(frame["id"])
            if fut is None or fut.done():
                return
            if frame.get("ok"):
                fut.set_result(frame.get("data"))
            else:
                status = frame.get("status") if isinstance(frame.get("status"), int) and 400 <= frame["status"] < 600 else 502
                fut.set_exception(RunnerError(status, str(frame.get("error") or "The runner failed.")[:300]))
        elif kind == "ev" and isinstance(frame.get("event"), dict):
            event = frame["event"]
            if event.get("type") in EVENT_TYPES:
                self._publish("event", {"runner": runner.id, "directory": str(frame.get("directory") or "")[:MAX_DIR_LEN],
                                        "event": event})
        elif kind == "models" and frame.get("client") in CLIENTS and frame.get("state") in MODEL_STATES:
            # The runner's model list is being read again (its config changed): the chat waits for it.
            self._publish("models", {"runner": runner.id, "client": frame["client"], "state": frame["state"]})
        elif kind == "own" and isinstance(frame.get("providers"), list):
            runner.own = own_providers(frame["providers"])
        elif kind == "server":
            runner.server = bool(frame.get("up"))
            if isinstance(frame.get("versions"), dict):
                runner.versions.update({k: str(v)[:40] for k, v in list(frame["versions"].items())[:4] if isinstance(k, str)})
            self._publish("runners", {"runners": self.listing()})

    def own_model(self, model: str) -> tuple[dict, str] | None:
        """(provider, model id) for "oc:<provider slug>/<model id>", from any connected runner."""
        if not model.startswith("oc:") or "/" not in model:
            return None
        slug_, _, mid = model[3:].partition("/")
        for runner in self.runners.values():
            for p in runner.own:
                if p["slug"] == slug_ and any(m["id"] == mid for m in p["models"]):
                    return p, mid
        return None

    # -- browsers
    def _publish(self, event: str, data: dict) -> None:
        text = sse(event, data)
        for sub in self.subscribers:
            if sub.overflowed:
                continue
            try:
                sub.queue.put_nowait(text)
            except asyncio.QueueFull:
                sub.overflowed = True    # a slow reader reloads instead of getting a backlog

    async def stream(self, heartbeat_s: float = 15.0, still_allowed=lambda: True):
        """Server-sent events for one page. `still_allowed` may be async (a check that reads the database)."""
        sub = Subscriber()
        self.subscribers.add(sub)

        async def allowed() -> bool:
            ok = still_allowed()
            return bool(await ok) if inspect.isawaitable(ok) else bool(ok)
        try:
            yield f"retry: {RETRY_MS}\n\n"
            yield sse("runners", {"runners": self.listing()})
            while await allowed():
                if sub.overflowed:
                    sub.overflowed = False
                    while not sub.queue.empty():
                        sub.queue.get_nowait()
                    yield sse("reload", {})
                    continue
                try:
                    yield await asyncio.wait_for(sub.queue.get(), heartbeat_s)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            self.subscribers.discard(sub)
