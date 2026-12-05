# Pixel Office: plan

Status: **approved 2026-12-05. Phase 0 done** (results in `research.md` §5). Phase 1 done. Phase 2 (backend hub and
live stream) done. Phase 3
(plugin and installer) done. Phase 4 (scenes and characters) done, pending review. Sheets are
text-grid data, not PNG files. Phase 5 (polish and docs) done; see ADR-025.

A new dashboard tab, **Office**, that shows each OpenCode agent as an original pixel-art character working in a
small top-down office, with a handheld-console look (240x160, 16x16 tiles). Characters react live to what the agents
do: they type at their PC while working, fetch something from a drawer when they use a skill, show a yellow "!" when
waiting for a permission and a red bubble with the error code when something fails.

---

## 0. What was verified before planning

Read for this plan: `README.md`, `docs/` (research, decisions, opencode-setup), `backend/app/main.py`,
`backend/app/security/*`, `backend/app/api/*`, `frontend/src` (App, pages, components), `frontend/nginx.conf.template`,
`scripts/install-oc-manager.mjs`, `scripts/oc-manager.mjs`.

### OpenCode plugin system (user's install: OpenCode **1.19.6**)

| Fact | Source | Status |
|---|---|---|
| A plugin is `(input) => Promise<Hooks>`. Hooks: `event` (every bus event), `tool.execute.before`, `tool.execute.after`, `permission.ask`, `chat.message`, `chat.params`, `chat.headers`, `command.execute.before`, `shell.env`, `config`, `dispose`, and `experimental.*` | `~/.opencode/node_modules/@opencode-ai/plugin@1.19.6/dist/index.d.ts` | **verified (types)** |
| `tool.execute.before` gives `{tool, sessionID, callID}` + `args`; `tool.execute.after` adds `title`, `output`, `metadata` | same | **verified (types)** |
| Bus events in the SDK typings: `session.created`, `session.status` (`idle` / `busy` / `retry{attempt,message,next}`), `session.idle`, `session.error` (`APIError.data.statusCode?`), `message.part.updated` (tool parts with `pending/running/completed/error`), `message.updated`, `permission.replied`, `command.executed`, ... | `@opencode-ai/sdk@1.19.6/dist/gen/types.gen.d.ts` | **verified (types)** |
| **The v1 typings say `permission.updated`, but the 1.19.6 binary only contains `permission.asked`** (0 vs 12 occurrences), which is the v2 name (`{id, sessionID, permission, patterns, metadata, always, tool?}`). Also present: `question.asked`, `session.status`, `session.error`, `message.part.updated` | `grep -a` on the binary + `sdk/dist/v2/gen/types.gen.d.ts` | **verified (strings), not observed at runtime** |
| Sessions have `parentID?` (child session = subagent) | v1 and v2 typings | **verified (types)** |
| A `skill` tool exists (`id:"skill"` in the binary). The model "loads a skill by calling the `skill` tool with its exact ID" | binary + opencode.ai/docs/skills | **verified** |
| Subagents: v2 docs say they run in child sessions "through the `subagent` tool" and in the background. The 1.x tool name (`task`?) is **not confirmed** | opencode.ai/docs/agents | **docs only (v2)** |
| Plugin loading: config directories auto-load `{plugin,plugins}/*.{ts,js}` | binary string | **verified (string)** |
| Config entries: npm names, relative paths (resolved from the config file that contains them), absolute paths, `file://` URLs. v2 docs: "Configured local paths must be directories" | opencode.ai/docs/plugins (v2) | **docs only (v2)** |
| 1.19.6 typings call the config key `plugin` (`Array<string | [string, options]>`); v2 docs show `plugins`. Both strings are in the binary | typings + binary | **ambiguous: Phase 0** |
| Whether a config given through `OPENCODE_CONFIG` (what this app uses) can declare plugins | not in the docs | **unverified: Phase 0** |
| Runtime (Bun, `fetch` available), how a throwing plugin is handled | the `/build/plugins` docs page returns 404 | **unverified: Phase 0** |
| Since which version these events exist | not in docs or releases | **unknown**. Release notes for 1.19.6 say "Plugins made for OpenCode 1 need an update" |

