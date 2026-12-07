"""Own bundles: groups of installed agents and skills, loaded everywhere or only in chosen projects (ADR-040)."""
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.logging_setup import log
from app.models import Bundle, BundleProject, StoreInstall
from app.security.auth import require_admin
from app.services import library, opencode_sync, project_files
from app.services.project_files import ProjectError

logger = logging.getLogger("ocm.bundles")
router = APIRouter(prefix="/api/bundles", tags=["bundles"], dependencies=[Depends(require_admin)])

Target = Literal["opencode", "claude-code"]


class BundleIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=500)
    scope: Literal["global", "projects"] = "global"
    targets: list[Target] = Field(min_length=1)
    items: list[int] = Field(default_factory=list, max_length=500)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("A name is needed")
        return v.strip()


class Project(BaseModel):
    path: str = Field(max_length=500)
    confirm: bool = False


def _bundle(db: Session, bundle_id: int) -> Bundle:
    b = db.get(Bundle, bundle_id)
    if b is None:
        raise HTTPException(404, "Bundle not found")
    return b


def _public(db: Session, settings: Settings, b: Bundle) -> dict:
    rows = project_files.rows_of(db, b)
    projects = db.scalars(select(BundleProject).where(BundleProject.bundle_id == b.id).order_by(BundleProject.path))
    item = lambda r: {"id": r.id, "kind": r.kind, "key": r.key, "title": r.title, "general": r.general, "enabled": r.enabled,
                      "description": _description(r)}
    return {"id": b.id, "name": b.name, "description": b.description, "scope": b.scope, "targets": b.targets,
            "installed": b.installed, "created_at": b.created_at,
            "agents": [item(r) for r in rows if r.kind == "agent"], "skills": [item(r) for r in rows if r.kind == "skill"],
            "projects": [{"id": p.id, **project_files.shown(settings, p.path), "status": p.status, "problems": p.problems,
                          "files": sorted(p.written or {})} for p in projects]}


def _description(r: StoreInstall) -> str:
    text = library.main_file(r.kind, r.spec.get("files") or []).get("content") or ""
    return str(library.frontmatter(text)[0].get("description") or "")[:300]


def _items(db: Session, ids: list[int]) -> list[int]:
    rows = {r.id: r for r in db.scalars(select(StoreInstall).where(StoreInstall.id.in_(ids)))} if ids else {}
    bad = [i for i in ids if i not in rows or rows[i].kind not in ("agent", "skill")]
    if bad:
        raise HTTPException(422, "Only installed agents and skills can go in a bundle.")
    return list(dict.fromkeys(ids))


def _listing(db: Session, settings: Settings) -> dict:
    return {"bundles": [_public(db, settings, b) for b in db.scalars(select(Bundle).order_by(Bundle.name))],
            "projects_folder": settings.projects_host_dir if project_files.enabled(settings) else None}


def _applied(db: Session, settings: Settings) -> dict:
    db.flush()
    result = opencode_sync.sync(db, settings)
    return {**_listing(db, settings), "sync_error": result.error or result.extra_error}


def _take(rows: list[StoreInstall]) -> None:
    """Installing a bundle installs what it holds: from then on the bundle decides whether it is loaded."""
    for r in rows:
        r.general, r.enabled = False, True


def _release(db: Session, b: Bundle, rows: list[StoreInstall]) -> None:
    """Items leaving a bundle that no other bundle holds go back to the general list, loaded only if they were."""
    others = {i for o in db.scalars(select(Bundle).where(Bundle.id != b.id)) for i in o.items}
    for r in rows:
        if not r.general and r.id not in others:
            r.general, r.enabled = True, r.enabled and b.installed


