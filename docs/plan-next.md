# Plan: Office 2.0, Claude Code support and an extensions store

Status: proposal, 2026-12-05. Phases 1 to 5 are built (ADR-027 to ADR-031), and the MCP part of phase 6 (ADR-032); the rest is not. Each phase ends with tests, a review and a stop, as before.
The standing rules apply to all of it: no automatic account switching, credentials never leave the server, prompts
and code never reach the Office, 100% original art, no new dependency without a reason.

## 0. What others do (research, 2026-12-05)

| Project | What is worth taking | What we do not take |
| --- | --- | --- |
| [Pixel Agents](https://github.com/pablodelucca/pixel-agents) (MIT, ~10.5k stars, the reference everyone copies) | Wardrobe of bodies, hair, clothes and accessories with colour pickers; layout editor with floors, walls, furniture and named *Areas* where agents prefer to sit; clickable pets; bubbles and chimes when an agent waits or finishes; sub-agents as their own characters; context left per agent | Its art comes from a third-party pack (JIK-A-4 Metro City): we keep our own. It reads Claude Code transcripts; we use hooks, which give cleaner events |
| [PixelFloor](https://github.com/fumeilab/pixelfloor) | Clickable office objects (water cooler, snack machine), coffee steam particles, celebrate and error states with sparkles | |
| pixtuoid ("pantry chitchat") | Idle agents that meet at the pantry and swap short dev jokes in bubbles, 1.5 s each | Free text: our bubbles use symbols and fixed lines, never real data |
| Isometric offices (OfficeAI, the reference image) | Warm light, desk lamps, light through the windows, a short activity label over each agent | Full isometric as a first step (see A1) |

Claude Code: [hooks](https://code.claude.com/docs/en/hooks) give SessionStart/End, UserPromptSubmit, Pre/PostToolUse,
PostToolUseFailure, Notification, SubagentStart/Stop (with `agent_id` and `agent_type`), Stop/StopFailure and PreCompact.
`command` hooks can run with `async: true`, so they never slow Claude down. A gateway is set with `ANTHROPIC_BASE_URL`
and a token or `apiKeyHelper` ([LLM gateway](https://code.claude.com/docs/en/llm-gateway-connect)); the desktop app
takes it from its own "third-party inference" form instead.
Subscription logins (Pro/Max) may only be used in Anthropic's own apps
([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)): the panel never routes them.

Stores: the [official MCP Registry](https://registry.modelcontextprotocol.io) has a REST API (`/v0.x/servers`, search,
cursor pages) made for marketplaces to consume. [skills.sh](https://skills.sh) ranks skills by installs (its counts
mix every agent tool and the ranking feeds itself, so they are one signal among several). Claude Code
[plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces) (`marketplace.json`) bundle skills, agents,
hooks and MCP servers. Scanners for poisoned tools and skills exist ([Snyk agent-scan](https://github.com/snyk/agent-scan),
Cisco's MCP and skill scanners); they can run code, so only inside a container.

---

## A. Office 2.0: better art, real light, funny moments

### A1. Art direction (decision needed)
- **Recommended: twice the detail, same top-down 3/4 view.** Tiles 16 to 32 px, characters 16x24 to 32x48, room
  logic unchanged (same 15x10 grid, paths, decoration rules, editor). Everything is redrawn: characters, furniture,
  7 scenes, pet. Looks much closer to the reference image without rewriting the engine.
- **Isometric (the reference image) as a later option.** It needs isometric art for every object and both facings,
  depth sorting, clicks on diamonds and new footprint rules in Decorate: about 2-3 times the work of the option above.
  Proposal: a one-scene spike after A2, then decide.
- Saved looks and decorations are migrated, nothing a user made is lost.

### A2. Light that follows the real time
- Today: 4 phases with a tint, from the browser clock. New: a continuous day curve from the **timezone chosen in
  Settings** (the server already has one), with sunrise and sunset that move through the year.
- Light layer: sun shafts through the windows that move with the hour, desk lamps and screens that light up at dusk,
  moon and stars at night, a small wall clock with the real time. Rooms with weather (snow in the cabin, embers in the
  forest). A switch: "Follow the clock" or a fixed time.

### A3. Saying what each agent does
- A short label over the agent, built only from the state and the tool name: "Reading files", "Editing",
  "Running a command", "Searching the web", "Waiting for you", "Delegating". Never arguments or text.

### A4. Funny moments while waiting ("antics")
A small director picks rare moments from a table (trigger, props, length, priority, cooldown). Real signals always win:
a permission or error bubble is never hidden by a joke. Everything can be switched off ("Calm office").

| When | What happens |
| --- | --- |
| A turn has been busy a long time (planning agent > 5 min) | Scribbles on the whiteboard, a "?!" bubble, coffee cups pile up on the desk |
| Long implementation (> 10 min, many edits) | Sweat drop, stretches, cracks knuckles, back to typing |
| 3 or more failed tools in a row | The monitor smokes, catches fire, the agent grabs an extinguisher, puts it out and goes on working |
| Rate limited (429) or out of quota | Grumble bubble with symbols (#@!), then dozes (Zzz already exists) |
| A long shell command | Watches a progress bar, taps the desk, spins the chair |
| Turn finished | Small celebration, high five with a neighbour |
| Waiting for permission a long time | Holds up a "?" sign and waves |
| Subagent starts | Walks in through the door and gets a folder from its parent |
| Idle | Chats at the coffee corner with icon bubbles (coffee, bug, rocket), naps on the sofa, reads, plays with the ball |
| Scene extras | Snowball fight (cabin), marshmallows (forest), volleyball (beach), floating mug (space) |

### A5. A better pet
- Choose the pet (cat, dog, the current critter, a small robot) and its name. Original art at the new size.
- It reacts: follows a working agent, sits on the desk of whoever waits longest, sleeps on a warm laptop, chases the
  ball, gets scared by the fire, brings a "bug" after an error. Idle agents pet it; a click gives hearts.

### A6. Editing keeps working
Customize agents and Decorate room get the new art and more pieces (wardrobe tabs like Pixel Agents, still original).
Performance budget stays (p95 < 8 ms per frame), and the "nobody gets stuck" tests run with the antics on.

---

## B. Claude Code support

### B1. Using the panel's accounts in Claude Code
- **CLI:** a command `oc-manager claude` that starts `claude --settings <our file>`, a file of our own with
  `ANTHROPIC_BASE_URL` pointing at the proxy, the token through an `apiKeyHelper` (never written in a settings file)
  and the model names. The user's `~/.claude/settings.json` is not touched, the same rule as with `opencode.json`.
  An optional "always" mode adds only an `env` block to the user settings, with a backup and an undo.
- **Desktop app:** it reads its own "third-party inference" form, so the dashboard shows the two values to paste
  (address and key) with copy buttons and a short guide. **VS Code:** `claudeCode.environmentVariables`.
- **Which accounts:** Claude API key accounts work at once (the proxy already has `/anthropic/v1`). Gemini, OpenRouter
  and OpenAI need a translation between the Anthropic Messages format and the OpenAI one (streaming, tool use,
  thinking): a new adapter behind a switch, tested with a real Claude Code before it is offered.
  Pro/Max logins stay inside Claude Code and are shown as "native, not managed by this panel".

### B2. Claude Code in the Office
- A hook script (Node, no dependencies, `async: true`) installed in our settings file. Like the OpenCode plugin it
  keeps only states, ids, agent and tool names and error codes, and posts to `/office/events`. Subagents come from
  SubagentStart/Stop; waits from Notification and PermissionRequest; errors from StopFailure and PostToolUseFailure.
- Every Office event gets a `client` (`opencode` or `claude-code`). Clicking an agent shows "Launched with Claude Code"
  or "Launched with OpenCode" with its own colour and icon.

### B3. Who spent what
- The proxy records the client of each request: a header we set ourselves (`X-FAM-Client`, through
  `ANTHROPIC_CUSTOM_HEADERS` for Claude Code and provider headers for OpenCode), with the User-Agent as a fallback.
  New `client` column in usage events.
- Usage page: a three-way switch **Both / OpenCode / Claude Code** at the top. Tokens per day as stacked bars by
  client, per account and per model as a table with a bar per row, same colours everywhere, legend and a table view.

---

## C. Extensions store: agents, skills and MCP servers

### C1. Where they come from, most trusted first
- **MCP servers:** the official MCP Registry (metadata, packages, remote servers), enriched with npm/PyPI download
  counts and GitHub stars and last update.
- **Skills:** Anthropic's skills repository, plugin marketplaces (`claude-plugins-official` and others the user adds),
  skills.sh rankings when its terms allow it.
- **Agents:** plugin marketplaces and the best known collections.
- The terms of use of each source are checked before using its API; results are cached and rate limits respected.

### C2. Install in OpenCode, Claude Code or both
- Skills: the same `SKILL.md` format in both; copied to each tool's global folder.
- Agents: Markdown with frontmatter in both; fields are mapped (tools to permissions, model names). When a mapping is
  not certain, the panel says so and offers the "ask a model" path (C4) instead of guessing.
- MCP: into our own generated OpenCode config and our own Claude Code settings file, never the user's files.
- Every install is recorded in a manifest, so it can be updated, edited or removed cleanly. Only global (app-level)
  items; project items are left alone.

### C3. Safety review before installing
- Static checks that never run the code: commands and network calls declared, access to env and secret files, hidden
  Unicode, instructions to send data elsewhere, obfuscated code, install scripts.
- Optional deep scan with an open-source scanner inside a throwaway container.
- A clear verdict per item: Official / Verified publisher / Community, risk Low / Review / High with the reasons.
  Installing a "High" item needs an explicit confirmation.

### C4. "Copy for a model"
A button copies the item (its files) plus a ready prompt: "Describe what this can do, its risks, and how to change
it". You paste it into Claude Code or OpenCode, get your edited version, and **Import edited copy** installs it as your
own fork with a diff against the original.

### C5. Screens
- **Store:** three big tabs **Agents · Skills · MCP**, a search box, then a scrollable list of cards (name, publisher,
  one line, trust badge, installs, targets, Install). A card expands to the full description, tools and permissions,
  and the safety report. Pages of 20.
  - Filters (few and clear): **Install in** (OpenCode / Claude Code / Both), **Source** (Official / Verified /
    Community), **Category**, and for MCP **Runs** (Local / Remote) and **Needs a key** (Yes / No).
  - Order: **Most trusted** by default (official first, then downloads, stars and recent updates together),
    then Most installed, Recently updated, Name.
- **Installed:** one clean list grouped by type, with an OpenCode and a Claude Code switch per row, "update
  available", Edit (open its folder, or the frontmatter in a form), Disable and Remove.

---

## Order and size

| Phase | Content | Size |
| --- | --- | --- |
| 1 | B3 client column + usage switch (small, useful right away) and B1 with Claude API keys | M |
| 2 | B2 Claude Code in the Office (hooks) | M |
| 3 | A2 real-time light + A3 labels | M |
| 4 | A4 antics director + first 6 moments, A5 pet | L |
| 5 | A1 art at twice the detail (characters, then furniture and scenes), migration | XL |
| 6 | C1-C3 store: MCP first, then skills, then agents; Installed page | L |
| 7 | C4 copy for a model, B1 translation for Gemini/OpenRouter/OpenAI in Claude Code | L |
| later | Isometric spike (one scene), then decide | M |

## Decisions for you
1. Art: twice the detail in top-down (recommended), or go isometric from the start.
2. Claude Code: the separate command (`oc-manager claude`, recommended) or also the "always" mode in your settings.
3. Store scope for the first version: MCP only, or MCP + skills.
4. Which phase first.
