"""Store and Installed pages: search the sources live, install into the app's own files (ADR-032/033)."""
import json
import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.logging_setup import log
from app.models import Bundle, StoreInstall
from app.security.auth import require_admin
from app.services import library, mcp_store, opencode_sync
from app.services.store_categories import Category
from app.utils import as_utc

logger = logging.getLogger("och.store")
router = APIRouter(prefix="/api/store", tags=["store"], dependencies=[Depends(require_admin)])

Targets = list[Literal["opencode", "claude-code"]]


Value = Annotated[str, StringConstraints(max_length=2000)]


class Review(BaseModel):
    name: str = Field(max_length=200)
    version: str = Field("latest", max_length=61)
    values: dict[Annotated[str, StringConstraints(max_length=80)], Value] = Field(default_factory=dict, max_length=60)


class Install(Review):
    targets: Targets = Field(min_length=1)
    accept_risk: bool = False


class Change(BaseModel):
    targets: Targets | None = Field(None, min_length=1)
    enabled: bool | None = None
    general: bool | None = Field(None, description="also loaded on its own, not only through bundles")


def _public(item: dict, installed: str | None) -> dict:
    return {**{k: v for k, v in item.items() if k != "data"}, "installed": installed}


async def _fetch(request: Request, settings: Settings, name: str, version: str = "latest") -> dict:
    try:
        item = await mcp_store.fetch(request.app.state.http, settings.mcp_registry_url, name, version)
    except mcp_store.StoreError as exc:
        raise HTTPException(502, str(exc)) from exc
    if item is None:
        raise HTTPException(404, "The registry no longer offers that server")
    return item