Conclusion: the event names differ between the 1.x typings, the 1.x runtime and 2.x. The plugin must therefore accept
**every known alias** and map it to our own small contract, and **Phase 0 records the real events** before any
product code depends on them.

### Constraints from this project

- The backend runs in Docker. It publishes `127.0.0.1:8787`, and the dashboard (nginx) is on `127.0.0.1:8788`
  (`oc-manager.localhost`). Both Windows and WSL OpenCode already reach `127.0.0.1:8787` (the proxy).
- The installer already sets **`FAM_API_TOKEN`** and **`OPENCODE_CONFIG`** for OpenCode on Windows and WSL, and the
  app writes **its own** `~/.config/opencode-accounts-manager/opencode.json` (plus a Windows copy). The user's
  `opencode.json` is never touched. The plugin reuses the same mechanism.
- Security today: TrustedHost (DNS rebinding), CORS limited to the dashboard origin, a session cookie + `x-fam-csrf`
  header for `/api/*`, a Bearer token for the proxy, a strict CSP (`default-src 'self'`, fonts and images from
  `'self'`/`data:`), redaction of secrets in logs.
- Frontend: React 18 + Vite + Tailwind, hash routing (`PAGES` in `App.tsx`), vitest + jsdom. **Zero runtime
  dependencies beyond React.**

---

## 1. Architecture, data flow and event contract

```
OpenCode (Windows or WSL, 1..n instances)
  └─ fam-office plugin (plain JS, no deps)
       maps OpenCode events → OfficeEvent v1, whitelists fields
       batches, fire-and-forget POST, 500 ms timeout, circuit breaker
            │  POST http://127.0.0.1:8787/office/events   (Bearer FAM_API_TOKEN)
            ▼
Backend (FastAPI, Docker)
  office router ─ validate (strict schema, regex, size caps) ─► OfficeHub (memory only)
                                                                 · current snapshot per session
                                                                 · ring buffer, last 256 events (ids)
                                                                 · fan-out to subscribers (bounded queues)
            │  GET /api/office/stream  (SSE, session cookie)   GET/PUT /api/office/prefs
            ▼
nginx (/api/office/stream: no buffering, long timeout)
            ▼
Dashboard › Office tab
  useOfficeStream (EventSource, auto-reconnect, Last-Event-ID, snapshot on connect)
     └─ Director: events → intents per character (coalescing, staleness)
          └─ Simulation (fixed 60 Hz step): state machines, A*, reservations
               └─ Renderer: 240x160 canvas, integer scale, sprites, bubbles, dialog box
```

### Why these choices

- **Plugin → backend over HTTP (POST), not the other way round.** The backend cannot reach OpenCode (it runs in
  Docker, and OpenCode has no stable server port), but OpenCode can already reach `127.0.0.1:8787`.
- **SSE, not WebSocket.** It is one-way, `EventSource` reconnects by itself and resends `Last-Event-ID`, Starlette
  streams it with no new dependency, and the session cookie works as for every other `/api/*` GET. No CSRF issue,
  because it is a GET.
- **In memory only.** Activity is never written to the database. A restart empties the office, and the plugin
  recreates the state with the next event. Only the preferences (scene, look per agent) are stored.

### Plugin authentication

- The plugin reads `FAM_API_TOKEN` from its own environment. The installer already sets it for OpenCode, so there is
  nothing new to configure.
- `/office/events` accepts **only** that token (`require_proxy_token`), is **write-only**, and is outside `/api/*`,
  so no session cookie and no CORS: a web page cannot read anything from it, and it is not sent by browsers.
- Alternative considered: a separate `FAM_OFFICE_TOKEN`. This would add a variable to install and uninstall on two
  OSes for little gain, because the proxy token already grants more than this does. We can add it later if wanted.
- Limits: body ≤ 16 KB, ≤ 50 events per batch, a token-bucket of 20 requests/s per client IP. Above that the server
  answers 429 and the plugin drops (it never retries in a loop).

