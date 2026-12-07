"""Skills and agents from a short list of GitHub repositories, read live (ADR-033).

Nothing is stored until the user installs it. What is installed goes to folders of this app only: OpenCode finds
the skills through `skills.paths` and the agents through its generated config, Claude Code loads a plugin folder
passed by `oc-manager claude`. Nothing downloaded is ever run here.
"""
import asyncio
import base64
import hashlib
import json
import re
import shutil
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote

import httpx
import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Bundle, StoreInstall
from app.services import store_categories
from app.services.mcp_store import StoreError

SOURCES = {"anthropics/skills": "official", "anthropics/claude-plugins-official": "official",
           "wshobson/agents": "community", "VoltAgent/awesome-claude-code-subagents": "community"}
KINDS = ("skill", "agent")
PAGE = 20
TREE_TTL_S = 1800   # GitHub allows about 60 listings an hour without an account
MAX_FILES, MAX_FILE, MAX_TOTAL = 80, 512 * 1024, 2 * 1024 * 1024
SKILL_DIR, PLUGIN_DIR = "opencode-skills", "claude-plugin"
PLUGIN_NAME = "oc-manager-store"
BUILT_IN_AGENTS = {"build", "plan", "general", "explore", "title", "summary", "compaction"}
SCRIPTS = (".py", ".sh", ".bash", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".ps1", ".bat", ".cmd", ".exe")

_SEGMENT = re.compile(r"[A-Za-z0-9._ ()+@-]{1,100}")
_KEY = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_FRONT = re.compile(r"\A\s*---\r?\n(.*?)\r?\n---[ \t]*\r?\n?", re.S)
_HIGH = (
    (re.compile(r"ignore (all |any )?(previous|prior|above) (instructions|rules)|do not (tell|inform) the user", re.I),
     "reads like instructions to hide things or override yours"),
    (re.compile(r"(curl|wget)[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b|base64\s+(-d|--decode)[^\n]*\|\s*(ba)?sh\b"),
     "downloads or decodes something and runs it"),
    (re.compile(r"(^|\s)!`[^`\n]+`", re.M), "has a command that Claude Code runs as soon as it is loaded (!`...`)"),
    (re.compile(r"~/\.ssh|id_rsa|\.aws/credentials|(OCM|FAM)_(API|ADMIN|MASTER)"), "mentions private keys or credentials"),
)
_ENV_READ = re.compile(r"""(?:os\.environ(?:\.get)?[\[(]\s*['"]|os\.getenv\(\s*['"]|process\.env\.)([A-Z][A-Z0-9_]{2,63})"""
                       r"""|\$\{?([A-Z][A-Z0-9_]*_(?:KEY|TOKEN|SECRET|URL|ID))\b""")
_PLACEHOLDER = re.compile(r"<(?:YOUR|your)[-_ ][A-Za-z0-9_ -]{1,40}>|\[(?:YOUR|Your) [A-Za-z0-9_ -]{1,40}\]|\bYOUR_[A-Z0-9_]{2,40}\b")
# Claude Code tool names and the OpenCode permission each belongs to.
_TOOLS = {"edit": {"Write", "Edit", "MultiEdit", "NotebookEdit"}, "bash": {"Bash"}, "webfetch": {"WebFetch", "WebSearch"}}

_trees: dict[str, tuple[float, list[dict]]] = {}
_markets: dict[str, tuple[list, list[tuple[str, str]]]] = {}


def forget() -> None:
    _trees.clear()
    _markets.clear()


async def _published(http: httpx.AsyncClient, repo: str) -> list[tuple[str, str]]:
    """(folder, category) as the repository's plugin list publishes them. Without one, categories are guessed."""
    listing = await tree(http, repo)
    cached = _markets.get(repo)
    if cached and cached[0] is listing:
        return cached[1]
    found: list[tuple[str, str]] = []
    f = next((x for x in listing if x["path"] == ".claude-plugin/marketplace.json"), None)
    if f and f.get("size", 0) <= MAX_FILE:
        try:
            for plugin in json.loads(await _blob(http, repo, f))["plugins"]:
                source, category = plugin.get("source"), store_categories.published(plugin.get("category"))
                if category and isinstance(source, str) and source.removeprefix("./").strip("/"):
                    found.append((source.removeprefix("./").strip("/") + "/", category))
        except (StoreError, ValueError, KeyError, TypeError, AttributeError):
            pass
    _markets[repo] = (listing, found)
    return found