@router.get("")
def listing(db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    return {**_listing(db, settings), "sync_error": None}


@router.post("")
def create(body: BundleIn, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    if db.scalar(select(Bundle).where(Bundle.name == body.name)):
        raise HTTPException(409, "There is already a bundle with that name.")
    db.add(Bundle(name=body.name, description=body.description, scope=body.scope, targets=sorted(set(body.targets)),
                  items=_items(db, body.items), installed=False))
    log(logger, logging.INFO, "bundle_created", scope=body.scope, items=len(body.items))
    return _applied(db, settings)


@router.put("/{bundle_id}")
def edit(bundle_id: int, body: BundleIn, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    b = _bundle(db, bundle_id)
    if db.scalar(select(Bundle).where(Bundle.name == body.name, Bundle.id != b.id)):
        raise HTTPException(409, "There is already a bundle with that name.")
    b.name, b.description, b.scope, b.targets = body.name, body.description, body.scope, sorted(set(body.targets))
    before, items = project_files.rows_of(db, b), _items(db, body.items)
    added = set(items) - set(b.items)
    _release(db, b, [r for r in before if r.id not in items])
    b.items = items
    if b.installed:
        _take([r for r in project_files.rows_of(db, b) if r.id in added])
    return _applied(db, settings)


@router.post("/{bundle_id}/install")
def install(bundle_id: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    b = _bundle(db, bundle_id)
    b.installed = True
    _take(project_files.rows_of(db, b))
    return _applied(db, settings)


@router.post("/{bundle_id}/uninstall")
def uninstall(bundle_id: int, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    """Nothing it holds stays loaded, unless another installed bundle holds it too."""
    b = _bundle(db, bundle_id)
    b.installed = False
    for r in project_files.rows_of(db, b):
        r.general = False
    return _applied(db, settings)


@router.delete("/{bundle_id}")
def delete(bundle_id: int, remove_items: bool = False, db: Session = Depends(get_db),
           settings: Settings = Depends(get_app_settings)):
    """Takes its files out of every project, then deletes it. Its agents and skills stay installed, unless
    `remove_items`: then the ones that are neither general nor in another bundle are removed too."""
    b = _bundle(db, bundle_id)
    for p in db.scalars(select(BundleProject).where(BundleProject.bundle_id == b.id)):
        project_files.clear(settings, p)
        db.delete(p)
    db.flush()   # the projects go before the bundle they point to
    if remove_items:
        others = {i for o in db.scalars(select(Bundle).where(Bundle.id != b.id)) for i in o.items}
        for r in project_files.rows_of(db, b):
            if not r.general and r.id not in others:
                db.delete(r)
    else:
        _release(db, b, project_files.rows_of(db, b))
    db.delete(b)
    return _applied(db, settings)


@router.get("/browse")
def browse(path: str = "", settings: Settings = Depends(get_app_settings)):
    try:
        return project_files.browse(settings, path)
    except ProjectError as exc:
        raise HTTPException(404 if "No projects folder" in str(exc) else 422, str(exc)) from exc


def _checked(settings: Settings, typed: str) -> str:
    if not project_files.enabled(settings):
        raise HTTPException(409, "No projects folder is set up. Run `oc-manager setup` and choose one.")
    try:
        return project_files.relative(settings, typed)
    except ProjectError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/{bundle_id}/projects/preview")
def preview(bundle_id: int, body: Project, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    b = _bundle(db, bundle_id)
    rel = _checked(settings, body.path)
    try:
        return project_files.plan(settings, b, project_files.rows_of(db, b), rel)
    except ProjectError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/{bundle_id}/projects")
def add_project(bundle_id: int, body: Project, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    b = _bundle(db, bundle_id)
    rel = _checked(settings, body.path)
    if not body.confirm:
        raise HTTPException(409, "Review the files first and confirm.")
    try:
        project_files.plan(settings, b, [], rel)   # the folder exists and is inside
    except ProjectError as exc:
        raise HTTPException(422, str(exc)) from exc
    if db.scalar(select(BundleProject).where(BundleProject.bundle_id == b.id, BundleProject.path == rel)):
        raise HTTPException(409, "That project is already in this bundle.")
    db.add(BundleProject(bundle_id=b.id, path=rel, status="ok", problems=[], written={}))
    b.scope = "projects"
    return _applied(db, settings)


@router.delete("/{bundle_id}/projects/{project_id}")
def remove_project(bundle_id: int, project_id: int, db: Session = Depends(get_db),
                   settings: Settings = Depends(get_app_settings)):
    p = db.get(BundleProject, project_id)
    if p is None or p.bundle_id != bundle_id:
        raise HTTPException(404, "Project not found")
    project_files.clear(settings, p)
    db.delete(p)
    return _applied(db, settings)
