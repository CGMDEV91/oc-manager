"""Office tab: activity events from the OpenCode plugin and the Claude Code hook and the live stream for the dashboard.

Privacy: the schema only has states, opaque ids, agent/tool/skill names and an error code. Anything else is
rejected, and a rejected body is neither echoed back nor logged.
"""
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings
from app.config import Settings
from app.database import get_db
from app.models import Account, AppSetting, ModelAlias, QuotaState
from app.models.provider import QuotaDimension
from app.security import sessions
from app.security.auth import is_remote, require_admin, require_proxy_token, session_token
from app.services import external_usage, office_progress, pet_care, quota_manager, ui_settings
from app.services.sections import of_alias
from app.utils import as_utc, utcnow

MAX_BODY = 16 * 1024
MAX_EVENTS = 50
RATE_PER_S = 20

ingest_router = APIRouter(prefix="/office", tags=["office"])   # plugin, write-only, local token
router = APIRouter(prefix="/api/office", tags=["office"], dependencies=[Depends(require_admin)])

SessionId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
AgentName = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,31}$")]

# At most one "/", never first: file paths do not fit.
ModelId = Annotated[str, StringConstraints(max_length=96,
                                           pattern=r"^[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*(/[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*)?$")]
# A provider id is a name the user chose and may have spaces; it never has a slash.
ProviderId = Annotated[str, StringConstraints(max_length=64, pattern=r"^[\p{L}\p{N}_@-][\p{L}\p{N} _.:@()+&-]*$")]
Count = Annotated[int, Field(ge=0, le=10**12)]

PROGRESS_KEY = "office_progress"   # counters only, see office_progress
LIMITS_KEY = "claude_limits"   # the Claude plan's usage limits, from the status line
CODEX_LIMITS_KEY = "codex_limits"   # the ChatGPT plan's usage limits, from the Codex hook
LIMIT_KEYS = {"claude-code": LIMITS_KEY, "codex": CODEX_LIMITS_KEY}
# Each side of the computer keeps its own figures (WSL and Windows can be logged in with different accounts), under
# "<key>@<side>"; reports that do not say their side (older status lines and hooks) keep the plain key.
PLAN_SIDES = ("wsl", "windows", "linux", "mac")
PLAN_SIDE_SETTING = {"claude-code": "claude_plan_side", "codex": "codex_plan_side"}   # in ui_settings: auto or a side
PET_KEY = "office_pet"   # how the pet feels: numbers and timestamps, see pet_care
AGENTS_KEY = "office_agents"   # {name: last time it was reported}
AGENT_TTL_S = 30 * 24 * 3600
MAX_AGENTS = 50


class Tokens(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    input: Count
    output: Count
    reasoning: Count
    cached: Count


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    seq: int = Field(ge=0)
    ts: int = Field(ge=0)
    type: Literal["session.start", "session.end", "busy", "idle", "tool.start", "tool.end", "skill.start",
                  "skill.end", "wait.permission", "wait.question", "wait.done", "error", "usage", "ping"]
    session: SessionId
    parent: SessionId | None = None
    agent: AgentName | None = None
    tool: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,48}$")] | None = None
    skill: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,64}$")] | None = None
    code: Annotated[int, Field(ge=100, le=599)] | Literal["ERR"] | None = None
    retry: bool | None = None
    provider: ProviderId | None = None
    model: ModelId | None = None
    tokens: Tokens | None = None


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    v: Literal[1]
    src: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{8}$")]
    events: list[Event] = Field(min_length=1, max_length=MAX_EVENTS)
    client: Literal["opencode", "claude-code", "codex"] = "opencode"   # the plugin of OpenCode does not send it


