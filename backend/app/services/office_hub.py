"""In-memory state of the Office tab: which OpenCode sessions exist and what each one is doing.

The session state is never written to the database (only the progress counters are, by the API). A restart empties the office and the next events rebuild it.
Everything runs on the event loop, so no locks are needed.
"""
import asyncio
import json
import secrets
import time
from collections import OrderedDict, deque
from dataclasses import dataclass

SESSION_TTL_S = 2 * 60   # unused this long, a session leaves; the plugin pings the ones still working
HOOK_BUSY_TTL_S = 15 * 60   # Claude Code hooks cannot ping: a working or waiting session may be silent this long
CLAUDE_QUIET_S = 45   # "thinking" means a request to the model; with none for this long, Claude Code was closed (Ctrl+C)
MAX_SESSIONS = 100
PROXIED_CLAUDE = "fam-claude"   # provider the hook reports for sessions started by `oc-manager claude`
STUCK_RETRY_S = 90   # retrying the same error this long (an exhausted quota, a usage limit): the agent stops and leaves
MAX_SOURCES = 200
RING_SIZE = 500
QUEUE_SIZE = 100


# Apps that report through hooks: they never say goodbye with a closing event of their own, and their hooks run side by side.
HOOK_CLIENTS = ("claude-code", "codex")


@dataclass
class SessionState:
    session: str
    ts: int
    seen: float
    parent: str | None = None
    agent: str | None = None
    busy: bool = False
    tool: str | None = None
    skill: str | None = None
    wait: str | None = None          # "permission" | "question"
    error: dict | None = None        # {"code": 429 | "ERR", "retry": bool}
    last_code: int | str | None = None   # kept after the error is over, for the details panel
    provider: str | None = None
    model: str | None = None
    tokens: dict | None = None
    limited: bool = False            # this turn met a 429
    error_since: float | None = None # when the current error started
    gave_up: bool = False            # stopped after retrying too long: its pings no longer keep it in the office
    client: str | None = None        # "opencode" | "claude-code" | "codex"

    def public(self) -> dict:
        data = {"session": self.session, "ts": self.ts, "busy": self.busy}
        for key in ("client", "parent", "agent", "tool", "skill", "wait", "error", "last_code", "provider", "model", "tokens"):
            if (value := getattr(self, key)) is not None:
                data[key] = value
        return data


def sse(event: str, data: dict, event_id: str | None = None) -> str:
    head = f"id: {event_id}\n" if event_id else ""
    return f"{head}event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


class Subscriber:
    def __init__(self):
        self.queue: asyncio.Queue[str] = asyncio.Queue(QUEUE_SIZE)
        self.overflowed = False


