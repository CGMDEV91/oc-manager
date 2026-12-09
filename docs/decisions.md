# Architecture decisions (ADRs)

Format: context → decision → consequences. ADR-001…011 accepted on 2026-12-03 (end of Phase 0). ADR-004 was approved with "403, configurable".

## ADR-001 — OpenCode config format: V1 by default, V2 detected by version
- **Context**: OpenCode 1.19.6 only loads `provider` (V1). It ignores `providers` (V2), which is what the current docs describe for 2.x (research §1.1).
- **Decision**:
  - `opencode_sync` supports both formats.
  - It picks automatically from `opencode --version`: major < 2 → V1, ≥ 2 → V2.
  - A manual override is available in Settings.
- **Consequences**:
  - The V2 generator is tested only against the schema until 2.x is installed.
  - V2 → `providers.free-accounts{package, env:["FAM_API_TOKEN"], settings.baseURL, models.<alias>{modelID, name, limit, capabilities}}`.

## ADR-002 — Own config file, loaded with `OPENCODE_CONFIG`
- **Context**: `OPENCODE_CONFIG` merges on top of the global config (research §1.2). Arrays are replaced, not merged, and the user's global config restricts `enabled_providers`.
- **Decision**:
  - The app writes `~/.config/opencode-accounts-manager/opencode.json` (configurable path) with an atomic write (tmp + `os.replace`).
  - It **reads** the effective `enabled_providers` from the global/project config and writes the union with `free-accounts`. It also keeps `disabled_providers` without our ID.
  - It never writes the personal `opencode.json`. The shared-file mode (backup, write only our key, validate) stays as a documented fallback but is off.
- **Consequences**:
  - The user launches OpenCode with `OPENCODE_CONFIG=...`, documented as an alias in `opencode-setup.md`.
  - If the user changes their `enabled_providers`, they need to run "Sync now" again. The dashboard warns when it detects a mismatch.

## ADR-003 — The catalog needs an OpenCode restart
- **Context**: OpenCode doesn't call `/v1/models` and doesn't hot-reload `OPENCODE_CONFIG` (research §1.3).
- **Decision**:
  - After each sync, the dashboard and the API say "Restart OpenCode to see the changes in /models".
  - `/v1/models` is still implemented for other clients and to diagnose problems.
- **Consequences**: we document it in `opencode-setup.md`.
- **Disabling an alias**: the generated config only includes enabled aliases. If OpenCode hasn't been restarted yet, the proxy answers the old alias with a clear 404 (`model_disabled`, "Reinicia OpenCode…").

## ADR-004 — Limit errors: status depends on the time to recovery (accepted: 403, configurable)
- **Context**:
  - OpenCode retries 429s with backoff and honours `retry-after`. A daily limit reported as 429 either hangs OpenCode or delays the message.
  - With 400/402/403, OpenCode shows our message immediately with a single request (research §1.6).
  - The brief asks for a "429 in OpenAI format".
- **Decision**:
  - `rate_limit_minute` (recovery ≤ 60 s) → **429** with `retry-after: <retryDelay>`. OpenCode retries by itself on the **same** account, which isn't rotation. While `recovery_at` hasn't passed, the proxy answers from its own state and doesn't hit Gemini.
  - `daily_limit` / `monthly_limit` / `quota_exhausted` (recovery far away) → **non-retryable status**, default **403**, with `type:"rate_limit_exceeded"`, `code:"daily_limit"` and the readable message (time in Europe/Madrid plus alternatives from another `quota_scope`). The status is configurable in Settings (`limit_error_status_long`: 429 | 402 | 403).
  - The response body is always in OpenAI format: `{"error":{"message","type","code","param":null}}`.
- **Consequences**:
  - The message appears in the TUI in under 1 s.
  - It departs from the brief's literal "429". That's why it's configurable and why I'm asking for your approval.

## ADR-005 — Classifying Gemini errors
- **Context**: errors come in Google format inside a JSON array, with full `details` (research §2.3).
- **Decision**: the classifier normalises both forms (`[{error}]` and `{error}`), then classifies by HTTP status, `status`, `details[].@type`, `quotaId` and `message`.

  | Condition | Class |
  |---|---|
  | 429 + `quotaId ~ PerMinute` | `rate_limit_minute` (TPM if `quotaMetric ~ token`) |
  | 429 + `PerDay` | `daily_limit`, `recovery_at` = next midnight Pacific time |
  | 429 without a recognisable quota | `quota_exhausted`; `recovery_at` comes from `retryDelay`, or is an estimate marked `estimated` |
  | 401 / 403 `PERMISSION_DENIED` / "API key not valid" / "leaked" | `auth_error` |
  | 404 / "no longer available" | `model_unavailable` (at alias level, not the account) |
  | 400 + "token count exceeds" / context | `context_too_long` |
  | 503 / 500 / 504 | `upstream_error` |
  | httpx errors | `network_error` |

  - `quotaValue` is saved to `QuotaState` with `source=provider`.
  - There are tests for each class with the fixtures in `docs/fixtures/gemini/`, which will move to `backend/app/tests/fixtures/`.

## ADR-006 — The proxy preserves `thought_signature`
- **Context**: OpenCode drops `extra_content.google.thought_signature`, which leads to a 400 on the second tool turn (research §2.2).
- **Decision**:
  - The proxy caches `tool_call_id → extra_content` per account, in memory with a TTL plus a bounded LRU. It's metadata, not a prompt.
  - It re-injects the cached value into the assistant `tool_calls` that lack one.
  - It passes everything else through without changes, unknown fields included.
- **Consequences**:
  - After a backend restart, an old session can fail with a 400 on the next tool turn. That gets classified as `upstream_error` with a hint to "retry the turn".
  - Optional: persist the cache in SQLite (signatures are opaque, not prompts).

## ADR-007 — Streaming usage
- **Context**: Gemini sends cumulative `usage` in every chunk, has no `choices:[]` chunk, and ends a tool stream with `finish_reason:"stop"`.
- **Decision**:
  - The proxy keeps the **last** `usage` it sees and logs it in a `finally` (also if the client disconnects).
  - It doesn't rewrite `finish_reason`, because OpenCode works with it as is.
  - If no `usage` arrives, it logs `estimated=true` with a local estimate (chars/4).

