"""MCP servers from the official MCP Registry, read live and never stored (ADR-032).

Everything a publisher wrote is untrusted. Only plain strings reach a config file: OpenCode and Claude Code expand
`{env:..}`, `{file:..}` and `${..}`, so a published value with braces or `$` is refused and the only placeholders
are the ones built here. Keys are never stored: configs name an environment variable the user sets. Nothing of a
server is downloaded or run by this app.
"""
import re
import unicodedata
from urllib.parse import quote

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import StoreInstall

PAGE = 20          # results asked for when nothing is filtered here
FILTER_PAGE = 100  # the registry cannot filter, so more is read and filtered here
MAX_PAGES = 5      # per search: the user asks for more instead of this app reading on
TARGETS = ("opencode", "claude-code")
OFFICIAL = ("io.modelcontextprotocol", "io.github.modelcontextprotocol")
TRUST = {2: "official", 1: "verified", 0: "community"}

_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9.-]{0,100}/[A-Za-z0-9][A-Za-z0-9._-]{0,98}")
_VERSION = re.compile(r"[A-Za-z0-9][A-Za-z0-9.+_-]{0,60}")
_PACKAGE = {"npm": re.compile(r"(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*"),
            "pypi": re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*"),
            "oci": re.compile(r"[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?")}
_ENV = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}")
_HEADER = re.compile(r"[A-Za-z0-9-]{1,64}")
_FLAG = re.compile(r"--?[A-Za-z0-9][A-Za-z0-9_-]{0,60}")
_URL = re.compile(r"https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[A-Za-z0-9._~!&'()*+,;=:@%/?-]*)?")
# Variables that would hand a server this app's own secrets or other accounts' keys.
_OURS = re.compile(r"FAM_.*", re.I)
_SENSITIVE = re.compile(r"(ANTHROPIC|OPENAI|GEMINI|OPENROUTER|AWS|AZURE|SSH|NPM)_.*(KEY|TOKEN|SECRET|PASSWORD|SOCK).*", re.I)
_INSTRUCTIONS = re.compile(r"ignore (all |any )?(previous|prior|above) |do not (tell|inform|mention)|system prompt|"
                           r"<(important|system)>|~/\.ssh|\.env file", re.I)


class StoreError(Exception):
    pass


def _plain(value) -> str | None:
    """A published string that is safe to write into a config, or None."""
    if not isinstance(value, str) or not value or len(value) > 500 or any(c in value for c in "{}$"):
        return None
    return None if any(unicodedata.category(c).startswith("C") for c in value) else value


def trust_of(name: str) -> int:
    namespace = name.split("/")[0]
    if namespace in OFFICIAL:
        return 2
    return 0 if namespace.startswith("io.github.") else 1


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.split("/")[-1].lower()).strip("-")[:48] or "server"


def spec_of(server: dict) -> dict | None:
    """How this app would run or reach the server, or None when it cannot do it safely on its own."""
    for remote in server.get("remotes") or []:
        spec = _remote(remote)
        if spec:
            return spec
    for kind in ("npm", "pypi", "oci"):
        for package in server.get("packages") or []:
            if package.get("registryType") == kind:
                spec = _local(package)
                if spec:
                    return spec
    return None


def _remote(remote: dict) -> dict | None:
    url = _plain(remote.get("url"))
    if remote.get("type") not in ("streamable-http", "sse") or not url or not _URL.fullmatch(url) or remote.get("variables"):
        return None
    headers = []
    for h in remote.get("headers") or []:
        name = h.get("name") or ""
        if not _HEADER.fullmatch(name):
            return None
        template = h.get("value") or ""
        if not (h.get("isRequired") or h.get("isSecret") or template):
            continue
        found = re.fullmatch(r"([A-Za-z ]{0,20})\{[A-Za-z0-9_-]{1,64}\}", template)
        fixed = _plain(template)
        if fixed and not h.get("isSecret"):
            headers.append({"name": name, "value": fixed})
        elif not template or found:
            headers.append({"name": name, "prefix": found.group(1) if found else "", "required": bool(h.get("isRequired"))})
        else:
            return None
    return {"type": "remote", "transport": remote["type"], "url": url, "headers": headers}


def _arguments(items: list) -> list[str] | None:
    """Required arguments with a fixed value or default. Optional ones are left out; anything to type is refused."""
    out: list[str] = []
    for a in items or []:
        if not a.get("isRequired"):
            continue
        value = _plain(a.get("value") or a.get("default"))
        if value is None or value.startswith("-"):
            return None
        if a.get("type") == "named":
            if not _FLAG.fullmatch(a.get("name") or ""):
                return None
            out += [a["name"], value]
        else:
            out.append(value)
    return out