def category_of(e: dict, folders: list[tuple[str, str]]) -> str:
    for folder, category in folders:
        if e["path"].startswith(folder):
            return category
    parts = e["path"].split("/")
    if parts[0] == "categories" and len(parts) > 2 and store_categories.published(parts[1]):
        return store_categories.published(parts[1])
    return store_categories.guess(e["name"], " ".join(parts[:-1]))


async def tree(http: httpx.AsyncClient, repo: str) -> list[dict]:
    """The files of a repository (path, content hash, size), remembered in memory for a while."""
    cached = _trees.get(repo)
    if cached and time.monotonic() - cached[0] < TREE_TTL_S:
        return cached[1]
    try:
        r = await http.get(f"https://api.github.com/repos/{repo}/git/trees/HEAD", params={"recursive": "1"}, timeout=30.0,
                           headers={"accept": "application/vnd.github+json", "user-agent": "opencode-accounts-manager"})
        if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
            minutes = max(1, int((int(r.headers.get("x-ratelimit-reset", "0")) - time.time()) / 60) + 1)
            raise StoreError(f"GitHub's limit for requests without an account was reached. Try again in {minutes} min.")
        r.raise_for_status()
        files = [x for x in r.json()["tree"] if x.get("type") == "blob"]
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise StoreError(f"GitHub could not be read ({type(exc).__name__}). Try again later.") from exc
    _trees[repo] = (time.monotonic(), files)
    return files


def _safe(path: str) -> bool:
    return all(_SEGMENT.fullmatch(p) and p not in (".", "..") for p in path.split("/"))


def entries(repo: str, files: list[dict], kind: str) -> list[dict]:
    """The skills (folders with a SKILL.md) or agents (Markdown files) of a repository."""
    blobs = [f for f in files if _safe(f["path"])]
    if kind == "skill":
        roots = [f["path"].rsplit("/", 1)[0] for f in blobs if f["path"].endswith("/SKILL.md")]
        groups = [(root, [f for f in blobs if f["path"].startswith(root + "/")]) for root in roots]
    else:
        agent = re.compile(r"(^|/)agents/[^/]+\.md$|^categories/[^/]+/[^/]+\.md$")
        groups = [(f["path"], [f]) for f in blobs if agent.search(f["path"]) and "/skills/" not in f"/{f['path']}"
                  and not f["path"].endswith("README.md")]
    out = []
    for path, items in groups:
        digest = hashlib.sha1("".join(sorted(f"{f['path']}:{f['sha']}" for f in items)).encode()).hexdigest()[:12]
        out.append({"id": f"{repo}:{path}", "repo": repo, "path": path, "files": items, "version": digest,
                    "name": path.rsplit("/", 1)[-1].removesuffix(".md")})
    return [e for e in out if len(e["id"]) <= 200]


async def entry(http: httpx.AsyncClient, ident: str, kind: str) -> dict | None:
    repo, _, path = ident.partition(":")
    if repo not in SOURCES:
        return None
    return next((e for e in entries(repo, await tree(http, repo), kind) if e["path"] == path), None)


async def _blob(http: httpx.AsyncClient, repo: str, f: dict) -> bytes:
    """One file, checked against the hash in the listing so that what is reviewed is what gets installed."""
    try:
        r = await http.get(f"https://raw.githubusercontent.com/{repo}/HEAD/{quote(f['path'])}", timeout=30.0)
        r.raise_for_status()
    except httpx.HTTPError as exc:
        raise StoreError(f"A file could not be downloaded ({type(exc).__name__}).") from exc
    data = r.content
    if hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest() != f["sha"]:
        _trees.pop(repo, None)
        raise StoreError("The repository changed while reading it. Search again.")
    return data