### Event contract (`OfficeEvent` v1)

Sent as `{"v": 1, "src": "<instance>", "events": [ ... ]}`:

| Field | Type / rule | Meaning |
|---|---|---|
| `seq` | int ≥ 0 | Per-instance counter, so the server drops duplicates and out-of-order events |
| `ts` | int, ms epoch | When it happened in OpenCode |
| `type` | enum, see below | |
| `session` | `^[A-Za-z0-9_-]{1,64}$` | OpenCode session ID (opaque) |
| `parent` | same, optional | Parent session ID → this is a subagent |
| `agent` | `^[a-z0-9][a-z0-9_-]{0,31}$`, optional | Agent name (`build`, `plan`, `explore`, a custom agent) |
| `tool` | `^[A-Za-z0-9_.:-]{1,48}$`, optional | Tool name only (`read`, `edit`, `bash`, `mcp_x_y`). Never arguments |
| `skill` | `^[A-Za-z0-9_.:-]{1,64}$`, optional | Skill ID only |
| `code` | int 100–599 or the literal `"ERR"`, optional | Error code. Never a message |
| `retry` | boolean, optional | The error comes from a retry that may still succeed |

`src` is a random 8-hex ID created when the plugin starts. It is not derived from the user, machine or project.

Types: `session.start`, `session.end`, `busy`, `idle`, `tool.start`, `tool.end`, `skill.start`, `skill.end`,
`wait.permission`, `wait.question`, `wait.done`, `error`.

**Never sent:** prompts, message text, session titles (they are derived from the prompt), tool arguments or output,
file names or paths, `directory`/`worktree`/project IDs, error messages, response bodies, headers, keys. The plugin
builds every event field by field from a whitelist: no field is ever copied wholesale. **The server enforces the same
schema again** (`extra="forbid"`, regexes, enums), so a buggy or old plugin cannot push text through.

### Mapping (plugin side; aliases for 1.x and 2.x)

| OpenCode | OfficeEvent |
|---|---|
| `session.created` (`info.parentID?`) | `session.start` (+`parent`) |
| `session.deleted` | `session.end` |
| `session.created.info.agent`, `message.updated` (role user) `info.agent` | sets `agent` for that session (sent with the next event) |
| `session.status` busy | `busy` |
| `session.status` idle, `session.idle` | `idle` |
| `session.status` retry | `error` with `code` = the first 3-digit HTTP status found **locally** in the retry message, else `ERR`. Only the number leaves |
| `message.part.updated` tool part `running` (first time per `callID`) | `tool.start` (`tool`); for `tool == "skill"` → `skill.start` with `skill` = `state.input.name` if it matches the regex. **No `tool.execute.*` hooks**: a throwing hook breaks the tool (research §5.3) |
| tool part `completed` or `error` | `tool.end` / `skill.end` |
| `permission.asked`, `permission.updated` (alias) | `wait.permission` |
| `permission.replied` | `wait.done` |
| `question.asked` / `question.replied` / `question.rejected` | `wait.question` / `wait.done` |
| `session.error` `APIError` | `error`, `code = data.statusCode ?? "ERR"` |
| `session.error` `MessageAbortedError` (user pressed Esc) | `idle` (not an error) |
| `session.error` other | `error`, `code = "ERR"` |

Tool categories decide the animation, in the frontend: read/grep/glob/list/webfetch → *reading*;
edit/write/patch → *writing*; bash/shell → *running*; anything else → *working*.

### Failure isolation (OpenCode must never notice)

- Every hook body is wrapped in `try/catch` and returns immediately. Network work runs on a detached promise. No hook
  ever awaits the network.
- There is a bounded queue (200 events, drop oldest), a flush every 250 ms or at 20 events, `AbortSignal.timeout(500)`,
  and a circuit breaker (after 3 failures, stop for 30 s, then 1 probe).
- The plugin never logs payloads, and never writes to stdout/stderr (that would show up in the TUI).
- A kill switch: `FAM_OFFICE=off` in the environment makes the plugin a no-op. `oc-manager office off` removes the
  plugin entry from the generated config.