## ADR-008 — Model list ≠ availability
- **Decision**:
  - "Test connection" sends a minimal call (`max_tokens:1`) to the chosen `upstream_model`.
  - The model list (prefixed `models/`) is only used to suggest models.
  - Per-model 404 and 503 errors don't change the account's status.

## ADR-009 — Use terms
- **Decision**:
  - Single-user, local only (`127.0.0.1`). Never offered to third parties (APIs ToS §4(a)(1)).
  - A free-tier Gemini account requires `legitimacy_ack`, with date and the text that was accepted.
  - The dashboard gives no advice about moving to a paid account (removed on the user's request): it only states that nothing switches automatically.
  - No automatic rotation.
  - If the app were ever shared with users in the EEA, it would have to use paid projects only (Gemini Additional Terms).

## ADR-010 — Cerebras out of scope
`ProviderAdapter` (an abstract class) is defined with `chat()`, `list_models()`, `test_connection()`, `classify_error()` and `quota_scope()`. Only `GeminiAdapter` is implemented.

## ADR-011 — Structure and dev environment
- We keep the structure from the brief. The Gemini fixtures live in `backend/app/tests/fixtures/gemini/`.
- Synthetic fixtures carry the `.synthetic.json` suffix and a `_synthetic` field saying where they come from.
- The host has no `pip` or `ensurepip`, so the backend is developed and tested in Docker (`backend/Dockerfile`, `dev` stage = pytest, `runtime` stage = app). This is the runtime Phase 4 targets anyway.
- Since Phase 4 the app runs with Docker Compose (`oc-manager start`).
- Until the login lands (Phase 3), `/api/*` is protected with a Bearer token, `FAM_ADMIN_TOKEN`.

## ADR-012 — Limit blocks per (account, model), not per account
- **Context**: the real `quotaId` is `…PerProjectPerModel…`. An RPM on `flash-lite` doesn't affect `pro` in the same project.
- **Decision**:
  - `QuotaState` stores `blocked_until`, `blocked_estimated` and `last_error_class` for each (account, model, dimension).
  - `Account.status` is **derived from those blocks**: `limited` while any block is active, and `recovery_at` is the earliest unblock time.
  - Recovery is lazy, evaluated on each read or request. Phase 2 adds the periodic task and the notifications.
- **Consequences**:
  - While a block is active, the proxy answers from its own state (`served_from_state=true`). That's what keeps OpenCode's retries from reaching Gemini.
  - Alternatives exclude any alias with an active block or with the same `quota_scope`.

## ADR-013 — Invalid key = 400, not 401
- **Context**: Gemini answers an invalid key with **400 `INVALID_ARGUMENT` "Please pass a valid API key"**. This is a real capture.
- **Decision**:
  - The classifier detects `auth_error` by message as well as by status.
  - The proxy returns 403 `upstream_auth_failed` to OpenCode and puts the account in `auth_failed`. Later requests are answered from state.
  - The status is cleared when the key is rotated or when "test connection" succeeds.

## ADR-014 — Local consumption is informative, never blocking
- **Context**: Gemini does not report remaining quota. Local counters miss usage made outside this app.
- **Decision**:
  - `used` is computed from `usage_events` (successful upstream requests, or input tokens for TPM/TPD) and is always labelled `local_estimate`.
  - Limits come only from the provider (`quotaValue` in a 429) or from manual configuration (`PUT /api/accounts/{id}/limits`). The configured one wins. Without a limit there is no percentage.
  - 80 % / 95 % warnings fire once per window. Reaching 100 % locally never blocks a request: only a provider error does.
  - Per-minute windows are rolling 60 s (an estimate); daily and monthly windows follow Pacific time.

## ADR-015 — Recovery and notifications
- A background task (every `FAM_RECOVERY_INTERVAL_S`) clears expired blocks, optionally probing `GET /models` first. That detects revoked keys without spending generation quota; it cannot prove that quota is really back.
- Blocks are keyed on the model the alias sends, not on the model name the provider reports (they differ for `-latest` aliases).
- Notifications are stored (dashboard), logged as structured JSON, and optionally POSTed to a webhook (off by default). Repeats are suppressed with a dedup key; an account can mute kinds via `notification_prefs: {"muted": [...]}`.
- Model discovery records a baseline on its first run and only notifies about models that appear later.

## ADR-016 — Dashboard authentication
- Users are created from the command line (`oc-manager password`), never from a web "first run" page that anyone on the machine could claim.
- argon2id hashes; server-side sessions (only the token's hash is stored) in an HttpOnly, SameSite=Strict cookie limited to `/api`.
- Writes with a cookie also require the `x-fam-csrf` header: SameSite alone treats other localhost ports as the same site.
- The admin bearer token keeps working for scripts. The cookie never grants access to `/v1/*`.
- The dashboard is served by nginx, which proxies `/api` (same origin). CORS only allows `FAM_FRONTEND_ORIGIN`.
- Login rate limiting and security headers are Phase 4.

## ADR-017 — What the dashboard may change
- Host, port, public URL and time zone come from `.env` (shown read-only).
- Editable: config format, config **file name** (not the folder), warning thresholds and muted notification kinds.
- The backup is a single Fernet blob with the master key and excludes dashboard users and sessions. Restore is Phase 4.

## ADR-018 — Compose deployment
- Backend and dashboard, both published on 127.0.0.1 only, with healthchecks.
- The database is a bind mount (`./data`) so it is easy to inspect and copy. The backend runs with the host user's UID/GID and no capabilities.
- The OpenCode config folder of the app is mounted read-write; the user's `~/.config/opencode` is read-only.
- The image has no `opencode` binary: set `FAM_OPENCODE_FORMAT=v2` when using OpenCode 2.x.

## ADR-019 — Hardening and backups
- Login rate limit (5 per user, 20 global, per 5 minutes), security headers, allowed `Host` list, API docs disabled.
- Two leaks fixed: FastAPI's default validation error echoed the input (API keys, passwords), and tracebacks were logged unredacted.
- Backups are encrypted with `FAM_MASTER_KEY`, exclude dashboard users and sessions, and restore refuses a non-empty database without `--replace`.

## ADR-020 — One installer, one server, two clients
- **Context**: Windows and WSL are separate environments (and may run separate Docker daemons); Windows may lack Python and git.
- **Decision**: a dependency-free Node script (`scripts/install-oc-manager.mjs`, started by `install-oc-manager.sh` / `install-oc-manager.cmd`) configures both sides from one run. Only one server.
- OpenCode is enabled with user environment variables, because desktop apps cannot be started through a wrapper. The user is asked first; `opencode.json` is never modified.
- When the server runs in WSL, `FAM_OPENCODE_EXTRA_CONFIG_PATH` produces a Windows copy built with the Windows provider filters.
- **Unverified**: OpenCode Desktop reading `OPENCODE_CONFIG`, and a server installed on Windows.


## ADR-021 — One `oc-manager` command for daily use
- A Node CLI (`scripts/oc-manager.mjs`, no dependencies) replaces the start, password, backup and restore shell scripts, so the same commands work on Windows and WSL/Linux.
- The installer puts a wrapper on the user's PATH on each side (`~/.local/bin/oc-manager`, `%USERPROFILE%\.local\bin\oc-manager.cmd`). From Windows with the server in WSL, the wrapper runs the CLI inside WSL with `wsl.exe --cd`.

## ADR-023 — Claude and OpenAI accounts, one OpenCode section per provider

**Context.** The user wants Claude and OpenAI (Codex) API keys next to Gemini, several models per key with their own
names, the list of models a key can use when adding them, and each provider in its own group of `/models`.

**Decision.**
- New `ProviderKind` values `anthropic` and `openai` (migration 0004). Both are always tier `paid` (billed per token).
  Quota scope: the optional organization/project ID, otherwise the key's fingerprint.
- **No format translation.** OpenCode's own SDK packages talk to the proxy in the provider's format:
  `@ai-sdk/anthropic` → `/anthropic/v1/messages`, `@ai-sdk/openai` → `/openai/v1/responses` (Codex models need the
  Responses API) and `/openai/v1/chat/completions`. The proxy changes only the model name and the credential, relays
  the response or SSE stream byte for byte, and reads usage (`message_start`/`message_delta`, `response.completed`)
  and tool calls on the way. The local token is accepted as `x-api-key` or Bearer.
- **Sections** (`services/sections.py`): Gemini stays in `free-accounts` (all tiers, so no existing model ID changes),
  Claude in `fam-claude`, OpenAI in `fam-openai`. A route rejects a model of another section (`wrong_section`).
- **Errors** reuse the same classification, blocking state, limit messages and alternatives as Gemini, returned in
  the provider's own error format. Claude's spend cap (`enforced_spend_limit_reached`) and OpenAI's
  `insufficient_quota` are long limits (403, no retry). Rule 1 unchanged: nothing retries or switches by itself.
- **Limits**: both providers send their RPM/TPM in headers on every response; they are stored as provider limits.
  Model facts (context/output, images, reasoning) come from the provider's model list and the public models.dev
  catalogue (no credential sent), otherwise from the user.
- **Model listing**: `POST /api/accounts/provider-models` lists a key's models before the account exists (the key is
  used once, never stored or logged); `GET /api/accounts/{id}/models` for existing accounts. `AccountCreate.models[]`
  creates several aliases at once.
- **Subscriptions are out of scope**: Claude Pro/Max and ChatGPT Plus/Pro logins are not API keys and their terms only
  allow the vendors' own apps.

**Not verified.** No real Claude or OpenAI key was used: the formats follow the official documentation and are
covered by tests with mocked responses. The V2 package names in the OpenCode config are unverified (see ADR-002).


## ADR-024 — OpenRouter accounts, and deleting means purging

**Context.** The user wants OpenRouter keys next to the other providers, free and paid models told apart and grouped,
several OpenRouter accounts, and anything deleted (an account, or a model unticked or deleted) gone with its logs.

**Decision.**
- New `ProviderKind.openrouter` (migration 0006), OpenAI-compatible chat at `/openrouter/v1/chat/completions`.
  Free models (prompt and completion priced "0", as OpenRouter's model list says) go to section `fam-openrouter-free`
  ("OpenRouter Free"), the rest to `fam-openrouter`. No model list is hardcoded: prices are read on every load.
- **Tier** works as for Gemini: `free` shows only free models and needs an acknowledgement of OpenRouter's terms
  (section 7: no extra accounts to get around limits); `paid` lists free and paid models under their own headings.
- **Quota scope = the key's owner.** OpenRouter limits are per user ("additional accounts or API keys will not affect
  your rate limits"), so the server reads `creator_user_id` from `GET /key` when an account is created or its key
  changes, and never trusts the form for it. A second key of the same user is refused as the same quota.
- **Errors**: 429 with the daily free-model limit blocks until the next UTC midnight (or the reset header); other
  429s are per-minute; 402 (no credits) is a long limit. Rule 1 unchanged.
- **Deleting purges.** `DELETE /api/accounts/{id}` deletes the account with its models, usage events, notifications
  and quota states. `DELETE /api/aliases/{id}` (the Models page, or unticking a model in *Add or remove models*)
  deletes the model with its usage, notifications and its quota state unless another model of the account uses the
  same upstream model. Keeping history is what **Disable** is for. Migration 0007 purges accounts soft-deleted before.

**Not verified.** No real OpenRouter key was used: formats follow the official documentation and are covered by tests
with mocked responses.

## ADR-025 — The Office tab: live agent activity as pixel art

**Context.** The user wants to see what their OpenCode agents are doing without reading the terminal.

**Decision.**
- **Plugin to server over HTTP, server to browser over SSE.** `POST /office/events` accepts the local proxy token and
  is write-only; `GET /api/office/stream` uses the dashboard session. No new dependency and no CSP change.
- **Privacy by schema.** Only states, opaque ids, agent, tool and skill names and an error code. The plugin builds
  each event field by field and the server rejects anything else without echoing or logging it.
- **No activity log is stored.** The hub is in memory; only the room, the looks, the agent names and the progress counters
  are saved. Counters are per day (UTC, 60 days) and per agent name, never per session, and can be erased. Nothing
  rewards tokens, so achievements do not push anyone to spend quota.
- **Levels** are computed from those counters, nothing else is stored. Only items added with levels are locked, and the
  lock lives in the page: it is cosmetic, on a single user's own server.
- **Weekly summary** needs, per day, the counters of each agent name and the uses of each tool name (60 days at most).
  The card is drawn and saved in the browser; names that are not built into OpenCode are left out unless asked for.
- **Details of a character.** Every assistant message of OpenCode carries its provider, model and tokens (checked on
  1.19.6, subagents too; each step of a turn is its own message). The plugin adds them up per session and sends a
  `usage` event. Model ids that look like file paths are not sent. The account is not guessed: every model of this
  app belongs to one account, so `GET /api/office/model` resolves it, and reuses the quota windows of the Usage page.
  Model ids and token counts are a deliberate addition to what the Office transmits, still never stored.
- **Quota as energy.** The bar reads the same windows as the Usage page and shows the tightest known limit (yellow
  from 80 % used, red from 95 %, grey when unknown). A character only sleeps on a real block (a limit error from the
  provider), not when our local count reaches a limit. A session leaves after 2 minutes without events (the plugin pings the ones working or waiting every 30 s, so closing
  OpenCode empties the office). The server keeps it past that while
  its account is blocked.
- **Agent names come from OpenCode itself.** After its first event the plugin calls `client.app.agents()` (checked on
  1.19.6: built-in, global custom and hidden internal agents, with a `hidden` flag) and posts only the names of the
  visible ones to `POST /office/agents`. Reading agent files would miss other ways of defining them. Instances of
  different projects add up; a name not reported for 30 days is forgotten.
- **The plugin must not be noticed.** Only the `event` hook (research 5.3: a throwing tool hook breaks the tool),
  never awaiting the network, a bounded queue and a circuit breaker.
- **Loaded from our own config.** `sync` copies the plugin next to the generated OpenCode config and names it there
  (research 5.5: it is merged with the user's own plugins). Only for the 1.x format.
- **Original art as data.** Sprites are text grids with palette slots, the font is drawn for the project, rooms are
  JSON. Nothing is taken from any existing game.
- **Walking.** Tile and interaction-point reservations. A long detour is only taken around someone who stays put, or by
  the lower priority of two walkers; whoever steps aside waits a moment. This removes the circles and the blocked
  drawer found with six agents.

**Measured (2026-12-05).** 12 characters, 3600 frames per room, headless Edge with software rendering, the canvas
read back after every frame: median 0.5-1.0 ms, p95 0.8-1.7 ms, p99 1.0-2.4 ms per frame (target p95 < 8 ms). The
original room had single frames of 17-21 ms.

**Limits.** Windows was checked only for a session reaching the office; OpenCode 2 support came later (ADR-026); the pixel font
is uppercase only.

## ADR-026 — OpenCode 2 support (checked with 2.4.5)
- **Context**: OpenCode 2 (2.x, December 2026) keeps reading V1 config but runs only V2 plugins: a default export with
  an `id` and `setup(ctx)`, events from `ctx.event.subscribe()` (research §8). The V1 plugin was skipped with
  "Plugin must export a default definition with an id and an effect or setup function"; OpenCode itself kept working.
- **Decision**:
  - One file serves both lines: `export default { id: 'fam-office', setup, server }`. OpenCode 1 calls `server()`
    (object entrypoints exist since 1.18.29), OpenCode 2 calls `setup()`.
  - OpenCode 1.19.6 also calls `setup()`, with a context that has no event stream. `setup` only starts with a real
    `ctx.event.subscribe`, and only one line reports per process.
  - V2 events map to the same Office events: `session.execution.*` (busy, idle, error), `session.step.started` (agent,
    model), `session.usage.updated` (session totals), `session.tool.input.started` + `called` + `success|failed`,
    `session.retry.scheduled`, `permission.*`, and `form.*` for questions. Only ids, names, a skill id and
    `error.status` are read; the subscription asks only for these types.
  - Sync writes `plugins` (V2) or `plugin` (V1). The V2 package names in `sections.py` load in 2.4.5, and the token in
    `env` reaches the proxy (Bearer, or `x-api-key` for Anthropic).
- **Consequences**: OpenCode older than 1.18.29 no longer loads the plugin. In OpenCode 2 the subagent tool is
  `subagent` and the shell tool `shell`; both count as built-in names on the weekly card. Tokens in OpenCode 2 are the
  totals of the session, not only since OpenCode started.

## ADR-027 — Claude Code through the proxy, and usage by app
- **Context**: Claude Code speaks the Anthropic Messages API and accepts a gateway through environment variables.
  Checked with Claude Code 2.1.335: `POST /anthropic/v1/messages?beta=true`, bearer token, User-Agent
  `claude-cli/...`. OpenCode 1.19.6 and 2.4.5 send a User-Agent starting with `opencode/`.
- **Decision**:
  - `oc-manager claude` sets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, the model variables and
    `ANTHROPIC_CUSTOM_HEADERS` only for the process it starts. No settings file is written (simpler than the
    `--settings` file of the plan, and the token never reaches disk again). A personal `ANTHROPIC_API_KEY` is removed
    from that environment. All models come from one account, chosen by the user (rule 1).
  - The proxy adds `POST /anthropic/v1/messages/count_tokens` (no usage recorded).
  - `usage_events.client` keeps a label only: `opencode`, `claude-code` or `other`, from `X-FAM-Client` or the
    User-Agent. Older rows stay empty and show as "Not recorded". No OpenCode config change is needed.
  - Limits and quota windows stay account-wide: the provider counts every app.
- **Consequences**: subscription logins are not routed. Other providers in Claude Code need a format adapter (later
  phase). The label is for the dashboard, not a security control: any local program with the token can claim either.

## ADR-028 — Claude Code in the Office
- **Context**: Claude Code runs a command per hook event, with JSON on stdin. Checked with 2.1.335 in print mode.
- **Decision**:
  - `scripts/claude-hook.mjs` (async, prints nothing, exits 0) sends only states, ids, agent/tool/skill/model names and
    an error code. Only `oc-manager claude` loads it, through `--settings data/claude-settings.json`, our own file
    without secrets. If the user passes their own `--settings`, ours is not added.
  - Batches carry `client` (`opencode` by default, `claude-code`). Each hook run is its own source.
  - Hooks cannot ping, so a working or waiting Claude Code session may be silent for 15 minutes. Closing events for
    a session that is gone are ignored.
- **Consequences**: a plain `claude` is not shown. No token counts for Claude Code in the Office (they would need the
  transcript, which is never read); the Usage page has them. In print mode the last hooks may not run before exit.

## ADR-029 — The room's light follows the real time; a word says what each agent does
- **Decision**: the timezone of Settings gives the hour. Sunrise and sunset use a fixed mid-latitude northern curve,
  because no location is asked for. Windows, sun, moon, sun shafts, lamp and screen glow and the wall clock are drawn
  per frame. Rooms painted with stars stay dark. A fixed part of the day and the activity words are remembered per
  browser. The word comes from the state and the tool name only.
- **Consequences**: in the southern hemisphere the season of the daylight is reversed.

## ADR-030 — Funny moments and a choice of pet
- **Decision**: a director (`antics.ts`) draws moments on top of the room from the same events: fire and extinguisher
  after 3 errors within 2 minutes, a grumble on 429, stars after a finished turn, cups and sweat in long turns, a
  progress bar for long commands, waving after a long wait, picture-only small talk. It never moves a character and
  real bubbles are drawn above it. "Calm office" switches it off. Pets: critter, cat, dog, robot, with a short name.
- **Consequences**: the fire stands for repeated turn errors or retries; failed tools are not reported by the plugin.
  A page opened in the middle of a turn starts counting its length from then.

## ADR-031 — Twice the detail from the same grids
- **Decision**: the room keeps its 240x160 layout (tiles, paths, decor, saved looks) and is painted on a 480x320
  canvas. Characters and pets come from the same text grids, doubled with Scale2x, with a thinner outline and light
  from the top left (`art/refine.ts`). Floors, walls and furniture add half-pixel details and contact shadows.
  Text keeps the 5x7 font. The weekly card is drawn at twice its size too.
- **Consequences**: no data migration and no new dependency. Custom sheets are still 16x24 grids. At display sizes
  that are not a whole number of screen pixels per canvas pixel the browser smooths the room slightly. Isometric
  view is a separate spike.

## ADR-032 — Extensions store, first part: MCP servers
- **Source**: the official MCP Registry, **read live**: each search, detail, install and update check is a request.
  No catalogue is stored (the user's choice; it has over 80,000 entries). Only installs are saved. The registry
  searches names only and cannot filter or sort, so filters apply to the pages read (at most 5 per request) and
  there is no global ordering. With nothing asked, the official namespaces are shown.
- **Install**: written to the app's own OpenCode config (`mcp`, or `mcp.servers` for 2.x) and to `claude-mcp.json`,
  which `oc-manager claude` passes with `--mcp-config`. The user's files are only read, to avoid reusing a name.
- **Untrusted input**: published strings with braces or `$` are refused, because both apps expand placeholders.
  Package names, flags, URLs and variable names are checked. `FAM_*` can never be requested. Remote headers read
  new `MCP_*` variables.
- **Keys** are never stored: configs name environment variables the user sets.
- **Review**: static checks of the published description only; code and tool descriptions are not read, and no
  scanner runs. Servers needing typed arguments or URL variables are shown as manual setup.
- **Not offered**: ordering, a total count or a category filter.
- **Not built yet**: skills and agents. They need files in the user's skill and agent folders, which the container
  can only read today.
- **Review window** (added the same day): every install and update goes through it. It lists what has to be typed
  (with the publisher's own help, examples and choices), the environment variables for keys, the exact entries that
  will be written and the published data as plain text. Typed values pass the same checks as published ones. Values
  are kept with the install so they can be edited; keys never are.

## ADR-033: Skills and agents in the Store, categories, and one thing unfolded at a time

**Decision.**
- Sources: `anthropics/skills`, `anthropics/claude-plugins-official` (official), `wshobson/agents`, `VoltAgent/awesome-claude-code-subagents` (community). Read live. The only thing remembered is each repository's file listing and plugin list, in memory for 30 minutes, because GitHub allows about 60 requests an hour without an account.
- Downloads are checked against the hash in the listing, limited in size and path, never run. Files that do not allow copying ("All rights reserved") are refused. Every text file is shown and editable before installing and afterwards.
- No new write permissions. Skills go to `opencode-skills/` in the app folder (OpenCode reads it through `skills.paths`, which needs the path as the host sees it: `FAM_OPENCODE_HOST_CONFIG_DIR`). Agents for OpenCode are entries of the generated config; tools they do not ask for are denied and none are granted; Claude model names are dropped. Claude Code gets a plugin folder, `claude-plugin/`, through `--plugin-dir`.
- High risk (needs confirmation): hidden characters, text asking to hide things, download-and-run, `!`command``, mentions of private keys, agent frontmatter `permissionMode`, `hooks`, `mcpServers`. An agent with `{env:...}` or `{file:...}` is never put in OpenCode's config.
- Categories are one list for the three kinds: translated from the source's own when it publishes one, guessed from words otherwise (always for MCP).
- Interface: only the page scrolls (a review window locks it and scrolls its own middle, with title and buttons fixed); opening a foldable section folds the others of its group.

**Verified** with real sources: OpenCode 1.19.6 lists the installed skills and agents, Claude Code 2.1.335 loads the plugin folder. **Not verified:** OpenCode 2, the Claude desktop app, and the Windows copy of the skills path.

## ADR-034: Other providers in Claude Code, and "copy for a model"

**Decision.**
- A Gemini, OpenRouter or OpenAI model can answer Claude Code: `/anthropic/v1/messages` translates to Chat Completions and back. Off by default (Settings), and `oc-manager claude` only uses it when the model is named with `--model`; that one model then serves every Claude family. Same account, same limits and errors, one attempt (rule 1).
- Tool calls are sent to Claude Code whole at the end of the stream, because providers interleave their pieces. Thinking blocks are dropped, Anthropic's server tools (web search) are left out, `count_tokens` is a local estimate, output is capped at the model's limit. Codex models (Responses API only) are refused.
- "Copy for a model" puts a prompt and the files on the clipboard, saying the files are data to analyse. "Import an edited copy" reads the files back, shows the line differences and puts them in the editor. Nothing is sent by the app. Instead of a separate fork, the edits are saved to the installed copy; updating replaces them, and the window says so.

**Verified:** Claude Code 2.1.335 ran a Read tool round trip through the translation against a simulated provider. **Not verified:** real Gemini, OpenRouter or OpenAI answers to Claude Code, images, and long sessions.

## ADR-035: Looking after the Office pet

- Context: the pet only walked, slept and showed hearts. The user wanted a small Tamagotchi-like care game: bars,
  treats, play that tires it, sleep that takes time, and animations for each action (docs/pet-care-plan.md).
- Decision: mood, energy, fullness and bond are kept on the server (`office_pet`, numbers and timestamps only) and
  computed from the time passed by pure functions in `pet_care.py`. Mood and fullness never go below 25, time away
  counts at most 2 hours, energy recovers in real time. At 0 energy it sleeps until 60 (about 30 minutes). Treats come
  only from finished work facts (turns, skills, recovered 429s), 10 a day and 20 in stock. A care window (click the pet
  or "Look after it") shows the bars and plays an animation for each action. Every species gets every animation from
  its own four frames: eyes are redrawn as lines or arches, the rest is movement and props drawn in code. The room pet
  follows the state (asleep, slow when tired, hops when happy, sits when bored). Four care achievements, none about
  tokens.
- Consequences: no new dependency and no new art files. Never sick, never dies, no notifications. Reduced motion shows
  one still moment of each action.

## ADR-036: Bigger art and minigames in the care window

- Context: the care window scaled up the 12x9 Office sprite, so the pet looked blocky and the petting hand was hard to
  read. The user wanted cute anime-style animals in a handheld console pixel style when the pet is shown big, a hand
  that reads clearly, and a choice of games.
- Decision: the care window has its own 320x200 stage, drawn by a small renderer on a Uint32Array (`office/stage`).
  Dog, cat and critter are front-view pixel art (an art pixel is 2x2 stage pixels): big head, dark brown outline, cel
  shading, round eyes with a shine (small dot eyes and hanging ears for the dog). The robot is a smooth chibi robot
  with a screen face, LED eyes and an antenna (`robot.ts`). They are rigs of parts moved by a pose made of numbers
  (sitting, walking, lying down, paws up). The Office room keeps its small sprites. On the stage the mouse pointer is
  a white cartoon glove that points (the system cursor is hidden there); moving it over the pet strokes it, and the Pet
  button strokes with the glove pointing down. The window looks like a small handheld console: name, status, treats,
  bond and the three bars are drawn on the screen itself (`hud.ts`, with the same values for screen readers), the
  bottom line of the screen shows the hint, game message or reason, the action buttons sit under the screen, and the
  screen fits the height of the browser so the window never scrolls. In the Office demo the window uses
  a practice pet kept in the browser (`petDemo.ts`, same rules), which can be woken at any time and saves nothing.
  Play opens three minigames (Fetch, Hide and seek, Bubbles), each a
  state machine tested without a canvas; only a finished game is sent to the server, as `play` with its `game`, with
  the same cost and mood as before. The server remembers which games were played for the "Game night" achievement.
- Consequences: no new dependency and no image files. About 3 ms per frame. Games work with the keyboard (arrows and
  Enter) and with reduced motion (faster moves, no tweening of the shuffle).

## ADR-037: Improvement phases for the pet (feel alive, care, games, collecting, growing)

- Context: `docs/pet-improvement-plan.md`, from what Nintendogs, Tamagotchi, cozy games and coding pets do well.
- Decision: touch spots (head, cheek, body), eyes that follow the glove and idle life by time of day; reactions to
  finished turns and recovered errors (a hop or a dance, a lullaby when asleep); chiptune sounds that follow the Office
  sound setting; tuck in, warm milk and a planned nap; a choice of three foods with a favourite; tricks by drawing
  gestures (`gesture.ts`, pure and tested, two new a day); four more games (disc, catch, memory paws, brush) whose
  score is sent with `play` and capped per game on the server; stars (1 to 3 per finished game, never from tokens)
  buy cosmetics in a shop (`ITEMS`, only looks); a walk every 30 minutes to a park, beach or rooftop that may find a
  present; growing up after 7 and 30 bond days with one of two looks; an album with a photo (PNG saved by the
  browser) and new achievements. The server keeps small counters only, with a fake clock in the tests. The practice
  pet mirrors the rules but ages fast and has no waiting time.
- Consequences: no new dependency and no image files. Nothing is lost while the user is away and nothing is sent about
  prompts or code. Everything works with the keyboard and with reduced motion.

## ADR-038: The room pet follows the care window, and has its own mischief

- Decision: the Office pet no longer dozes off by itself when the care state is known: asleep or awake in the window is
  asleep or awake in the room (the page reads the real pet every 5 s, or the practice pet in Demo, which is one shared
  object saved in this browser). A pet that was not tired when put to rest gets up by itself after 5 to 20 minutes
  (`nap_end`, picked from the time it lay down, so tests are exact); a tired one sleeps until recovered. Awake in the room
  it strolls, climbs onto a desk and sits or naps there, runs laps and chases its tail. More hats, neck wear and glasses
  in the shop. The legend under the room is a collapsible section and the demo controls sit on top.
- Consequences: no new dependency. Everything stays a look; nothing changes the rules.

## ADR-039: Office pet levels from the agents' work, one active pet, and the office scene as its room

- Decision: the top bar of the Office has "Add a pet to the office" (or the pet with its level), which opens a picker
  with a moving preview of each kind in the office's scene, its level and a name. Only the active pet (`active`, set
  with the `adopt` action) gains experience from finished turns (10), skills (4) and recovered errors (15); each kind
  keeps its own experience and a new one starts at level 1. Level n needs 100 x n experience to reach n + 1, up to 30,
  and every new level gives 10 stars. Never from tokens. The care window shows the pet in the office's scene (outdoor
  scenes as a matching backdrop, indoor ones in their colours), so room themes left the shop; the shop is an inventory
  with pictures of the pet wearing each item.
- Consequences: no new dependency. The practice pet in Demo mirrors it and learns from the demo's finished turns.

## ADR-040: Own bundles of agents and skills, global or per project

- Decision: agents and skills from the Store can be grouped into bundles (Installed > Own bundles). A global bundle loads
  like the general items (same generated config and folders). A project bundle writes its files only into the projects
  chosen for it, inside one projects folder (`FAM_PROJECTS_DIR`, asked by the installer, mounted read-write at
  `/projects`); the folder browser and typed paths never leave it (no `..`, no absolute paths outside, no symlinks
  pointing out). Paths follow the official docs (checked 2026-12-06): OpenCode `.opencode/agents/<name>.md` and
  `.opencode/skills/<name>/`, Claude Code `.claude/agents/<name>.md` and `.claude/skills/<name>/`; OpenCode also reads
  `.claude/skills`, so a skill for both apps is written once there. Every written file is recorded with its sha256: a
  file that is already there and was not written here is a conflict and is left alone, a file edited by hand is never
  overwritten or deleted, and removing a bundle from a project deletes exactly what it wrote. Written paths are listed in
  a marked block of `.git/info/exclude` (never `.gitignore`). The user sees the files and conflicts before a project is
  added. MCP servers stay global. Items installed straight into a bundle are not general (`general = false`).
- Consequences: no new dependency. Bundles are plain tables, so the encrypted backup carries them; files in projects are
  rebuilt from the database on every sync and start. Without a projects folder, bundles can only be global. Demo in the
  Office never saves anything (prefs, view, sounds): Live gets its own choices back.

## ADR-041: FAM renamed to OCM, migrated on the next start

- Decision: the app's own names use OCM (OC Manager) instead of FAM, the project's first name: `.env` settings, the
  token variable OpenCode reads, containers and images, the container user, the Office plugin folder, backup files,
  loggers, the session cookie and the CSRF and client headers, and the dashboard's saved preferences. The values never
  change. Not renamed: the OpenCode provider ids `fam-claude`, `fam-openai`, `fam-openrouter(-free)` (the user's agents
  and model choices name them, and their files are never edited), `data/fam.db`, and the `fam-fingerprint:` salt
  (renaming it would break duplicate-key detection).
- Migration: `oc-manager start`, `update` and the installer run `scripts/rename-migration.mjs` before the containers
  start, and it does nothing when already done. It copies `.env` to `backups/env-before-rename-<date>` (0600) and renames
  its keys in place; a key under both names with different values is left for the user. It adds `OCM_API_TOKEN` next to
  `FAM_API_TOKEN` in the installer's block of the shell profiles, and sets the Windows user variable only when the old
  one holds this install's token. When it cannot, `OCM_OPENCODE_TOKEN_ENV=FAM_API_TOKEN` keeps the generated config on
  the old variable until `oc-manager setup`. Old containers are removed only when their compose working folder is this
  one; old images once no container uses them. The installer is the moment the old client variable is removed.
- Compatibility until 1.0: an `oc-manager update` run by the old code builds the new compose file with the old `.env`,
  so compose, the backend, the plugin, the Claude Code hook and the scripts read `FAM_*` when `OCM_*` is missing. The
  old cookie and CSRF and client headers are accepted, `oc-manager claude env` prints `FAMENV|` lines for launchers
  saved before, and sync removes the files it wrote in `plugins/fam-office`.
- Consequences: no new dependency. A browser session survives; preferences move once from `fam-*` to `ocm-*` keys.

## ADR-042: The user's own Claude Code in the Office, and its subscription tokens

- Decision: with the user's yes (installer question, or `oc-manager claude office install`), a hooks-only plugin goes
  to `<home>/.claude/skills/oc-manager-office` of each side that has Claude Code (WSL/Linux and Windows). Claude Code
  loads it by itself as `oc-manager-office@skills-dir`, in the terminal and in the desktop app. It is the only write to
  `~/.claude`, an exception to hard rule 5 accepted by the user; nothing else there is read or changed, and removing it
  deletes only the two files the app wrote (a folder with that name not written by the app is never touched).
- No secret in it: the hook (`scripts/claude-hook.mjs --official`) reads the token and port from this app's `.env`.
  A session started by `oc-manager claude` (it has `OCM_OFFICE_URL`) is left to its own hook, so nothing counts twice.
  Claude Code on Windows with the app in WSL runs the hook through `wsl.exe` (PowerShell); in WSL with the app on
  Windows, through Windows node, reading transcripts via `\\wsl.localhost`.
- Tokens: when a turn ends (Stop, SubagentStop) the hook sums the transcript's `usage` numbers per model, keeping only
  message id, model and numbers; sidechain messages count for the subagent, from its own file. It sends the session's
  totals as `usage` events with provider `claude-subscription`; the server stores only what is new per session and model
  (`subscription_usage`, migration 0012), so repeated reports never add up twice. Usage shows it apart from the proxy
  totals. A Claude Code pointed at an endpoint outside anthropic.com, or using an API key, is shown in the Office but
  its tokens are not counted (the desktop app sets ANTHROPIC_BASE_URL to the official endpoint itself).
  Office rewards still never come from tokens.
- `oc-manager start` rewrites the plugin when it is installed and its command changed (node moved, app moved).
- Consequences: no new dependency. Reading the transcript widens what the hook reads (ADR-028), not what it sends.

## ADR-043: Usage outside this app, and Overview vs Usage

- Decision: one setting, `external_usage` (null until asked; installer, then once after `oc-manager start`/`update`;
  Settings > OpenCode), decides whether Usage keeps the tokens of models that do not go through the proxy. OpenCode's
  own providers come from the Office plugin's `usage` events (session totals with the model in use); only providers
  outside this app's generated sections count, so nothing is counted twice. The server stores what is new per session
  and gives it to the model in use. Claude subscription tokens (ADR-042) count unless the setting is false (the plugin
  itself was a yes). Table `subscription_usage` becomes `external_usage` with `client` and `provider` (migration 0013);
  `/api/stats` returns `external` instead of `subscription`.
- Overview answers "how is everything now": account cards sorted by last use, with the models used today. Usage answers
  "what was spent, when and on what": a By account table for the chosen period and app with the models used, By model,
  Outside this app, and the per-account detail. The account rows that repeated the Overview cards are gone.
- Consequences: no new dependency, no new file written on the user's side (the OpenCode plugin already reported tokens).

## ADR-044: Agents chat through a runner that connects out

- Context: the user wants to work with OpenCode from the dashboard, also through Remote: list sessions, pick one up or
  start one, and talk to an agent. The backend runs in Docker and cannot reach a `127.0.0.1` port of the host, and
  OpenCode Desktop runs its own server on a random port with a random password, so there is nothing stable to attach to.
- Decision: a dependency-free Node **runner** (`scripts/och-runner.mjs`, started by `och start`) runs its own
  `opencode serve` on `127.0.0.1` with a random `OPENCODE_SERVER_PASSWORD` and the app's `OPENCODE_CONFIG`, and opens a
  WebSocket **out** to `ws://127.0.0.1:<port>/runner/ws` with the local proxy token. That path is outside `/api`, so
  nginx and the Remote website never reach it. The backend (`services/runners.py`, `api/agents.py`) relays a closed list
  of operations (projects, sessions, messages, create, prompt_async, abort, agents, models, permissions, reply, reload)
  and OpenCode's `/global/event`, filtered to chat events, to browsers as SSE (`/api/agents/stream`).
- Security: allowed folders (setting `agents.allowed_dirs`, only editable locally) are checked by the backend and again
  by the runner, which also checks that a session belongs to an allowed folder. Through Remote the chat is off until
  `agents.remote` is turned on locally; "always" permission replies are refused there; actions are logged without the
  prompt text; open streams close within seconds of turning it off.
- Consequences: the sessions are OpenCode's own (same database as the TUI and Desktop). Claude Code (stream-json with
  `--resume`) and a Windows-side runner are left for later. No new dependency.

## ADR-045: Claude Code in the chat through stream-json, permission modes in the runner

- Context: after ADR-044 the user wants Claude Code in the same chat (own login, this app's models, Autoswitch, Store
  agents), the bypass / accept-edits modes Claude Code has, also for OpenCode, and deleting sessions.
- Decision: the runner (`scripts/och-runner-claude.mjs`) starts `claude -p --input-format stream-json --output-format
  stream-json --verbose --include-partial-messages --permission-prompt-tool stdio --permission-mode <mode>` with
  `--session-id` (new) or `--resume` (existing), one process per session, stopped after 10 idle minutes or when the agent
  or model changes. Permission requests arrive as `control_request can_use_tool` and are shown as chat permissions;
  modes change live with `set_permission_mode`, Stop sends `interrupt`. Its stream is translated to the same chat events
  as OpenCode's, so the page has one renderer. Sessions are listed from `~/.claude/projects/<slug>/*.jsonl`, read only;
  renames and deletions live in `data/claude-chat.json` (titles, hidden), so Claude Code's files are never written.
  The child gets no inherited `CLAUDE_CODE_*`/`CLAUDECODE` variables (they make a nested run fail with 401); with a
  model of this app it gets the same environment as `och claude` (`claudeEnv`).
- OpenCode has no modes in 1.19.6, so the runner emulates them: in bypass it answers "once" to every
  `permission.asked` of that session, in accept-edits only to edit/write/patch/multiedit. Delete uses OpenCode's own
  `DELETE /session/{id}`; titles use `PATCH /session/{id}`.
- Security: `agents.remote_bypass` (off, editable only locally) is required to choose bypass through Remote (403
  otherwise); "always" stays refused there. Session ids are validated per client (OpenCode `ses_…`, Claude UUID).
- Consequences: no new dependency; the page became "Chat", full width, with a full-screen view on phones.

## ADR-046: Tool calls written as text are repaired in the proxy

- Context: open-weight models often write a tool call as text in their own training format (Kimi/DeepSeek tokens,
  Llama `<function=…>`, Qwen/Hermes `<tool_call>`, a bare JSON object), above all after Autoswitch moved a conversation.
  OpenCode and Claude Code take it as the final answer and stop. FreeLLMAPI (MIT) repairs this in its proxy.
- Decision: `services/tool_rescue.py` parses those four formats on OpenAI Chat Completions answers, in the pass-through
  (OpenCode) and the Anthropic bridge (Claude Code), whole or streamed. A call is accepted only when its name is one of
  the request's tools and its arguments are a JSON object; otherwise the text is left as it came. While streaming, text
  passes through untouched unless the reply *starts* like a call; then it is held until the message ends (at most 16 000
  characters) and sent as `tool_calls` or as the text it was. Setting `repair_tool_calls`, on by default; each repair
  is a `tool_calls_repaired` log line.
- Consequences: no new dependency; the Gemini native route and the Responses API are not touched (they do not show it).

## ADR-047: Autoswitch uses the provider's remaining quota and an optional smart order

- Context: limits were known only after a 429, and Autoswitch always followed the person's order.
- Decision: adapters read `x-ratelimit-remaining-*` / `-reset-*` (OpenAI-compatible) and `x-ratelimit-remaining` /
  `-reset` (OpenRouter) on every answer into `services/live_quota.py`, kept in memory for 15 minutes (no migration:
  the numbers are good for a minute or so). `autoswitch.pool` skips a model at 0 until its reset and moves one under
  10% to the end. Setting `autoswitch_smart` orders by `0.5 reliability + 0.3 speed + 0.2 headroom` from the last 24 h of
  usage events (×0.3 for 10 minutes after a limit) and keeps a conversation (hash of the first user message and the app)
  on the model that answered it for 30 minutes. `autoswitch_note` (off) adds one system line when a conversation moves.
  Who answered is kept in memory (`/api/autoswitch/recent`) for the chat.
- Consequences: nothing is measured with extra requests; with no history every model scores 0.5 and the person's order
  breaks ties.

