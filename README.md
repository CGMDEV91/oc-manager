<div align="center">

# 🧭 OC Manager

**Use every Gemini, Claude, OpenAI (Codex) and OpenRouter API key you own as its own model in OpenCode, and see at a glance how much quota each one has left.**

<sub>OC Manager is an independent project. It is not made by, or affiliated with, OpenCode, Anthropic, Google, OpenAI or OpenRouter.</sub>

<p>
  <img alt="OpenCode" src="https://img.shields.io/badge/OpenCode-1.x-7c3aed?style=for-the-badge">
  <img alt="Gemini" src="https://img.shields.io/badge/Google%20Gemini-official%20API-4285F4?style=for-the-badge&logo=google&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white">
</p>
<p>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-supported-0078D4?style=flat-square&logo=windows&logoColor=white">
  <img alt="WSL" src="https://img.shields.io/badge/WSL%20%2F%20Linux-supported-FCC624?style=flat-square&logo=linux&logoColor=black">
  <img alt="Local only" src="https://img.shields.io/badge/listens%20on-127.0.0.1-22c55e?style=flat-square">
  <img alt="Keys encrypted" src="https://img.shields.io/badge/API%20keys-encrypted%20at%20rest-22c55e?style=flat-square">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-backend-009688?style=flat-square&logo=fastapi&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-dashboard-61DAFB?style=flat-square&logo=react&logoColor=black">
</p>

<img src="docs/images/overview.png" alt="Dashboard overview with Gemini and Claude demo accounts" width="900">

<sub>Screenshots use made-up demo data.</sub>

</div>

---

## ✨ What it does, in 30 seconds

You have a few Gemini API keys: a personal one, one for a side project, maybe a paid one from work. OpenCode normally sees only one provider key at a time. This tool puts a small **local proxy** between OpenCode and Google so that:

| | |
|---|---|
| 🧩 **Each account becomes a model** | `/models` in OpenCode lists `Gemini Flash (Personal)`, `Gemini Flash (Work)`… Pick one and go. |
| 🗂 **One section per provider** | Gemini under **Free Accounts**, Claude under **Claude**, OpenAI under **OpenAI (Codex)**, OpenRouter under **OpenRouter Free** and **OpenRouter** (paid). One key can become several models, named `account - model` (e.g. `Team Claude - Claude Haiku 4.5` and `Team Claude - Claude Sonnet 5`), picked from the list of models the key can use. |
| 📊 **You see your usage live** | A dashboard shows requests and tokens per minute and per day for every account, like Claude Code's `/usage`. |
| 🚦 **Limits are explained, not hidden** | When an account hits a quota, OpenCode shows *which* limit, *when* it refills and *which other models* you could pick. |
| ✋ **You stay in control** | It **never** switches accounts, retries or rotates keys by itself to dodge a quota. You choose the next model. |
| 🔒 **Private by design** | Runs only on `127.0.0.1`, keys are encrypted, prompts are never stored, your `opencode.json` is never touched. |

---

## 📚 Contents

