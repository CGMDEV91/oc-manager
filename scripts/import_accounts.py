#!/usr/bin/env python3
"""Imports accounts and model aliases from a JSON file into the running backend.

Usage: python3 scripts/import_accounts.py [accounts.local.json]

Idempotent: accounts whose slug already exists are skipped, as are existing aliases.
Keys are sent only to the local backend (which encrypts them) and are never printed.
"""
import json
import re
import sys
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_env(path: Path) -> dict:
    env = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "account"


def main() -> int:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "accounts.local.json"
    if not src.is_file():
        print(f"Missing {src}. Copy accounts.example.json to accounts.local.json and fill it in.")
        return 1
    env = load_env(ROOT / ".env")
    env = {**{"OCH_" + k[4:]: v for k, v in env.items() if k.startswith("FAM_")}, **env}   # names before 0.4.0
    base = env.get("OCH_PUBLIC_BASE_URL", "http://127.0.0.1:8787").rstrip("/")
    headers = {"Authorization": f"Bearer {env['OCH_ADMIN_TOKEN']}", "Content-Type": "application/json"}

    def call(method: str, path: str, body: dict | None = None):
        req = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")

    data = json.loads(src.read_text())
    _, existing = call("GET", "/api/accounts")
    by_slug = {a["slug"]: a for a in existing}
    _, aliases = call("GET", "/api/aliases")
    alias_ids = {a["alias_id"] for a in aliases}
    failures = 0

    for entry in data.get("accounts", []):
        name = entry["name"]
        slug = entry.get("slug") or slugify(name)
        if slug in by_slug:
            acc = by_slug[slug]
            print(f"= account '{name}' already exists (id {acc['id']}, key ...{acc['key_hint'][-4:]}, {acc['quota_scope']})")
        else:
            payload = {"provider": entry.get("provider", "gemini"), "display_name": name, "slug": slug,
                       "api_key": entry["api_key"], "project_id": entry.get("project_id"), "tier": entry.get("tier", "free"),
                       "legitimacy_ack": bool(entry.get("legitimacy_ack")), "legitimacy_reason": entry.get("legitimacy_reason")}
            status, body = call("POST", "/api/accounts", payload)
            if status != 201:
                print(f"! account '{name}' rejected ({status}): {json.dumps(body.get('detail', body), ensure_ascii=False)}")
                failures += 1
                continue
            acc = body["account"]
            print(f"+ account '{name}' created (id {acc['id']}, key {acc['key_hint']}, {acc['quota_scope']})")
        for m in entry.get("models", []):
            if m.get("alias_id") in alias_ids:
                print(f"  = model '{m['alias_id']}' already exists")
                continue
            status, body = call("POST", "/api/aliases", {"account_id": acc["id"], **m})
            if status != 201:
                print(f"  ! model '{m.get('alias_id')}' rejected ({status}): {json.dumps(body.get('detail', body), ensure_ascii=False)}")
                failures += 1
                continue
            alias_ids.add(body["alias"]["alias_id"])
            print(f"  + model '{body['alias']['qualified_id']}' -> \"{body['alias']['display_name']}\"")

    _, sync = call("POST", "/api/opencode/sync")
    path = sync["path"].replace("/home/och/", "~/")  # the backend runs in Docker as user 'och'
    print(f"OpenCode config: {path} ({sync['format']}), models: {', '.join(sync['models']) or 'none'}")
    print("Restart OpenCode to see the changes in /models.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
