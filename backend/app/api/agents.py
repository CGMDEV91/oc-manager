"""Agents page: chat with OpenCode on this computer, also through Remote when the person allows it.

The runner connects to /runner/ws with the local proxy token. That path is not under /api, so nginx (and with it the
Remote website) never reaches it. Browsers use /api/agents with their dashboard session."""
import asyncio
import base64
import hmac
import json
import logging
import re
import time
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi import Path as PathParam
from fastapi import Query
from sqlalchemy import select
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db, session_scope
from app.logging_setup import log
from app.security import sessions
from app.security.auth import REMOTE_HEADER, is_remote, require_admin, require_local, session_token
from app.api.models import readiness
from app.models import ModelAlias
from app.services import runners as rn
from app.services import sections
from app.services.autoswitch import AUTOSWITCH_ID as AUTOSWITCH, AUTOSWITCH_IDS, AUTOSWITCH_NAME

logger = logging.getLogger("och.agents")
HELLO_TIMEOUT_S = 5.0
RECHECK_S = 15.0
SESSION_ID = r"^ses_[A-Za-z0-9]{1,64}$"
OWN = "own:"
OWN_NAME = r"[a-z][a-z0-9.\[\]-]{1,60}"
CLAUDE_ID = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
PERMISSION_ID = r"^per_[A-Za-z0-9]{1,64}$"
RUNNER_ID = r"^[0-9a-f]{8}$"
NAME = r"^[^\x00-\x1f]{1,120}$"
MAX_ATTACHED_B64 = 8 * 1024 * 1024 + 16   # 6 MB of files, as base64
EFFORT = r"^[a-z]{2,12}$"   # a reasoning effort level: an OpenCode model variant or `claude --effort`
CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"]

ws_router = APIRouter(tags=["agents"])
router = APIRouter(prefix="/api/agents", tags=["agents"], dependencies=[Depends(require_admin)])


def _defaults(settings: Settings) -> list[str]:
    folder = rn.clean_dir(settings.projects_host_dir) if settings.projects_host_dir else None
    return [folder] if folder else []


def _config(db: Session, settings: Settings) -> dict:
    return rn.load(db, _defaults(settings))


def hub(request: Request) -> rn.RunnerHub:
    return request.app.state.runners


def access(request: Request, settings: Settings = Depends(get_app_settings)) -> dict:
    """The chat works on the computer itself. From Remote only when the person turned that on, on the computer.
    Its own short session: a dependency's session would stay open as long as the request, and the event stream lasts
    as long as the page is open (one database connection held per open chat, until none was left)."""
    with session_scope() as db:
        cfg = _config(db, settings)
    if is_remote(request) and not cfg["remote"]:
        raise HTTPException(403, "Agents through Remote are off. Turn them on in the Agents page on the computer itself.")
    return cfg


def _folder(cfg: dict, directory: str, request: Request | None = None, runner: str | None = None) -> str:
    """An allowed folder, or the runner's own folder for general conversations."""
    folder = rn.clean_dir(directory)
    found = hub(request).runners.get(runner) if request is not None and runner else None
    allowed = [*cfg["allowed_dirs"], *([found.chats] if found and found.chats else [])]
    if folder is None or not rn.inside(folder, allowed):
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
    remote_bypass: bool | None = None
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
    if body.remote_bypass is not None:
        cfg["remote_bypass"] = body.remote_bypass
    rn.save(db, cfg)
    db.commit()
    await hub(request).push_config(cfg["allowed_dirs"])
    return _view(request, cfg)


class HiddenProviders(BaseModel):
    providers: list[str] = Field(max_length=50)

    @field_validator("providers")
    @classmethod
    def _names(cls, v):
        if any(not isinstance(p, str) or not p.strip() or len(p) > 120 for p in v):
            raise ValueError("Provider ids are short texts")
        return list(dict.fromkeys(p.strip() for p in v))


@router.put("/hidden-providers")
def hide_providers(body: HiddenProviders, request: Request, db: Session = Depends(get_db),
                   settings: Settings = Depends(get_app_settings), _: dict = Depends(access)):
    """OpenCode providers of the person's own config left out of the chat's model list (a display choice only:
    OpenCode's config is not touched). Allowed through Remote too, like any other chat use."""
    cfg = _config(db, settings)
    cfg["hidden_providers"] = body.providers
    rn.save(db, cfg)
    db.commit()
    return _view(request, cfg)


# ------------------------------------------------------------------ chat
@router.get("/runners")
def list_runners(request: Request, _: dict = Depends(access)):
    return {"runners": hub(request).listing()}


