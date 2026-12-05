"""Store and Installed pages: search the MCP Registry live, install into the app's own configs (ADR-032)."""
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.logging_setup import log
from app.models import StoreInstall
from app.security.auth import require_admin
from app.services import mcp_store, opencode_sync
from app.utils import as_utc

logger = logging.getLogger("fam.store")
router = APIRouter(prefix="/api/store", tags=["store"], dependencies=[Depends(require_admin)])

Targets = list[Literal["opencode", "claude-code"]]


class Install(BaseModel):
    name: str = Field(max_length=200)
    version: str = Field("latest", max_length=61)   # the one the user was shown
    targets: Targets = Field(min_length=1)
    accept_risk: bool = False


class Change(BaseModel):
    targets: Targets | None = Field(None, min_length=1)
    enabled: bool | None = None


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
                 needs_key: Literal["", "yes", "no"] = "", cursor: str = Query("", max_length=300),
                 db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    try:
        result = await mcp_store.search(request.app.state.http, settings.mcp_registry_url, q, trust, runs, needs_key, cursor)
    except mcp_store.StoreError as exc:
        raise HTTPException(502, str(exc)) from exc
    mine = {i.name: i.version for i in db.scalars(select(StoreInstall))}
    return {**result, "items": [_public(i, mine.get(i["name"])) for i in result["items"]]}


@router.get("/mcp/item")
async def detail(request: Request, name: str = Query(max_length=200), db: Session = Depends(get_db),
                 settings: Settings = Depends(get_app_settings)):
    item = await _fetch(request, settings, name)
    spec = mcp_store.spec_of(item["data"])
    mine = db.scalar(select(StoreInstall).where(StoreInstall.name == name))
    repository = (item["data"].get("repository") or {}).get("url") or ""
    return {**_public(item, mine.version if mine else None), **mcp_store.review(item["data"], spec),
            "repository": repository if repository.startswith("https://") else None,
            "command": " ".join(spec["command"]) if spec and spec["type"] == "local" else None,
            "url": spec["url"] if spec and spec["type"] == "remote" else None,
            "variables": mcp_store.variables(mcp_store.slug(name), spec) if spec else []}


def _installed(db: Session) -> list[dict]:
    return [{"id": i.id, "name": i.name, "key": i.key, "title": i.title, "version": i.version, "targets": i.targets,
             "enabled": i.enabled, "risk": i.risk, "runs": i.spec["type"], "installed_at": as_utc(i.installed_at),
             "variables": mcp_store.variables(i.key, i.spec)}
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
            item = await mcp_store.fetch(request.app.state.http, settings.mcp_registry_url, row.name)
        except mcp_store.StoreError:
            break
        if item and item["version"] != row.version:
            newer[row.id] = item["version"]
    return newer


@router.post("/mcp/install")
async def install(body: Install, request: Request, db: Session = Depends(get_db),
                  settings: Settings = Depends(get_app_settings)):
    """Installs, or updates an installed server to the given version, read from the registry right now."""
    item = await _fetch(request, settings, body.name, body.version)
    spec = mcp_store.spec_of(item["data"])
    if spec is None:
        raise HTTPException(422, "This server needs manual setup; the app cannot configure it safely.")
    checked = mcp_store.review(item["data"], spec)
    if checked["risk"] == "high" and not body.accept_risk:
        raise HTTPException(409, {"message": "High risk: confirm to install it.", "reasons": checked["reasons"]})
    row = db.scalar(select(StoreInstall).where(StoreInstall.name == item["name"]))
    if row is None:
        taken = set(db.scalars(select(StoreInstall.key))) | opencode_sync.user_mcp_names(settings)
        base = key = mcp_store.slug(item["name"])
        n = 2
        while key in taken:
            key, n = f"{base}-{n}", n + 1
        row = StoreInstall(name=item["name"], key=key)
        db.add(row)
    row.title, row.version, row.spec, row.risk = item["title"], item["version"], spec, checked["risk"]
    row.targets, row.enabled = sorted(set(body.targets)), True
    log(logger, logging.INFO, "mcp_installed", name=item["name"], version=item["version"], risk=checked["risk"])
    return _applied(db, settings)


def _row(db: Session, install_id: int) -> StoreInstall:
    row = db.get(StoreInstall, install_id)
    if row is None:
        raise HTTPException(404, "Not installed")
    return row


@router.patch("/installed/{install_id}")
def change(install_id: int, body: Change, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    row = _row(db, install_id)
    if body.targets is not None:
        row.targets = sorted(set(body.targets))
    if body.enabled is not None:
        row.enabled = body.enabled
    return _applied(db, settings)


@router.delete("/installed/{install_id}")
def remove(install_id: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    db.delete(_row(db, install_id))
    return _applied(db, settings)
