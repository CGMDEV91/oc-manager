"""Which coding app sent a request: our own header first, then the User-Agent. Only the label is stored."""
from collections.abc import Mapping

CLIENT_HEADER = "x-fam-client"
OPENCODE, CLAUDE_CODE, OTHER = "opencode", "claude-code", "other"
UNRECORDED = "unrecorded"   # requests logged before the app kept this; never guessed
_AGENTS = (("opencode", OPENCODE), ("claude-cli", CLAUDE_CODE), ("claude-code", CLAUDE_CODE))


def detect(headers: Mapping[str, str]) -> str:
    declared = headers.get(CLIENT_HEADER, "").strip().lower()
    if declared in (OPENCODE, CLAUDE_CODE):
        return declared
    agent = headers.get("user-agent", "").lower()
    return next((client for mark, client in _AGENTS if mark in agent), OTHER)
