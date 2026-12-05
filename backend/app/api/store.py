"""Store and Installed pages: browse the cached MCP Registry, install into the app's own configs (ADR-032)."""
import asyncio
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db, session_scope
from app.logging_setup import log
from app.models import AppSetting, StoreInstall, StoreItem
from app.security.auth import require_admin
from app.services import mcp_store, opencode_sync
from app.utils import as_utc, utcnow

logger = logging.getLogger("fam.store")
router = APIRouter(prefix="/api/store", tags=["store"], dependencies=[Depends(require_admin)])

STATE_KEY = "mcp_catalog"
PAGE_SIZE = 20
MIN_REFRESH_S = 3600   # the registry asks aggregators to poll infrequently
Targets = list[Literal["opencode", "claude-code"]]


class Install(BaseModel):
    name: str = Field(max_length=200)
    targets: Targets = Field(min_length=1)
    accept_risk: bool = False


class Change(BaseModel):
    targets: Targets | None = Field(None, min_length=1)
    enabled: bool | None = None


def _state(db: Session) -> dict:
    row = db.get(AppSetting, STATE_KEY)
    return dict(row.value) if row and isinstance(row.value, dict) else {}


def _save_state(db: Session, **values) -> None:
    row = db.get(AppSetting, STATE_KEY)
    if row is None:
        db.add(AppSetting(key=STATE_KEY, value=values))
    else:
        row.value = {**(row.value or {}), **values}


def _store(items: list[dict]) -> None:
    with session_scope() as s:
        mcp_store.replace_catalogue(s, items)
        _save_state(s, synced_at=utcnow().isoformat(), error=None)


async def _refresh(app) -> None:
    try:
        items = await mcp_store.download(app.state.http, app.state.settings.mcp_registry_url)
        await asyncio.to_thread(_store, items)   # tens of thousands of rows: the proxy must keep answering
        log(logger, logging.INFO, "mcp_catalog_synced", servers=len(items))
    except Exception as exc:  # the previous catalogue stays
        log(logger, logging.WARNING, "mcp_catalog_failed", error=type(exc).__name__)
        with session_scope() as s:
            _save_state(s, error=f"The registry could not be read ({type(exc).__name__}).")


def _busy(request: Request) -> bool:
    task = getattr(request.app.state, "store_task", None)
    return task is not None and not task.done()


def _status(request: Request, db: Session) -> dict:
    state = _state(db)
    return {"synced_at": state.get("synced_at"), "error": state.get("error"), "refreshing": _busy(request),
            "total": db.scalar(select(func.count()).select_from(StoreItem))}


@router.get("/status")
async def status(request: Request, db: Session = Depends(get_db)):
    return _status(request, db)


@router.post("/refresh")
async def refresh(request: Request, db: Session = Depends(get_db)):
    last = _state(db).get("synced_at")
    recent = last and (utcnow() - utcnow().fromisoformat(last)).total_seconds() < MIN_REFRESH_S
    if not _busy(request) and not recent:
        request.app.state.store_task = asyncio.create_task(_refresh(request.app))
    return _status(request, db)


def _summary(item: StoreItem, install: StoreInstall | None) -> dict:
    return {"name": item.name, "title": item.title, "publisher": item.name.split("/")[0], "description": item.description,
            "version": item.version, "trust": mcp_store.TRUST[item.trust], "runs": item.runs, "needs_key": item.needs_key,
            "updated_at": as_utc(item.updated_at), "installed": install.version if install else None,
            "risk": mcp_store.review(item.data, mcp_store.spec_of(item.data))["risk"]}