class PlanWindow(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    used_percentage: float = Field(ge=0, le=100)
    resets_at: int | None = Field(default=None, gt=0, lt=10**11)   # Unix seconds
    window_minutes: int | None = Field(default=None, gt=0, le=60 * 24 * 31)   # Codex says how long each window is


class PlanLimits(BaseModel):
    """What Claude Code's status line says of the plan: share used of the 5-hour session and of the week."""
    model_config = ConfigDict(extra="forbid", strict=True)

    v: Literal[1]
    app: Literal["claude-code", "codex"] = "claude-code"   # the status line of Claude Code does not send it
    five_hour: PlanWindow | None = None   # the short window (Codex: the primary one)
    seven_day: PlanWindow | None = None   # the long window (Codex: the secondary one)
    account: Annotated[str, StringConstraints(min_length=1, max_length=200)] | None = None   # the email, when known
    # Why the runner could not read them: the figures kept are from before, and the dashboard says so
    problem: Literal["no-login", "expired", "refused"] | None = None
    side: Literal["wsl", "windows", "linux", "mac"] | None = None   # where it was read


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
async def ingest(request: Request, db: Session = Depends(get_db), settings: Settings = Depends(get_app_settings)):
    batch = await read_batch(request, Batch)
    if batch is None:
        return invalid("Invalid event batch")
    hub = request.app.state.office
    events = [{**e.model_dump(), "client": batch.client} for e in batch.events]
    accepted = hub.ingest(batch.src, events)
    external_usage.record(db, settings, events)
    if facts := hub.take_facts():
        row = db.get(AppSetting, PROGRESS_KEY)
        if row is None:
            row = AppSetting(key=PROGRESS_KEY, value=None)
            db.add(row)
        row.value = office_progress.apply(row.value, facts, utcnow())
        pet = db.get(AppSetting, PET_KEY)
        if (treats := pet_care.grant(pet.value if pet else None, facts, time.time())) is not None:
            if pet is None:
                db.add(AppSetting(key=PET_KEY, value=treats))
            else:
                pet.value = treats
    return {"accepted": accepted}


@ingest_router.post("/limits", dependencies=[Depends(require_proxy_token)])
async def ingest_limits(request: Request, db: Session = Depends(get_db)):
    """The plan's limits, sent by the status line of the user's own Claude Code, by the runner, or by the hook of their
    Codex. Only the last one of each app is kept. One that only says why they could not be read keeps the last figures
    (of the same account) and adds the problem; the next figures clear it."""
    limits = await read_batch(request, PlanLimits)
    if limits is None or (limits.five_hour is None and limits.seven_day is None and limits.problem is None):
        return invalid("Invalid limits")
    key = LIMIT_KEYS[limits.app] + (f"@{limits.side}" if limits.side else "")
    row = db.get(AppSetting, key)
    now = utcnow().isoformat()
    if limits.five_hour is None and limits.seven_day is None:
        before = dict(row.value or {}) if row is not None else {}
        if limits.account and before.get("account") and before["account"] != limits.account:
            before = {}   # the figures were of another account: they say nothing of this one
        before.pop("problem", None)
        value = {**before, **limits.model_dump(include={"account", "problem"}, exclude_none=True), "problem_at": now}
    else:
        value = {**limits.model_dump(exclude={"v", "app", "problem", "side"}, exclude_none=True), "at": now}
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value
    return {"ok": True}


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
    hairStyle: Literal["short", "long", "spiky", "bob", "ponytail", "bun", "curly", "mohawk", "bald", "afro", "braids",
                       "buzz", "sidepart", "quiff", "pigtails", "wavy"]
    eyes: Colour | None = None
    beard: Literal["none", "stubble", "moustache", "goatee", "full", "longbeard"] = "none"
    # Several at once, one per place (the dashboard keeps them sensible; here only the names are checked).
    accessories: list[Literal["cap", "beanie", "crown", "wizard", "halo", "party", "flower", "bow", "glasses", "sunglasses",
                              "headphones", "tie", "bowtie", "scarf", "necklace"]] = Field(default_factory=list, max_length=4)
    costume: Literal["none", "cowboy", "astronaut", "frog", "pirate", "chef", "ninja"] = "none"
    # One accessory, as looks were saved before 0.7.0 (read by the dashboard, never written again).
    accessory: Literal["none", "glasses", "cap", "headphones", "sunglasses", "beanie", "crown", "bow", "beard",
                       "tie", "scarf", "flower", "wizard", "halo"] | None = None


class Decor(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item: Literal["plant", "potplant", "bush", "pine", "palm", "dome", "cactus", "lamp", "bookshelf", "sidetable",
                  "crates", "beanbag", "aquarium", "fireplace", "rug", "longrug", "arcade", "globe", "snowman",
                  "surfboard", "console", "tent", "campfire", "ball", "starfish", "window", "clock", "board",
                  "cup", "star", "shield", "statue"]
    x: int = Field(ge=0, le=14)
    y: int = Field(ge=0, le=9)


SceneId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,32}$")]
RemovedKey = Annotated[str, StringConstraints(pattern=r"^[a-z]{1,16}:[0-9]{1,2}:[0-9]{1,2}$")]


class Prefs(BaseModel):
    """What the user chose in the Office tab. The only part of the Office that is stored."""
    model_config = ConfigDict(extra="forbid")

    scene: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,32}$")] = "office"
    looks: dict[AgentName, Look] = Field(default_factory=dict, max_length=50)
    pet: bool = True
    petKind: Literal["critter", "cat", "dog", "robot"] = "critter"
    petName: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9 _-]{0,12}$")] = ""
    decor: dict[SceneId, Annotated[list[Decor], Field(max_length=12)]] = Field(default_factory=dict, max_length=20)
    # Things a room came with that were taken away: "<kind>:<x>:<y>".
    removed: dict[SceneId, Annotated[list[RemovedKey], Field(max_length=40)]] = Field(default_factory=dict, max_length=20)


