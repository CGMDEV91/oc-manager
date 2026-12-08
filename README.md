<div align="center">

# 🧭 OC Manager

**Use every Gemini, Claude, OpenAI (Codex) and OpenRouter API key you own as its own model in OpenCode, and see at a glance how much quota each one has left.**

<sub>OC Manager is an independent project. It is not made by, or affiliated with, OpenCode, Anthropic, Google, OpenAI or OpenRouter.</sub>

<p>
  <img alt="OpenCode" src="https://img.shields.io/badge/OpenCode-1.x%20%7C%202.x-7c3aed?style=for-the-badge">
  <img alt="Gemini" src="https://img.shields.io/badge/Google%20Gemini-official%20API-4285F4?style=for-the-badge&logo=google&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white">
</p>
<p>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-supported-0078D4?style=flat-square&logo=windows&logoColor=white">
  <img alt="WSL" src="https://img.shields.io/badge/WSL%20%2F%20Linux-supported-FCC624?style=flat-square&logo=linux&logoColor=black">
  <img alt="Local only" src="https://img.shields.io/badge/listens%20on-127.0.0.1-22c55e?style=flat-square">
  <img alt="Keys encrypted" src="https://img.shields.io/badge/API%20keys-encrypted%20at%20rest-22c55e?style=flat-square">
</p>

<img src="docs/images/overview.png" alt="Dashboard overview with Gemini, OpenRouter and Claude demo accounts, last used first" width="900">

<sub>Screenshots use made-up demo data.</sub>

</div>

---

## ✨ In short

OpenCode normally uses one key per provider. OC Manager runs a small **local proxy** on your computer, so every key you own becomes its own model:

- 🧩 **Each account is a model.** `/models` in OpenCode lists `Gemini Flash (Personal)`, `Gemini Flash (Work)`, `Team Claude - Claude Sonnet 5`… Pick one and go.
- 📊 **Usage at a glance.** Requests, tokens and limits per account, per minute and per day.
- 🚦 **Clear limits.** When an account runs out, OpenCode tells you which limit, when it refills and which of your other models still have quota.
- ✋ **You stay in control.** It **never** switches accounts or rotates keys by itself. You pick the next model.
- 🕹 **The Office.** Your OpenCode agents as pixel-art characters working live, with a pet that levels up as they work.
- 🔒 **Private.** Runs only on `127.0.0.1`, keys are encrypted, prompts are never stored, your `opencode.json` is never edited.

---

## 🚀 Install