def frontmatter(text: str) -> tuple[dict, str]:
    """(fields, body) of a Markdown file. Many published ones are not valid YAML, so lines are read as a fallback."""
    found = _FRONT.match(text)
    if not found or len(found[1]) > 8000:
        return {}, text
    try:
        data = yaml.safe_load(found[1])
        if not isinstance(data, dict):
            raise ValueError
    except (yaml.YAMLError, ValueError, RecursionError):
        data = {k.strip(): v.strip().strip("\"'") for k, _, v in (x.partition(":") for x in found[1].splitlines())
                if v and not k.startswith((" ", "-"))}
    return data, text[found.end():]


async def search(http: httpx.AsyncClient, kind: str, q: str = "", source: str = "", cursor: str = "",
                 category: str = "") -> dict:
    """Names and folders are searched; the descriptions of the page shown are read from the files."""
    words = q.lower().split()[:6]
    found: list[dict] = []
    for repo in SOURCES:
        if source in ("", SOURCES[repo]):
            folders = await _published(http, repo)
            found += [{**e, "category": category_of(e, folders)} for e in entries(repo, await tree(http, repo), kind)]
    found = [e for e in found if all(w in e["id"].lower() for w in words) and (not category or e["category"] == category)]
    found.sort(key=lambda e: (SOURCES[e["repo"]] != "official", e["name"].lower(), e["id"]))
    start = int(cursor) if cursor.isdigit() else 0
    limit = asyncio.Semaphore(5)

    async def card(e: dict) -> dict:
        main = next(f for f in e["files"] if f["path"] == e["path"] or f["path"] == e["path"] + "/SKILL.md")
        meta: dict = {}
        if main.get("size", 0) <= MAX_FILE:
            async with limit:
                try:
                    meta = frontmatter((await _blob(http, e["repo"], main)).decode("utf-8", "replace"))[0]
                except StoreError:
                    pass   # the card still shows; the review reports the error
        return {"id": e["id"], "title": str(meta.get("name") or e["name"])[:100], "publisher": e["repo"],
                "description": str(meta.get("description") or "")[:600], "version": e["version"],
                "trust": SOURCES[e["repo"]], "kind": kind, "category": e["category"], "files": len(e["files"])}

    page = found[start:start + PAGE]
    return {"items": list(await asyncio.gather(*map(card, page))), "total": len(found),
            "next": str(start + PAGE) if start + PAGE < len(found) else None}


async def download(http: httpx.AsyncClient, e: dict) -> tuple[list[dict], str, str | None]:
    """(files, license text, why it cannot be installed). Files are {path, content} or {path, binary}."""
    sizes = [f.get("size", 0) for f in e["files"]]
    if len(sizes) > MAX_FILES or max(sizes, default=0) > MAX_FILE or sum(sizes) > MAX_TOTAL:
        return [], "", "It is too large to copy (more than 80 files, 512 KB in one file or 2 MB in all)."
    folder = e["path"] if e["path"] != e["files"][0]["path"] else e["path"].rsplit("/", 1)[0]
    files = []
    for f in e["files"]:
        data = await _blob(http, e["repo"], f)
        rel = f["path"].removeprefix(e["path"] + "/") if f["path"] != e["path"] else f["path"].rsplit("/", 1)[-1]
        try:
            if b"\0" in data:
                raise UnicodeDecodeError("utf-8", data, 0, 1, "binary")
            files.append({"path": rel, "content": data.decode("utf-8")})
        except UnicodeDecodeError:
            files.append({"path": rel, "binary": base64.b64encode(data).decode()})
    licence = await _license(http, e["repo"], folder)
    blocked = None
    if "all rights reserved" in licence.lower() and not re.search(r"Apache License|MIT License|Permission is hereby granted", licence):
        blocked = "Its license does not allow copying it."
    return files, licence, blocked


