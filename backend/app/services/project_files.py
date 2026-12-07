"""Own bundles written into project folders (ADR-040).

Only files this app wrote are ever changed or deleted: each one is recorded with the sha256 of what was written.
A file that is already there and was not written here is a conflict and stays untouched, and a file the user edited
after it was written is left alone. Everything happens inside the projects folder mounted in the container; paths
that leave it (.., absolute, symlinks pointing out) are refused.
"""
import base64
import hashlib
import logging
import re
from pathlib import Path, PurePosixPath

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.logging_setup import log
from app.models import Bundle, BundleProject, StoreInstall
from app.services import library

logger = logging.getLogger("ocm.bundles")

EXCLUDE_START, EXCLUDE_END = "# >>> oc-manager bundles (written by OC Manager, do not edit)", "# <<< oc-manager bundles"
MAX_DIRS = 400


class ProjectError(ValueError):
    pass


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def enabled(settings: Settings) -> bool:
    return bool(settings.projects_host_dir) and settings.projects_dir.is_dir()


def relative(settings: Settings, typed: str) -> str:
    """A typed path (absolute as the user sees it, or relative to the projects folder) -> relative, checked."""
    text = typed.strip().replace("\\", "/").rstrip("/")
    host = settings.projects_host_dir.replace("\\", "/").rstrip("/")
    if not text:
        raise ProjectError("Write the path of the project.")
    if host and (text == host or text.startswith(host + "/")):
        text = text[len(host):].lstrip("/")
    elif text.startswith("/") or re.match(r"^[A-Za-z]:/", text) or text.startswith("~"):
        raise ProjectError(f"The project must be inside the projects folder ({settings.projects_host_dir}).")
    parts = PurePosixPath(text).parts
    if not parts or any(p in ("..", ".") for p in parts):
        raise ProjectError("Use a folder inside the projects folder, without '..'.")
    return "/".join(parts)


def folder(settings: Settings, rel: str) -> Path:
    """The real folder of a project, refusing anything outside the projects folder (symlinks included)."""
    root = settings.projects_dir.resolve()
    path = (root / rel).resolve()
    if path != root and root not in path.parents:
        raise ProjectError("That folder is outside the projects folder.")
    return path


def shown(settings: Settings, rel: str) -> dict:
    """How the user and OpenCode on each side write it."""
    host = settings.projects_host_dir.rstrip("/\\")
    full = f"{host}/{rel}" if rel else host
    windows = library.host_path(full)
    return {"path": rel, "full": full, "windows": windows if windows != full else None}


def browse(settings: Settings, rel: str) -> dict:
    """Subfolders of a folder inside the projects folder. Hidden folders and symlinks are not listed."""
    if not enabled(settings):
        raise ProjectError("No projects folder is set up. Run `oc-manager setup` and choose one.")
    rel = relative(settings, rel) if rel.strip() else ""
    here = folder(settings, rel)
    if not here.is_dir():
        raise ProjectError("That folder does not exist.")
    dirs = []
    for e in sorted(here.iterdir(), key=lambda p: p.name.lower()):
        if e.name.startswith(".") or e.is_symlink() or not e.is_dir():
            continue
        dirs.append({"name": e.name, "path": f"{rel}/{e.name}" if rel else e.name, "git": (e / ".git").exists()})
        if len(dirs) >= MAX_DIRS:
            break
    return {**shown(settings, rel), "parent": "/".join(rel.split("/")[:-1]) if rel else None,
            "git": (here / ".git").exists(), "dirs": dirs}


def _agent_for_opencode(files: list[dict]) -> str | None:
    """The agent as an OpenCode markdown file: the same description, prompt and denied tools as the global one."""
    agent = library.opencode_agent(files, "v1")
    if agent is None:
        return None
    head = {"description": agent["description"], "mode": agent["mode"]}
    if agent.get("permission"):
        head["permission"] = agent["permission"]
    return f"---\n{yaml.safe_dump(head, sort_keys=False, allow_unicode=True)}---\n\n{agent['prompt']}\n"


def desired(bundle: Bundle, rows: list[StoreInstall]) -> dict[str, bytes]:
    """Files a bundle puts in a project, by path relative to the project."""
    out: dict[str, bytes] = {}
    targets = set(bundle.targets)
    for row in rows:
        if not row.enabled:
            continue
        files = row.spec.get("files") or []
        if row.kind == "agent":
            if "opencode" in targets and (text := _agent_for_opencode(files)):
                out[f".opencode/agents/{row.key}.md"] = text.encode()
            if "claude-code" in targets:
                out[f".claude/agents/{row.key}.md"] = (library.main_file("agent", files).get("content") or "").encode()
        elif row.kind == "skill":
            # OpenCode also reads .claude/skills: with both apps, one copy there avoids seeing the skill twice.
            base = ".claude/skills" if "claude-code" in targets else ".opencode/skills" if "opencode" in targets else None
            for f in files if base else []:
                if library._safe(f["path"]):
                    data = f["content"].encode() if "content" in f else base64.b64decode(f["binary"])
                    out[f"{base}/{row.key}/{f['path']}"] = data
    return out


