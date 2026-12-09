"""Which coding app sent a request: our own header first, then the User-Agent. Only the label is stored."""
from collections.abc import Mapping

CLIENT_HEADER = "x-ocm-client"
LEGACY_CLIENT_HEADER = "x-fam-client"   # before 0.4.0
OPENCODE, CLAUDE_CODE, CODEX, OTHER = "opencode", "claude-code", "codex", "other"
UNRECORDED = "unrecorded"   # requests logged before the app kept this; never guessed
_AGENTS = (("opencode", OPENCODE), ("claude-cli", CLAUDE_CODE), ("claude-code", CLAUDE_CODE), ("codex", CODEX))


def detect(headers: Mapping[str, str]) -> str:
    declared = (headers.get(CLIENT_HEADER) or headers.get(LEGACY_CLIENT_HEADER) or "").strip().lower()
    if declared in (OPENCODE, CLAUDE_CODE, CODEX):
        return declared
    agent = headers.get("user-agent", "").lower()
    return next((client for mark, client in _AGENTS if mark in agent), OTHER)