- [How it works](#-how-it-works)
- [Before you start (checklist)](#-before-you-start-checklist)
- [Step 1: Get a Gemini API key](#-step-1-get-a-gemini-api-key)
- [Step 2: Download this project](#-step-2-download-this-project)
- [Step 3: Run the installer](#-step-3-run-the-installer)
- [Step 4: Use it in OpenCode](#-step-4-use-it-in-opencode)
- [The dashboard](#-the-dashboard)
- [The Office tab](#-the-office-tab)
- [When an account runs out of quota](#-when-an-account-runs-out-of-quota)
- [Claude Code](#-claude-code)
- [Everyday commands: `oc-manager`](#-everyday-commands-oc-manager)
- [Security and privacy](#-security-and-privacy)
- [Troubleshooting](#-troubleshooting)
- [FAQ](#-faq)
- [Uninstall](#-uninstall)
- [For developers](#-for-developers)

---

## 🏗 How it works

```mermaid
flowchart LR
    subgraph PC["Your computer (127.0.0.1 only)"]
        OC["🖥 OpenCode<br/>terminal or desktop<br/>Windows and/or WSL"]
        subgraph D["🐳 Docker"]
            P["Proxy :8787<br/>one model = one account"]
            DB[("SQLite<br/>usage + encrypted keys")]
            UI["Dashboard :8788"]
        end
    end
    G1["Gemini<br/>project A (free)"]
    G2["Gemini<br/>project B (free)"]
    G3["Gemini<br/>project C (paid)"]

    OC -- "free-accounts/gemini-flash-personal" --> P
    P <--> DB
    UI <--> DB
    P --> G1
    P --> G2
    P --> G3
```

1. The installer writes a **separate** OpenCode config file (it never edits yours) that adds one provider per section (`free-accounts`, `fam-claude`, `fam-openai`) with the models you create in the dashboard.
2. When you chat with one of those models, OpenCode talks to the local proxy, which forwards the request to **that account only**, using its own encrypted key.
3. The proxy counts requests and tokens (never the prompt text) and keeps track of each limit.
4. If Google answers "quota exceeded", the proxy hands the error back to OpenCode with a clear explanation. Nothing happens behind your back.

---

## ✅ Before you start (checklist)

Tick these off first. Each one has a link to its official installer.

| Need | Why | How to check |
|---|---|---|
| **[OpenCode](https://opencode.ai)** (terminal and/or desktop) | The editor this tool plugs into | `opencode --version` |
| **[Docker Desktop](https://www.docker.com/products/docker-desktop/)** (Windows) or **Docker Engine** (Linux/WSL) | Runs the proxy and dashboard | `docker compose version` |
| **[Node.js](https://nodejs.org) 18 or newer** | Runs the installer and the `oc-manager` command | `node --version` |
| **[Git](https://git-scm.com/downloads)** (optional) | To clone and later update | `git --version` |
| **An API key** | Gemini (Google AI Studio), Claude (Anthropic), OpenAI or OpenRouter. You add it later in the dashboard | |

You do **not** need Python or any library on your computer: the app runs inside Docker. The installer checks all of this first and, if something is missing, tells you what to install and changes nothing. You can check at any time with `./install-oc-manager.sh --check`, or `oc-manager describe` once installed.

> [!TIP]
> **Using Windows and WSL at the same time?** Great, that's supported. Install **once**, on either side. The installer finds OpenCode on both sides and configures both. On Windows, Docker Desktop with WSL integration is the easiest setup.

---

## 🔑 Step 1: Get a Gemini API key

Repeat this for each account you want to add.

1. Open **[Google AI Studio → API keys](https://aistudio.google.com/apikey)** and sign in.
2. Click **Create API key**. Choose (or create) a **Google Cloud project** for it.
3. Copy two things somewhere safe for the next few minutes:
   - the **API key** (starts with `AIza…`)
   - the **project ID** (shown next to the key, e.g. `my-personal-proj`)

> [!IMPORTANT]
> **Quota belongs to the project, not to the key.** Two keys in the same project share one quota. Each account you add should come from a **different project you legitimately own**.

> [!WARNING]
> **Free tier terms.** On the free tier, Google may use your prompts and responses to improve its products, and some regions and uses are restricted. Read the [Gemini API terms](https://ai.google.dev/gemini-api/terms) before sending anything sensitive. The dashboard asks you to confirm this for every free account.

---

## 📥 Step 2: Download this project

Pick **one** place for it. Inside WSL is recommended when you use WSL.

**WSL / Linux / macOS terminal**

```bash
git clone https://github.com/CGMDEV91/oc-manager.git
```

```bash
cd oc-manager
```

**Windows (PowerShell or cmd)**

```bash
git clone https://github.com/CGMDEV91/oc-manager.git
```

```bash
cd oc-manager
```

<details>
<summary>No Git? Download the ZIP instead</summary>

On the GitHub page click **Code → Download ZIP**, unzip it, and open a terminal inside the unzipped folder. You won't be able to use `oc-manager update` later; download a new ZIP instead.

</details>

---

## 🚀 Step 3: Run the installer

Make sure **Docker is running** (on Windows, open Docker Desktop and wait for the green "Engine running"). Then, from the project folder:

**WSL / Linux**

```bash
./install-oc-manager.sh
```

**Windows (PowerShell or cmd)**

```bash
.\install-oc-manager.cmd
```

<details>
<summary>The project is inside WSL but you're in a Windows terminal</summary>

Run it through WSL (replace the path with yours):

```bash
wsl --cd ~/oc-manager -- bash -ic ./install-oc-manager.sh
```

</details>

### What the installer asks you

It's a friendly step-by-step wizard. Press **Enter** to accept the suggested answer in brackets.

| # | Step | What to answer |
|:-:|---|---|
| 1 | **Checking requirements** | Nothing. If something is missing, install what it shows and run it again. |
| 2 | **Looking for OpenCode** | Nothing, it just looks. |
| 3 | **The `oc-manager` command** | Nothing. It is installed so you can manage and remove the app from any folder. |
| 4 | **Where to enable the models** | `y` for each OpenCode it found (Windows, WSL or both). |
| 5 | **Server configuration** | Your time zone (the suggestion is usually right). Secrets are generated for you. |
| 6 | **Folder to authorize** *(optional)* | Your development folder (e.g. `~/devel`) if you want models to read your repos without asking, or `none`. |
| 7 | **Building and starting containers** | Wait. The first time takes a few minutes. |
| 8 | **Dashboard administrator** | A user name (`admin`) and a password for the web dashboard. |
| 9 | **Connecting OpenCode** | `y` to set two environment variables so OpenCode finds the new models. |
| 10 | **Summary** | The dashboard address, your login and what to do next. |

**Accounts are not added in the terminal.** When the installer finishes, open the dashboard address it shows, log in and go to **Accounts > Add account**.

> [!CAUTION]
> The installer creates a `.env` file with **`FAM_MASTER_KEY`**. That key decrypts your stored API keys and your backups. **Save a copy in your password manager.** If you lose it, you must add your accounts again.

### Finish

1. **Close and reopen** every terminal (so the new environment variables load).
2. **Quit OpenCode Desktop completely** (including from the system tray) and open it again.

That's it. 🎉

<details>
<summary>What exactly did it change on my system?</summary>

| Where | Change |
|---|---|
| Windows | User variables `FAM_API_TOKEN` and `OPENCODE_CONFIG`; `%USERPROFILE%\.local\bin` added to your user `Path` with `oc-manager.cmd`; user variable `OC_MANAGER_HOME`; folder `%USERPROFILE%\.config\opencode-accounts-manager` |
| WSL / Linux | Marked blocks in `~/.profile`, `~/.bashrc`, `~/.zshrc` (if present); `~/.local/bin/oc-manager`; `OC_MANAGER_HOME` (the project folder); folder `~/.config/opencode-accounts-manager` |
| Your `opencode.json` | **Nothing.** Your own models and settings stay exactly as they were. |

`OPENCODE_CONFIG` points OpenCode to an extra config file that is **merged on top of** yours. `FAM_API_TOKEN` is a token for the local proxy only; it is not a Google key.

</details>

You can run the installer again whenever you like: to enable the other side (Windows/WSL) or change settings. It's safe and keeps your data.

---

## 💬 Step 4: Use it in OpenCode

1. Open OpenCode (terminal or desktop) in any project.
2. Type **`/models`**.
3. Search for **`free-accounts`** (Gemini), **`fam-claude`** (Claude) or **`fam-openai`** (OpenAI / Codex) and pick one, for example `Gemini Flash (Personal)`.
4. Chat as usual. ✨

Your own models are still there, next to the new ones.

> [!NOTE]
> OpenCode reads its config only when it starts. **After adding or changing accounts, restart OpenCode** to see the change.

---

## 📊 The dashboard

Open **http://oc-manager.localhost:8788** (or run `oc-manager open`) and log in with the user you created.

> [!TIP]
> Names ending in `.localhost` always point to your own computer in Chrome, Edge and Firefox, with no hosts-file changes. `http://127.0.0.1:8788` keeps working too. To use another name, set `FAM_DASHBOARD_HOST` in `.env` (it must end in `.localhost`) and run `oc-manager restart`.

Not sure what a section does? Every page and card has a **How does this work?** panel: click it to expand a short explanation.

<div align="center">
<img src="docs/images/usage.png" alt="Usage page: one row per demo account with its daily quota or per-minute limit" width="900">
</div>

| Page | What you'll find |
|---|---|
| **Overview** | Today at a glance: requests, tokens, errors, which accounts are available and unread alerts. Gemini cards show today's successful requests and the time left until the daily reset; a bar appears when the limit is known. |
| **Usage** | One row per account, plus a **by model** summary. **View usage** opens its details: limits right now, daily charts, latest messages and limit history. |
| **Logs → Failed requests** | Every failed request by model and account, filtered by level (warnings are limits, errors need attention) and period. Every error figure in the dashboard links here. |
| **Accounts** | **The one place to add things.** **Add account** takes a Gemini, Claude, OpenAI or OpenRouter key, lists the models it can use and creates the ones you tick. Each row has an **Operations** menu: add or remove models, test, quota, edit, disable, delete. |
| **Models** | The list of models OpenCode sees and the section each one is in: enable, disable or delete them. |
| **Office** | Your OpenCode agents as pixel-art characters, live. See [below](#-the-office-tab). |
| **Logs → Events** | Everything the app noticed (an account hits a limit or recovers, a key is rejected, accounts change), all levels by default with a filter for errors, warnings or normal events, and **Clear all** (also resets the error figures). The bell in the top bar opens it. |
| **Settings** | Sync the OpenCode config and notification options. |

<div align="center">
<img src="docs/images/accounts.png" alt="Accounts page with Gemini and Claude demo accounts and their models" width="900">
<img src="docs/images/errors.png" alt="Errors page grouped by model, with level and period filters" width="900">
</div>

> [!NOTE]
> Figures are **local estimates** of the traffic that went through this app. Percentages only appear when the limit is known: either you entered it (values from [AI Studio rate limits](https://aistudio.google.com/rate-limit)) or Google reported it. Otherwise you see only the number used. Google does not let an API key ask for the daily limit. Nothing is invented.

Prefer light mode? Click the ☀️ button in the top right.

<details>
<summary>Account detail screenshot</summary>

<img src="docs/images/usage-detail.png" alt="Usage details of one demo account: limits, latest messages and daily charts" width="900">

</details>

<details>
<summary>Light mode screenshot</summary>

<img src="docs/images/usage-light.png" alt="Usage page in light mode" width="900">

</details>

---

## 🧩 Store (agents, skills, MCP servers)

For MCP servers, the **Store** searches the official [MCP Registry](https://registry.modelcontextprotocol.io) live; nothing of it is saved, only what you install. The registry searches names only; the filters are applied to what it returns. Press a card to review it before installing: what you have to fill in, which environment variables your keys go in, and the exact text that will be written. Install it in OpenCode, Claude Code or both. **Installed** edits, disables, updates or removes them.

- Only this app's own config files are written. In Claude Code the servers load when you start it with `oc-manager claude`.
- Keys are not stored: set the environment variables each server names in the terminal where you start OpenCode or Claude Code.
- Local servers need `npx`, `uvx` or Docker on that computer.
- The review reads only the published description, not the code. Install what you trust.

**Agents and skills** are read live from Anthropic's repositories and two community collections on GitHub. Filter by category, open a card to read and edit every file, then install it for OpenCode, Claude Code or both. They are copied into the app's own folder; your folders are not touched. **Copy for a model** lets you ask a model to explain or change an item, and **Import an edited copy** shows the differences before using them. Claude Code sees them when started with `oc-manager claude`.


## 🕹 The Office tab

Each OpenCode session appears as a character; point at it (or tap it) to see its agent name, with a **↳** badge for subagents. Click it (or its button under the room) for its account, model, state, tool or skill, session tokens, quota left and last error code. A session leaves the office 2 minutes after it was last used (also if OpenCode is closed). Provider and model are shown for any model; ones that are not served by this app have no account or quota. A small bar under each character is the quota left of its model (the tightest known limit; grey when none is known), and one whose account is blocked by the provider sleeps with **Zzz** until it recovers: at its PC while it works, at the drawer when it uses a skill, with a yellow **!** when it waits for your permission and a red bubble with the error code when something fails. **Demo** lets you try every behaviour without OpenCode.

It works through a small plugin that the app writes next to **its own** OpenCode config (your `opencode.json` is not touched). After installing or updating, restart OpenCode so it loads it.

- **Sent:** states, opaque session IDs, agent, tool, skill, provider and model names, token counts and error codes. Only to this computer. Activity is kept in memory only.
- **Stored for achievements:** counts per day and per agent name (tools, skills, subagents, turns, permission requests, recovered 429s) and how often each tool name was used per day. Erase them with **Reset progress**.
- **Never sent:** prompts, replies, code, file names or paths, tool arguments or output, error messages, keys.
- **Real time:** the light follows the hour of the timezone chosen in Settings. **Light** can fix a part of the day.
- **Activity words:** READING, EDITING, RUNNING, WEB, DELEGATING or THINKING over each working agent.
- **While you wait:** a monitor catches fire after several errors and is put out, a grumble on a rate limit, coffee
  cups in long turns, stars when a turn ends. **Calm office** switches these off.
- **Pet:** choose a leaf critter, cat, dog or little robot and name it. It visits whoever is waiting for you; click it.
- **Switch it off:** `oc-manager office off` (then restart OpenCode), or set `FAM_OFFICE=off` in OpenCode's environment.
- **Check it:** `oc-manager office status`, or `oc-manager office demo` to see test activity.

<div align="center">
<img src="docs/images/office.png" alt="Office tab in demo mode: characters at their PCs, one waiting for a permission and one with error 500" width="900">
</div>

<details>
<summary>Night shift room and Customize panel</summary>

<img src="docs/images/office-night.png" alt="Night shift room with two characters working" width="900">
<img src="docs/images/office-characters.png" alt="Customize panel: hair, accessory and colours per agent" width="900">

</details>

**Make it yours:** pick the room with **Scene** (office, night shift, rooftop garden, beach, space station, snow cabin or forest camp) and open **Customize agents** to give each agent name its own skin, 9 hair styles, clothes and 10 accessories, with preset colours or any colour from the picker. Nothing changes until you press **Apply**; both choices are saved on your server.

**Achievements:** open the panel under the room to see badges for work done (never for tokens spent). The server counts them also while the page is closed, starting from the update that added them. Demo shows example data.

**Levels:** each agent name earns experience from tools (1), subagents (2), skills (3) and finished turns (5), never from tokens. Levels unlock new hair, accessories and two rooms (Arcade, Autumn terrace); everything that was already there stays free. The lock is cosmetic and applied by the page.

**Sounds:** tick **Sounds** above the room to hear when an agent asks for permission or an answer, or a main session finishes. Off by default, with its own volume, remembered per browser. The Office page must be open (it can be in a background tab); after reloading, click once anywhere so the browser allows audio.

**A bit of life:** agents often end a task with a coffee and take the cup along, idle subagents get together for a short meeting, and the room is tinted for morning, evening and night by your computer's clock (Demo has a **Time of day** selector).

**Office pet:** a little critter sleeps while nobody works, strolls while somebody does and hops when a turn is finished. Untick **Pet** to hide it.

**Decorate room:** open **Decorate room** to see the current room without agents, on its grid, with the things to add on the right, one category at a time. Pick one and click a green mark to place it; click it again or press Escape to put it away. Take away anything agents do not use (trees, the fireplace, windows, rugs...) and add up to 12 things per room from 30 or so: plants and trees of every room, furniture, fun things, things for the wall and the trophies of your achievements. Locked things (desks, chairs, the drawer, the coffee corner, the sofa, the door) stay. Only places that cannot block anybody are offered, and nothing changes until you press **Apply**; **Restore room** brings back the original.

**Weekly summary:** pixel cards of the last 7 days that you can download as PNGs: one for everyone together (most active agent, tools, turns, top tool and new achievements) and one per agent with its own experience, tools, turns, skills, subagents and active days. It is made in your browser and never includes accounts, providers or models; names of your own agents and tools only if you tick the box.

**Your agents:** the list has every agent OpenCode reports, built-in and your own (global or per project). A project agent appears after you use OpenCode in that project; one that is no longer reported is dropped after 30 days. Only the names are sent, never their prompts or descriptions. Restart OpenCode after adding agents or updating this app.

**Your own art:** a character sheet is plain data (`Sheet` in `frontend/src/office/art/sprites.ts`: 16x24 frames written as text, plus hair and accessory layers, shown with twice the detail). A sheet with the same frame and layer names replaces the art without code changes; `validateSheet` reports what is missing. Rooms are JSON files in `frontend/src/office/scenes/`.

**OpenCode 1 and 2:** the same plugin works with OpenCode 1 (1.18.29 or newer) and OpenCode 2 (checked with 1.19.6 and 2.4.5). Sync writes it as `plugin` or `plugins`, whichever your version reads. After upgrading OpenCode, run `oc-manager update` (or **Sync now**) and restart OpenCode.

---

## 🚦 When an account runs out of quota

Gemini limits are **per project and per model**, measured in requests and tokens **per minute** and **per day**. The daily quota refills at **midnight Pacific time** (the dashboard shows it in your own time zone, e.g. 09:00 in Madrid).

| Limit hit | What OpenCode shows | What you do |
|---|---|---|
| ⏱ **Per minute** | A short wait while OpenCode retries the **same** model. | Nothing; it continues within a minute. |
| 📅 **Per day / per month** | A message with the limit, **when it refills** and **the other models in your dashboard that still have quota**, by name. | Pick one of those with `/models`. |
| 🛑 **No free model has quota left** | *"No free models with quota left… Select another model manually with /models, or wait for the next refill. Daily quotas refill every 24 h at 09:00 Europe/Madrid (midnight Pacific time)."* | Choose a paid model or another provider, or wait until the time shown. |

> [!IMPORTANT]
> **The app never switches accounts for you.** This is on purpose: automatically rotating keys to get around a quota goes against the spirit of the free tier. It tells you; you decide.

---

## 🤖 Claude Code

Your **Claude API key** accounts also work in Claude Code. Run it from your project folder:

```bash
oc-manager claude
```

- With several Claude accounts you choose one: `oc-manager claude --account "Work"`. It never picks or switches for you.
- `--model <ID>` starts with another model. Other options go to Claude Code, for example `oc-manager claude -p "hello"`.
- Only that process gets the settings, through environment variables. No Claude Code file is read or changed, and a
  plain `claude` keeps working as before.
- **Desktop app:** `oc-manager claude desktop` prints what to type in its third-party inference form.
- Claude Pro and Max subscriptions stay inside Claude Code: Anthropic does not allow other tools to route them.
- Gemini, OpenRouter and OpenAI accounts are not usable in Claude Code yet.
- **Office tab:** sessions started this way show up there too, and clicking an agent says which app launched it. A
  plain `claude` or the desktop app does not appear. `oc-manager office off` or `FAM_OFFICE=off` switches it off.
- If Claude Code is not found, set `FAM_CLAUDE_BIN` to its path. When the app is installed in WSL, run the command
  inside WSL, with Claude Code installed there.

**Who spent what:** the Usage page has an **All apps / OpenCode / Claude Code** switch. Requests logged before this
version show as *Not recorded*.

---

**Shortcuts.** The **Claude Code** page gives one command to paste in PowerShell that puts a shortcut for a model on the Windows desktop, and a launcher to download for Linux/WSL. Neither holds a key.

**Keep your subscription and ask another model.** Run `node scripts/oc-manager.mjs claude delegate install` once, restart Claude Code, and ask it to consult another model. It adds one skill to `~/.claude/skills` (`delegate remove` takes it away). 

**Other providers (experimental).** On the **Claude Code** page of the dashboard, press **Enable** on a Gemini, OpenRouter or OpenAI model, select it and follow the two steps shown. Requests are translated: Claude Code is made for Claude, so other models may use its tools worse; thinking and web search are not available, and Codex models are not supported. It has been tested with a simulated provider only.

## 🛠 Everyday commands: `oc-manager`

Installed by the installer. Works from **any folder**, in WSL/Linux and Windows (cmd or PowerShell).

| Command | What it does |
|---|---|
| `oc-manager start` | ▶️ Start the proxy and the dashboard (installs it the first time) and show a summary |
| `oc-manager stop` | ⏹ Stop them (your data is kept) |
| `oc-manager restart` | 🔄 Restart them |
| `oc-manager status` | 🩺 Is it running? How is each account doing right now? |
| `oc-manager open` | 🌐 Open the dashboard in your browser |
| `oc-manager password [user]` | 🔑 Set or reset the dashboard password (no old password needed) |
| `oc-manager sync` | 🔁 Rewrite the OpenCode config (then restart OpenCode) |
| `oc-manager office [status\|on\|off\|demo]` | 🕹 The Office tab and its OpenCode plugin |
| `oc-manager claude` | 🤖 Claude Code with your Claude accounts (see below) |
| `oc-manager logs` | 📜 Follow the server log |
| `oc-manager backup` | 💾 Encrypted backup into `backups/` |
| `oc-manager restore <file> [--replace]` | ♻️ Restore a backup |
| `oc-manager update` | ⬆️ Download the latest version and rebuild |
| `oc-manager describe` | 📋 URLs, containers and whether every requirement is installed |
| `oc-manager setup` | 🧙 Run the installer again (reconfigure) |
| `oc-manager check` | 🔍 Check requirements and detect OpenCode without changing anything |
| `oc-manager uninstall` | 🧹 Remove the app. Asks whether to keep your data |
| `oc-manager help` | ❓ Show this list |

### Everyday use

It does not start by itself with the computer. Start it when you need it, for example after rebooting (the first
time, on a computer where it was never installed, this runs the installer). It ends with a summary like `oc-manager describe`:

```bash
oc-manager start
```

Check that it is running and how each account is doing:

```bash
oc-manager status
```

Open the dashboard in your browser:

```bash
oc-manager open
```

Stop it when you do not need it. Your data stays:

```bash
oc-manager stop
```

Restart it if something behaves oddly:

```bash
oc-manager restart
```

### Setup and troubleshooting

See the addresses, the containers and any missing requirement:

```bash
oc-manager describe
```

Check requirements and which OpenCode is found, changing nothing:

```bash
oc-manager check
```

Run the installer again, for example to enable OpenCode on Windows later:

```bash
oc-manager setup
```

Rewrite the OpenCode config if your models do not show up, then restart OpenCode:

```bash
oc-manager sync
```

Follow the server log. Press `Ctrl+C` to leave:

```bash
oc-manager logs
```

Reset the dashboard password for `admin`:

```bash
oc-manager password
```

Reset it for another user name:

```bash
oc-manager password maria
```

Show the list of commands:

```bash
oc-manager help
```

### Updates, backups and removal

Download the latest version and rebuild. Your data stays:

```bash
oc-manager update
```

Write an encrypted backup into the `backups/` folder of the project:

```bash
oc-manager backup
```

Restore a backup (use the file name that `backup` printed):

```bash
oc-manager restore "$OC_MANAGER_HOME/backups/fam-backup-20261204-1030.enc"
```

Restore over existing data:

```bash
oc-manager restore "$OC_MANAGER_HOME/backups/fam-backup-20261204-1030.enc" --replace
```

Remove the app. It asks whether to keep your data:

```bash
oc-manager uninstall
```

The restore examples are written for WSL and Linux. Run `restore` from the side where the project lives.

No `oc-manager` on your PATH? From the project folder use `node scripts/oc-manager.mjs <command>`.

<details>
<summary>About backups</summary>

Backups include accounts, models, usage, limits and settings (not the dashboard user). They are encrypted with your `FAM_MASTER_KEY`, so they can only be restored with the same key. Restore refuses to overwrite existing data unless you add `--replace`. On a new machine, run `oc-manager password` after restoring.

</details>

---

## 🔒 Security and privacy

- 🏠 **Local only**: both ports are published on `127.0.0.1`. Unknown `Host` headers are rejected. Don't expose it to a network.
- 🔐 **Keys encrypted at rest** with `FAM_MASTER_KEY`. They never appear in logs, in the OpenCode config or in API responses (only the last 4 characters are shown).
- 🎫 **OpenCode never sees your provider keys**: it only gets a local token (`FAM_API_TOKEN`) that works with this proxy.
- 🙈 **Prompts are not stored**: only metadata (time, model, token counts, errors).
- 🧾 **Official APIs only**: Gemini, Anthropic, OpenAI and OpenRouter through their official APIs and API keys. No subscription logins, no scraping, no cookies, no tricks.
- 👤 **Single user**: it's a personal tool. Don't offer it to other people as a service.

### Optional: let models read your repositories

During install you can authorize **one development folder** (e.g. `~/devel`). OpenCode then lets every model read and edit files there without asking each time, which helps when OpenCode Desktop on Windows opens a repository that lives in WSL. Your own "deny" rules still apply. On the free tier, file contents you share may be used by Google (see Step 1). To turn it off, run `oc-manager setup` and answer `none`.

<details>
<summary>Your repos keep a <code>.ai/</code> folder out of git and OpenCode can't find it?</summary>

OpenCode's search follows git ignore rules. The installer offers to add `!.ai` to a `.ignore` file in your development folder, which makes git-excluded `.ai/` folders searchable in every repository below it, without changing git. Delete that line to undo it.

</details>

---

## 🧯 Troubleshooting

| Symptom | Fix |
|---|---|
| The `free-accounts` models don't appear in `/models` | Reopen the terminal, fully quit and reopen OpenCode. Then run `oc-manager check` and `oc-manager sync`. |
| `oc-manager: command not found` | Reopen the terminal. Still missing? Run `node scripts/oc-manager.mjs help` from the project folder, or `oc-manager setup` again. |
| `'.\install-oc-manager.cmd' is not recognized` | You're not in the project folder, or the project lives inside WSL: use the `wsl --cd … ` command from Step 3. |
| `Not running. Start it with: oc-manager start` | Start Docker first, then `oc-manager start`. |
| `401` errors in OpenCode | The local token changed: close and reopen OpenCode (and the terminal). |
| An account shows `auth_failed` | The API key was revoked or mistyped: update it on the **Accounts** page. |
| Forgot the dashboard password | `oc-manager password` |
| `opencode run` hangs | Try `opencode run --pure …` (a third-party plugin caused this during testing). |
| A long chat fails although quota is left | That's the model's **context size**, not your quota. Start a new session or compact it. |
| Windows OpenCode can't reach the server in WSL | WSL and the containers must be running: `oc-manager status`. |

---

## ❓ FAQ

<details>
<summary><b>Will this overwrite my OpenCode models or settings?</b></summary>

No. It never edits your `opencode.json`. It writes its own file and points `OPENCODE_CONFIG` at it; OpenCode merges that on top of your config. If you use `enabled_providers`, the generated file keeps your list and adds `free-accounts`.

</details>

<details>
<summary><b>Does it work with OpenCode on Windows and in WSL at the same time?</b></summary>

Yes, terminal and desktop. Install once; the installer configures every OpenCode it finds. Tested with the server in WSL and OpenCode on both sides. A server installed on the Windows side is supported but less tested.

</details>

<details>
<summary><b>Why doesn't it switch to the next free account automatically?</b></summary>

Because that would be rotating accounts to get around a quota, which this project refuses to do. When an account is out, the message lists alternatives and when the quota refills; you pick.

</details>

<details>
<summary><b>How often does the quota refill?</b></summary>

Per-minute limits every minute. Daily limits every 24 h at midnight Pacific time (shown in your time zone in the dashboard and in the error message).

</details>

<details>
<summary><b>Do I need the dashboard login?</b></summary>

Yes, the dashboard is protected by a user and password. Set or reset it at any time with `oc-manager password`.

</details>

<details>
<summary><b>Which providers are supported?</b></summary>

- **Google Gemini** (AI Studio API keys, free or paid tier) → section *Free Accounts*.
- **Claude** (Anthropic API keys from console.anthropic.com) → section *Claude*. Requests go through the Messages API unchanged.
- **OpenAI, including Codex models** (API keys from platform.openai.com) → section *OpenAI (Codex)*. Requests go through the Responses API unchanged.
- **OpenRouter** (API keys from openrouter.ai/settings/keys) → free models in section *OpenRouter Free*, paid ones in *OpenRouter*. See below.

Only **API keys** work. Claude Pro/Max and ChatGPT Plus/Pro **subscriptions** cannot be used: their terms only allow the vendors' own apps, and this project only uses official APIs.

</details>

<details>
<summary><b>How does OpenRouter work here?</b></summary>

- **Free or paid tier.** With **Free**, the model list shows only the models OpenRouter prices at $0 (most end in `:free`). With **Paid**, free and paid models are listed under their own headings, with the price per million tokens. Nothing is hardcoded: the list and the prices are read from OpenRouter every time you load it.
- **Limits.** Free models allow 20 requests per minute and 50 requests a day, or 1000 a day once you have bought at least 10 credits ([OpenRouter limits](https://openrouter.ai/docs/api-reference/limits)). The day resets at midnight UTC. When a limit is hit, OpenCode shows which one and when it refills; nothing retries or switches account for you.
- **Several accounts.** You can add several OpenRouter accounts, each one with its own key. OpenRouter counts limits **per user**, not per key, so the dashboard reads the owner of each key from OpenRouter and refuses a second key of the same user. OpenRouter's terms also forbid creating extra accounts to get around limits: each account needs a different legitimate owner or purpose, and the dashboard asks you to confirm it for free accounts.

</details>

<details>
<summary><b>What happens when I delete an account or a model?</b></summary>

- **Delete account**: the account, its models, usage history, errors, notifications and limits are deleted. It cannot be undone.
- **Untick a model** in *Add or remove models*, or **Delete** on the Models page: that model is removed from OpenCode and its usage, errors and limits are deleted.
- To hide something and keep its history, use **Disable** instead.

Take a backup first if you may need the history: `oc-manager backup`.

</details>

<details>
<summary><b>Where is my data?</b></summary>

In `data/fam.db` inside the project folder. It survives restarts and updates. Back it up with `oc-manager backup`.

</details>

---

## 🧹 Uninstall

```bash
oc-manager uninstall
```

It works from any folder: the installer saves where the project lives (also in `OC_MANAGER_HOME`). If you moved the folder, run the installer again from its new place.

No `oc-manager` on your PATH? From the project folder:

```bash
node scripts/oc-manager.mjs uninstall
```

It shows what it will remove (containers, images, the environment variables, the command and the generated OpenCode config) and asks whether to **keep your local data** (`.env`, `data/`, `backups/`). Keeping it is the default; deleting it needs you to type `DELETE`. Your `opencode.json` is never touched.

The project folder is not deleted: the last message shows the command to do it.

---

## 👩‍💻 For developers

<details>
<summary>Stack, tests and project layout</summary>

**Stack**: FastAPI + SQLAlchemy + SQLite + Alembic (backend), React + TypeScript + Vite + Tailwind (dashboard), nginx, Docker Compose.

```
backend/    FastAPI app: proxy, quota tracking, OpenCode sync, management API
frontend/   React dashboard
scripts/    installer, oc-manager CLI, helpers
docs/       decisions (ADRs), research, OpenCode setup notes
```

Backend tests (run in Docker):

```bash
docker build --target dev -t fam-backend-dev backend
```

```bash
docker run --rm -v "$PWD":/srv -u $(id -u):$(id -g) -e HOME=/tmp -w /srv/backend fam-backend-dev pytest -q -p no:cacheprovider
```

Frontend (`npm run dev` proxies `/api` to the backend; stop the `frontend` container first, both use port 8788):

```bash
cd frontend && npm install && npm test && npm run build
```

OpenCode plugin of the Office tab:

```bash
node --test scripts/office-plugin.test.mjs scripts/office-plugin-v2.test.mjs scripts/claude-launch.test.mjs scripts/claude-hook.test.mjs
```

Configuration variables are documented in [`.env.example`](.env.example). Bulk import: copy `accounts.example.json` to `accounts.local.json`, fill it in, run `python3 scripts/import_accounts.py`, then delete it (it holds keys in clear text).

More reading: [OpenCode setup and management API](docs/opencode-setup.md) · [Architecture decisions](docs/decisions.md) · [Research notes](docs/research.md)

</details>

---

<div align="center">
<sub>Not affiliated with Google or OpenCode. Use it with accounts you own and respect each provider's terms.</sub>
</div>