def rows_of(session: Session, bundle: Bundle) -> list[StoreInstall]:
    ids = [i for i in bundle.items if isinstance(i, int)]
    return list(session.scalars(select(StoreInstall).where(StoreInstall.id.in_(ids)).order_by(StoreInstall.key))) if ids else []


def plan(settings: Settings, bundle: Bundle, rows: list[StoreInstall], rel: str, written: dict | None = None) -> dict:
    """What adding (or refreshing) a project would write, and which files are in the way."""
    root = folder(settings, rel)
    if not root.is_dir():
        raise ProjectError("That folder does not exist.")
    written = written or {}
    files, conflicts = [], []
    for path in sorted(desired(bundle, rows)):
        target = root / path
        mine = path in written
        (files if mine or not target.exists() else conflicts).append(path)
    return {**shown(settings, rel), "files": files, "conflicts": conflicts, "git": (root / ".git").exists()}


def _inside(root: Path, rel: str) -> Path:
    path = root / rel
    real = path.resolve()
    if root not in real.parents:
        raise ProjectError(f"{rel} leads outside the project.")
    return path


def _prune(root: Path, path: Path) -> None:
    for parent in path.parents:
        if parent == root or root not in parent.parents:
            return
        try:
            parent.rmdir()   # only when empty
        except OSError:
            return


def _exclude(root: Path, paths: list[str]) -> None:
    """Lists the written files in .git/info/exclude so git ignores them, without touching .gitignore."""
    git = root / ".git"
    if not git.is_dir():
        return
    file = git / "info" / "exclude"
    text = file.read_text() if file.exists() else ""
    kept = re.sub(rf"\n?{re.escape(EXCLUDE_START)}.*?{re.escape(EXCLUDE_END)}\n?", "\n", text, flags=re.S).rstrip("\n")
    if paths:
        block = "\n".join([EXCLUDE_START, *(f"/{p}" for p in sorted(paths)), EXCLUDE_END])
        kept = f"{kept}\n{block}" if kept else block
    if kept or file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(f"{kept}\n" if kept else "")


def apply(settings: Settings, project: BundleProject, want: dict[str, bytes]) -> None:
    """Brings one project in line with `want`: writes, refreshes and removes only the files written here."""
    try:
        root = folder(settings, project.path)
    except ProjectError as exc:
        project.status, project.problems = "missing", [str(exc)]
        return
    if not root.is_dir():
        project.status, project.problems = "missing", ["The folder does not exist any more."]
        return
    written: dict = dict(project.written or {})
    problems: list[str] = []
    for rel, data in want.items():
        try:
            path = _inside(root, rel)
        except ProjectError as exc:
            problems.append(str(exc))
            continue
        if path.exists():
            current = _sha(path.read_bytes())
            if rel not in written and current != _sha(data):
                problems.append(f"{rel} already exists and is not from OC Manager: not written.")
                continue
            if rel in written and current not in (written[rel], _sha(data)):
                problems.append(f"{rel} was edited by hand: left as it is.")
                continue
        if not path.exists() or _sha(path.read_bytes()) != _sha(data):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        written[rel] = _sha(data)
    for rel in [r for r in written if r not in want]:
        path = root / rel
        try:
            _inside(root, rel)
        except ProjectError:
            written.pop(rel)
            continue
        if path.exists() and _sha(path.read_bytes()) != written[rel]:
            problems.append(f"{rel} was edited by hand: not deleted.")
        elif path.exists():
            path.unlink()
            _prune(root, path)
        written.pop(rel)
    project.written = written
    project.problems = problems
    project.status = "conflict" if problems else "ok"
    try:
        _exclude(root, list(written))
    except OSError as exc:
        project.problems = [*problems, f"Could not update .git/info/exclude: {type(exc).__name__}"]


def apply_all(session: Session, settings: Settings) -> None:
    """Every project of every bundle, after any change. A project bundle that is not installed writes nothing."""
    if not settings.projects_host_dir:
        return
    for bundle in session.scalars(select(Bundle)):
        rows = rows_of(session, bundle)
        want = desired(bundle, rows) if bundle.installed and bundle.scope == "projects" else {}
        for project in session.scalars(select(BundleProject).where(BundleProject.bundle_id == bundle.id)):
            try:
                apply(settings, project, want)
            except OSError as exc:
                project.status, project.problems = "conflict", [f"{type(exc).__name__}: {exc}"]
                log(logger, logging.WARNING, "bundle_project_failed", bundle=bundle.id, error=type(exc).__name__)


def clear(settings: Settings, project: BundleProject) -> None:
    """Removes what was written in one project (the project is being taken out of its bundle)."""
    if settings.projects_host_dir:
        apply(settings, project, {})
