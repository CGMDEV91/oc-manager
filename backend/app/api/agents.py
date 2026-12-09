"""Agents page: chat with OpenCode on this computer, also through Remote when the person allows it.

The runner connects to /runner/ws with the local proxy token. That path is not under /api, so nginx (and with it the
Remote website) never reaches it. Browsers use /api/agents with their dashboard session."""
import asyncio
import hmac
import json
import logging
import time

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi import Path as PathParam
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db, session_scope
from app.logging_setup import log
from app.security import sessions
from app.security.auth import REMOTE_HEADER, is_remote, require_admin, require_local, session_token
from app.services import runners as rn

logger = logging.getLogger("och.agents")
HELLO_TIMEOUT_S = 5.0
RECHECK_S = 5.0
SESSION_ID = r"^ses_[A-Za-z0-9]{1,64}$"
PERMISSION_ID = r"^per_[A-Za-z0-9]{1,64}$"
RUNNER_ID = r"^[0-9a-f]{8}$"
NAME = r"^[^\x00-\x1f]{1,120}$"

ws_router = APIRouter(tags=["agents"])
router = APIRouter(prefix="/api/agents", tags=["agents"], dependencies=[Depends(require_admin)])


def _defaults(settings: Settings) -> list[str]:
    folder = rn.clean_dir(settings.projects_host_dir) if settings.projects_host_dir else None
    return [folder] if folder else []


def _config(db: Session, settings: Settings) -> dict:
    return rn.load(db, _defaults(settings))


def hub(request: Request) -> rn.RunnerHub:
    return request.app.state.runners


def access(request: Request, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)) -> dict:
    """The chat works on the computer itself. From Remote only when the person turned that on, on the computer."""
    cfg = _config(db, settings)
    if is_remote(request) and not cfg["remote"]:
        raise HTTPException(403, "Agents through Remote are off. Turn them on in the Agents page on the computer itself.")
    return cfg


def _folder(cfg: dict, directory: str) -> str:
    folder = rn.clean_dir(directory)
    if folder is None or not rn.inside(folder, cfg["allowed_dirs"]):
        raise HTTPException(403, "That folder is not one of the allowed folders.")
    return folder


async def _call(request: Request, runner: str, op: str, args: dict):
    if is_remote(request):   # an audit line: what and where, never the text of a prompt
        log(logger, logging.INFO, "agents_remote", op=op, runner=runner, directory=args.get("directory"))
    try:
        return await hub(request).request(runner, op, args)
    except rn.RunnerError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


# ------------------------------------------------------------------ settings
class AgentSettings(BaseModel):
    remote: bool | None = None
    allowed_dirs: list[str] | None = Field(None, max_length=rn.MAX_DIRS)


def _view(request: Request, cfg: dict) -> dict:
    return {**cfg, "from_remote": is_remote(request), "runners": hub(request).listing()}