@router.get("/prefs")
def read_prefs(db: Session = Depends(get_db)):
    row = db.get(AppSetting, PREFS_KEY)
    try:
        return Prefs.model_validate(row.value if row else {}).model_dump(exclude_none=True)
    except ValidationError:   # written by another version: start over rather than break the page
        return Prefs().model_dump()


@router.put("/prefs")
def write_prefs(prefs: Prefs, db: Session = Depends(get_db)):
    row = db.get(AppSetting, PREFS_KEY)
    if row is None:
        row = AppSetting(key=PREFS_KEY, value={})
        db.add(row)
    row.value = prefs.model_dump(exclude_none=True)   # an unset eye colour or old accessory is not stored
    db.flush()
    return row.value


@router.get("/progress")
def read_progress(db: Session = Depends(get_db)):
    row = db.get(AppSetting, PROGRESS_KEY)
    return office_progress.public(row.value if row else None, utcnow())


@router.delete("/progress")
def reset_progress(db: Session = Depends(get_db)):
    if row := db.get(AppSetting, PROGRESS_KEY):
        db.delete(row)
    return office_progress.public(None, utcnow())


class PetAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["pet", "treat", "play", "rest", "wake", "tuck", "milk", "trick", "buy", "wear", "outing", "grow", "adopt"]
    game: Literal["fetch", "hide", "bubbles", "disc", "catch", "memory", "brush"] | None = None   # which minigame a finished play round was
    score: Annotated[int, Field(ge=0, le=100)] | None = None   # how well it went: stars and best scores
    option: Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,20}$")] | None = None   # the food, trick, item or look


@router.get("/pet")
def read_pet(db: Session = Depends(get_db)):
    row = db.get(AppSetting, PET_KEY)
    return pet_care.public(row.value if row else None, time.time())


@router.post("/pet/actions")
def pet_action(body: PetAction, db: Session = Depends(get_db)):
    now = time.time()
    row = db.get(AppSetting, PET_KEY)
    try:
        state, animation = pet_care.act(row.value if row else None, body.action, now, body.game if body.action == "play" else None,
                                        body.score if body.action == "play" else None, body.option)
    except pet_care.NotNow as reason:
        raise HTTPException(409, str(reason)) from None
    if row is None:
        row = AppSetting(key=PET_KEY, value=state)
        db.add(row)
    else:
        row.value = state
    # Care achievements: counts only.
    facts = [("pet_bond", None, state["bond"])]
    last = state.get("last", {})
    if animation == "treat":
        facts.append(("pet_treats", None, 1))
    if animation in ("play", "play_tired", "exhausted"):
        facts.append(("pet_plays", None, 1))
        facts.append(("pet_game_kinds", None, len(state.get("games", []))))
        if last.get("high"):
            facts.append(("pet_highs", None, 1))
    if body.action == "tuck":
        facts.append(("pet_tucks", None, 1))
    facts += [("pet_tricks", None, len(state.get("tricks", []))), ("pet_owned", None, len(state.get("owned", []))),
              ("pet_places", None, len(state.get("places", []))), ("pet_grown", None, len(state.get("looks", {})))]
    progress = db.get(AppSetting, PROGRESS_KEY)
    if progress is None:
        progress = AppSetting(key=PROGRESS_KEY, value=None)
        db.add(progress)
    progress.value = office_progress.apply(progress.value, facts, utcnow())
    db.flush()
    return {"state": pet_care.public(state, now), "animation": animation, "result": last}