- If the backend is down, events are dropped silently. When it comes back, the next event rebuilds the state.

### Live stream to the frontend

- `GET /api/office/stream`: `text/event-stream`, plus `X-Accel-Buffering: no` and `Cache-Control: no-store`.
  - On connect it sends a `snapshot` event (current state of every live session), then deltas with `id:`.
  - It sends a `retry: 3000` line and a comment heartbeat every 15 s.
  - With `Last-Event-ID` it replays from the ring buffer, or sends a fresh snapshot if that ID is gone.
- Each subscriber gets a bounded `asyncio.Queue` (100). A slow client gets dropped events and then a new snapshot, so
  the server never blocks.
- Sessions with no event for 30 min are pruned (OpenCode may die without `session.deleted`).
- nginx: a `location = /api/office/stream` with `proxy_buffering off; proxy_read_timeout 1h;`.
- Frontend: `EventSource` reconnects natively. On top of that the hook does backoff (1, 2, 5, 10 s) after an error
  status and shows a small "Reconnecting…" badge. A 401 sends the user to the login page as today.

---

## 2. Character state machine

### Layers

1. **Activity (truth, from events).** Per character: `work` (none | reading | writing | running | working), `skill`
   (pending trip?), `wait` (none | permission | question), `error` (code | null), `session` (alive | ended).
   Last write wins, and older `seq`/`ts` are ignored.
2. **Intent (what to do next).** Computed from the activity by priority. A character keeps **one** pending intent
   (a mailbox of size 1). A new intent replaces the pending one, so stale states are dropped and never queued.
3. **Action (what is on screen).** A small script: walk path → do animation for ≥ min time → done. When an action
   finishes, or when a higher-priority intent arrives (see below), the character re-plans from the current intent.

### Priorities (high → low)

| P | Intent | Trigger | On screen | Interrupts |
|---|---|---|---|---|
| 6 | **Leave** | `session.end`, or 30 min with no events | Walks to the door, fades out | everything |
| 5 | **Wait** | `wait.permission` / `wait.question` | Stops where it is and faces the camera; yellow "!" bubble (question: "?"). The rest of the office keeps moving | everything below, **mid-step** (it finishes the current tile) |
| 4 | **Error** | `error` | Red bubble with only the code (`429`, `500`, `ERR`). Sits at its PC, idle | a bubble, not a move. Cleared by the next `busy`/`tool.*`/`skill.*` |
| 3 | **Skill trip** | `skill.start` | Gets up, walks to the drawer, searches (≥ 1.5 s), walks back, sits | work and leisure |
| 2 | **Work** | `busy`, `tool.start` | Walks to its PC, sits, animation by tool category (typing / reading screen / running: bouncing keys) | leisure and wander, **immediately** (drops a cup or stands up from the sofa) |
| 1 | **Leisure** | `idle` after having worked | One random activity: coffee machine (prepare + drink), water a plant, sofa, chat with an idle colleague. Then wander | wander |
| 0 | **Wander** | idle with nothing else to do | Random walkable tile within 6 tiles, then a **pause of 4–12 s** (mostly standing still: blink, look around) | nothing |

### Timing rules (millisecond events)

- **Minimum durations:** sit-down 300 ms, typing 1.2 s, skill search 1.5 s, coffee 4 s, plant 3 s, sofa 6 s,
  chat 5 s, bubble shown at least 800 ms.
- A higher-priority intent **only preempts at a safe point**: at the end of the current tile step (≤ 200 ms), or after
  the minimum duration of the current animation if it is a P2 work animation being replaced by another work category
  (which only changes the animation, with no walk).
- **Coalescing:** `tool.start` → `tool.end` → `tool.start` in 30 ms is one continuous *typing*. A `busy` → `idle`
  shorter than the walk to the PC still walks to the PC and types for the minimum time, then goes idle. It is never
  replayed twice.
- **Skill trip:** at most one pending trip. If several `skill.*` arrive during a trip, nothing is queued. A pending
  trip older than 10 s is dropped (the work has moved on).
