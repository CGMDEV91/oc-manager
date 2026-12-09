"""Generates OpenCode's provider config in the app's OWN file (ADR-001/002/003).

The personal opencode.json is only READ (to keep its enabled_providers working, since
arrays are replaced, not merged, when OPENCODE_CONFIG is layered on top).
"""
import json
import logging
import os
import re
import subprocess
import tempfile
from dataclasses import asdict, dataclass, field
from pathlib import Path

from sqlalchemy.orm import Session

from app.config import Settings
from app.logging_setup import log
from app.services import library, mcp_store, model_registry, project_files, sections

logger = logging.getLogger("och.opencode_sync")
SCHEMA_URL = "https://opencode.ai/config.json"
CLAUDE_MCP_FILE = "claude-mcp.json"   # passed to Claude Code by `och claude`
PLUGIN_SOURCE = Path(__file__).resolve().parent.parent / "opencode_plugin"
PLUGIN_ENTRY = "./plugins/och-office"   # relative to the config file that names it, so a copy works anywhere
LEGACY_PLUGINS = ("plugins/ocm-office", "plugins/fam-office")   # its folder before 0.15.0 and 0.4.0: removed, only the files the app wrote


@dataclass
class SyncResult:
    ok: bool
    path: str
    format: str
    format_source: str
    models: list[str] = field(default_factory=list)
    enabled_providers: list[str] | None = None
    restart_required: bool = True
    message: str = "Restart OpenCode to see the changes in /models (it does not hot-reload this file)."
    error: str | None = None
    extra_path: str | None = None
    extra_error: str | None = None

    def as_dict(self) -> dict:
        return asdict(self)


def strip_jsonc(text: str) -> str:
    """Removes // and /* */ comments outside strings, and trailing commas."""
    out, i, n, in_str = [], 0, len(text), False
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(text[i + 1]); i += 2; continue
            if c == '"':
                in_str = False
        elif c == '"':
            in_str = True; out.append(c)
        elif text.startswith("//", i):
            j = text.find("\n", i); i = n if j < 0 else j; continue
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2); i = n if j < 0 else j + 2; continue
        else:
            out.append(c)
        i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def detect_format(settings: Settings) -> tuple[str, str]:
    if settings.opencode_format != "auto":
        return settings.opencode_format, "setting"
    try:
        out = subprocess.run([settings.opencode_bin, "--version"], capture_output=True, text=True, timeout=10).stdout
        m = re.search(r"(\d+)\.\d+\.\d+", out)
        if m:
            return ("v2" if int(m.group(1)) >= 2 else "v1"), f"opencode --version = {m.group(0)}"
    except (OSError, subprocess.SubprocessError):
        pass
    return "v1", "fallback (opencode not found)"


def read_user_provider_filters(global_dir: Path) -> tuple[list[str] | None, list[str] | None]:
    """Effective enabled/disabled_providers from the user's global config (read-only)."""
    enabled = disabled = None
    for name in ("config.json", "opencode.json", "opencode.jsonc"):  # load order observed in research §1.2
        p = global_dir.expanduser() / name
        if not p.is_file():
            continue
        try:
            cfg = json.loads(strip_jsonc(p.read_text(encoding="utf-8")))
        except (ValueError, OSError) as exc:
            log(logger, logging.WARNING, "cannot_parse_user_config", path=str(p), error=type(exc).__name__)
            continue
        if isinstance(cfg.get("enabled_providers"), list):
            enabled = cfg["enabled_providers"]
        if isinstance(cfg.get("disabled_providers"), list):
            disabled = cfg["disabled_providers"]
    return enabled, disabled


def _v1_model(a) -> dict:
    m = {"name": a.display_name, "tool_call": a.cap_tools, "attachment": a.cap_vision, "reasoning": a.cap_reasoning,
         "limit": {"context": a.context_limit, "output": a.output_limit},
         "modalities": {"input": ["text", "image"] if a.cap_vision else ["text"], "output": ["text"]}}
    return m


def _v2_model(a) -> dict:
    return {"modelID": a.alias_id, "name": a.display_name,
            "limit": {"context": a.context_limit, "output": a.output_limit},
            "capabilities": {"tools": a.cap_tools, "input": ["text", "image"] if a.cap_vision else ["text"],
                             "output": ["text"]}}