**You need:** [OpenCode](https://opencode.ai), [Docker](https://www.docker.com/products/docker-desktop/) (running), [Node.js](https://nodejs.org) 18+ and, to update easily, [Git](https://git-scm.com/downloads).
Nothing else: the app runs inside Docker.

**1. Download it**

```bash
git clone https://github.com/CGMDEV91/oc-manager.git
```

```bash
cd oc-manager
```

**2. Run the installer** (Docker must be running)

WSL / Linux:

```bash
./install-oc-manager.sh
```

Windows (PowerShell or cmd):

```bash
.\install-oc-manager.cmd
```

**3. Open the dashboard and add your keys**

When it finishes, open **http://oc-manager.localhost:8788**, log in, and go to **Accounts → Add account**. Then **restart OpenCode** and type `/models`.

> [!NOTE]
> **Something missing?** The installer checks first and changes nothing if a requirement is missing. It tells you exactly what to install. Install it, **open a new terminal**, and run the installer again.

> [!CAUTION]
> The installer creates a `.env` file with **`OCM_MASTER_KEY`**. It decrypts your stored keys and backups. **Save a copy in your password manager.**

<details>
<summary><b>What the installer asks, step by step</b></summary>

Press **Enter** to accept the suggested answer in brackets.

| # | Step | What to answer |
|:-:|---|---|
| 1 | **Checking requirements** | Nothing. If something is missing it stops and says what to install. |
| 2 | **Looking for OpenCode** | Nothing, it just looks (Windows, WSL or both). |
| 3 | **The `oc-manager` command** | Nothing. Installed so you can manage the app from any folder. |
| 4 | **Where to enable the models** | `y` for each OpenCode it found. |
| 5 | **Server configuration** | Your time zone (the suggestion is usually right). Secrets are generated for you. |
| 6 | **Folder to authorize** *(optional)* | Your development folder (e.g. `~/devel`) so models can read your repos without asking, or `none`. |
| 6b | **Projects folder** *(optional)* | The folder that holds your projects (e.g. `~/devel`), so [own bundles](#-own-bundles) can be added to single projects. `none` = bundles are global only. |
| 7 | **Building and starting** | Wait. The first time takes a few minutes. |
| 8 | **Dashboard administrator** | A user name (`admin`) and a password. |
| 9 | **Connecting OpenCode** | `y` to set two environment variables so OpenCode finds the new models. |
| 10 | **Summary** | The dashboard address and what to do next. |

Afterwards, close and reopen your terminals and quit OpenCode Desktop completely (also from the system tray) before opening it again.

You can run the installer again at any time (`oc-manager setup`): to enable the other side (Windows/WSL) or change settings. It keeps your data.

</details>

<details>
<summary><b>Getting API keys</b> (Gemini, Claude, OpenAI, OpenRouter)</summary>

- **Gemini:** [Google AI Studio → API keys](https://aistudio.google.com/apikey) → **Create API key**, and note its **project ID**. Quota belongs to the **project**, not the key: each account should come from a different project you legitimately own.
- **Claude:** [console.anthropic.com](https://console.anthropic.com) API keys.
- **OpenAI (Codex):** [platform.openai.com](https://platform.openai.com) API keys.
- **OpenRouter:** [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).

Only **API keys** work. Claude Pro/Max and ChatGPT Plus/Pro **subscriptions** can't be used here: their terms only allow the vendors' own apps.

> [!WARNING]
> On the Gemini free tier, Google may use your prompts to improve its products, and some regions and uses are restricted. Read the [Gemini API terms](https://ai.google.dev/gemini-api/terms). The dashboard asks you to confirm this for every free account.

</details>

<details>
<summary><b>Other ways to install</b> (no Git, project in WSL from a Windows terminal)</summary>

- **No Git:** on GitHub click **Code → Download ZIP**, unzip it and open a terminal in that folder. To update later, download a new ZIP into the same folder and run `oc-manager start`.
- **Project inside WSL, Windows terminal:** `wsl --cd ~/oc-manager -- bash -ic ./install-oc-manager.sh`
- **Windows and WSL at the same time:** install **once**, on either side. The installer finds OpenCode on both and configures both.
- **Check requirements only:** `./install-oc-manager.sh --check` (or `oc-manager check`).

</details>

<details>
<summary><b>What it changes on your system</b></summary>

| Where | Change |
|---|---|
| Windows | User variables `OCM_API_TOKEN`, `OPENCODE_CONFIG` and `OC_MANAGER_HOME`; `oc-manager.cmd` in `%USERPROFILE%\.local\bin` (added to your `Path`); folder `%USERPROFILE%\.config\opencode-accounts-manager` |
| WSL / Linux | Marked blocks in `~/.profile`, `~/.bashrc`, `~/.zshrc`; `~/.local/bin/oc-manager`; folder `~/.config/opencode-accounts-manager` |
| Your `opencode.json` | **Nothing.** |

`OPENCODE_CONFIG` points OpenCode to an extra config file that is **merged on top of** yours. `OCM_API_TOKEN` only works with this local proxy; it is not a provider key.

</details>

---

## 💬 Use it

**Every day:** start it when you need it. It doesn't start with the computer.

```bash
oc-manager start
```

It installs the app the first time, applies updates if there are any, and ends with a summary (addresses, containers, requirements). Stop it with `oc-manager stop`; your data stays.

**In OpenCode:** type `/models`, search for **`free-accounts`** (Gemini), **`fam-claude`**, **`fam-openai`** or **`fam-openrouter`**, and pick a model. Your own models are still there.

> [!NOTE]
> OpenCode reads its config only when it starts. **After adding or changing accounts, restart OpenCode.**

---

## 📊 What you can do

The dashboard lives at **http://oc-manager.localhost:8788** (`oc-manager open`). Every page has a **How does this work?** panel with a short explanation.

| Page | What it's for |
|---|---|
| **Overview** | Today at a glance: requests, tokens, errors, available accounts and alerts. |
| **Office** | Your OpenCode agents working live, and the office pet. [More below](#-the-office). |
| **Accounts** | **The one place to add things.** Add a key, tick the models it can use, test, edit, disable or delete. |
| **Models** | What OpenCode sees, grouped by section: enable, disable or delete. |
| **Usage** | Two sections: **OpenCode** (your accounts by account and model, and its own providers), then **Claude** (your plan's limits, what your Claude Code spent on it, and the Claude you use through OC Manager). |
| **Guides** | Start for free: create a Google AI Studio or OpenRouter account, get the API key and add it. |
| **Claude Code** | Use your Claude keys (and, experimentally, other providers) in Claude Code. |
| **Store** / **Installed** | Agents, skills and MCP servers for OpenCode and Claude Code, and your [own bundles](#-own-bundles). |
| **Settings** | OpenCode sync, notifications, how long logs are kept, backups. |
| **Logs** | **Events** (limits, recoveries, rejected keys…, filter by error / warning / normal) and **Failed requests**. |

<div align="center">
<img src="docs/images/usage.png" alt="Usage page: the OpenCode section with totals and accounts, above the Claude section" width="900">
</div>

<details>
<summary><b>More screenshots</b> (accounts, failed requests, account detail, light mode)</summary>

<img src="docs/images/accounts.png" alt="Accounts page with Gemini and Claude demo accounts and their models" width="900">
<img src="docs/images/errors.png" alt="Failed requests grouped by model, with level and period filters" width="900">
<img src="docs/images/usage-detail.png" alt="Usage details of one demo account: limits, latest messages and daily charts" width="900">
<img src="docs/images/usage-light.png" alt="Usage page in light mode" width="900">

</details>

<details>
<summary><b>How usage figures are counted</b></summary>

Figures are **local estimates** of the traffic that went through this app. Percentages only appear when the limit is known: you entered it (from [AI Studio rate limits](https://aistudio.google.com/rate-limit)) or the provider reported it. Otherwise you see only the amount used. Google doesn't let an API key ask for its daily limit. Nothing is invented.

</details>

<details>
<summary><b>Store: agents, skills and MCP servers</b></summary>

- **MCP servers** are searched live in the official [MCP Registry](https://registry.modelcontextprotocol.io). Open a card to review what you have to fill in and the exact text that will be written, then install it in OpenCode, Claude Code or both.
- **Agents and skills** are read live from Anthropic's repositories and two community collections on GitHub. Read and edit every file before installing. **Copy for a model** lets a model explain or change one; **Import an edited copy** shows the differences first.
- Only this app's own config files are written. Keys aren't stored: set the environment variables each server names. Local servers need `npx`, `uvx` or Docker.
- The review reads the published description, not the code. Install what you trust.

</details>

### 📦 Own bundles

Group the agents and skills you use together into a **bundle**, in **Installed → Own bundles**. A bundle is either **global** (every project) or loaded **only in the projects you choose**: type the path or press **Browse**. Each card shows its agents and skills; **View details** lists everything, and **Install**, **Uninstall**, **Edit** and **Delete** manage it. MCP servers are always global.

<details>
<summary><b>How bundles work in a project</b></summary>

- Projects must be inside the **projects folder** chosen in the installer (`oc-manager setup` changes it). Without one, bundles can only be global.
- Before a project is added you see the files that will be written: `.opencode/agents/` and `.opencode/skills/` for OpenCode, `.claude/agents/` and `.claude/skills/` for Claude Code.
- Only OC Manager's own files are written or deleted. A file that is already there is left alone (shown as a conflict), and one you edited by hand is never overwritten.
- Git ignores them through `.git/info/exclude` of that repository; `.gitignore` is not touched.
- **Install** loads everything the bundle holds and lists it under Installed. **Uninstall** unloads it (also from every project) and keeps the bundle, unless another installed bundle holds the same item.
- Disabling or removing an agent or skill in the list below shows in the bundle's card.
- **Delete** removes the bundle too. Its agents and skills are kept unless you choose to remove the ones used only there.
- From the **Store**, choose **Into: Bundle** to install an agent or skill straight into a bundle.

</details>

### 🧾 Logs are kept 7 days

Events and failed requests are **deleted after 7 days by default**. In **Settings → Notifications → Keep logs** you can choose:

| Option | What happens |
|---|---|
| **Keep 7 days** *(default)* | Older entries are deleted, checked every hour. |
| **Keep 30 days** | The same, after 30 days. |
| **Clear every time the app starts** | Logs only cover the current session. |

Successful requests and token usage are always kept: they are your usage history. **Clear all** in Logs empties them at any time.

---

## 🕹 The Office

A live pixel-art office where **each OpenCode session is a character**. Agents walk to their desk, read, edit, run commands, wait for your permission (yellow **!**) or show an error code, and fall asleep with **Zzz** when their account runs out of quota. A small bar under each one shows the quota left.

You choose the room (office, night shift, rooftop garden, beach, space station, snow cabin, forest camp, and more as you level up), decorate it, and dress each agent. An **office pet** (leaf critter, cat, dog or little robot) lives in the same room: it sleeps, wakes, climbs on desks, and **levels up while your agents work**. Open **Look after it** to pet it, feed it, play minigames and dress it up with stars earned from levels.

<table>
<tr>
<td width="50%"><img src="docs/images/office-agents.png" alt="Office in demo mode: agents reading and editing, the cat resting on a desk"><br><sub><b>Agents at work.</b> What each one is doing, live.</sub></td>
<td width="50%"><img src="docs/images/office-night.png" alt="Snow cabin at night: one agent waiting for permission, another with error 500"><br><sub><b>Your room, your hours.</b> Here the snow cabin at night, with a permission request and an error.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/office-care.png" alt="Care window of the cat Mochi: mood, energy and food bars and the action buttons"><br><sub><b>Look after the pet.</b> Pet, treat, play, walk, shop, photo, rest.</sub></td>
<td width="50%"><img src="docs/images/office-pets.png" alt="Office pet picker with four kinds, each with its level"><br><sub><b>Choose your pet.</b> Only the one in the office gains experience.</sub></td>
</tr>
</table>

**Try it without OpenCode:** switch the top bar from **Live** to **Demo** and open **Test activity**. Demo never saves anything: switching back to Live, leaving the page or restarting starts it over.

<details>
<summary><b>How the Office works</b> (plugin, privacy, switching it off)</summary>

A small plugin, written next to **this app's own** OpenCode config, reports what your agents do. Restart OpenCode after installing or updating so it loads it. It works with OpenCode 1 (1.18.29+) and 2.

- **Sent:** states, opaque session IDs, agent, tool, skill, provider and model names, token counts and error codes. Only to this computer, kept in memory.
- **Stored for achievements and levels:** daily counts per agent name (tools, skills, subagents, turns, permission requests, recovered 429s). **Reset progress** erases them.
- **Never sent:** prompts, replies, code, file names or paths, tool arguments or output, error messages, keys.
- A session leaves the office 2 minutes after it was last used.
- **Switch it off:** `oc-manager office off` (then restart OpenCode) or `OCM_OFFICE=off`. **Check it:** `oc-manager office status`, or `oc-manager office demo`.

</details>

<details>
<summary><b>The toolbar: Agents ▾, Office ▾ and the pet</b></summary>

- The toolbar is one row: **Agents ▾** and **Office ▾** open small panels, the pet buttons stay visible.
- **Agents:** *Activity words* (READING, EDITING, RUNNING… over each agent) and *Calm mode* (no funny moments: no fires, grumbles or coffee breaks).
- **Office:** the *Scene*, the *Light* (follow the clock of the time zone in Settings, or a fixed part of the day) and *Sounds* (a chime when an agent asks for permission or an answer, or a session finishes; the page must be open).
- **Pet:** choose, rename or switch the pet, and **Look after it**.
- **Customize agents:** skin, 9 hair styles, clothes, 10 accessories and any colour, per agent name. **Decorate room:** add up to 12 things per room and remove what agents don't need; nothing changes until **Apply**.

<img src="docs/images/office-characters.png" alt="Customize panel: hair style, beard, costume, several accessories at once, eye colour and colours per agent" width="900">

</details>

<details>
<summary><b>Levels, achievements and the pet</b></summary>

- **Agent levels:** each agent name earns experience from tools (1), subagents (2), skills (3) and finished turns (5), **never from tokens**. Levels unlock hair, accessories and two rooms (Arcade, Autumn terrace).
- **Achievements:** badges for work done, counted by the server even while the page is closed.
- **Pet levels:** only the **active** pet gains experience, from finished turns, skills and recovered errors. Each pet keeps its own level; every new level gives **10 stars** for its shop. You can switch pets at any time.
- **Pet care:** mood, energy and food bars; treats are earned by your agents' work, never by tokens. Seven minigames, tricks taught by drawing, walks, a shop with try-on previews, and a **Photo** button that downloads a picture of your pet with its name. When it sleeps in the care window it sleeps in the office too.
- **Weekly summary:** pixel cards of the last 7 days to download as PNG, made in your browser, without accounts or models.

</details>

<details>
<summary><b>Your own art</b></summary>

A character sheet is plain data (`Sheet` in `frontend/src/office/art/sprites.ts`: 16x24 frames written as text, plus hair and accessory layers). A sheet with the same frame and layer names replaces the art without code changes; `validateSheet` reports what is missing. Rooms are JSON files in `frontend/src/office/scenes/`.

</details>

---

## 🚦 When an account runs out of quota

| Limit hit | What OpenCode shows | What you do |
|---|---|---|
| ⏱ **Per minute** | A short wait while OpenCode retries the **same** model. | Nothing. |
| 📅 **Per day / month** | Which limit, **when it refills**, and **your other models that still have quota**. | Pick one with `/models`. |
| 🛑 **No free model left** | When the next refill is, in your time zone. | Use a paid model, or wait. |

> [!IMPORTANT]
> **The app never switches accounts for you.** Rotating keys to get around a quota goes against the spirit of the free tier. It tells you; you decide.

<details>
<summary><b>When do quotas refill?</b></summary>

Gemini limits are **per project and per model**, in requests and tokens **per minute** and **per day**. The daily quota refills at **midnight Pacific time** (shown in your time zone, e.g. 09:00 in Madrid). OpenRouter free models allow 20 requests per minute and 50 a day (1000 once you have bought 10 credits), reset at midnight UTC.

</details>

---

## 🌍 Remote access

Reach your dashboard from any browser through **your own relay** on a free Cloudflare account. Off by default.

```
browser ──HTTPS──▶ your relay (Cloudflare Worker + Durable Object) ◀──WebSocket (outgoing)── your computer
```

**Set it up once** (needs a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and OC Manager running):

```bash
oc-manager tunnel setup
```

It asks before doing anything, signs you in to Cloudflare in your browser, deploys `relay/` as the Worker `ocm-relay`, sets its two secrets and connects this computer. It ends by showing the address and the token.

| Command | What it does |
|---|---|
| `oc-manager tunnel start` / `stop` | Connect or disconnect this computer. `oc-manager stop` disconnects too. |
| `oc-manager tunnel status` | Relay address and whether the agent is connected. |
| `oc-manager tunnel token` | Show the token. `--rotate` makes a new one and tells the relay. |
| `oc-manager tunnel url https://…` | Use a relay you deployed by hand. |
| `oc-manager tunnel logs` | The agent's log. |

**From outside:** open `https://ocm-relay.<your-subdomain>.workers.dev`, paste the token, then log in to the dashboard as usual. `/__ocm/logout` leaves the relay.

**Try it first, without a Cloudflare account.** With OC Manager running, this starts a relay on your computer only and prints an address and a throwaway token (`cd relay && npm ci` once):

```bash
npm run try --prefix relay
```

<details>
<summary><b>Deploy the relay by hand</b></summary>

```bash
cd relay
```

```bash
npm ci
```

```bash
npx wrangler login
```

```bash
npx wrangler deploy
```

Then set the secrets. `COOKIE_SECRET` is any random text of 32 characters or more. `ALLOWED_HASHES` is the SHA-256 (hex) of your tunnel token; several, separated by commas, for several computers.

```bash
npx wrangler secret put COOKIE_SECRET
```

```bash
npx wrangler secret put ALLOWED_HASHES
```

</details>

<details>
<summary><b>Your own domain</b></summary>

No domain is needed: the relay uses `workers.dev`, and a signed cookie says which tunnel a browser reaches. `workers.dev` has no wildcard subdomains. With a domain on Cloudflare you can serve the relay on it (a [route or custom domain](https://developers.cloudflare.com/workers/configuration/routing/) in `relay/wrangler.toml`); a subdomain per tunnel is not built yet.

</details>

### Security: read this before turning it on

- **TLS ends at Cloudflare.** The traffic is encrypted on the way, but Cloudflare could see it in clear, including your dashboard password and what the dashboard shows. There is no end-to-end encryption yet (the protocol reserves an `enc` field for it). If that is not acceptable, leave the tunnel off.
- **Two locks:** the tunnel token (32 random bytes) and then your dashboard login. Use a strong dashboard password.
- **Only your tokens:** the relay refuses any token whose hash is not in `ALLOWED_HASHES`, so nobody else can use your relay or your quota.
- **Only the dashboard** is reachable. The model proxy (`/v1`, port 8787) is not.
- The relay stores nothing and logs no bodies or headers. Its session cookie is signed, `HttpOnly`, `Secure`, `SameSite=Strict` and lasts 12 hours.
- Five wrong tokens from one address lock it out, longer each time (kept in memory).
- `oc-manager tunnel stop` closes the door. `token --rotate` signs every browser out.

### Limits

The relay allows request bodies up to 10 MB, 32 requests at once and 30 seconds to start answering. WebSockets are not tunnelled (the dashboard does not use them; its live Office stream works).

Cloudflare's free plan, as read in its documentation on 2026-12-08 (check [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) for today's figures):

- **Workers:** 100,000 requests a day, 10 ms of CPU per request. Resets at 00:00 UTC.
- **Durable Objects:** 100,000 requests a day (WebSocket messages count) and 13,000 GB-s of duration a day. Past a limit, requests fail until the reset.
- An idle tunnel hibernates and costs no duration. An open Office tab keeps it awake; for one person that stays well inside the allowance.

---

## 🤖 Claude Code

Your **Claude API key** accounts also work in Claude Code. From your project folder:

```bash
oc-manager claude
```

A plain `claude` keeps working as before: only that process gets the settings.

<details>
<summary><b>Options, desktop app and other providers</b></summary>

- Several Claude accounts? Choose one: `oc-manager claude --account "Work"`. `--model <ID>` picks another model, `--dir <folder>` where it starts; other options go to Claude Code (`oc-manager claude -p "hello"`).
- **On Windows** the same command works in Command Prompt and PowerShell and starts the Windows Claude Code, also when the app runs in WSL.
- **Desktop app:** `oc-manager claude desktop` prints what to type in its third-party inference form.
- **Shortcuts:** `oc-manager claude shortcut --model <ID>` asks for a project folder and puts a Claude shortcut on the Windows desktop. The **Claude Code** page shows each command ready to copy. None holds a key.
- **Ask another model from your subscription:** `node scripts/oc-manager.mjs claude delegate install` adds one skill to `~/.claude/skills` (`delegate remove` takes it away).
- **Other providers (experimental):** on the **Claude Code** page, **Enable** a Gemini, OpenRouter or OpenAI model. Requests are translated, so tools may work worse; thinking and web search aren't available, and Codex models aren't supported.
- Sessions started with `oc-manager claude` show up in the Office. The Usage page keeps **OpenCode** and **Claude** apart, and its App filter shows one of them. A Claude API account you added shows in both when OpenCode used it, marked *OC Manager*.
- **Your own Claude Code (Pro/Max subscription)** can show up in the Office too, from the desktop app and the terminal, in Windows and WSL. The installer asks; or run `oc-manager claude office install` (`remove`, `status`). It adds a hooks-only plugin to `~/.claude/skills/oc-manager-office`, changes none of your settings and writes no token. When a turn ends it sends the token counts of the session (numbers only, never your messages), shown on the Usage page in the **Claude** section, marked *Claude app*. OpenCode's own models (Qwen, DeepSeek...) show in the **OpenCode** section when you turn on *Count the usage of models outside this app* (installer, or Settings > OpenCode). In the Office, its main conversation is `build` (or `plan` in plan mode) and each subagent is its own character.
- **Your Claude plan's limits** (current session and this week, with when they reset) show on the Usage page and in the Office details once you run `oc-manager claude limits install`. It sets Claude Code's status line (model and limits under the prompt), the only change this app makes to `~/.claude/settings.json`; a status line of your own is never replaced. Claude Code runs it only in folders you trusted (not in your home folder), and the numbers arrive with the first answer of a session. `oc-manager claude limits remove` takes it away.
- Claude Pro and Max subscriptions stay inside Claude Code. If Claude Code isn't found, set `OCM_CLAUDE_BIN`.

</details>

---

## ⬆️ Updates

```bash
oc-manager update
```

That downloads the latest version (`git pull`) and applies it. If you update yourself (`git pull`, or a new ZIP), just run **`oc-manager start`**: it notices the new code and does the same.

Applying an update:

1. **Checks the requirements.** If a new one is missing, it stops and tells you what to install (then open a new terminal and run it again).
2. **Copies your database** to `backups/before-update-<date>/`.
3. **Rebuilds** the containers. The database **migrates itself** when the server starts.
4. **Shows what's new** since your version (from [`CHANGELOG.md`](CHANGELOG.md)).

Then restart OpenCode (and Claude Code) so they load the new model list and plugin. Your accounts, usage and settings are kept.

> [!NOTE]
> **Updating from 0.3.x or older:** settings were called `FAM_*` and the containers `fam-backend`/`fam-frontend`. The first `oc-manager start` renames them to `OCM_*` and `ocm-*` by itself and says so: same values (your `OCM_MASTER_KEY` is your old `FAM_MASTER_KEY`), a copy of the old `.env` in `backups/env-before-rename-<date>`, `OCM_API_TOKEN` added where OpenCode reads it, old containers and images removed. Then close your terminals and restart OpenCode.

---

## 🛠 Commands

Installed by the installer. Works from **any folder**, in WSL/Linux and Windows.

| Command | What it does |
|---|---|
| `oc-manager start` | ▶️ Start (installs the first time, applies updates) and show a summary |
| `oc-manager stop` | ⏹ Stop. Your data is kept |
| `oc-manager status` | 🩺 Is it running? How is each account doing? |
| `oc-manager open` | 🌐 Open the dashboard |
| `oc-manager update` | ⬆️ Download the latest version and apply it |
| `oc-manager help` | ❓ Every command |

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
|---|---|
| `oc-manager restart` | Restart the containers |
| `oc-manager describe` | URLs, containers and whether every requirement is installed |
| `oc-manager check` | Check requirements and find OpenCode, changing nothing |
| `oc-manager setup` | Run the installer again (reconfigure) |
| `oc-manager sync` | Rewrite the OpenCode config (then restart OpenCode) |
| `oc-manager password [user]` | Set or reset the dashboard password (`admin` by default) |
| `oc-manager office [status\|on\|off\|demo]` | The Office and its OpenCode plugin |
| `oc-manager claude` | Claude Code with your Claude accounts |
| `oc-manager claude office [install\|remove\|status]` | Your own Claude Code (subscription) in the Office and Usage |
| `oc-manager claude limits [install\|remove\|status]` | Your Claude plan's limits in Usage, through Claude Code's status line |
| `oc-manager logs` | Follow the server log (`Ctrl+C` to leave) |
| `oc-manager backup` | Encrypted backup into `backups/` |
| `oc-manager restore <file> [--replace]` | Restore a backup |
| `oc-manager uninstall` | Remove the app. Asks whether to keep your data |

No `oc-manager` on your PATH? From the project folder: `node scripts/oc-manager.mjs <command>`.

</details>

<details>
<summary><b>Backups</b></summary>

`oc-manager backup` writes accounts, models, usage, limits and settings (not the dashboard user) to `backups/`, encrypted with your `OCM_MASTER_KEY`. Only the same key can restore it.

```bash
oc-manager restore "$OC_MANAGER_HOME/backups/ocm-backup-20261204-1030.enc"
```

Restore refuses to overwrite existing data unless you add `--replace`. On a new machine, run `oc-manager password` afterwards.

</details>

---

## 🔒 Security and privacy

- 🏠 **Local only:** both ports listen on `127.0.0.1`; unknown `Host` headers are rejected. Don't expose it to a network. The only way in from outside is the optional [tunnel](#-remote-access), which you turn on yourself.
- 🔐 **Keys encrypted at rest** with `OCM_MASTER_KEY`. Never in logs, in the OpenCode config or in API responses (only the last 4 characters are shown).
- 🎫 **OpenCode never sees your provider keys:** it gets a local token that only works with this proxy.
- 🙈 **Prompts are never stored:** only time, model, token counts and errors.
- 🧾 **Official APIs only.** No subscription logins, scraping or cookies.
- 👤 **Single user.** It's a personal tool, not a service for other people.

<details>
<summary><b>Optional: let models read your repositories</b></summary>

During install you can authorize **one development folder** (e.g. `~/devel`). OpenCode then lets every model read and edit files there without asking each time, which helps when OpenCode Desktop on Windows opens a repository that lives in WSL. Your own "deny" rules still apply. To turn it off, run `oc-manager setup` and answer `none`.

The installer also offers to add `!.ai` to a `.ignore` file in that folder, so git-excluded `.ai/` folders are searchable by OpenCode. Delete that line to undo it.

</details>

---

## 🧯 Troubleshooting

**Start here:**

| Command | What it tells you |
|---|---|
| `oc-manager describe` | Whether it runs, the state of each container and any missing requirement |
| `oc-manager logs` | The server log (`Ctrl+C` to leave) |
| `oc-manager check` | Requirements and the OpenCode installs found, changing nothing |

<details>
<summary><b>Common problems and fixes</b></summary>

| Symptom | Fix |
|---|---|
| The models don't appear in `/models` | Reopen the terminal, fully quit and reopen OpenCode. Then `oc-manager check` and `oc-manager sync`. |
| `oc-manager: command not found` | Reopen the terminal. Still missing? `node scripts/oc-manager.mjs help` from the project folder. |
| `'.\install-oc-manager.cmd' is not recognized` | You're not in the project folder, or the project lives in WSL: use `wsl --cd …` (see *Other ways to install*). |
| The installer stops with "missing" | Install what it lists, open a **new** terminal, run the installer again. |
| `Not running. Start it with: oc-manager start` | Start Docker first, then `oc-manager start`. |
| `401` errors in OpenCode | The local token changed: close and reopen OpenCode and the terminal. |
| An account shows `auth_failed` | The key was revoked or mistyped: update it on **Accounts**. |
| Forgot the dashboard password | `oc-manager password` |
| A long chat fails although quota is left | That's the model's **context size**: start a new session or compact it. |
| Windows OpenCode can't reach the server in WSL | WSL and the containers must be running: `oc-manager status`. |

</details>

<details>
<summary><b>Updates and changes that don't show up</b></summary>

| Symptom | Fix |
|---|---|
| `oc-manager update` says `Already up to date`, but you expected a change | There is nothing newer to apply. The app is rebuilt only when the code changes: in a git clone, when the **commit** changes. |
| You edited the code and `oc-manager start` doesn't apply it | Uncommitted edits are not detected in a git clone. Commit them, then `oc-manager start`. |
| Did it really update? | An applied update prints `Updating OC Manager <old> -> <new>`. Without that line nothing was rebuilt. |
| `git pull failed` | Nothing was changed. Run `git status`: usually you have local changes or commits. Set them aside or sort them out, then run `oc-manager update` again. |
| The update could not be built or started | Read the error above the message, check Docker, and run `oc-manager start` again. Your data is untouched. |
| Updated, but the dashboard looks the same | Reload the page without cache (`Ctrl+F5`). |
| Something went wrong after an update | Your database copy is in `backups/before-update-<date>/`. `oc-manager logs` shows the server log. |

</details>

<details>
<summary><b>Store, bundles and the Office</b></summary>

| Symptom | Fix |
|---|---|
| An agent, skill or MCP server you installed or removed hasn't changed in OpenCode | Quit and reopen OpenCode (or start Claude Code again with `oc-manager claude`). |
| Bundles can only be global | No projects folder is set up: run `oc-manager setup` and choose the folder that holds your projects. |
| The Office shows no activity | `oc-manager office status`. If it is off, `oc-manager office on`, then restart OpenCode. |

</details>

---

## ❓ FAQ

<details>
<summary><b>Will this overwrite my OpenCode models or settings?</b></summary>

No. It writes its own file and points `OPENCODE_CONFIG` at it; OpenCode merges that on top of your config. If you use `enabled_providers`, the generated file keeps your list and adds its own sections.

</details>

<details>
<summary><b>Does it work with OpenCode on Windows and in WSL at the same time?</b></summary>

Yes, terminal and desktop. Install once; the installer configures every OpenCode it finds.

</details>

<details>
<summary><b>Why doesn't it switch to the next free account automatically?</b></summary>

Because that would be rotating accounts to get around a quota, which this project refuses to do. The message lists alternatives and when the quota refills; you pick.

</details>

<details>
<summary><b>Which providers are supported?</b></summary>

- **Google Gemini** (AI Studio keys, free or paid) → section *Free Accounts*.
- **Claude** (Anthropic API keys) → section *Claude*.
- **OpenAI, including Codex** (API keys) → section *OpenAI (Codex)*.
- **OpenRouter** → free models in *OpenRouter Free*, paid ones in *OpenRouter*. OpenRouter counts limits per user, so a second key of the same user is refused.

</details>

<details>
<summary><b>What happens when I delete an account or a model?</b></summary>

Deleting an account removes it with its models, usage, errors, notifications and limits. Deleting a model removes it from OpenCode with its usage, errors and limits. To hide something and keep its history, **Disable** it instead. Take a backup first if you may need the history.

</details>

<details>
<summary><b>Where is my data?</b></summary>

In `data/fam.db` inside the project folder. It survives restarts and updates. Logs (events and failed requests) are kept 7 days unless you change it in Settings.

</details>

---

## 🧹 Uninstall

```bash
oc-manager uninstall
```

It shows what it will remove (containers, images, environment variables, the command, the generated OpenCode config) and asks whether to **keep your data** (`.env`, `data/`, `backups/`). Keeping it is the default. Your `opencode.json` is never touched, and the project folder stays (the last message shows how to delete it).

---

## 👩‍💻 For developers

<details>
<summary><b>Stack, tests and project layout</b></summary>

**Stack:** FastAPI + SQLAlchemy + SQLite + Alembic (backend), React + TypeScript + Vite + Tailwind (dashboard), nginx, Docker Compose.

```
backend/    FastAPI app: proxy, quota tracking, OpenCode sync, management API
frontend/   React dashboard and the Office
scripts/    installer, oc-manager CLI, OpenCode plugin, helpers
docs/       decisions (ADRs), research, OpenCode setup notes
```

Backend tests (in Docker):

```bash
docker build --target dev -t ocm-backend-dev backend
```

```bash
docker run --rm -v "$PWD":/srv -u $(id -u):$(id -g) -e HOME=/tmp -w /srv/backend ocm-backend-dev pytest -q -p no:cacheprovider
```

Frontend (`npm run dev` proxies `/api` to the backend; stop the `frontend` container first, both use port 8788):

```bash
cd frontend && npm install && npm test && npm run build
```

Scripts and the OpenCode plugin:

```bash
node --test scripts/
```

**Releases:** add a `## x.y.z - title` section at the top of [`CHANGELOG.md`](CHANGELOG.md). `oc-manager start` and `update` show it to people updating. Database changes go in an Alembic migration; it runs when the server starts.

Configuration variables are in [`.env.example`](.env.example). More: [OpenCode setup and management API](docs/opencode-setup.md) · [Architecture decisions](docs/decisions.md) · [Research notes](docs/research.md)

</details>

## License

[MIT](LICENSE)

---

<div align="center">
<sub>Not affiliated with Google, Anthropic, OpenAI, OpenRouter or OpenCode. Use it with accounts you own and respect each provider's terms.</sub>
</div>