- **Staleness:** any intent older than 10 s that has not started is discarded. Events with `ts` older than the
  character's last applied `ts` are ignored, so a reconnect replay never rewinds.
- **No accumulated delay:** the simulation uses real time (fixed step, max 5 steps per frame). Hidden tab → pause.
  On return, the simulation does **not** fast-forward: it applies the latest snapshot as the new intents, and the
  characters re-plan from where they stand.

### Space rules

- **Grid:** 15x10 tiles (240x160 / 16), 4-directional movement, 1 tile per 200 ms (≈ 5 tiles/s).
- **Pathfinding:** A* over walkable tiles, with furniture from the scene's collision layer.
- **Characters as obstacles:** a character **reserves the next tile before stepping**. A blocked step waits 300 ms,
  then re-plans with the blocking character as a temporary wall. After 3 failures, the lower-priority character
  (then the higher ID) steps aside to a free neighbour tile. This rules out deadlock in 1-tile corridors.
- **Interaction points** (PC, drawer, coffee machine, sofa seat, plant, chat spot): each has an approach tile, a
  facing and capacity 1. A character **reserves** a point before walking to it.
  - Taken → it picks another leisure activity, or another drawer if the scene has more than one.
  - For work → it queues on a "waiting tile" next to it. Its own PC is never taken by others.
- **Desks:** each character owns one desk with a PC. The scene defines N desks (Phase 1 scene: 6).
  - Extra sessions become **visitors**: they share the meeting table (still one seat each).
  - Subagents take a free desk near their parent's.

### Reduced motion and visibility

- `prefers-reduced-motion: reduce`:
  - No wandering, and no walking animation. A character fades out and in at its destination, in 150 ms.
  - The dialog text appears at once. Scene transitions are a cut.
  - Bubbles still show (they carry information).
- `document.hidden` stops the loop (`requestAnimationFrame` is not scheduled). The stream stays connected, so the
  state is current on return.

---

## 3. Files to create or modify

### Backend

| File | Change |
|---|---|
| `backend/app/api/office.py` (new) | `POST /office/events` (proxy token, size/rate limits), `GET /api/office/stream` (SSE, admin), `GET/PUT /api/office/prefs` (admin) |
| `backend/app/services/office_hub.py` (new) | In-memory hub: snapshot per session, ring buffer, dedup by `(src, seq)`, pruning, subscriber fan-out |
| `backend/app/api/schemas.py` | `OfficeEvent`, `OfficeBatch` (strict), `OfficePrefs` |
| `backend/app/services/ui_settings.py` | One key `office` (JSON: scene, look per agent name). No migration if the key-value table fits; otherwise migration 0008 |
| `backend/app/security/rate_limit.py` | Reuse it for the ingest bucket |
| `backend/app/main.py` | Include the router, create the hub in `lifespan` |
| `backend/app/config.py` | `office_enabled: bool = True` |
| `backend/app/services/opencode_sync.py` | Add the plugin entry to **our** generated config (form decided in Phase 0) |
| `backend/app/tests/test_office.py` (new) | Schema rejects extra fields and text; auth; limits; dedup; snapshot + replay; slow subscriber; pruning |

### OpenCode plugin

| File | Change |
|---|---|
| `opencode-plugin/fam-office/index.js` (new) | The plugin: mapping table, whitelist, queue, breaker. Plain ES module, no dependencies |
| `opencode-plugin/fam-office/package.json` (new) | Only if Phase 0 shows that a directory entry needs one |
| `opencode-plugin/test/*.test.mjs` (new) | `node --test` (Node is already required by the scripts): mapping for 1.x and 2.x samples; never sends forbidden fields; hooks return within 5 ms with the backend down; breaker |

### Installer and command

| File | Change |
|---|---|
| `scripts/install-oc-manager.mjs` | Copy the plugin next to the generated config, for WSL and Windows (`~/.config/opencode-accounts-manager/plugins/fam-office/`); uninstall removes that folder. Still never touches `opencode.json` |
| `scripts/oc-manager.mjs` | `office on|off|status|demo` (demo: posts a scripted burst of fake events to the backend); `sync` also copies the plugin to the Windows side |
| `scripts/doctor.mjs` | Check that the plugin file exists and the backend received an event in the last N minutes (optional) |
| `frontend/nginx.conf.template` | SSE location |