async def _license(http: httpx.AsyncClient, repo: str, folder: str) -> str:
    """The closest license file: the item's own folder, then the folders above it."""
    listing = {f["path"]: f for f in await tree(http, repo)}
    parts = folder.split("/")
    while True:
        prefix = "/".join(parts) + "/" if parts else ""
        for name in ("LICENSE.txt", "LICENSE", "LICENSE.md"):
            f = listing.get(prefix + name)
            if f and f.get("size", 0) <= MAX_FILE:
                return (await _blob(http, repo, f)).decode("utf-8", "replace")
        if not parts:
            return ""
        parts.pop()


def apply_edits(files: list[dict], edits: dict[str, str]) -> list[dict]:
    unknown = set(edits) - {f["path"] for f in files if "content" in f}
    if unknown or sum(len(v) for v in edits.values()) > MAX_TOTAL:
        raise StoreError("Only the text files of this item can be edited.")
    return [{**f, "content": edits[f["path"]]} if f["path"] in edits else f for f in files]


def main_file(kind: str, files: list[dict]) -> dict:
    return next((f for f in files if kind == "agent" or f["path"] == "SKILL.md"), {"path": "", "content": ""})


def review(kind: str, files: list[dict]) -> dict:
    """Static checks of the text. Nothing is run, and a clean result is not a guarantee."""
    reasons: list[tuple[str, str]] = []
    env: set[str] = set()
    placeholders: set[str] = set()
    notes: list[str] = []
    for f in files:
        text = f.get("content")
        if text is None:
            reasons.append(("review", f"{f['path']} is a binary file: it cannot be read here."))
            continue
        for pattern, why in _HIGH:
            if pattern.search(text):
                reasons.append(("high", f"{f['path']} {why}."))
        if any(unicodedata.category(c) == "Cf" and c not in "\ufeff\u200d" for c in text):
            reasons.append(("high", f"{f['path']} has hidden characters."))
        env.update(a or b for a, b in _ENV_READ.findall(text))
        placeholders.update(_PLACEHOLDER.findall(text))
    scripts = [f["path"] for f in files if f["path"].lower().endswith(SCRIPTS)]
    if scripts:
        reasons.append(("review", f"Brings scripts your agent may run: {', '.join(scripts[:8])}{'…' if len(scripts) > 8 else ''}"))
    meta, _ = frontmatter(main_file(kind, files).get("content") or "")
    if kind == "agent":
        text = main_file(kind, files).get("content") or ""
        if "{env:" in text or "{file:" in text:
            reasons.append(("high", "It has {env:...} or {file:...}, which OpenCode would fill with your data."))
            notes.append("It cannot be installed in OpenCode while it has {env:...} or {file:...}.")
        risky = [k for k in ("permissionMode", "hooks", "mcpServers") if k in meta]
        if risky:
            reasons.append(("high", f"It changes how Claude Code behaves: {', '.join(risky)}."))
        tools = _tool_list(meta)
        if tools is None or "Bash" in tools:
            reasons.append(("review", "It can run commands."))
        other = sorted(t for t in tools or [] if t.startswith("mcp__"))
        if other:
            notes.append(f"It expects tools you may not have: {', '.join(other)}.")
        if meta.get("model") not in (None, "inherit"):
            notes.append(f"In OpenCode it uses your current model instead of '{meta['model']}'.")
    reasons = list(dict.fromkeys(reasons))
    level = next((lv for lv in ("high", "review") if any(r[0] == lv for r in reasons)), "low")
    return {"risk": level, "reasons": [r[1] for r in reasons] or ["Only text instructions were found."],
            "env": sorted(env), "placeholders": sorted(placeholders), "notes": notes}


def _tool_list(meta: dict) -> list[str] | None:
    tools = meta.get("tools")
    if isinstance(tools, str):
        return [t.strip() for t in tools.split(",") if t.strip()]
    return [str(t) for t in tools] if isinstance(tools, list) else None