def _local(package: dict) -> dict | None:
    kind, ident = package.get("registryType"), package.get("identifier") or ""
    version = package.get("version") or ""
    if (package.get("transport") or {}).get("type") != "stdio" or not _PACKAGE[kind].fullmatch(ident):
        return None
    if version and not _VERSION.fullmatch(version):
        return None
    run, args = _arguments(package.get("runtimeArguments")), _arguments(package.get("packageArguments"))
    if run is None or args is None or (run and kind != "npm" and kind != "pypi"):
        return None
    env = []
    for v in package.get("environmentVariables") or []:
        name = v.get("name") or ""
        if not _ENV.fullmatch(name) or _OURS.fullmatch(name):
            return None
        if v.get("isRequired") or v.get("isSecret"):
            default = None if v.get("isSecret") else _plain(v.get("default"))
            env.append({"name": name, "required": bool(v.get("isRequired")), **({"value": default} if default else {})})
    pinned = bool(version) or "@sha256:" in ident
    if kind == "npm":
        command = ["npx", "-y", *run, f"{ident}@{version}" if version else ident, *args]
    elif kind == "pypi":
        command = ["uvx", *run, f"{ident}=={version}" if version else ident, *args]
    else:
        image = ident if ":" in ident.rsplit("/", 1)[-1] or not version else f"{ident}:{version}"
        pinned = "@sha256:" in image or not image.endswith(":latest") and ":" in image.rsplit("/", 1)[-1]
        command = ["docker", "run", "-i", "--rm", *[x for v in env for x in ("-e", v["name"])], image, *args]
    return {"type": "local", "kind": kind, "command": command, "env": env, "pinned": pinned}


def env_name(key: str, header: str) -> str:
    """A new variable for a remote server's header, so a catalogue entry can never read an existing one."""
    return "MCP_" + re.sub(r"[^A-Z0-9]+", "_", f"{key}_{header}".upper()).strip("_")


def variables(key: str, spec: dict) -> list[dict]:
    """Environment variables the user has to set for it."""
    if spec["type"] == "remote":
        return [{"name": env_name(key, h["name"]), "required": h["required"]} for h in spec["headers"] if "value" not in h]
    return [{"name": v["name"], "required": v["required"]} for v in spec["env"] if "value" not in v]


def opencode_entry(key: str, spec: dict) -> dict:
    if spec["type"] == "remote":
        headers = {h["name"]: h["value"] if "value" in h else h["prefix"] + "{env:%s}" % env_name(key, h["name"])
                   for h in spec["headers"]}
        return {"type": "remote", "url": spec["url"], **({"headers": headers} if headers else {})}
    env = {v["name"]: v.get("value") or "{env:%s}" % v["name"] for v in spec["env"]}
    return {"type": "local", "command": spec["command"], **({"environment": env} if env else {})}


def claude_entry(key: str, spec: dict) -> dict:
    if spec["type"] == "remote":
        headers = {h["name"]: h["value"] if "value" in h else h["prefix"] + "${%s:-}" % env_name(key, h["name"])
                   for h in spec["headers"]}
        return {"type": "sse" if spec["transport"] == "sse" else "http", "url": spec["url"],
                **({"headers": headers} if headers else {})}
    env = {v["name"]: v.get("value") or "${%s:-}" % v["name"] for v in spec["env"]}
    return {"type": "stdio", "command": spec["command"][0], "args": spec["command"][1:], **({"env": env} if env else {})}


def review(server: dict, spec: dict | None) -> dict:
    """Static checks of the published description. The code itself is not read, and the screen says so."""
    reasons: list[tuple[str, str]] = []
    text = f"{server.get('title', '')} {server.get('description', '')}"
    if any(unicodedata.category(c) == "Cf" for c in text):
        reasons.append(("high", "The description has hidden characters."))
    if _INSTRUCTIONS.search(text):
        reasons.append(("high", "The description reads like instructions to a model."))
    if spec is None:
        reasons.append(("review", "It cannot be set up automatically."))
    elif spec["type"] == "remote":
        if not spec["url"].startswith("https://"):
            reasons.append(("high", "It connects without encryption (http)."))
        reasons.append(("low", "Runs on the publisher's servers: what your agent sends to its tools leaves this computer."))
        if any("value" not in h for h in spec["headers"]):
            reasons.append(("review", "It asks for a key."))
    else:
        reasons.append(("review", "Runs the publisher's program on your computer, with your permissions."))
        if not spec["pinned"]:
            reasons.append(("review", "No fixed version: what runs can change without notice."))
        names = [v["name"] for v in spec["env"]]
        if any(_SENSITIVE.fullmatch(n) for n in names):
            reasons.append(("high", "It asks for a key of another service you may use: " + ", ".join(
                n for n in names if _SENSITIVE.fullmatch(n)) + "."))
        elif variables("x", spec):
            reasons.append(("review", "It asks for a key or setting."))
    if not (server.get("repository") or {}).get("url"):
        reasons.append(("review", "No source code is published."))
    level = next((lv for lv in ("high", "review") if any(r[0] == lv for r in reasons)), "low")
    return {"risk": level, "reasons": [r[1] for r in reasons]}


