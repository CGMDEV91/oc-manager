"""Acceptance: no API key in logs, API responses, the OpenCode JSON, the DB in clear, or the repository."""
import fnmatch
import io
import json
import logging
import re
import subprocess
from pathlib import Path

import httpx

from app.logging_setup import JsonFormatter
from app.security.redaction import RedactingFilter
from app.tests.conftest import ADMIN, KEY_PAID, KEY_PERSONAL, KEY_WORK, PROXY, fixture, make_account, make_alias

KEYS = [KEY_PERSONAL, KEY_WORK, KEY_PAID]
REPO = Path(__file__).resolve().parents[3]
KEY_PATTERNS = [re.compile(rb"AIza[0-9A-Za-z_\-]{35}"), re.compile(rb"AQ\.[0-9A-Za-z_\-]{30,}")]


def test_keys_never_leak(client, settings, gemini):
    buf = io.StringIO()
    handler = logging.StreamHandler(buf)
    handler.setFormatter(JsonFormatter())
    handler.addFilter(RedactingFilter())
    logging.getLogger().addHandler(handler)
    logging.getLogger().setLevel(logging.DEBUG)
    try:
        bodies = []
        p = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
        t = make_account(client, "Work", KEY_WORK, "proj-two-2")
        make_alias(client, p["id"], "a-personal")
        make_alias(client, t["id"], "a-work")
        gemini.post("/chat/completions").mock(side_effect=[
            httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "x"}}], "usage": {}}),
            httpx.Response(400, json=fixture("400_invalid_api_key.json")["body"]),
            httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]),
        ])
        for alias in ("a-personal", "a-work"):
            bodies.append(client.post("/v1/chat/completions", headers=PROXY, json={"model": alias, "messages": []}).text)
        bodies.append(client.post("/v1/chat/completions", headers=PROXY, json={"model": "a-personal", "messages": []}).text)
        bodies.append(client.patch(f"/api/accounts/{t['id']}", headers=ADMIN, json={"api_key": KEY_PAID}).text)
        for path in ("/api/accounts", "/api/aliases", "/api/usage/events", "/api/usage/quota", "/api/opencode/preview",
                     f"/api/accounts/{p['id']}", "/v1/models"):
            bodies.append(client.get(path, headers=PROXY if path.startswith("/v1") else ADMIN).text)
        logging.getLogger("och.test").info(f"accidental log of {KEY_PERSONAL}")  # filter must scrub this
    finally:
        logging.getLogger().removeHandler(handler)

    logs = buf.getvalue()
    opencode_json = settings.opencode_config_path.read_text()
    db_bytes = Path(settings.db_url.removeprefix("sqlite:///")).read_bytes()
    for key in KEYS:
        assert key not in logs, "key in logs"
        assert all(key not in b for b in bodies), "key in API response"
        assert key not in opencode_json, "key in OpenCode JSON"
        assert key.encode() not in db_bytes, "key stored in clear"
    assert "[REDACTED]" in logs
    assert "{env:OCH_API_TOKEN}" in opencode_json and settings.api_token.get_secret_value() not in opencode_json


def test_repository_has_no_api_keys():
    try:
        files = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=REPO, capture_output=True,
                               text=True, check=True).stdout.split()
    except (OSError, subprocess.CalledProcessError):
        # No git (e.g. inside the test container): honour .gitignore's simple patterns ourselves.
        ignored = {".git"}
        gi = REPO / ".gitignore"
        if gi.is_file():
            ignored |= {l.strip().strip("/") for l in gi.read_text().splitlines() if l.strip() and not l.startswith("#")}
        files = [str(p.relative_to(REPO)) for p in REPO.rglob("*") if p.is_file()
                 and not any(fnmatch.fnmatch(part, pat) for part in p.relative_to(REPO).parts for pat in ignored)]
    offenders = []
    for f in files:
        p = REPO / f
        if not p.is_file() or p.stat().st_size > 2_000_000:
            continue
        data = p.read_bytes()
        for pat in KEY_PATTERNS:
            for m in pat.finditer(data):
                if b"FAKE" not in m.group(0):  # test keys are explicitly marked FAKE
                    offenders.append(f)  # never echo any part of a key
    assert not offenders, f"Possible API keys in tracked files: {sorted(set(offenders))}"