class OfficeHub:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.boot = secrets.token_hex(4)          # event ids from an earlier run are never replayed
        self.counter = 0
        self.sessions: dict[str, SessionState] = {}
        self.ring: deque[tuple[int, str]] = deque(maxlen=RING_SIZE)
        self.subscribers: set[Subscriber] = set()
        self._last_seq: OrderedDict[str, int] = OrderedDict()
        self.stopped: OrderedDict[str, None] = OrderedDict()   # sessions that left after giving up: retries keep them out
        self.facts: list[tuple[str, str | None, int]] = []   # progress not yet saved
        self.claude_requests = 0                  # Claude Code requests to the proxy right now
        self.claude_last = float("-inf")          # when the last one ended

    def claude_request(self, started: bool) -> None:
        """Called by the proxy around each Claude Code request. Nothing of the request is kept."""
        self.claude_requests = max(0, self.claude_requests + (1 if started else -1))
        if not started:
            self.claude_last = self.clock()

    def take_facts(self) -> list[tuple[str, str | None, int]]:
        facts, self.facts = self.facts, []
        return facts

    def _count(self, kind: str, state: SessionState, event: dict, new: bool) -> None:
        """What this event adds to the progress. Called before the state changes."""
        agent = event.get("agent", state.agent)
        add = lambda counter: self.facts.append((counter, agent, 1))
        if event.get("parent") and (new or not state.parent):
            add("subagents")
        if kind == "tool.start":
            add("tools")
            if event.get("tool"):
                self.facts.append((f"tool:{event['tool']}", None, 1))
        elif kind == "skill.start":
            add("skills")
        elif kind == "wait.permission" and state.wait != "permission":
            add("permissions")
        elif kind == "error" and event.get("code") == 429:
            state.limited = True
        elif kind == "idle":
            if state.busy and not (state.error and not state.error["retry"]):
                add("turns")
                if state.limited:
                    add("recovered_429")
            state.limited = False

    # ---------------------------------------------------------------- input
    def ingest(self, src: str, events: list[dict]) -> int:
        """Applies a validated batch. Repeated or older `seq` values of the same source are dropped."""
        self.prune()
        accepted = 0
        for event in events:
            seq = event["seq"]
            if seq <= self._last_seq.get(src, -1):
                continue
            self._last_seq[src] = seq
            self._last_seq.move_to_end(src)
            while len(self._last_seq) > MAX_SOURCES:
                self._last_seq.popitem(last=False)
            self._apply({k: v for k, v in event.items() if k != "seq" and v is not None})
            accepted += 1
        return accepted

    def _apply(self, event: dict) -> None:
        kind, sid = event["type"], event["session"]
        if kind == "session.end":
            if self.sessions.pop(sid, None) is not None:
                self._publish(event)
            return
        state = self.sessions.get(sid)
        if kind == "ping":  # still working: nothing changes and nothing is published
            if state is not None and not state.gave_up:
                state.seen = self.clock()
            return
        # More retries of an agent that already stopped change nothing: it leaves, or stays out, as one that finished.
        if kind == "error" and event.get("retry") and ((state is not None and state.gave_up) or (state is None and sid in self.stopped)):
            return
        if kind in ("busy", "tool.start", "skill.start"):
            self.stopped.pop(sid, None)
        new = state is None
        # Hooks run side by side: a closing event may land after the session ended, and must not bring it back.
        if new and event.get("client") in HOOK_CLIENTS and kind in ("idle", "tool.end", "skill.end", "wait.done"):
            return
        if new:
            while len(self.sessions) >= MAX_SESSIONS:
                self._end(min(self.sessions.values(), key=lambda s: s.seen).session)
            state = self.sessions[sid] = SessionState(session=sid, ts=event["ts"], seen=self.clock())
        self._count(kind, state, event, new)
        state.seen = self.clock()
        state.ts = max(state.ts, event["ts"])
        state.parent = event.get("parent", state.parent)
        state.agent = event.get("agent", state.agent)
        state.client = event.get("client", state.client)
        if kind == "busy":
            state.busy, state.wait = True, None
            if state.error and not state.error["retry"]:
                state.error = None
        elif kind == "idle":
            state.busy, state.tool, state.skill, state.wait = False, None, None, None
            if state.error and state.error["retry"]:
                state.error = None
        elif kind == "tool.start":
            state.busy, state.tool, state.error = True, event.get("tool"), None
        elif kind == "tool.end":
            state.tool = None
        elif kind == "skill.start":
            state.busy, state.skill, state.error = True, event.get("skill"), None
        elif kind == "skill.end":
            state.skill = None
        elif kind in ("wait.permission", "wait.question"):
            state.wait = kind.split(".")[1]
        elif kind == "wait.done":
            state.wait = None
        elif kind == "error":
            code = event.get("code", "ERR")
            if not state.error or state.error["code"] != code:
                state.error_since = self.clock()
            state.error = {"code": code, "retry": bool(event.get("retry"))}
            state.last_code = state.error["code"]
        elif kind == "usage":
            # A model change replaces both ids; one that could not be sent leaves them unknown, not stale.
            state.provider, state.model = event.get("provider"), event.get("model")
            state.tokens = event.get("tokens", state.tokens)
        if kind in ("busy", "tool.start", "skill.start"):
            state.gave_up = False   # it came back to work
        if not state.error:
            state.error_since = None
        if state.busy and kind in ("busy", "tool.start", "skill.start"):
            self.facts.append(("peak", None, sum(s.busy for s in self.sessions.values())))
        self._publish(event)

    # ---------------------------------------------------------------- lifetime
    def _end(self, sid: str) -> None:
        state = self.sessions.pop(sid)
        if state.gave_up:
            self.stopped[sid] = None
            while len(self.stopped) > MAX_SESSIONS:
                self.stopped.popitem(last=False)
        self._publish({"type": "session.end", "session": sid, "ts": state.ts})

    def _give_up(self, state: SessionState) -> None:
        """An agent that keeps retrying the same error (a quota or usage limit that will not come back soon) stops
        working, says why, and leaves after SESSION_TTL_S like one that finished."""
        state.gave_up = True
        state.busy, state.tool, state.skill, state.wait = False, None, None, None
        state.error = {"code": state.error["code"], "retry": False}
        state.seen = self.clock()
        self._publish({"type": "error", "session": state.session, "ts": state.ts, "code": state.error["code"]})
        self._publish({"type": "idle", "session": state.session, "ts": state.ts})

    def prune(self) -> None:
        """Idle sessions, and those of an OpenCode that was closed without saying goodbye (no more pings), leave
        after SESSION_TTL_S. One stuck retrying an error stops first."""
        now = self.clock()
        for state in [s for s in self.sessions.values() if s.error and s.error["retry"] and not s.gave_up
                      and s.error_since is not None and now - s.error_since > STUCK_RETRY_S]:
            self._give_up(state)
        # A Claude Code closed with Ctrl+C never says goodbye: thinking with no request to the model is not thinking.
        quiet = self.claude_requests == 0 and now - self.claude_last > CLAUDE_QUIET_S
        # Only for sessions whose requests go through this proxy: the user's own Claude Code (subscription) talks to
        # Anthropic directly, so a long think shows no request here and must not send it away.
        for state in [s for s in self.sessions.values() if quiet and s.client == "claude-code" and s.provider == PROXIED_CLAUDE
                      and s.busy and not s.tool and not s.skill and not s.wait and now - s.seen > CLAUDE_QUIET_S]:
            self._end(state.session)
        limit = now - SESSION_TTL_S
        for state in [s for s in self.sessions.values() if s.seen < limit]:
            if state.client in HOOK_CLIENTS and (state.busy or state.wait) and state.seen >= self.clock() - HOOK_BUSY_TTL_S:
                continue
            self._end(state.session)

    # ---------------------------------------------------------------- output
    def snapshot(self) -> dict:
        self.prune()
        return {"sessions": [s.public() for s in self.sessions.values()]}

    def _snapshot_message(self) -> str:
        data = self.snapshot()
        return sse("snapshot", data, f"{self.boot}-{self.counter}")

    def _publish(self, event: dict) -> None:
        self.counter += 1
        message = sse("office", event, f"{self.boot}-{self.counter}")
        self.ring.append((self.counter, message))
        for sub in self.subscribers:
            if sub.overflowed:
                continue
            try:
                sub.queue.put_nowait(message)
            except asyncio.QueueFull:
                sub.overflowed = True    # a slow reader gets a fresh snapshot instead of a backlog

    def _replay(self, last_event_id: str) -> list[str] | None:
        """Messages after `last_event_id`, or None when they are no longer all available."""
        boot, _, number = last_event_id.partition("-")
        if boot != self.boot or not number.isdecimal() or int(number) > self.counter:
            return None
        after = int(number)
        if after == self.counter:
            return []
        if not self.ring or self.ring[0][0] > after + 1:
            return None
        return [message for i, message in self.ring if i > after]

    def subscribe(self, last_event_id: str | None = None) -> tuple[Subscriber, list[str]]:
        self.prune()
        replay = self._replay(last_event_id) if last_event_id else None
        first = [self._snapshot_message()] if replay is None else replay
        sub = Subscriber()
        self.subscribers.add(sub)
        return sub, first

    def unsubscribe(self, sub: Subscriber) -> None:
        self.subscribers.discard(sub)

    async def stream(self, last_event_id: str | None = None, heartbeat_s: float = 15.0, still_allowed=lambda: True):
        """Server-sent events for one client. Ends when `still_allowed` turns false (for example after logout)."""
        sub, first = self.subscribe(last_event_id)
        try:
            yield "retry: 3000\n\n"
            for message in first:
                yield message
            checked = self.clock()
            while True:
                if sub.overflowed:
                    sub.queue = asyncio.Queue(QUEUE_SIZE)
                    sub.overflowed = False
                    yield self._snapshot_message()
                try:
                    message = await asyncio.wait_for(sub.queue.get(), heartbeat_s)
                except asyncio.TimeoutError:
                    message = None
                if message is None or self.clock() - checked >= heartbeat_s:
                    checked = self.clock()
                    if not still_allowed():
                        return
                    self.prune()
                yield message if message is not None else ": ping\n\n"
        finally:
            self.unsubscribe(sub)