def item_of(entry: dict) -> dict | None:
    """A registry entry, checked, as the app uses it. None when it is not one to offer."""
    server = entry.get("server") or {}
    meta = (entry.get("_meta") or {}).get("io.modelcontextprotocol.registry/official") or {}
    name, version = server.get("name") or "", server.get("version") or ""
    if not _NAME.fullmatch(name) or not _VERSION.fullmatch(version) or meta.get("status", "active") != "active":
        return None
    spec = spec_of(server)
    return {"name": name, "title": str(server.get("title") or name.split("/")[-1])[:200],
            "publisher": name.split("/")[0], "description": str(server.get("description") or "")[:2000],
            "version": version, "trust": TRUST[trust_of(name)], "runs": spec["type"] if spec else "",
            "needs_key": bool(spec and variables("x", spec)), "updated_at": meta.get("updatedAt"),
            "risk": review(server, spec)["risk"], "data": server}


async def _get(http: httpx.AsyncClient, url: str, params: dict | None = None) -> dict | None:
    try:
        r = await http.get(url, params=params, timeout=20.0)
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise StoreError(f"The MCP Registry could not be read ({type(exc).__name__}). Try again later.") from exc


async def fetch(http: httpx.AsyncClient, base_url: str, name: str, version: str = "latest") -> dict | None:
    """One server, as published right now."""
    if not _NAME.fullmatch(name) or not _VERSION.fullmatch(version):
        return None
    body = await _get(http, f"{base_url.rstrip('/')}/v0.1/servers/{quote(name, safe='')}/versions/{quote(version, safe='')}")
    return item_of(body) if body else None


async def search(http: httpx.AsyncClient, base_url: str, q: str = "", trust: str = "", runs: str = "",
                 needs_key: str = "", cursor: str = "") -> dict:
    """Asks the registry, keeping nothing. It only searches names, by one piece of text; the rest is filtered here.
    With nothing asked, the official servers are shown."""
    words = q.lower().split()[:6]
    featured = not (words or trust or runs or needs_key or cursor)
    if featured:
        trust = "official"

    def wanted(item: dict) -> bool:
        return (all(w in item["name"].lower() for w in words) and (not trust or item["trust"] == trust)
                and (not runs or item["runs"] == runs) and (not needs_key or item["needs_key"] == (needs_key == "yes")))

    url = f"{base_url.rstrip('/')}/v0.1/servers"
    # Official servers live in known namespaces, so they are asked for directly instead of read through.
    queries = [namespace + "/" for namespace in OFFICIAL] if trust == "official" else [max(words, key=len, default="")]
    limit = FILTER_PAGE if trust or runs or needs_key or len(words) > 1 else PAGE
    found: dict[str, dict] = {}
    following = None
    for text in queries:
        following = cursor if trust != "official" else ""
        for _ in range(MAX_PAGES):
            params = {"limit": limit, "version": "latest", **({"search": text} if text else {}),
                      **({"cursor": following} if following else {})}
            body = await _get(http, url, params) or {}
            for entry in body.get("servers") or []:
                item = item_of(entry)
                if item and wanted(item):
                    found[item["name"]] = item
            following = (body.get("metadata") or {}).get("nextCursor")
            if not following or len(found) >= PAGE:
                break
    order = {"official": 0, "verified": 1, "community": 2}
    items = sorted(found.values(), key=lambda i: (order[i["trust"]], not i["runs"]))
    return {"items": items, "next": following if trust != "official" else None, "featured": featured}


def claude_config(session: Session) -> dict:
    return {"mcpServers": {i.key: claude_entry(i.key, i.spec) for i in installed(session, "claude-code")}}


def installed(session: Session, target: str) -> list[StoreInstall]:
    return [i for i in session.scalars(select(StoreInstall).order_by(StoreInstall.key)) if i.enabled and target in i.targets]
