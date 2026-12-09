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
from app.services import store_categories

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
_OURS = re.compile(r"(OCH|OCM|FAM)_.*", re.I)   # FAM_ before 0.4.0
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


def plan_of(server: dict) -> dict | None:
    """The first way of using the server that this app can set up safely, with the `fields` somebody has to fill
    (or, for secrets, to set as environment variables). None when only manual setup would do."""
    for remote in server.get("remotes") or []:
        plan = _remote_plan(remote)
        if plan:
            return plan
    for kind in ("npm", "pypi", "oci"):
        for package in server.get("packages") or []:
            if package.get("registryType") == kind:
                plan = _local_plan(package)
                if plan:
                    return plan
    return None


def _field(ident: str, label: str, source: dict, **extra) -> dict:
    """What to tell the user about one input, in the publisher's words (shown as plain text only)."""
    text = lambda key: str(source.get(key) or "")[:500]
    choices = [c for c in (_plain(x) for x in source.get("choices") or []) if c][:50]
    return {"id": ident, "label": label[:100], "help": text("description"), "placeholder": text("placeholder"),
            "required": bool(source.get("isRequired")), "secret": False, "default": _plain(source.get("default")) or "",
            "choices": choices, "path": source.get("format") == "filepath", "repeated": bool(source.get("isRepeated")), **extra}


def _remote_plan(remote: dict) -> dict | None:
    url = remote.get("url")
    if remote.get("type") not in ("streamable-http", "sse") or not isinstance(url, str):
        return None
    fields, variables_ = [], remote.get("variables") or {}
    used = re.findall(r"\{([A-Za-z0-9_-]{1,64})\}", url)
    for name in dict.fromkeys(used):
        info = variables_.get(name) or {}
        if info.get("isSecret"):
            return None
        fields.append(_field(f"url:{name}", name, {**info, "isRequired": True}))
    probe = re.sub(r"\{[A-Za-z0-9_-]{1,64}\}", "x", url)
    if not _plain(probe) or not _URL.fullmatch(probe):
        return None
    headers = []
    for h in remote.get("headers") or []:
        name = h.get("name") or ""
        if not _HEADER.fullmatch(name):
            return None
        template = h.get("value") or ""
        found = re.fullmatch(r"([A-Za-z ]{0,20})\{[A-Za-z0-9_-]{1,64}\}", template)
        fixed = _plain(template)
        if fixed and not h.get("isSecret"):
            headers.append({"name": name, "value": fixed})
        elif found or (h.get("isSecret") and not template):
            headers.append({"name": name, "prefix": found.group(1) if found else "", "required": bool(h.get("isRequired"))})
            fields.append(_field(f"header:{name}", name, h, secret=True, default=""))
        elif not template:
            fields.append(_field(f"header:{name}", name, h))
        else:
            return None
    return {"type": "remote", "transport": remote["type"], "url": url, "headers": headers, "fields": fields}


def _arguments(items: list, group: str) -> tuple[list, list] | None:
    """(parts, fields) of a command line: fixed text, or the id of a field somebody fills."""
    parts: list = []
    fields: list = []
    for n, a in enumerate(items or []):
        named = a.get("type") == "named"
        flag = a.get("name") or ""
        required = bool(a.get("isRequired"))
        value = a.get("value")
        usable = not (named and not _FLAG.fullmatch(flag)) and not (value and not _plain(value)) and not a.get("isSecret")
        if not usable:
            if required:
                return None
            continue
        if value:
            if value.startswith("-"):
                return None
            if required:
                parts += ([flag] if named else []) + [value]
            continue
        ident = f"{group}:{n}"
        parts.append({"field": ident, "flag": flag if named else ""})
        fields.append(_field(ident, flag if named else str(a.get("valueHint") or f"argument {n + 1}"), a))
    return parts, fields


def _local_plan(package: dict) -> dict | None:
    kind, ident = package.get("registryType"), package.get("identifier") or ""
    version = package.get("version") or ""
    if (package.get("transport") or {}).get("type") != "stdio" or not _PACKAGE[kind].fullmatch(ident):
        return None
    if version and not _VERSION.fullmatch(version):
        return None
    run, args = _arguments(package.get("runtimeArguments"), "run"), _arguments(package.get("packageArguments"), "arg")
    if run is None or args is None or (run[0] and kind == "oci"):
        return None
    env, fields = [], []
    for v in package.get("environmentVariables") or []:
        name = v.get("name") or ""
        if not _ENV.fullmatch(name) or _OURS.fullmatch(name):
            return None
        fixed = None if v.get("isSecret") else _plain(v.get("value"))
        if v.get("isSecret"):
            env.append({"name": name, "required": bool(v.get("isRequired"))})
            fields.append(_field(f"env:{name}", name, v, secret=True, default=""))
        elif fixed:
            env.append({"name": name, "required": True, "value": fixed})
        else:
            fields.append(_field(f"env:{name}", name, v))
    pinned = bool(version) or "@sha256:" in ident
    if kind == "npm":
        package_ref = f"{ident}@{version}" if version else ident
    elif kind == "pypi":
        package_ref = f"{ident}=={version}" if version else ident
    else:
        package_ref = ident if ":" in ident.rsplit("/", 1)[-1] or not version else f"{ident}:{version}"
        pinned = "@sha256:" in package_ref or not package_ref.endswith(":latest") and ":" in package_ref.rsplit("/", 1)[-1]
    return {"type": "local", "kind": kind, "package": package_ref, "run": run[0], "args": args[0], "env": env,
            "pinned": pinned, "fields": run[1] + args[1] + fields}