@router.get("/mcp")
def browse(q: str = Query("", max_length=100), trust: Literal["", "official", "verified", "community"] = "",
           runs: Literal["", "local", "remote"] = "", needs_key: Literal["", "yes", "no"] = "",
           order: Literal["trusted", "updated", "name"] = "trusted", page: int = Query(1, ge=1, le=10_000),
           db: Session = Depends(get_db)):
    query = select(StoreItem)
    for word in q.split()[:6]:
        like = "%" + word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        query = query.where(or_(StoreItem.name.ilike(like, escape="\\"), StoreItem.title.ilike(like, escape="\\"),
                                StoreItem.description.ilike(like, escape="\\")))
    if trust:
        query = query.where(StoreItem.trust == {"official": 2, "verified": 1, "community": 0}[trust])
    if runs:
        query = query.where(StoreItem.runs == runs)
    if needs_key:
        query = query.where(StoreItem.needs_key == (needs_key == "yes"))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    sort = {"trusted": (StoreItem.trust.desc(), (StoreItem.runs != "").desc(), StoreItem.updated_at.desc()),
            "updated": (StoreItem.updated_at.desc(),), "name": (func.lower(StoreItem.title),)}[order]
    rows = db.scalars(query.order_by(*sort, StoreItem.name).offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)).all()
    mine = {i.name: i for i in db.scalars(select(StoreInstall))}
    return {"total": total, "page": page, "page_size": PAGE_SIZE, "items": [_summary(r, mine.get(r.name)) for r in rows]}


def _item(db: Session, name: str) -> StoreItem:
    item = db.get(StoreItem, name)
    if item is None:
        raise HTTPException(404, "That server is not in the catalogue")
    return item


@router.get("/mcp/item")
def detail(name: str = Query(max_length=200), db: Session = Depends(get_db)):
    item = _item(db, name)
    spec = mcp_store.spec_of(item.data)
    key = mcp_store.slug(item.name)
    repository = (item.data.get("repository") or {}).get("url") or ""
    return {**_summary(item, db.scalar(select(StoreInstall).where(StoreInstall.name == name))),
            **mcp_store.review(item.data, spec), "repository": repository if repository.startswith("https://") else None,
            "command": " ".join(spec["command"]) if spec and spec["type"] == "local" else None,
            "url": spec["url"] if spec and spec["type"] == "remote" else None,
            "variables": mcp_store.variables(key, spec) if spec else []}


def _installed(db: Session) -> list[dict]:
    latest = dict(db.execute(select(StoreItem.name, StoreItem.version)).all())
    return [{"id": i.id, "name": i.name, "key": i.key, "title": i.title, "version": i.version, "targets": i.targets,
             "enabled": i.enabled, "risk": i.risk, "runs": i.spec["type"], "installed_at": as_utc(i.installed_at),
             "update": latest.get(i.name) if latest.get(i.name) not in (None, i.version) else None,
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


def _spec_for(db: Session, name: str, accept_risk: bool) -> tuple[StoreItem, dict, str]:
    item = _item(db, name)
    spec = mcp_store.spec_of(item.data)
    if spec is None:
        raise HTTPException(422, "This server needs manual setup; the app cannot configure it safely.")
    checked = mcp_store.review(item.data, spec)
    if checked["risk"] == "high" and not accept_risk:
        raise HTTPException(409, {"message": "High risk: confirm to install it.", "reasons": checked["reasons"]})
    return item, spec, checked["risk"]


@router.post("/mcp/install")
def install(body: Install, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """Installs, or updates an installed server to the catalogue's version."""
    item, spec, risk = _spec_for(db, body.name, body.accept_risk)
    row = db.scalar(select(StoreInstall).where(StoreInstall.name == item.name))
    if row is None:
        taken = set(db.scalars(select(StoreInstall.key))) | opencode_sync.user_mcp_names(settings)
        base = key = mcp_store.slug(item.name)
        n = 2
        while key in taken:
            key, n = f"{base}-{n}", n + 1
        row = StoreInstall(name=item.name, key=key)
        db.add(row)
    row.title, row.version, row.spec, row.risk = item.title, item.version, spec, risk
    row.targets, row.enabled = sorted(set(body.targets)), True
    log(logger, logging.INFO, "mcp_installed", name=item.name, version=item.version, risk=risk)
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