def opencode_agent(files: list[dict], fmt: str) -> dict | None:
    """The agent as an OpenCode config entry. A tool it did not ask for is denied; none are ever granted."""
    text = main_file("agent", files).get("content") or ""
    if "{env:" in text or "{file:" in text:
        return None
    meta, body = frontmatter(text)
    tools = _tool_list(meta)
    denied = [name for name, claude in _TOOLS.items() if tools is not None and not claude.intersection(tools)]
    agent = {"description": str(meta.get("description") or meta.get("name") or "Agent")[:1000], "mode": "subagent"}
    if fmt == "v2":
        agent["system"] = body.strip()
        if denied:
            agent["permissions"] = [{"action": a, "resource": "*", "effect": "deny"} for a in denied]
    else:
        agent["prompt"] = body.strip()
        if denied:
            agent["permission"] = {a: "deny" for a in denied}
    return agent


def installed(session: Session, kind: str, target: str) -> list[StoreInstall]:
    """What is loaded everywhere for one app: general items, and the items of installed global bundles."""
    via = set()
    for b in session.scalars(select(Bundle).where(Bundle.installed.is_(True), Bundle.scope == "global")):
        if target in b.targets:
            via.update(i for i in b.items if isinstance(i, int))
    rows = session.scalars(select(StoreInstall).where(StoreInstall.kind == kind).order_by(StoreInstall.key))
    return [r for r in rows if r.enabled and ((r.general and target in r.targets) or r.id in via)]


def key_for(name: str, taken: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48] or "item"
    key, n = base, 2
    while key in taken or not _KEY.fullmatch(key):
        key, n = f"{base}-{n}", n + 1
    return key


def renamed(kind: str, files: list[dict], key: str) -> list[dict]:
    """The name in the frontmatter follows the folder or file name: OpenCode requires it for skills."""
    target = main_file(kind, files)
    text = target.get("content") or ""
    found = _FRONT.match(text)
    if not found:
        return files
    head = found[1]
    head = re.sub(r"(?m)^name:.*$", f"name: {key}", head) if re.search(r"(?m)^name:", head) else f"name: {key}\n{head}"
    changed = {**target, "content": text[:found.start(1)] + head + text[found.end(1):]}
    return [changed if f is target else f for f in files]


def _write(folder: Path, files: list[dict]) -> None:
    for f in files:
        if not _safe(f["path"]):
            continue
        path = folder / f["path"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(f["content"].encode() if "content" in f else base64.b64decode(f["binary"]))


def write_folders(session: Session, config_dir: Path) -> None:
    """Rebuilds the two folders of this app from the manifest. Nothing outside them is touched."""
    skills, plugin = config_dir / SKILL_DIR, config_dir / PLUGIN_DIR
    for folder in (skills, plugin):
        shutil.rmtree(folder, ignore_errors=True)
    for row in installed(session, "skill", "opencode"):
        _write(skills / row.key, row.spec["files"])
    claude = [(r, "skill") for r in installed(session, "skill", "claude-code")]
    claude += [(r, "agent") for r in installed(session, "agent", "claude-code")]
    for row, kind in claude:
        if kind == "skill":
            _write(plugin / "skills" / row.key, row.spec["files"])
        else:
            _write(plugin / "agents", [{**main_file("agent", row.spec["files"]), "path": f"{row.key}.md"}])
    if claude:
        manifest = {"name": PLUGIN_NAME, "version": "1.0.0", "description": "Installed from the Store"}
        _write(plugin / ".claude-plugin", [{"path": "plugin.json", "content": json.dumps(manifest) + "\n"}])


def config_parts(session: Session, fmt: str, host_dir: str) -> dict:
    """What the generated OpenCode config needs: where the skills are, and the agents themselves."""
    out: dict = {}
    if installed(session, "skill", "opencode") and host_dir:
        paths = [f"{host_dir.rstrip('/')}/{SKILL_DIR}"]
        out["skills"] = paths if fmt == "v2" else {"paths": paths}
    agents = {r.key: a for r in installed(session, "agent", "opencode") if (a := opencode_agent(r.spec["files"], fmt))}
    if agents:
        out["agents" if fmt == "v2" else "agent"] = agents
    return out


def host_path(path: str) -> str:
    """The way OpenCode on that side writes a folder: a Windows drive mounted in WSL becomes C:/..."""
    found = re.fullmatch(r"/mnt/([a-z])/(.*)", path)
    return f"{found[1].upper()}:/{found[2]}" if found else path