### Frontend

| File | Change |
|---|---|
| `frontend/src/App.tsx` | New page `office` in `PAGES` |
| `frontend/src/pages/Office.tsx` (new) | Page: canvas, scene selector, character editor, connection badge, demo panel |
| `frontend/src/office/stream.ts` | `useOfficeStream`: EventSource, snapshot/delta, reconnect |
| `frontend/src/office/director.ts` | Events → activity → intent per character (priorities, coalescing, staleness) |
| `frontend/src/office/character.ts` | Action scripts, minimum durations, state machine |
| `frontend/src/office/grid.ts`, `astar.ts`, `reservations.ts` | Grid, A*, tile and point reservations, yielding |
| `frontend/src/office/loop.ts` | Fixed-step loop, visibility pause, reduced motion |
| `frontend/src/office/render.ts` | Canvas 240x160, integer scale, `imageSmoothingEnabled = false`, y-sorted layers, bubbles, dialog box with typewriter text, transitions (column wipe / fade) |
| `frontend/src/office/sprites.ts` | Spritesheet loader (PNG + JSON manifest), palette swap per character |
| `frontend/src/office/font.ts` | Bitmap font from a sheet |
| `frontend/src/office/demo.ts` | Simulated sessions and a button for each event type, plus "burst" and "random" modes |
| `frontend/src/office/assets/` | `characters.png/json`, `office.png`, `scene-office.json` (tiles, collision, interaction points, desks), `font.png/json` |
| `frontend/src/components/icons.tsx`, `help.tsx` | Icon and help panel for the tab |
| `frontend/src/tests/office/*.test.ts` | Logic tests (no canvas in jsdom): A*, reservations, yielding, director coalescing with fake timers, stream reconnect with a fake EventSource, preferences |

### Docs

`README.md` (an Office section and privacy notes), `docs/decisions.md` (ADR-025), `docs/research.md` (§ OpenCode
plugin events, as observed in Phase 0), this file.

### Art and formats (original, replaceable)

- **Characters:** a sheet of layers (body, hair, top, bottom, accessory), each frame 16x24, 4 directions x walk(4) +
  sit + type(2) + read + carry + drink + water + idle-blink.
  - The JSON manifest gives frame rects, anchors (feet) and animation timings, plus **palette slots** (skin, hair,
    top, bottom, outline), recoloured at load time into an offscreen canvas.
  - A new sheet with the same manifest keys replaces the art without touching any logic.
- **Scenes:** a JSON tile map (floor, walls, furniture-back, furniture-front, collision, interaction points with type,
  approach tile, facing, desks), plus a tileset PNG.
- **Look:** dark 1-px outlines, at most 4 colours per material plus the outline, a 32-colour master palette.
- **Originality checklist** (reviewed for every asset):
  - No existing game's characters, tiles, menus, dialog-box frames, fonts, sounds or names.
  - The office theme, furniture and character designs are our own.
  - "Handheld-era" means only the resolution, tile size and colour discipline.
- **Phase-1 art** is drawn by me as text pixel grids (palette indices) converted to PNG by a small build script.
  It is original and diffable, with no image editor needed.

### Dependencies

**None new.**
- Canvas, `EventSource`, `requestAnimationFrame` and `matchMedia` are browser APIs.
- SSE uses Starlette's `StreamingResponse`.
- The plugin uses the runtime's `fetch`.
- Tests use the existing vitest/pytest, plus `node --test` (built in).
- The pixel font is **our own 5x7 bitmap**, drawn like the sprites. This avoids licence review and a font file
  through the CSP. If you prefer a published font, a CC0/OFL one can replace it after checking its licence.

---

## 4. Phases

Each phase ends with tests green, a short demo (screenshots via headless Edge as for the README) and a stop for your
review. Nothing is committed without your OK.

### Phase 0: Verify the plugin runtime (research only, no product code)