@router.get("/settings")
def read_settings(request: Request, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    return _view(request, _config(db, settings))


@router.put("/settings", dependencies=[Depends(require_local)])
async def write_settings(body: AgentSettings, request: Request, db: Session = Depends(get_db),
                         settings: Settings = Depends(get_app_settings)):
    cfg = _config(db, settings)
    if body.allowed_dirs is not None:
        folders = []
        for text in body.allowed_dirs:
            folder = rn.clean_dir(text)
            if folder is None:
                raise HTTPException(422, "Each folder must be a full path such as /home/me/code or C:\\code (not a whole disk).")
            if folder not in folders:
                folders.append(folder)
        cfg["allowed_dirs"] = folders
    if body.remote is not None:
        cfg["remote"] = body.remote
    rn.save(db, cfg)
    db.commit()
    await hub(request).push_config(cfg["allowed_dirs"])
    return _view(request, cfg)


# ------------------------------------------------------------------ chat
@router.get("/runners")
def list_runners(request: Request, _: dict = Depends(access)):
    return {"runners": hub(request).listing()}


@router.get("/{runner}/projects")
async def projects(request: Request, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    data = await _call(request, runner, "projects", {})
    return [p for p in data or [] if isinstance(p, dict) and rn.inside(p.get("worktree"), cfg["allowed_dirs"])]


@router.get("/{runner}/sessions")
async def list_sessions(request: Request, directory: str, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "sessions", {"directory": _folder(cfg, directory)})


@router.get("/{runner}/sessions/{session}/messages")
async def messages(request: Request, directory: str, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(pattern=SESSION_ID),
                   cfg: dict = Depends(access)):
    return await _call(request, runner, "messages", {"directory": _folder(cfg, directory), "session": session})


class NewSession(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    title: str | None = Field(None, pattern=NAME)


@router.post("/{runner}/sessions")
async def create_session(body: NewSession, request: Request, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    args = {"directory": _folder(cfg, body.directory)}
    if body.title:
        args["title"] = body.title
    return await _call(request, runner, "create", args)


class Prompt(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    text: str = Field(min_length=1, max_length=100_000)
    agent: str | None = Field(None, pattern=NAME)
    provider: str | None = Field(None, pattern=NAME)
    model: str | None = Field(None, pattern=r"^[^\x00-\x1f]{1,200}$")


@router.post("/{runner}/sessions/{session}/prompt", status_code=202)
async def prompt(body: Prompt, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(pattern=SESSION_ID),
                 cfg: dict = Depends(access)):
    args = {"directory": _folder(cfg, body.directory), "session": session, "text": body.text}
    if body.agent:
        args["agent"] = body.agent
    if body.provider and body.model:
        args["model"] = {"providerID": body.provider, "modelID": body.model}
    await _call(request, runner, "prompt", args)
    return {"ok": True}


class Where(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)


@router.post("/{runner}/sessions/{session}/abort")
async def abort(body: Where, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(pattern=SESSION_ID),
                cfg: dict = Depends(access)):
    await _call(request, runner, "abort", {"directory": _folder(cfg, body.directory), "session": session})
    return {"ok": True}


@router.get("/{runner}/agents")
async def agents(request: Request, directory: str, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "agents", {"directory": _folder(cfg, directory)})


@router.get("/{runner}/models")
async def models(request: Request, directory: str, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "models", {"directory": _folder(cfg, directory)})


@router.get("/{runner}/permissions")
async def permissions(request: Request, directory: str, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "permissions", {"directory": _folder(cfg, directory)})


class Reply(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    reply: str = Field(pattern=r"^(once|always|reject)$")


@router.post("/{runner}/permissions/{permission}")
async def reply(body: Reply, request: Request, runner: str = PathParam(pattern=RUNNER_ID), permission: str = PathParam(pattern=PERMISSION_ID),
                cfg: dict = Depends(access)):
    if body.reply == "always" and is_remote(request):
        raise HTTPException(403, "Through Remote each permission is answered once.")
    await _call(request, runner, "reply", {"directory": _folder(cfg, body.directory), "permission": permission, "reply": body.reply})
    return {"ok": True}


@router.post("/{runner}/reload")
async def reload(request: Request, runner: str = PathParam(pattern=RUNNER_ID), _: dict = Depends(access)):
    """Restarts the runner's OpenCode server, which reads its config only when it starts."""
    await _call(request, runner, "reload", {})
    return {"ok": True}


@router.get("/stream")
async def stream(request: Request, _: dict = Depends(access)):
    cookie = session_token(request)
    remote = is_remote(request)

    checked = {"at": time.monotonic(), "ok": True}

    def allowed() -> bool:
        # Called for every event: the session and the Remote switch are read again every few seconds only.
        if time.monotonic() - checked["at"] < RECHECK_S:
            return checked["ok"]
        checked["at"] = time.monotonic()
        ok = not cookie or sessions.user_for_token(cookie, remote) is not None
        if ok and remote:   # turning Remote agents off also closes the streams already open
            with session_scope() as s:
                ok = rn.load(s)["remote"]
        checked["ok"] = ok
        return ok
    return StreamingResponse(hub(request).stream(still_allowed=allowed), media_type="text/event-stream",
                             headers={"x-accel-buffering": "no", "cache-control": "no-store"})


# ------------------------------------------------------------------ runner socket
@ws_router.websocket("/runner/ws")
async def runner_socket(ws: WebSocket):
    settings: Settings = ws.app.state.settings
    if REMOTE_HEADER in ws.headers:
        await ws.close(code=4403)
        return
    await ws.accept()
    try:
        raw = await asyncio.wait_for(ws.receive_text(), HELLO_TIMEOUT_S)
        frame = json.loads(raw)
    except (asyncio.TimeoutError, ValueError, WebSocketDisconnect):
        await _close(ws, 4400)
        return
    token = frame.get("token") if isinstance(frame, dict) else None
    info = rn.hello_info(frame)
    if not isinstance(token, str) or not hmac.compare_digest(token, settings.api_token.get_secret_value()):
        await _close(ws, 4401)
        return
    if info is None:
        await _close(ws, 4400)
        return
    the_hub: rn.RunnerHub = ws.app.state.runners
    try:
        runner = the_hub.add(info, ws.send_text)
    except rn.RunnerError:
        await _close(ws, 4429)
        return
    with session_scope() as s:
        cfg = rn.load(s, _defaults(settings))
    await ws.send_text(json.dumps({"t": "welcome", "v": rn.PROTOCOL, "id": runner.id, "allowed_dirs": cfg["allowed_dirs"],
                                   "config_file": settings.opencode_config_path.name}))
    log(logger, logging.INFO, "runner_connected", runner=runner.id, machine=runner.machine)
    try:
        while True:
            the_hub.receive(runner, await ws.receive_text())
    except WebSocketDisconnect:
        pass
    finally:
        the_hub.remove(runner)
        log(logger, logging.INFO, "runner_disconnected", runner=runner.id)


async def _close(ws: WebSocket, code: int) -> None:
    try:
        await ws.close(code=code)
    except RuntimeError:
        pass
