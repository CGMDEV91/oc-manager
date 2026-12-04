"""Scrubs secrets from log records and arbitrary strings.

Every credential that passes through the cipher is registered here, and generic
provider-key patterns are masked as a second line of defence.
"""
import logging
import re
import threading

_KEY_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z_\-]{30,}"),          # classic Google API keys
    re.compile(r"AQ\.[0-9A-Za-z_\-]{20,}"),           # new-format Google keys
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]{12,}"),
    re.compile(r"(?i)(x-goog-api-key[\"'=:\s]+)[A-Za-z0-9._\-]{12,}"),
]
_secrets: set[str] = set()
_lock = threading.Lock()


def register_secret(value: str | None) -> None:
    if value and len(value) >= 8:
        with _lock:
            _secrets.add(value)


def redact(text: str) -> str:
    if not text:
        return text
    with _lock:
        known = sorted(_secrets, key=len, reverse=True)
    for s in known:
        if s in text:
            text = text.replace(s, "[REDACTED]")
    for pat in _KEY_PATTERNS:
        text = pat.sub(lambda m: (m.group(1) if m.groups() else "") + "[REDACTED]", text)
    return text


class RedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact(record.getMessage())
        record.args = ()
        if hasattr(record, "fields"):
            record.fields = {k: redact(v) if isinstance(v, str) else v for k, v in record.fields.items()}
        return True