- **What:** a throwaway probe plugin in the scratchpad records **event types and field names only** (no values) to a
  local file.
  - It is loaded through a test `OPENCODE_CONFIG` in a temp directory, with your global config left as is.
  - Run on **WSL CLI 1.19.6**, and on Windows desktop if you want.
- **Triggers:**
  - a short prompt that reads a file (tool);
  - one `edit` (permission ask, if your config asks);
  - one skill load;
  - one subagent;
  - a 429 forced by **our own proxy** (we mark a model's minute quota as blocked locally, so Google is not hit);
  - an Esc abort.
- **Acceptance:** a table in `docs/research.md` giving, for each behaviour, the real event name, the fields present,
  the subagent tool name and the plugin config form. That form is one of `plugin` or `plugins`, file or directory,
  relative path from an `OPENCODE_CONFIG` file. The table must also cover what happens when the plugin throws, and
  what happens when the backend is down.
- **Cost:** about 5 cheap requests on an account you choose.

### Phase 1: Mock with simulated events (frontend only)

- **What:**
  - The Office tab with 1 scene (office: 6 desks, drawer, coffee machine, sofa, plant, meeting table, door) and
    3 characters.
  - A demo panel with a button for **each** event (`busy`, each tool category, `skill.start/end`,
    `wait.permission`, `wait.question`, `wait.done`, `error 429`, `error ERR`, `idle`, `session.end`, subagent start),
    a **burst** mode (40 events in 200 ms) and **random** mode.
  - No backend.
- **Acceptance:**
  - Integer scale only, no blur at 1x–6x, and the letterbox keeps 240x160.
  - Characters never overlap or walk through furniture: there is a test, plus a debug overlay of the collision layer.
  - Idle characters stand still most of the time: measured, they move < 40 % of a 2-minute idle window.
  - Work interrupts leisure within one tile step.
  - "!" and the code bubbles appear and clear by the rules. The error shows only the code.
  - A burst ends in the latest state, with no backlog and no skipped frames (P95 frame time < 8 ms on your laptop).
  - No two characters use the same interaction point at once.
  - A hidden tab stops the loop.
  - Reduced motion follows section 2.
- **Tests:**
  - A* (walls, unreachable).
  - Reservations (contention, release on interrupt).
  - Yielding in a corridor (no deadlock in 1000 random runs, seeded).
  - Director (priorities, coalescing, staleness, minimum durations with fake timers).
  - Bubble rules.
  - Reduced-motion branch.
  - Page render.

### Phase 2: Backend hub and live stream

- **What:** the `office` router and hub, SSE through nginx, the frontend switched from the demo to the stream (the
  demo stays as a toggle). `oc-manager office demo` posts a scripted burst with the real token.
- **Acceptance:**
  - Events posted with curl appear in the tab in < 200 ms.
  - Killing and restarting the backend reconnects by itself and shows a fresh snapshot.
  - A body with any field outside the contract is rejected with 422, and its content is not logged.
  - No CSP change.
  - All security headers stay in place.
- **Tests:** pytest for schema/auth/limits/dedup/replay/slow subscriber/pruning; vitest for reconnect and the
  snapshot merge.

### Phase 3: The OpenCode plugin and the installer

- **What:**
  - The plugin with the Phase-0 mapping.
  - Install/uninstall on WSL and Windows.
  - `sync` writes the plugin entry into our own config.
  - `office on|off|status`.
  - The doctor check.
- **Acceptance:**
  - A real session moves its character: type while reading/editing, drawer for a skill, "!" while a permission is
    pending, red `429` when our proxy blocks.
  - With the backend stopped, OpenCode behaves exactly as without the plugin (timed: no added latency > 5 ms per
    hook).
  - `FAM_OFFICE=off` disables it.
  - Uninstall leaves no file behind.
  - `opencode.json` is untouched (checksum before/after, as in Phase 0 of the main project).
- **Tests:** `node --test` for the plugin (1.x and 2.x samples, forbidden fields, timing, breaker); installer dry-run.

### Phase 4: Customisation and more scenes

- **What:**
  - A scene selector with 2 more original scenes (e.g. night office, rooftop garden office), with transitions.
  - A character editor per agent name: body, hair, top, bottom, accessory and colours from the palette. It is stored
    on the server (`/api/office/prefs`) so every browser sees the same.
- **Acceptance:**
  - The choice survives reload and restart.
  - A new agent gets a deterministic default look (hash of the name).
  - Swapping a spritesheet with the same manifest needs no code change (a test loads an alternate sheet).

### Phase 5: Polish and documentation

- **What:** the dialog box narration ("BUILD is writing.", "EXPLORE joined.", "PLAN needs permission."), README
  section, ADR-025, screenshots, performance check with 12 characters.

---

## 5. Risks, unverified assumptions, alternatives

| Risk / assumption | Mitigation | Alternative |
|---|---|---|
| Event names differ between 1.x typings, 1.x runtime and 2.x (already seen: `permission.updated` vs `permission.asked`) | The plugin accepts all aliases; Phase 0 records the real ones; unknown events are ignored | — |
| `OPENCODE_CONFIG` may not load plugins, or only from directories, or the key is `plugin` vs `plugins` | Phase 0 decides | Copy the plugin into `~/.config/opencode/plugin(s)/` (auto-loaded; still not `opencode.json`, removed on uninstall). Needs your OK because it is your OpenCode folder |
| A plugin that throws or hangs could affect OpenCode (an external plugin once made `opencode run` hang, research §1) | Hooks never await, try/catch, timeouts, breaker, kill switch; Phase 3 measures it | Event-only mode (no `tool.execute.*` hooks), using `message.part.updated` instead |
| The subagent tool name in 1.x (`task`?) and how the child session links to its parent | Rely on `session.created.parentID`, not on the tool name | — |
| Retry messages may not include the HTTP code | `ERR` then; the code is parsed locally, never sent as text | Our proxy can add the status to its own error text, which it already controls |
| Multiple OpenCode instances (terminal + desktop) send overlapping sessions | Keyed by session ID; `src` only dedups | — |
| Too many sessions for the desks | Visitors at the meeting table; more desks in larger scenes | Paginate, one room per project (needs project ID, which is not sent today) |
| nginx or a proxy buffering SSE | A dedicated location + `X-Accel-Buffering: no` | Long polling every 1 s |
| Windows paths for the plugin entry | A relative entry resolved from the config file works for both copies, if Phase 0 confirms | An absolute path per OS, written by `sync` |
| Art time and quality | Text-grid sprites in Phase 1, replaceable sheets | You supply sheets in the same format |
| Resemblance to existing games | Originality checklist in section 3; no borrowed UI frames, fonts or names | — |
| Session titles or paths leaking through a future plugin change | The server-side strict schema rejects them; a test asserts it | — |

---

## 6. Questions for you

1. **One character per what?** I recommend **per OpenCode session** (each conversation, and each subagent, is a
   person), with its look chosen **per agent name** (all `build` sessions look alike). The alternative is one
   character per agent name, with sessions merged.
2. **Questions from the agent** (`question.asked`): also yellow, with "?" instead of "!"? Or the same "!"?
3. **OpenCode retrying a per-minute 429 on its own:** show the red `429` while it retries (my proposal), or only on a
   final error?
4. **Preferences:** stored on the server (the same in every browser, my proposal) or only in this browser?
5. **Dialog box:** narrate events with agent and tool names only ("BUILD is running a command."), or keep it for
   demo/help text only?
6. **Phase 0 cost:** OK to spend about 5 cheap requests? With which account? Also test the Windows desktop app?
7. **Plugin location:** if `OPENCODE_CONFIG` cannot load it, may I install it in `~/.config/opencode/plugin/`
   (outside `opencode.json`, removed on uninstall)?
8. **Art:** shall I draw the original sprites myself (text-grid pixels), or will you provide sheets?
9. **Font:** our own 5x7 bitmap font (my proposal), or a published CC0/OFL pixel font?
10. **When a session ends:** the character leaves at once, or after finishing its coffee?
11. **Order:** this branch has the uncommitted OpenRouter work. Should I commit that first, before starting this?
