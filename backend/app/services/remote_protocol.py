"""The wire protocol of remote access, as the relay speaks it (oc-manager-web, worker/protocol.mjs). Keep both in step.

One WebSocket carries many requests at once:
  relay -> here   {"t":"req","id","enc","method","url","headers","body"}   {"t":"abort","id"}
  here -> relay   {"t":"res","id","enc","status","headers"}                {"t":"err","id","status"}
  both ways       binary [uint32 id][uint8 flags][bytes], flags & 1 = last piece of that body
  heartbeat       the text "ping", answered "pong" by the relay without waking it
`enc` is "none": a later version may encrypt bodies from the browser to here.
"""
import base64
import hashlib
import json
import re
import secrets
import struct
from collections.abc import Iterable, Iterator

VERSION = 1
CHUNK = 256 * 1024
MAX_REQUEST_BODY = 10 * 1024 * 1024
MAX_IN_FLIGHT = 32
PING, PONG = "ping", "pong"
_HEAD = struct.Struct(">IB")

HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer",
       "transfer-encoding", "upgrade", "host", "content-length", "expect"}
_METHOD = re.compile(r"[A-Z]{3,10}")
_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def forwardable(pairs: Iterable[tuple[str, str]]) -> list[tuple[str, str]]:
    """The headers without the hop-by-hop ones, including any the Connection header names."""
    pairs = [(k.lower(), str(v)) for k, v in pairs]
    named = {x.strip().lower() for k, v in pairs if k == "connection" for x in v.split(",")}
    return [(k, v) for k, v in pairs if k not in HOP and k not in named]


def frame(request_id: int, data: bytes = b"", last: bool = False) -> bytes:
    return _HEAD.pack(request_id, 1 if last else 0) + data


def unframe(data: bytes) -> tuple[int, bool, bytes] | None:
    if len(data) < _HEAD.size:
        return None
    request_id, flags = _HEAD.unpack_from(data)
    return request_id, bool(flags & 1), data[_HEAD.size:]


def frames(request_id: int, data: bytes, last: bool = True) -> Iterator[bytes]:
    """The body in pieces of at most CHUNK; only the last is flagged. An empty last body is one empty piece."""
    if not data:
        if last:
            yield frame(request_id, b"", True)
        return
    for at in range(0, len(data), CHUNK):
        part = data[at:at + CHUNK]
        yield frame(request_id, part, last and at + len(part) >= len(data))


def _pairs(v) -> bool:
    return isinstance(v, list) and len(v) <= 100 and all(
        isinstance(p, list) and len(p) == 2 and all(isinstance(x, str) for x in p) for p in v)


def parse(text: str) -> dict | None:
    """A control message from the relay with the expected shape, or None. Nothing else is trusted."""
    try:
        m = json.loads(text)
    except (ValueError, TypeError):
        return None
    if not isinstance(m, dict) or not isinstance(m.get("id"), int) or isinstance(m.get("id"), bool) or not 0 <= m["id"] <= 0xFFFFFFFF:
        return None
    if m.get("t") == "abort":
        return m
    if m.get("t") != "req" or m.get("enc") != "none" or not _pairs(m.get("headers")):
        return None
    method, url = m.get("method"), m.get("url")
    if not isinstance(method, str) or not _METHOD.fullmatch(method):
        return None
    # Only ever a path of the dashboard, never another address.
    if not isinstance(url, str) or not url.startswith("/") or url.startswith("//") or "\\" in url or any(ord(c) < 33 for c in url):
        return None
    return m


def new_token() -> str:
    """32 random bytes, base64url without padding (43 characters)."""
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()


def is_token(value) -> bool:
    return isinstance(value, str) and _TOKEN.fullmatch(value) is not None


def tunnel_id(token: str) -> str:
    """The short name of a tunnel, shown to compare: the start of the token's SHA-256."""
    return hashlib.sha256(token.encode()).hexdigest()[:12]
