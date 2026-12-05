"""Office tab: activity events from the OpenCode plugin and the live stream for the dashboard.

Privacy: the schema only has states, opaque ids, agent/tool/skill names and an error code. Anything else is
rejected, and a rejected body is neither echoed back nor logged.
"""
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AppSetting
from app.security import sessions
from app.security.auth import SESSION_COOKIE, require_admin, require_proxy_token

MAX_BODY = 16 * 1024
MAX_EVENTS = 50
RATE_PER_S = 20

ingest_router = APIRouter(prefix="/office", tags=["office"])   # plugin, write-only, local token
router = APIRouter(prefix="/api/office", tags=["office"], dependencies=[Depends(require_admin)])

SessionId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
AgentName = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,31}$")]

AGENTS_KEY = "office_agents"   # {name: last time it was reported}
AGENT_TTL_S = 30 * 24 * 3600
MAX_AGENTS = 50


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    seq: int = Field(ge=0)
    ts: int = Field(ge=0)
    type: Literal["session.start", "session.end", "busy", "idle", "tool.start", "tool.end", "skill.start",
                  "skill.end", "wait.permission", "wait.question", "wait.done", "error"]
    session: SessionId
    parent: SessionId | None = None
    agent: AgentName | None = None
    tool: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,48}$")] | None = None
    skill: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,64}$")] | None = None
    code: Annotated[int, Field(ge=100, le=599)] | Literal["ERR"] | None = None
    retry: bool | None = None


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    v: Literal[1]
    src: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{8}$")]
    events: list[Event] = Field(min_length=1, max_length=MAX_EVENTS)


class AgentList(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    v: Literal[1]
    agents: list[AgentName] = Field(min_length=1, max_length=MAX_AGENTS)


class RateLimit:
    """Token bucket per client address."""

    def __init__(self, rate: float = RATE_PER_S, clock=time.monotonic):
        self.rate, self.clock = rate, clock
        self._buckets: dict[str, tuple[float, float]] = {}

    def allow(self, key: str) -> bool:
        now = self.clock()
        if len(self._buckets) > 1000:
            self._buckets.clear()
        tokens, then = self._buckets.get(key, (self.rate, now))
        tokens = min(self.rate, tokens + (now - then) * self.rate)
        allowed = tokens >= 1
        self._buckets[key] = (tokens - 1 if allowed else tokens, now)
        return allowed


async def read_batch(request: Request, model: type[BaseModel]):
    """Rate limit, size cap and strict validation of what the plugin sends. None for a body that does not fit."""
    if not request.app.state.office_limit.allow(request.client.host if request.client else "?"):
        raise HTTPException(429, "Too many requests")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY:
            raise HTTPException(413, "Body too large")
    try:
        return model.model_validate_json(bytes(body))
    except ValidationError:
        return None


def invalid(detail: str):
    # Fixed text on purpose: field names and values of a bad body may carry user text.
    return JSONResponse(status_code=422, content={"detail": detail})


@ingest_router.post("/events", dependencies=[Depends(require_proxy_token)])
async def ingest(request: Request):
    batch = await read_batch(request, Batch)
    if batch is None:
        return invalid("Invalid event batch")
    return {"accepted": request.app.state.office.ingest(batch.src, [e.model_dump() for e in batch.events])}


@ingest_router.post("/agents", dependencies=[Depends(require_proxy_token)])
async def ingest_agents(request: Request, db: Session = Depends(get_db)):
    """Names of the agents an OpenCode instance can use. Instances of different projects list different ones,
    so names add up; one that is no longer reported is forgotten after a while."""
    listing = await read_batch(request, AgentList)
    if listing is None:
        return invalid("Invalid agent list")
    now = int(time.time())
    row = db.get(AppSetting, AGENTS_KEY)
    if row is None:
        row = AppSetting(key=AGENTS_KEY, value={})
        db.add(row)
    seen = {**(row.value or {}), **dict.fromkeys(listing.agents, now)}
    recent = sorted((item for item in seen.items() if now - item[1] < AGENT_TTL_S), key=lambda item: -item[1])
    row.value = dict(recent[:MAX_AGENTS])
    db.flush()
    return {"accepted": len(listing.agents)}


PREFS_KEY = "office_prefs"
Colour = Annotated[str, StringConstraints(pattern=r"^#[0-9a-f]{6}$")]


class Look(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skin: Colour
    hair: Colour
    top: Colour
    pants: Colour
    shoes: Colour
    accent: Colour
    hairStyle: Literal["short", "long", "spiky", "bob", "ponytail", "bun", "curly", "mohawk", "bald"]
    accessory: Literal["none", "glasses", "cap", "headphones", "sunglasses", "beanie", "crown", "bow", "beard",
                       "tie", "scarf"]


class Prefs(BaseModel):
    """What the user chose in the Office tab. The only part of the Office that is stored."""
    model_config = ConfigDict(extra="forbid")

    scene: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,32}$")] = "office"
    looks: dict[AgentName, Look] = Field(default_factory=dict, max_length=50)


@router.get("/prefs")
def read_prefs(db: Session = Depends(get_db)):
    row = db.get(AppSetting, PREFS_KEY)
    try:
        return Prefs.model_validate(row.value if row else {}).model_dump()
    except ValidationError:   # written by another version: start over rather than break the page
        return Prefs().model_dump()


@router.put("/prefs")
def write_prefs(prefs: Prefs, db: Session = Depends(get_db)):
    row = db.get(AppSetting, PREFS_KEY)
    if row is None:
        row = AppSetting(key=PREFS_KEY, value={})
        db.add(row)
    row.value = prefs.model_dump()
    db.flush()
    return row.value


@router.get("/agents")
def read_agents(db: Session = Depends(get_db)):
    row = db.get(AppSetting, AGENTS_KEY)
    now = time.time()
    return {"agents": sorted(name for name, seen in (row.value if row else {}).items() if now - seen < AGENT_TTL_S)}


@router.get("/state")
async def state(request: Request):
    return request.app.state.office.snapshot()


@router.get("/stream")
async def stream(request: Request):
    cookie = request.cookies.get(SESSION_COOKIE)
    # A cookie session can be revoked while the stream is open; the admin token cannot.
    allowed = (lambda: sessions.user_for_token(cookie) is not None) if cookie else (lambda: True)
    return StreamingResponse(
        request.app.state.office.stream(request.headers.get("last-event-id"), still_allowed=allowed),
        media_type="text/event-stream", headers={"x-accel-buffering": "no", "cache-control": "no-store"})