@router.get("/agents")
def read_agents(db: Session = Depends(get_db)):
    row = db.get(AppSetting, AGENTS_KEY)
    now = time.time()
    return {"agents": sorted(name for name, seen in (row.value if row else {}).items() if now - seen < AGENT_TTL_S)}


def find_alias(db: Session, settings: Settings, provider: str, model: str) -> ModelAlias | None:
    alias = db.scalar(select(ModelAlias).join(Account).where(ModelAlias.alias_id == model, Account.deleted_at.is_(None)))
    return alias if alias is not None and of_alias(settings, alias).provider_id == provider else None


@router.get("/model")
def read_model(provider: ProviderId, model: ModelId, db: Session = Depends(get_db),
               settings: Settings = Depends(get_app_settings)):
    """Account and quota behind a model of OpenCode. Every model of this app belongs to exactly one account;
    anything else is unknown, never guessed."""
    alias = find_alias(db, settings, provider, model)
    if alias is None:
        return {"known": False}
    account, now = alias.account, utcnow()
    states = {q.dimension: q for q in db.scalars(select(QuotaState).where(
        QuotaState.account_id == account.id, QuotaState.model == alias.upstream_model))}
    dims = [d for d in QuotaDimension if d in states or d in quota_manager.TRACKED_DIMS]
    block = quota_manager.active_block(db, account.id, alias.upstream_model, now)
    return {"known": True, "account": account.display_name, "upstream_model": alias.upstream_model,
            "windows": [quota_manager.window_status(db, account.id, alias.upstream_model, d, states.get(d), now)
                        for d in dims],
            "blocked_until": as_utc(block.blocked_until) if block else None}


def _plan_rows(db: Session, app: str) -> dict:
    """The kept figures of one app's plan, by side (None: a report that did not say)."""
    base = LIMIT_KEYS[app]
    rows = {None: db.get(AppSetting, base), **{side: db.get(AppSetting, f"{base}@{side}") for side in PLAN_SIDES}}
    return {side: dict(row.value) for side, row in rows.items() if row is not None and isinstance(row.value, dict)}


def plan_limits(db: Session, app: str) -> dict | None:
    """What the dashboard shows of one plan: the side chosen in Settings, or with "auto" the freshest figures of any."""
    rows = _plan_rows(db, app)
    chosen = ui_settings.load(db).get(PLAN_SIDE_SETTING[app], "auto")
    if chosen != "auto":
        return {**rows[chosen], "side": chosen} if chosen in rows else None
    if not rows:
        return None
    side = max(rows, key=lambda s: (bool(rows[s].get("at")), rows[s].get("at") or rows[s].get("problem_at") or ""))
    return {**rows[side], "side": side}


@router.get("/claude-limits")
def claude_limits(db: Session = Depends(get_db)):
    """The limits of the Claude plan shown, with when and where they were read; null before any was sent."""
    return plan_limits(db, "claude-code")


@router.get("/codex-limits")
def codex_limits(db: Session = Depends(get_db)):
    """The limits of the ChatGPT plan shown, read by the Codex hook, with when and where; null before any."""
    return plan_limits(db, "codex")


@router.get("/plan-sources")
def plan_sources(db: Session = Depends(get_db)):
    """For Settings: each plan's chosen side and every side that has reported, with its account and state."""
    stored = ui_settings.load(db)
    return {app: {"chosen": stored.get(PLAN_SIDE_SETTING[app], "auto"),
                  "sides": [{"side": side, "account": v.get("account"), "at": v.get("at"), "problem": v.get("problem")}
                            for side, v in _plan_rows(db, app).items()]}
            for app in LIMIT_KEYS}


@router.get("/state")
async def state(request: Request):
    return request.app.state.office.snapshot()


@router.get("/stream")
async def stream(request: Request):
    cookie = session_token(request)
    # A cookie session can be revoked while the stream is open; the admin token cannot.
    remote = is_remote(request)
    allowed = (lambda: sessions.user_for_token(cookie, remote) is not None) if cookie else (lambda: True)
    return StreamingResponse(
        request.app.state.office.stream(request.headers.get("last-event-id"), still_allowed=allowed),
        media_type="text/event-stream", headers={"x-accel-buffering": "no", "cache-control": "no-store"})