@router.get("/mcp")
async def browse(request: Request, q: str = Query("", max_length=100),
                 trust: Literal["", "official", "verified", "community"] = "", runs: Literal["", "local", "remote"] = "",
                 needs_key: Literal["", "yes", "no"] = "", cursor: str = Query("", max_length=300), category: Category = "",
                 db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    try:
        result = await mcp_store.search(request.app.state.http, settings.mcp_registry_url, q, trust, runs, needs_key, cursor, category)
    except mcp_store.StoreError as exc:
        raise HTTPException(502, str(exc)) from exc
    mine = {i.name: i.version for i in db.scalars(select(StoreInstall).where(StoreInstall.kind == "mcp"))}
    return {**result, "items": [_public(i, mine.get(i["name"])) for i in result["items"]]}


def _key(db: Session, settings: Settings, name: str) -> str:
    """The server's name inside both apps: the one it already has, or a free one."""
    row = db.scalar(select(StoreInstall).where(StoreInstall.name == name))
    if row:
        return row.key
    taken = set(db.scalars(select(StoreInstall.key))) | opencode_sync.user_mcp_names(settings)
    base = key = mcp_store.slug(name)
    n = 2
    while key in taken:
        key, n = f"{base}-{n}", n + 1
    return key


@router.post("/mcp/preview")
async def preview(body: Review, request: Request, db: Session = Depends(get_db),
                  settings: Settings = Depends(get_app_settings)):
    """Everything to read before installing, in plain text: what was published, what has to be filled and what
    would be written with the values given so far. Nothing is saved."""
    item = await _fetch(request, settings, body.name, body.version)
    plan = mcp_store.plan_of(item["data"])
    spec, problems = mcp_store.build(plan, body.values) if plan else (None, [])
    key = _key(db, settings, item["name"])
    mine = db.scalar(select(StoreInstall).where(StoreInstall.name == item["name"]))
    repository = (item["data"].get("repository") or {}).get("url") or ""
    show = lambda entry: json.dumps({key: entry}, indent=2, ensure_ascii=False)
    fields = [{**f, "env": mcp_store.env_name(key, f["label"]) if plan["type"] == "remote" else f["label"]}
              if f["secret"] else f for f in (plan or {}).get("fields", [])]
    return {**_public(item, mine.version if mine else None), **mcp_store.review(item["data"], spec),
            "repository": repository if repository.startswith("https://") else None,
            "fields": fields, "problems": problems, "installable": spec is not None,
            "command": " ".join(spec["command"]) if spec and spec["type"] == "local" else None,
            "url": spec["url"] if spec and spec["type"] == "remote" else None,
            "opencode": show(mcp_store.opencode_entry(key, spec)) if spec else None,
            "claude": show(mcp_store.claude_entry(key, spec)) if spec else None,
            "published": json.dumps(item["data"], indent=2, ensure_ascii=False)}


def _installed(db: Session) -> list[dict]:
    member: dict[int, list[str]] = {}
    active: set[int] = set()   # held by an installed bundle
    for b in db.scalars(select(Bundle).order_by(Bundle.name)):
        for i in b.items:
            member.setdefault(i, []).append(b.name)
        if b.installed:
            active.update(b.items)
    return [{"id": i.id, "general": i.general, "listed": i.general or i.id in active, "bundles": member.get(i.id, []), "kind": i.kind, "name": i.name, "key": i.key, "title": i.title, "version": i.version, "targets": i.targets,
             "enabled": i.enabled, "risk": i.risk, "runs": i.spec.get("type", ""), "installed_at": as_utc(i.installed_at),
             "values": i.spec.get("values", {}),
             "variables": mcp_store.variables(i.key, i.spec) if i.kind == "mcp" else []}
            for i in db.scalars(select(StoreInstall).order_by(StoreInstall.title))]


def _applied(db: Session, settings: Settings) -> dict:
    """Writes the configs after a change and returns the new list."""
    db.commit()
    result = opencode_sync.sync(db, settings)
    return {"installed": _installed(db), "sync_error": result.error or result.extra_error}


@router.get("/installed")
def installed(db: Session = Depends(get_db)):
    return {"installed": _installed(db), "sync_error": None}


@router.get("/updates")
async def updates(request: Request, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """Installed servers with a newer version in the registry, by install id. One request each, one at a time."""
    newer: dict[int, str] = {}
    for row in db.scalars(select(StoreInstall)).all():
        try:
            item = (await mcp_store.fetch(request.app.state.http, settings.mcp_registry_url, row.name) if row.kind == "mcp"
                    else await library.entry(request.app.state.http, row.name, row.kind))
        except mcp_store.StoreError:
            continue
        if item and item["version"] != row.version:
            newer[row.id] = item["version"]
    return newer


@router.post("/mcp/install")
async def install(body: Install, request: Request, db: Session = Depends(get_db),
                  settings: Settings = Depends(get_app_settings)):
    """Installs, or updates an installed server to the given version, read from the registry right now."""
    item = await _fetch(request, settings, body.name, body.version)
    plan = mcp_store.plan_of(item["data"])
    if plan is None:
        raise HTTPException(422, "This server needs manual setup; the app cannot configure it safely.")
    spec, problems = mcp_store.build(plan, body.values)
    if problems:
        raise HTTPException(422, " ".join(problems))
    checked = mcp_store.review(item["data"], spec)
    if checked["risk"] == "high" and not body.accept_risk:
        raise HTTPException(409, {"message": "High risk: confirm to install it.", "reasons": checked["reasons"]})
    row = db.scalar(select(StoreInstall).where(StoreInstall.name == item["name"]))
    if row is None:
        row = StoreInstall(name=item["name"], key=_key(db, settings, item["name"]))
        db.add(row)
    row.title, row.version, row.spec, row.risk = item["title"], item["version"], spec, checked["risk"]
    row.targets, row.enabled = sorted(set(body.targets)), True
    log(logger, logging.INFO, "mcp_installed", name=item["name"], version=item["version"], risk=checked["risk"])
    return _applied(db, settings)


# ------------------------------------------------------------------ skills and agents
Kind = Literal["skill", "agent"]
Edits = dict[Annotated[str, StringConstraints(max_length=300)], Annotated[str, StringConstraints(max_length=600_000)]]


class Item(BaseModel):
    id: str = Field(max_length=200)
    kind: Kind
    version: str = Field("", max_length=20)   # the one the user was shown
    edits: Edits = Field(default_factory=dict, max_length=80)


class Add(Item):
    targets: Targets = Field(min_length=1)
    accept_risk: bool = False
    bundle_id: int | None = Field(None, description="install it into this bundle only (not loaded on its own)")


class Files(BaseModel):
    edits: Edits = Field(max_length=80)
    accept_risk: bool = False


def _shown(files: list[dict]) -> list[dict]:
    return [{"path": f["path"], "content": f.get("content"),
             "size": len(f.get("content", "").encode()) or len(f.get("binary", "")) * 3 // 4} for f in files]


@router.get("/library")
async def library_search(request: Request, kind: Kind, q: str = Query("", max_length=100),
                         source: Literal["", "official", "community"] = "", cursor: str = Query("", max_length=10), category: Category = "",
                         db: Session = Depends(get_db)):
    try:
        result = await library.search(request.app.state.http, kind, q, source, cursor, category)
    except mcp_store.StoreError as exc:
        raise HTTPException(502, str(exc)) from exc
    mine = {i.name: i.version for i in db.scalars(select(StoreInstall).where(StoreInstall.kind == kind))}
    return {**result, "items": [{**i, "installed": mine.get(i["id"])} for i in result["items"]]}


async def _load(request: Request, body: Item) -> tuple[dict, list[dict], str, str | None]:
    try:
        e = await library.entry(request.app.state.http, body.id, body.kind)
        if e is None:
            raise HTTPException(404, "The source no longer offers that item")
        if body.version and e["version"] != body.version:
            raise HTTPException(409, {"message": "It changed since you reviewed it. Open it again."})
        files, licence, blocked = await library.download(request.app.state.http, e)
        return e, library.apply_edits(files, body.edits) if files else files, licence, blocked
    except mcp_store.StoreError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.post("/library/preview")
async def library_preview(body: Item, request: Request, db: Session = Depends(get_db)):
    """Every file and the license, to read before installing. Nothing is saved."""
    e, files, licence, blocked = await _load(request, body)
    meta = library.frontmatter(library.main_file(body.kind, files).get("content") or "")[0]
    mine = db.scalar(select(StoreInstall).where(StoreInstall.name == body.id, StoreInstall.kind == body.kind))
    return {"id": body.id, "kind": body.kind, "title": str(meta.get("name") or e["name"])[:100], "publisher": e["repo"],
            "description": str(meta.get("description") or "")[:2000], "trust": library.SOURCES[e["repo"]],
            "version": e["version"], "installed": mine.version if mine else None,
            "repository": f"https://github.com/{e['repo']}/tree/HEAD/{e['path']}", "files": _shown(files),
            "license": licence, "installable": blocked is None, "blocked": blocked, **library.review(body.kind, files)}


def _checked(kind: str, files: list[dict], targets: list[str], accept_risk: bool) -> str:
    checked = library.review(kind, files)
    if kind == "agent" and "opencode" in targets and library.opencode_agent(files, "v1") is None:
        raise HTTPException(422, "Remove {env:...} and {file:...} from the text to install it in OpenCode.")
    meta = library.frontmatter(library.main_file(kind, files).get("content") or "")[0]
    if not meta.get("description"):
        raise HTTPException(422, "It needs a description in its frontmatter (between the --- lines).")
    if checked["risk"] == "high" and not accept_risk:
        raise HTTPException(409, {"message": "High risk: confirm to install it.", "reasons": checked["reasons"]})
    return checked["risk"]


@router.post("/library/install")
async def library_install(body: Add, request: Request, db: Session = Depends(get_db),
                          settings: Settings = Depends(get_app_settings)):
    """Installs, or replaces an installed item with the reviewed version and edits."""
    e, files, _, blocked = await _load(request, body)
    if blocked:
        raise HTTPException(422, blocked)
    risk = _checked(body.kind, files, body.targets, body.accept_risk)
    bundle = db.get(Bundle, body.bundle_id) if body.bundle_id is not None else None
    if body.bundle_id is not None and bundle is None:
        raise HTTPException(404, "Bundle not found")
    row = db.scalar(select(StoreInstall).where(StoreInstall.name == body.id, StoreInstall.kind == body.kind))
    if row is None:
        meta = library.frontmatter(library.main_file(body.kind, files).get("content") or "")[0]
        taken = set(db.scalars(select(StoreInstall.key))) | opencode_sync.user_names(settings, body.kind)
        row = StoreInstall(name=body.id, kind=body.kind, key=library.key_for(str(meta.get("name") or e["name"]), taken),
                           general=bundle is None)
        db.add(row)
    row.title, row.version, row.risk = row.key, e["version"], risk
    row.spec = {"files": library.renamed(body.kind, files, row.key)}
    row.targets, row.enabled = sorted(set(body.targets)), True
    if bundle is not None:
        db.flush()
        if row.id not in bundle.items:
            bundle.items = [*bundle.items, row.id]
        if bundle.installed:
            row.general = False
    log(logger, logging.INFO, "library_installed", kind=body.kind, name=body.id, version=e["version"], risk=risk)
    return _applied(db, settings)


@router.get("/installed/{install_id}/files")
def files_of(install_id: int, db: Session = Depends(get_db)):
    row = _row(db, install_id)
    if row.kind == "mcp":
        raise HTTPException(404, "An MCP server has no files")
    return {"id": row.id, "kind": row.kind, "key": row.key, "files": _shown(row.spec["files"]),
            **library.review(row.kind, row.spec["files"])}


@router.put("/installed/{install_id}/files")
def edit_files(install_id: int, body: Files, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    row = _row(db, install_id)
    if row.kind == "mcp":
        raise HTTPException(404, "An MCP server has no files")
    try:
        files = library.apply_edits(row.spec["files"], body.edits)
    except mcp_store.StoreError as exc:
        raise HTTPException(422, str(exc)) from exc
    row.risk = _checked(row.kind, files, row.targets, body.accept_risk)
    row.spec = {"files": library.renamed(row.kind, files, row.key)}
    return _applied(db, settings)


def _row(db: Session, install_id: int) -> StoreInstall:
    row = db.get(StoreInstall, install_id)
    if row is None:
        raise HTTPException(404, "Not installed")
    return row


@router.patch("/installed/{install_id}")
def change(install_id: int, body: Change, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    row = _row(db, install_id)
    if body.targets is not None and row.kind == "agent" and "opencode" in body.targets:
        if library.opencode_agent(row.spec["files"], "v1") is None:
            raise HTTPException(422, "Remove {env:...} and {file:...} from the text to use it in OpenCode.")
    if body.targets is not None:
        row.targets = sorted(set(body.targets))
    if body.enabled is not None:
        row.enabled = body.enabled
    if body.general is not None:
        row.general = body.general
    return _applied(db, settings)


@router.delete("/installed/{install_id}")
def remove(install_id: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    row = _row(db, install_id)
    for b in db.scalars(select(Bundle)):
        if row.id in b.items:
            b.items = [i for i in b.items if i != row.id]
    db.delete(row)
    return _applied(db, settings)