def build(plan: dict, values: dict[str, str] | None = None) -> tuple[dict, list[str]]:
    """The spec to install and what is still wrong with the values. A value the user did not give takes the
    publisher's default. What the user types goes through the same checks as what a publisher writes."""
    values, problems, given = values or {}, [], {}
    for f in (f for f in plan["fields"] if not f["secret"]):
        raw = values.get(f["id"], f["default"])
        lines = [x.strip() for x in (raw.split("\n") if f["repeated"] else [raw]) if x.strip()]
        if any(_plain(x) is None for x in lines):
            problems.append(f"{f['label']}: braces, $ and control characters are not allowed.")
        elif f["choices"] and any(x not in f["choices"] for x in lines):
            problems.append(f"{f['label']}: choose one of {', '.join(f['choices'])}.")
        elif f["required"] and not lines:
            problems.append(f"{f['label']} is required.")
        else:
            given[f["id"]] = lines
    kept = {k: "\n".join(v) for k, v in given.items() if v}
    if plan["type"] == "remote":
        url = re.sub(r"\{([A-Za-z0-9_-]{1,64})\}", lambda m: (given.get(f"url:{m[1]}") or ["…"])[0], plan["url"])
        if "…" not in url and not _URL.fullmatch(url):
            problems.append("The address is not valid with those values.")
        typed = [{"name": f["label"], "value": given[f["id"]][0]} for f in plan["fields"]
                 if not f["secret"] and f["id"].startswith("header:") and given.get(f["id"])]
        return {"type": "remote", "transport": plan["transport"], "url": url, "headers": plan["headers"] + typed,
                "values": kept}, problems

    def line(parts: list) -> list[str]:
        out: list[str] = []
        for p in parts:
            if isinstance(p, str):
                out.append(p)
                continue
            for value in given.get(p["field"]) or []:
                if value.startswith("-"):
                    problems.append(f"A value cannot start with '-': {value}")
                out.extend(([p["flag"]] if p["flag"] else []) + [value])
        return out

    env = plan["env"] + [{"name": f["label"], "required": f["required"], "value": given[f["id"]][0]}
                         for f in plan["fields"] if not f["secret"] and f["id"].startswith("env:") and given.get(f["id"])]
    run, args = line(plan["run"]), line(plan["args"])
    if plan["kind"] == "npm":
        command = ["npx", "-y", *run, plan["package"], *args]
    elif plan["kind"] == "pypi":
        command = ["uvx", *run, plan["package"], *args]
    else:
        command = ["docker", "run", "-i", "--rm", *[x for v in env for x in ("-e", v["name"])], plan["package"], *args]
    return {"type": "local", "kind": plan["kind"], "command": command, "env": env, "pinned": plan["pinned"],
            "values": kept}, problems


def spec_of(server: dict, values: dict[str, str] | None = None) -> dict | None:
    plan = plan_of(server)
    return build(plan, values)[0] if plan else None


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
            "category": store_categories.guess(f"{name.split('/')[-1]} {server.get('title') or ''}", str(server.get("description") or "")),
            "version": version, "trust": TRUST[trust_of(name)], "runs": spec["type"] if spec else "",
            "needs_key": bool(spec and variables("x", spec)),
            "needs_input": any(f["required"] and not f["secret"] and not f["default"] for f in (plan_of(server) or {}).get("fields", [])), "updated_at": meta.get("updatedAt"),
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
                 needs_key: str = "", cursor: str = "", category: str = "") -> dict:
    """Asks the registry, keeping nothing. It only searches names, by one piece of text; the rest is filtered here.
    With nothing asked, the official servers are shown."""
    words = q.lower().split()[:6]
    featured = not (words or trust or runs or needs_key or cursor or category)
    if featured:
        trust = "official"

    def wanted(item: dict) -> bool:
        return (all(w in item["name"].lower() for w in words) and (not trust or item["trust"] == trust)
                and (not runs or item["runs"] == runs) and (not category or item["category"] == category) and (not needs_key or item["needs_key"] == (needs_key == "yes")))

    url = f"{base_url.rstrip('/')}/v0.1/servers"
    # Official servers live in known namespaces, so they are asked for directly instead of read through.
    queries = [namespace + "/" for namespace in OFFICIAL] if trust == "official" else [max(words, key=len, default="")]
    limit = FILTER_PAGE if trust or runs or needs_key or category or len(words) > 1 else PAGE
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
    return [i for i in session.scalars(select(StoreInstall).where(StoreInstall.kind == "mcp").order_by(StoreInstall.key)) if i.enabled and target in i.targets]