def build_config(settings: Settings, aliases: list, fmt: str, user_enabled: list[str] | None,
                 user_disabled: list[str] | None, allowed_dirs: str = "", mcp: list | None = None) -> dict:
    """One OpenCode provider per section (ADR-023). The free section is always written so its IDs stay stable."""
    groups: dict[str, tuple[sections.Section, list]] = {}
    free = sections.section_for(settings, "gemini")
    groups[free.provider_id] = (free, [])
    for a in aliases:
        sec = sections.of_alias(settings, a)
        groups.setdefault(sec.provider_id, (sec, []))[1].append(a)
    from types import SimpleNamespace
    from app.services.autoswitch import AUTOSWITCH_ID, AUTOSWITCH_NAME
    # The virtual model is always written: while it is off in the dashboard it answers with an error that says so.
    groups[sections.AUTOSWITCH.provider_id] = (sections.AUTOSWITCH, [SimpleNamespace(
        alias_id=AUTOSWITCH_ID, display_name=AUTOSWITCH_NAME, cap_tools=True, cap_vision=False, cap_reasoning=False,
        context_limit=128000, output_limit=8192)])
    ids = list(groups)
    cfg: dict = {"$schema": SCHEMA_URL}
    if user_enabled is not None:  # arrays replace on merge: keep the user's list + ours
        cfg["enabled_providers"] = list(dict.fromkeys([*user_enabled, *ids]))
    if user_disabled is not None and any(i in user_disabled for i in ids):
        cfg["disabled_providers"] = [p for p in user_disabled if p not in ids]
    patterns = _folder_patterns(allowed_dirs)
    if patterns and fmt == "v1":  # merged on top of the user's permissions; nothing else is changed
        cfg["permission"] = {"external_directory": {p: "allow" for p in patterns}}
    root = settings.public_base_url.rstrip("/")
    if fmt == "v2":
        cfg["providers"] = {sec.provider_id: {"name": sec.name, "package": sec.package, "env": [settings.opencode_token_env],
                                              "settings": {"baseURL": root + sec.path},
                                              "models": {a.alias_id: _v2_model(a) for a in items}}
                            for sec, items in groups.values()}
    else:
        cfg["provider"] = {sec.provider_id: {"npm": sec.npm, "name": sec.name,
                                             "options": {"baseURL": root + sec.path, "apiKey": "{env:%s}" % settings.opencode_token_env},
                                             "models": {a.alias_id: _v1_model(a) for a in items}}
                           for sec, items in groups.values()}
    if mcp:  # installed from the Store; OpenCode merges them with the user's own servers
        entries = {i.key: mcp_store.opencode_entry(i.key, i.spec) for i in mcp}
        cfg["mcp"] = {"servers": entries} if fmt == "v2" else {k: {**v, "enabled": True} for k, v in entries.items()}
    return cfg


def user_names(settings: Settings, kind: str) -> set[str]:
    """Names of the user's own skills or agents for OpenCode (read only), so an install never replaces one."""
    names: set[str] = set(library.BUILT_IN_AGENTS) if kind == "agent" else set()
    folders = [str(settings.opencode_global_config_dir), settings.opencode_extra_global_config_dir]
    for folder in (Path(f).expanduser() for f in folders if f):
        for sub in ((f"{kind}s", kind)):
            try:
                names |= {p.name.removesuffix(".md") for p in (folder / sub).iterdir()}
            except OSError:
                continue
    return names


def user_mcp_names(settings: Settings) -> set[str]:
    """Names of the user's own MCP servers (read only), so an install never replaces one of them."""
    names: set[str] = set()
    folders = [str(settings.opencode_global_config_dir), settings.opencode_extra_global_config_dir]
    for folder in (f for f in folders if f):
        for name in ("config.json", "opencode.json", "opencode.jsonc"):
            try:
                cfg = json.loads(strip_jsonc((Path(folder).expanduser() / name).read_text(encoding="utf-8")))
                mcp = cfg.get("mcp") or {}
                names |= set(mcp.get("servers") or {}) | set(mcp)
            except (ValueError, OSError, AttributeError):
                continue
    return names


def _folder_patterns(dirs: str) -> list[str]:
    """'/a/b;C:\\x' -> wildcard patterns covering everything under each folder. Filesystem roots are ignored."""
    patterns = []
    for d in (x.strip().rstrip("/\\") for x in dirs.split(";")):
        if not d or re.fullmatch(r"[A-Za-z]:", d) or "*" in d:
            continue
        sep = "\\" if "\\" in d else "/"
        patterns.append(f"{d}{sep}*")
    return patterns


def atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".opencode-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def install_plugin(settings: Settings, config_path: Path) -> None:
    """Copies the Office plugin next to a generated config file, with the address it reports to."""
    target = config_path.parent / PLUGIN_ENTRY
    target.mkdir(parents=True, exist_ok=True)
    for name in ("index.js", "package.json"):
        _write_if_changed(target / name, (PLUGIN_SOURCE / name).read_text(encoding="utf-8"))
    url = settings.public_base_url.rstrip("/") + "/office/events"
    _write_if_changed(target / "config.json", json.dumps({"url": url}) + "\n")


def remove_legacy_plugin(config_path: Path) -> None:
    for legacy in LEGACY_PLUGINS:
        old = config_path.parent / legacy
        try:
            for name in ("index.js", "package.json", "config.json"):
                (old / name).unlink(missing_ok=True)
            old.rmdir()
        except OSError:
            pass   # absent, not a folder, or holds files that are not ours


def _write_if_changed(path: Path, text: str) -> None:
    if path.is_file() and path.read_text(encoding="utf-8") == text:
        return
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def write_config(settings: Settings, path: Path, cfg: dict) -> None:
    """The plugin entry is only written when its files are in place: `plugin` for OpenCode 1, `plugins` for 2.
    The same plugin file serves both (ADR-026)."""
    remove_legacy_plugin(path)
    if settings.office_plugin:
        try:
            install_plugin(settings, path)
            cfg["plugins" if "providers" in cfg else "plugin"] = [PLUGIN_ENTRY]
        except OSError as exc:
            log(logger, logging.WARNING, "office_plugin_not_written", error=f"{type(exc).__name__}: {exc}")
    atomic_write_json(path, cfg)


def preview(session: Session, settings: Settings) -> tuple[dict, str, str]:
    fmt, src = detect_format(settings)
    enabled, disabled = read_user_provider_filters(settings.opencode_global_config_dir)
    cfg = build_config(settings, model_registry.enabled_aliases(session), fmt, enabled, disabled,
                       settings.opencode_allowed_dirs, mcp_store.installed(session, "opencode"))
    cfg.update(library.config_parts(session, fmt, host_dir(settings)))
    return cfg, fmt, src


def host_dir(settings: Settings) -> str:
    return settings.opencode_host_config_dir or str(settings.opencode_config_path.expanduser().parent)


def sync(session: Session, settings: Settings) -> SyncResult:
    path = settings.opencode_config_path.expanduser()
    try:
        cfg, fmt, src = preview(session, settings)
        library.write_folders(session, path.parent)
        write_config(settings, path, cfg)
        atomic_write_json(path.parent / CLAUDE_MCP_FILE, mcp_store.claude_config(session))
        project_files.apply_all(session, settings)
        models = sorted(f"{pid}/{m}" for pid, prov in (cfg.get("provider") or cfg.get("providers")).items()
                        for m in prov["models"])
        res = SyncResult(True, str(path), fmt, src, models, cfg.get("enabled_providers"))
        log(logger, logging.INFO, "opencode_synced", path=str(path), format=fmt, models=len(models))
        _sync_extra(session, settings, fmt, res)
        return res
    except Exception as exc:  # sync is best-effort: never break the API call that triggered it
        log(logger, logging.ERROR, "opencode_sync_failed", error=f"{type(exc).__name__}: {exc}")
        return SyncResult(False, str(path), "?", "?", error=f"{type(exc).__name__}: {exc}")


def _sync_extra(session: Session, settings: Settings, fmt: str, res: SyncResult) -> None:
    if not settings.opencode_extra_config_path:
        return
    res.extra_path = settings.opencode_extra_config_path
    try:
        enabled, disabled = (None, None)
        if settings.opencode_extra_global_config_dir:
            enabled, disabled = read_user_provider_filters(Path(settings.opencode_extra_global_config_dir))
        cfg = build_config(settings, model_registry.enabled_aliases(session), fmt, enabled, disabled,
                           settings.opencode_extra_allowed_dirs, mcp_store.installed(session, "opencode"))
        extra = Path(settings.opencode_extra_config_path).expanduser()
        shown = settings.opencode_extra_host_config_dir
        cfg.update(library.config_parts(session, fmt, library.host_path(shown) if shown else ""))
        library.write_folders(session, extra.parent)
        write_config(settings, extra, cfg)
        atomic_write_json(extra.parent / CLAUDE_MCP_FILE, mcp_store.claude_config(session))
    except Exception as exc:  # the main file is already written
        res.extra_error = f"{type(exc).__name__}: {exc}"
        log(logger, logging.ERROR, "opencode_extra_sync_failed", error=res.extra_error)