@router.get("/{runner}/projects")
async def projects(request: Request, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    data = await _call(request, runner, "projects", {})
    return [p for p in data or [] if isinstance(p, dict) and rn.inside(p.get("worktree"), cfg["allowed_dirs"])]


CLIENT = r"^(opencode|claude)$"
MODE = r"^(ask|acceptEdits|bypass|plan)$"


def _session_id(client: str, session: str) -> str:
    if not re.match(CLAUDE_ID if client == "claude" else SESSION_ID, session):
        raise HTTPException(422, "Bad session id.")
    return session


def _no_bypass(request: Request, cfg: dict) -> bool:
    """Through Remote without bypass allowed: a session's stored bypass must not run (the runner keeps modes)."""
    return is_remote(request) and not cfg.get("remote_bypass")


def _mode(request: Request, cfg: dict, mode: str | None) -> str | None:
    """Accept edits and plan are fine anywhere. Bypass through Remote only when the person allowed it on the computer."""
    if mode == "bypass" and is_remote(request) and not cfg.get("remote_bypass"):
        raise HTTPException(403, "Bypass permissions through Remote is off. Allow it in the Chat page on the computer itself.")
    return mode


@router.get("/{runner}/sessions")
async def list_sessions(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                        runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    data = await _call(request, runner, "sessions", {"directory": _folder(cfg, directory, request, runner), "client": client})
    if _no_bypass(request, cfg) and isinstance(data, list):   # never offer a mode that cannot be used from here
        data = [{**s, "mode": "ask"} if isinstance(s, dict) and s.get("mode") == "bypass" else s for s in data]
    return data


@router.get("/{runner}/sessions/{session}/messages")
async def messages(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                   runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80), cfg: dict = Depends(access)):
    return await _call(request, runner, "messages", {"directory": _folder(cfg, directory, request, runner), "session": _session_id(client, session), "client": client})


class NewSession(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    title: str | None = Field(None, pattern=NAME)


@router.post("/{runner}/sessions")
async def create_session(body: NewSession, request: Request, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    args = {"directory": _folder(cfg, body.directory, request, runner), "client": body.client}
    if body.title:
        args["title"] = body.title
    return await _call(request, runner, "create", args)


class SessionChange(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    title: str | None = Field(None, pattern=NAME)
    mode: str | None = Field(None, pattern=MODE)


@router.patch("/{runner}/sessions/{session}")
async def change_session(body: SessionChange, request: Request, runner: str = PathParam(pattern=RUNNER_ID),
                         session: str = PathParam(max_length=80), cfg: dict = Depends(access)):
    """The title (the chat names a session after its first message) or the permission mode of a session."""
    where = {"directory": _folder(cfg, body.directory, request, runner), "session": _session_id(body.client, session), "client": body.client}
    if body.title:
        await _call(request, runner, "rename", {**where, "title": body.title.strip()})
    if body.mode:
        await _call(request, runner, "mode", {**where, "mode": _mode(request, cfg, body.mode)})
    return {"ok": True}


@router.delete("/{runner}/sessions/{session}")
async def delete_session(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                         runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80), cfg: dict = Depends(access)):
    """OpenCode sessions are deleted. Claude Code sessions only leave the chat: their files are Claude Code's."""
    await _call(request, runner, "remove", {"directory": _folder(cfg, directory, request, runner), "session": _session_id(client, session), "client": client})
    return {"ok": True}


class Attachment(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    mime: str = Field("application/octet-stream", pattern=r"^[a-z]+/[A-Za-z0-9.+-]{1,100}$")
    data: str = Field(max_length=MAX_ATTACHED_B64, pattern=r"^[A-Za-z0-9+/]*={0,2}$")   # base64


class Prompt(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    text: str = Field("", max_length=100_000)
    files: list[Attachment] = Field(default_factory=list, max_length=8)
    agent: str | None = Field(None, pattern=NAME)
    provider: str | None = Field(None, pattern=NAME)
    model: str | None = Field(None, pattern=r"^[^\x00-\x1f]{1,200}$")
    mode: str | None = Field(None, pattern=MODE)
    effort: str | None = Field(None, max_length=12, pattern=EFFORT)


def _claude_model(db: Session, settings: Settings, model: str | None, request: Request | None = None) -> dict | None:
    """A model of this app for Claude Code, a model of the person's own plan ("own:<name>"), or None for their default."""
    if not model:
        return None
    if model.startswith("oc:"):   # a model of the person's own OpenCode providers, reached through this app
        if request is None or hub(request).own_model(model) is None:
            raise HTTPException(422, "That model of your OpenCode providers is not available now: is the runner connected?")
        return {"id": model, "context": 128000}
    if model.startswith(OWN):
        name = model[len(OWN):]
        if not re.fullmatch(OWN_NAME, name):
            raise HTTPException(422, "Unknown Claude model.")
        return {"own": name}
    if model in AUTOSWITCH_IDS:
        if not settings.auto_switch_free:
            raise HTTPException(403, "Autoswitch is off. Turn it on in Settings > Free accounts.")
        return {"id": AUTOSWITCH, "context": 128000}
    alias = db.scalar(select(ModelAlias).where(ModelAlias.alias_id == model))
    if alias is None or readiness(alias, settings)["claude_code"] != "ready":
        raise HTTPException(422, "That model is not enabled for Claude Code. Enable it on the Claude Code page.")
    return {"id": alias.alias_id, "context": alias.context_limit or 128000}


@router.post("/{runner}/sessions/{session}/prompt", status_code=202)
async def prompt(body: Prompt, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
                 cfg: dict = Depends(access), db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    if not body.text.strip() and not body.files:
        raise HTTPException(422, "Write a message or attach a file.")
    if sum(len(f.data) for f in body.files) > MAX_ATTACHED_B64:
        raise HTTPException(413, "The files of one message can be 6 MB in all.")
    args = _turn(request, cfg, db, settings, body, session, runner)
    args["text"] = body.text
    if body.files:
        args["files"] = [f.model_dump() for f in body.files]
    await _call(request, runner, "prompt", args)
    return {"ok": True}


def _turn(request: Request, cfg: dict, db: Session, settings: Settings, body, session: str, runner: str = "") -> dict:
    """Folder, session, agent, mode and model of one turn, checked the same way for a message, a command or a summary."""
    args = {"directory": _folder(cfg, body.directory, request, runner), "session": _session_id(body.client, session), "client": body.client}
    if getattr(body, "agent", None):
        args["agent"] = body.agent
    if getattr(body, "mode", None):
        args["mode"] = _mode(request, cfg, body.mode)
    if _no_bypass(request, cfg):   # Remote without bypass allowed: the turn runs as ask; a mode it sends is stored
        args["no_bypass"] = True
    if getattr(body, "effort", None):   # the runner sends it as the model's variant (OpenCode) or --effort (Claude Code)
        args["effort"] = body.effort
    if body.client == "claude":
        args["claude_model"] = _claude_model(db, settings, body.model, request)
    elif body.provider and body.model:
        args["model"] = {"providerID": body.provider, "modelID": body.model}
    return args


class Command(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    command: str = Field(pattern=r"^/?[\w.:-]{1,80}$")
    arguments: str = Field("", max_length=100_000)
    agent: str | None = Field(None, pattern=NAME)
    provider: str | None = Field(None, pattern=NAME)
    model: str | None = Field(None, pattern=r"^[^\x00-\x1f]{1,200}$")
    mode: str | None = Field(None, pattern=MODE)
    effort: str | None = Field(None, max_length=12, pattern=EFFORT)


@router.get("/{runner}/commands")
async def commands(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                   runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "commands", {"directory": _folder(cfg, directory, request, runner), "client": client})


@router.post("/{runner}/sessions/{session}/command", status_code=202)
async def command(body: Command, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
                  cfg: dict = Depends(access), db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    args = _turn(request, cfg, db, settings, body, session, runner)
    args.update(command=body.command.lstrip("/"), arguments=body.arguments)
    await _call(request, runner, "command", args)
    return {"ok": True}


class Shell(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    text: str = Field(min_length=1, max_length=10_000)
    agent: str | None = Field(None, pattern=NAME)
    provider: str | None = Field(None, pattern=NAME)
    model: str | None = Field(None, pattern=r"^[^\x00-\x1f]{1,200}$")


@router.post("/{runner}/sessions/{session}/shell", status_code=202)
async def shell(body: Shell, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
                cfg: dict = Depends(access), db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """"!command": runs without asking, so through Remote only when bypass is allowed there."""
    if is_remote(request) and not cfg.get("remote_bypass"):
        raise HTTPException(403, "Shell commands through Remote need “Allow bypass permissions through Remote”, set on the computer itself.")
    args = _turn(request, cfg, db, settings, body, session, runner)
    args["text"] = body.text
    await _call(request, runner, "shell", args)
    return {"ok": True}


class Compact(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    provider: str | None = Field(None, pattern=NAME)
    model: str | None = Field(None, pattern=r"^[^\x00-\x1f]{1,200}$")
    effort: str | None = Field(None, max_length=12, pattern=EFFORT)   # Claude Code: the same process goes on


@router.post("/{runner}/sessions/{session}/compact", status_code=202)
async def compact(body: Compact, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
                  cfg: dict = Depends(access), db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    await _call(request, runner, "compact", _turn(request, cfg, db, settings, body, session, runner))
    return {"ok": True}


class Undo(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    redo: bool = False


@router.post("/{runner}/sessions/{session}/undo")
async def undo(body: Undo, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
               cfg: dict = Depends(access)):
    await _call(request, runner, "undo", {"directory": _folder(cfg, body.directory, request, runner), "session": _session_id(body.client, session),
                                          "client": body.client, "redo": body.redo})
    return {"ok": True}


class Where(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)


@router.post("/{runner}/sessions/{session}/abort")
async def abort(body: Where, request: Request, runner: str = PathParam(pattern=RUNNER_ID), session: str = PathParam(max_length=80),
                cfg: dict = Depends(access)):
    await _call(request, runner, "abort", {"directory": _folder(cfg, body.directory, request, runner), "session": _session_id(body.client, session), "client": body.client})
    return {"ok": True}


@router.get("/{runner}/agents")
async def agents(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                 runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "agents", {"directory": _folder(cfg, directory, request, runner), "client": client})


@router.get("/{runner}/models")
async def models(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                 runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access), db: Session = Depends(get_db),
                 settings: Settings = Depends(get_app_settings)):
    if client == "claude":   # Autoswitch first when on, the person's own login, then this app's models by provider
        groups = []
        if settings.auto_switch_free:
            groups.append({"id": sections.AUTOSWITCH.provider_id, "name": sections.AUTOSWITCH.name,
                           "models": [{"id": AUTOSWITCH, "name": AUTOSWITCH_NAME}]})
        # No "Default" entry: the chat picks the first model of this group when none is chosen.
        own = [{"id": f, "name": f"{f.title()} (latest)", "efforts": CLAUDE_EFFORTS} for f in ("opus", "sonnet", "haiku")]
        try:   # what the person's plan has answered with, read by the runner from their own Claude Code sessions
            found = (await _call(request, runner, "models", {"directory": _folder(cfg, directory, request, runner), "client": "claude"})).get("own")
            if isinstance(found, list) and found:
                own = [m for m in found if isinstance(m, dict) and isinstance(m.get("id"), str) and re.fullmatch(OWN_NAME, m["id"])] or own
        except HTTPException:
            pass
        groups.append({"id": "claude", "name": "Your Claude account",
                       "models": [{"id": f"{OWN}{m['id']}", "name": str(m.get("name") or m["id"])[:80], "efforts": _efforts(m.get("efforts"))}
                                  for m in own]})
        found = hub(request).runners.get(runner)
        # The person's own OpenCode providers (Qwen, DeepSeek… of their config), bridged by this app for Claude Code.
        oc_groups = [{"id": p["id"], "name": p["name"], "models": [{"id": f"oc:{p['slug']}/{m['id']}", "name": m["name"]} for m in p["models"]]}
                     for p in (found.own if found else [])]
        by: dict[str, dict] = {}
        for a in db.scalars(select(ModelAlias).order_by(ModelAlias.display_name, ModelAlias.alias_id)):
            if readiness(a, settings)["claude_code"] != "ready":
                continue
            sec = sections.of_alias(settings, a)
            by.setdefault(sec.provider_id, {"id": sec.provider_id, "name": sec.name, "models": []})["models"].append(
                {"id": a.alias_id, "name": a.display_name or a.alias_id})
        return {"default": {}, "providers": groups + sorted(by.values(), key=lambda g: g["name"]) + oc_groups}
    data = await _call(request, runner, "models", {"directory": _folder(cfg, directory, request, runner)})
    if isinstance(data, dict) and isinstance(data.get("providers"), list):   # OpenCode's variants are the efforts of a model
        for p in data["providers"]:
            for m in (p.get("models") if isinstance(p, dict) and isinstance(p.get("models"), list) else []):
                if isinstance(m, dict) and "variants" in m:
                    found = _efforts(m.pop("variants"))
                    if found:
                        m["efforts"] = found
    return data


def _efforts(names) -> list[str]:
    """The effort levels of a model, as the runner ordered them; anything that is not a short lowercase name is dropped."""
    return [n for n in names if isinstance(n, str) and re.fullmatch(EFFORT, n)][:12] if isinstance(names, list) else []


# Shown in the page (inline=1) with its own type, except anything a browser could run or lay out as a page of its own
# (HTML, SVG, XML, scripts, any other text type): that is shown as plain text.
INLINE_TEXT = ("text/plain", "text/markdown", "text/csv", "text/tab-separated-values")
INLINE_UNSAFE = re.compile(r"html|xml|svg|script|ecmascript|x-sh|x-csh|php|wasm")
INLINE_CSP = "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'"


def inline_type(mime: str) -> str:
    """The content type a file is shown with in the page: its own when it is safe, else plain text."""
    if not re.fullmatch(r"[a-z]+/[a-z0-9.+-]{1,100}", mime) or INLINE_UNSAFE.search(mime) or (mime.startswith("text/") and mime not in INLINE_TEXT):
        return "text/plain; charset=utf-8"
    return mime


@router.get("/{runner}/file")
async def download(request: Request, directory: str, path: str = Query(min_length=1, max_length=4096),
                   inline: bool = False, runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    """A file of an allowed folder (or one attached in the chat), sent in pieces read by the runner. `inline=1` is for the
    chat's preview: shown, not saved, sandboxed, and never as a page that could run."""
    folder = _folder(cfg, directory, request, runner)
    first = await _call(request, runner, "file", {"directory": folder, "path": path, "offset": 0})
    name = str(first.get("name") or "file")

    async def pieces():
        piece = first
        while True:
            data = base64.b64decode(piece.get("data") or "")
            if data:
                yield data
            if piece.get("done") or not data:
                return
            piece = await _call(request, runner, "file", {"directory": folder, "path": path, "offset": int(piece["offset"]) + len(data)})

    ascii_name = re.sub(r'[^A-Za-z0-9._ -]', "_", name)[:120] or "file"
    mime = str(first.get("mime") or "application/octet-stream").lower()
    headers = {"content-disposition": f"{'inline' if inline else 'attachment'}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}",
               "content-length": str(int(first.get("size") or 0)), "x-content-type-options": "nosniff", "cache-control": "no-store"}
    if inline:
        headers["content-security-policy"] = INLINE_CSP
        mime = inline_type(mime)
    return StreamingResponse(pieces(), media_type=mime, headers=headers)


@router.get("/{runner}/permissions")
async def permissions(request: Request, directory: str, client: str = Query("opencode", pattern=CLIENT),
                      runner: str = PathParam(pattern=RUNNER_ID), cfg: dict = Depends(access)):
    return await _call(request, runner, "permissions", {"directory": _folder(cfg, directory, request, runner), "client": client})


class Reply(BaseModel):
    directory: str = Field(max_length=rn.MAX_DIR_LEN)
    client: str = Field("opencode", pattern=CLIENT)
    reply: str = Field(pattern=r"^(once|always|reject)$")


@router.post("/{runner}/permissions/{permission}")
async def reply(body: Reply, request: Request, runner: str = PathParam(pattern=RUNNER_ID), permission: str = PathParam(pattern=PERMISSION_ID),
                cfg: dict = Depends(access)):
    if body.reply == "always" and is_remote(request):
        raise HTTPException(403, "Through Remote each permission is answered once.")
    await _call(request, runner, "reply", {"directory": _folder(cfg, body.directory, request, runner), "permission": permission, "reply": body.reply, "client": body.client})
    return {"ok": True}


class Restart(BaseModel):
    client: str = Field("opencode", pattern=CLIENT)


@router.post("/{runner}/reload")
async def reload(request: Request, body: Restart | None = None, runner: str = PathParam(pattern=RUNNER_ID), _: dict = Depends(access)):
    """Restarts the runner's OpenCode server, which reads its config only when it starts, or (client "claude") ends its
    Claude Code processes: a turn running ends in the chat, and the next message resumes the session."""
    await _call(request, runner, "reload", {"client": (body or Restart()).client})
    return {"ok": True}


@router.get("/stream")
async def stream(request: Request, _: dict = Depends(access)):
    cookie = session_token(request)
    remote = is_remote(request)

    checked = {"at": time.monotonic(), "ok": True}

    def check() -> bool:
        ok = not cookie or sessions.user_for_token(cookie, remote) is not None
        if ok and remote:   # turning Remote agents off also closes the streams already open
            with session_scope() as s:
                ok = rn.load(s)["remote"]
        return ok

    async def allowed() -> bool:
        # Called for every event: the session and the Remote switch are read again every 15 s only, off the event loop
        # (a database read there would hold every other request and stream).
        if time.monotonic() - checked["at"] < RECHECK_S:
            return checked["ok"]
        checked["at"] = time.monotonic()
        checked["ok"] = await run_in_threadpool(check)
        return checked["ok"]
    return StreamingResponse(hub(request).stream(still_allowed=allowed), media_type="text/event-stream",
                             headers={"x-accel-buffering": "no", "cache-control": "no-store, no-transform"})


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
                                   "config_file": settings.opencode_config_path.name, "boot": rn.BOOT}))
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
