<div align="center">

<img src="frontend/public/favicon.svg" alt="" width="72" height="72">

# OpenCode Harbor

**Use every Gemini, Claude, OpenAI (Codex), OpenRouter, Groq, Cerebras, Mistral, NVIDIA, Cohere, Z.ai, Hugging Face, Ollama Cloud, LLM7, Kilo, Pollinations, Vercel AI Gateway and Cloudflare API key you own as its own model in OpenCode, and see at a glance how much quota each one has left.**

<sub>Independent project. Not made by, or affiliated with, OpenCode, Anthropic, Google, OpenAI, OpenRouter or the OpenCode Manager project at opencodemanager.app.</sub>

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

<img src="docs/images/overview.png" alt="Overview: requests, tokens and errors of today, one row per OpenCode account with its quota, last used first, then the Codex and Claude Code plan limits" width="900">

<sub>Screenshots use made-up demo data.</sub>

</div>

---

## ✨ In short

OpenCode normally uses one key per provider. OpenCode Harbor runs a small **local proxy** on your computer, so every key you own becomes its own model:

- 🌐 **Seventeen providers.** Google Gemini, Claude, OpenAI (Codex), OpenRouter, and the free tiers of **Groq**, **Cerebras**, **Mistral**, **NVIDIA NIM**, **Cohere**, **Z.ai**, **Hugging Face**, **Ollama Cloud**, **LLM7**, **Kilo Gateway**, **Pollinations**, **Vercel AI Gateway** and **Cloudflare Workers AI**, each with a step-by-step guide.
- 🛠️ **Free models that call tools.** A tool call a model writes as text is turned into a real one, and Autoswitch skips a model the provider says has nothing left (or, with **Smart**, tries first the one that has worked best).
- 🧩 **Each account is a model.** `/models` in OpenCode lists `Gemini Flash (Personal)`, `Gemini Flash (Work)`, `Team Claude - Claude Sonnet 5`… Pick one and go.
- 📊 **Usage at a glance.** Requests, tokens and limits per account, per minute and per day.
- 🚦 **Clear limits.** When an account runs out, OpenCode tells you which limit, when it refills and which of your other models still have quota.
- 🔀 **Autoswitch, only if you want it.** **OpenCode Harbor Autoswitch** is a model of its own that uses your free accounts one after another, in the order you drag them into, and never a paid one. Your other models never switch accounts by themselves.
- 🤝 **Claude Code and Codex too.** Start Claude Code through your accounts, or let your own Claude and Codex plans show their sessions and limits in the Office and Usage.
- 💬 **Your projects from anywhere.** The **Chat** page talks to OpenCode or Claude Code on your computer: plain chats or sessions per project, your models and agents, permission modes. With **Remote** on, from your phone too; your code never leaves your computer.
- 🕹 **The Office.** Your OpenCode agents as pixel-art characters working live, with a pet that levels up as they work.
- 🔒 **Private.** Runs only on `127.0.0.1`, keys are encrypted, prompts are never stored, your `opencode.json` is never edited.

---

## 🚀 Install

**You need:** [OpenCode](https://opencode.ai), [Docker](https://www.docker.com/products/docker-desktop/) (running), [Node.js](https://nodejs.org) 18+ and, to update easily, [Git](https://git-scm.com/downloads).
Nothing else: the app runs inside Docker.

**1. Download it**

```bash
git clone https://github.com/CGMDEV91/och.git
```

```bash
cd och
```

**2. Run the installer** (Docker must be running)

WSL / Linux:

```bash
./install-och.sh
```

Windows (PowerShell or cmd):

```bash
.\install-och.cmd
```

It asks for your dashboard **user name** (press Enter to keep `[admin]`) and a **password**, typed twice. No strength rule is forced: protecting your local environment is up to you, so choose a long, unique one, above all if you will use [Remote access](#-remote-access).

**3. Open the dashboard and add your keys**

When it finishes, open **http://och.localhost:8788**, log in, and go to **Accounts → Add account**. Then **restart OpenCode** and type `/models`.

> [!NOTE]
> **Something missing?** The installer checks first and changes nothing if a requirement is missing. It tells you exactly what to install. Install it, **open a new terminal**, and run the installer again.

> [!CAUTION]
> The installer creates a `.env` file with **`OCH_MASTER_KEY`**. It decrypts your stored keys and backups. **Save a copy in your password manager.**

<details>
<summary><b>What the installer asks, step by step</b></summary>

Press **Enter** to accept the suggested answer in brackets.

| # | Step | What to answer |
|:-:|---|---|
| 1 | **Checking requirements** | Nothing. If something is missing it stops and says what to install. |
| 2 | **Looking for OpenCode** | Nothing, it just looks (Windows, WSL or both). |
| 3 | **The `och` command** | Nothing. Installed so you can manage the app from any folder. |
| 4 | **Where to enable the models** | `y` for each OpenCode it found. |
| 5 | **Server configuration** | Your time zone (the suggestion is usually right). Secrets are generated for you. |
| 6 | **Folder to authorize** *(optional)* | Your development folder (e.g. `~/devel`) so models can read your repos without asking, or `none`. |
| 6b | **Projects folder** *(optional)* | The folder that holds your projects (e.g. `~/devel`), so [own bundles](#-own-bundles) can be added to single projects. `none` = bundles are global only. |
| 7 | **Building and starting** | Wait. The first time takes a few minutes. |
| 8 | **Dashboard administrator** | A user name (`admin`) and a password. |
| 9 | **Connecting OpenCode** | `y` to set two environment variables so OpenCode finds the new models. |
| 10 | **Summary** | The dashboard address and what to do next. |

Afterwards, close and reopen your terminals and quit OpenCode Desktop completely (also from the system tray) before opening it again.

You can run the installer again at any time (`och setup`): to enable the other side (Windows/WSL) or change settings. It keeps your data.

</details>

<details>
<summary><b>Getting API keys</b> (Gemini, Claude, OpenAI, OpenRouter and the free-tier providers)</summary>

- **Gemini:** [Google AI Studio → API keys](https://aistudio.google.com/apikey) → **Create API key**, and note its **project ID**. Quota belongs to the **project**, not the key: each account should come from a different project you legitimately own.
- **Claude:** [console.anthropic.com](https://console.anthropic.com) API keys.
- **OpenAI (Codex):** [platform.openai.com](https://platform.openai.com) API keys.
- **OpenRouter:** [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).
- **Groq, Cerebras, Mistral, NVIDIA NIM, Cohere, Z.ai, Hugging Face, Ollama Cloud, LLM7, Kilo Gateway, Pollinations, Vercel AI Gateway, Cloudflare Workers AI** (the last one also needs its account ID): each has a step-by-step page under **Guides** with its key page, its current free limits and its terms. They give no limit numbers here: free limits change, so read the provider's page, and set a limit by hand if you want a bar.

Only **API keys** work. Claude Pro/Max and ChatGPT Plus/Pro **subscriptions** can't be used here: their terms only allow the vendors' own apps.

> [!WARNING]
> On the Gemini free tier, Google may use your prompts to improve its products, and some regions and uses are restricted. Read the [Gemini API terms](https://ai.google.dev/gemini-api/terms). The dashboard asks you to confirm this for every free account.

</details>

<details>
<summary><b>Other ways to install</b> (no Git, project in WSL from a Windows terminal)</summary>

- **No Git:** on GitHub click **Code → Download ZIP**, unzip it and open a terminal in that folder. To update later, download a new ZIP into the same folder and run `och start`.
- **Project inside WSL, Windows terminal:** `wsl --cd ~/och -- bash -ic ./install-och.sh`
- **Windows and WSL at the same time:** install **once**, on either side. The installer finds OpenCode on both and configures both.
- **Check requirements only:** `./install-och.sh --check` (or `och check`).

</details>

<details>
<summary><b>What it changes on your system</b></summary>

| Where | Change |
|---|---|
| Windows | User variables `OCH_API_TOKEN`, `OPENCODE_CONFIG` and `OCH_HOME`; `och.cmd` in `%USERPROFILE%\.local\bin` (added to your `Path`); folder `%USERPROFILE%\.config\opencode-accounts-manager` |
| WSL / Linux | Marked blocks in `~/.profile`, `~/.bashrc`, `~/.zshrc`; `~/.local/bin/och`; folder `~/.config/opencode-accounts-manager` |
| Your `opencode.json` | **Nothing.** |

`OPENCODE_CONFIG` points OpenCode to an extra config file that is **merged on top of** yours. `OCH_API_TOKEN` only works with this local proxy; it is not a provider key.

</details>

---

## 💬 Use it

**Every day:** start it when you need it. It doesn't start with the computer.

```bash
och start
```

It installs the app the first time, applies updates if there are any, and ends with a summary (addresses, containers, requirements). Stop it with `och stop`; your data stays.

**In OpenCode:** type `/models`, search for **`free-accounts`** (Gemini), **`fam-claude`**, **`fam-openai`** or **`fam-openrouter`**, and pick a model. Your own models are still there.

> [!NOTE]
> OpenCode reads its config only when it starts. **After adding or changing accounts, restart OpenCode.**

---

## 📊 What you can do

The dashboard lives at **http://och.localhost:8788** (`och open`). Every page has a **How does this work?** panel with a short explanation.

| Menu entry | What it's for |
|---|---|
| **Overview** | Everything used today, by app: requests and tokens of all of them, your **Claude Code** and **Codex** plan limits, and one compact row per OpenCode account, the one used last first. A strip shows only when something needs attention. |
| **Office** | Your agents working live, and the office pet. [More below](#-the-office). |
| **Chat** | OpenCode or Claude Code on your computer, from the dashboard: plain chats or sessions per project, with your models, agents and permission modes. [More below](#-chat-opencode-and-claude-code-from-the-dashboard-experimental). |
| **Accounts** | Tabs **Accounts** (the one place to add things: a key, the models it can use, test, edit, disable, delete) and **Models** (what OpenCode sees, by section). |
| **Usage** | **OpenCode** (your accounts by account and model, and its own providers), **Claude** and **Codex** (your plan's limits and what they spent). Filter by app. |
| **Claude & Codex** | Tabs **Claude Code** (use your Claude keys in it) and **Codex** (connect your ChatGPT plan's Codex). |
| **Store** | Tabs **Store** and **Installed**: agents, skills and MCP servers, and your [own bundles](#-own-bundles). |
| **Logs** | Tabs **Events** (limits, recoveries, rejected keys...) and **Failed requests**. |
| **Guides** | Start for free: a card per provider (Gemini, OpenRouter and each free-tier provider) with the steps to create the account, get the API key and add it. Also linked from the Overview. |
| **Settings** | Tabs **General** (OpenCode sync, notifications, backups) and **Remote**. |

A clickable breadcrumb in the header shows where you are (`Overview › Accounts › Models`). Old links such as `#models` or `#guides` still work.

<div align="center">
<img src="docs/images/usage.png" alt="Usage page: the OpenCode section with totals and accounts, above the Claude section" width="900">
</div>

<details>
<summary><b>More screenshots</b> (accounts, failed requests, account detail, light mode)</summary>

<img src="docs/images/accounts.png" alt="Accounts page with demo Gemini, OpenRouter, Groq, Cerebras, Mistral, NVIDIA and Claude accounts and their models" width="900">
<img src="docs/images/guides.png" alt="Guides: Gemini, OpenRouter, Groq, Cerebras, Mistral and NVIDIA NIM, each with the steps to start for free" width="900">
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

- Projects must be inside the **projects folder** chosen in the installer (`och setup` changes it). Without one, bundles can only be global.
- Before a project is added you see the files that will be written: `.opencode/agents/` and `.opencode/skills/` for OpenCode, `.claude/agents/` and `.claude/skills/` for Claude Code.
- Only OpenCode Harbor's own files are written or deleted. A file that is already there is left alone (shown as a conflict), and one you edited by hand is never overwritten.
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

A live pixel-art office where **each OpenCode session is a character**. Agents walk to their desk (passing each other on the way), read, edit, run commands under a screen light that tells which (blue reading, green editing, amber terminal, red on a limit), wait for your permission (yellow **!**) or show an error code, and fall asleep with **Zzz** when their account runs out of quota. A small bar under each one shows the quota left.

You choose the room (office, night shift, rooftop garden, beach, space station, snow cabin, forest camp, and more as you level up), decorate it, and dress each agent. An **office pet** (leaf critter, cat, dog or little robot) lives in the same room: it sleeps, wakes, climbs on desks, and **levels up while your agents work**. Open **Look after it** to pet it, feed it, play minigames and dress it up with stars earned from levels.

<table>
<tr>
<td width="50%"><img src="docs/images/office-agents.png" alt="Office in demo mode: agents reading and editing, the cat resting on a desk"><br><sub><b>Agents at work.</b> What each one is doing, live.</sub></td>
<td width="50%"><img src="docs/images/office-night.png" alt="Snow cabin at night: one agent waiting for permission, another with error 500"><br><sub><b>Your room, your hours.</b> Here the snow cabin at night, with a permission request and an error.</sub></td>
</tr>
<tr>
<td width="50%"><img width="280" src="docs/images/office-care.png" alt="Care window of the pet: mood, energy and food bars and the action buttons"><br><sub><b>Look after the pet.</b> Pet, treat, play, walk, shop, photo, rest.</sub></td>
<td width="50%"><img width="280" src="docs/images/office-pets.png" alt="Office pet picker with four kinds, each with its level"><br><sub><b>Choose your pet.</b> Only the one in the office gains experience.</sub></td>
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
- **Errors say what happened:** a rate or usage limit shows as 429, an overloaded provider as 529, a refused key as 401. An agent that stops on an error, or keeps retrying the same one for 90 seconds (an exhausted quota or plan limit), stops working, says why and leaves like one that finished. It comes back when it works again.
- **Switch it off:** `och office off` (then restart OpenCode) or `OCH_OFFICE=off`. **Check it:** `och office status`, or `och office demo`.

</details>

<details>
<summary><b>The toolbar: Agents ▾, Office ▾ and the pet</b></summary>

- The toolbar is one row: **Agents ▾** and **Office ▾** open small panels, the pet buttons stay visible.
- **Agents:** *Activity words* (READING, EDITING, RUNNING… over each agent) and *Calm mode* (no funny moments: no fires, grumbles or coffee breaks).
- **Office:** the *Scene*, the *Light* (follow the clock of the time zone in Settings, or a fixed part of the day) and *Sounds* (a chime when an agent asks for permission or an answer, or a session finishes; the page must be open).
- **Pet:** choose, rename or switch the pet, and **Look after it**.
- **Customize agents:** a character creator per agent name: a large preview you can turn and walk, tabs for body, hair, outfit and accessories, picture tiles, colour swatches (or any colour), **Random look** and **Reset**. **Decorate room:** add up to 12 things per room, along the walls or beside the desks, and remove what agents don't need; a spot is only refused when it would cut off part of the room or crowd a chair, the sofa or the coffee. Nothing changes until **Apply**.

<table>
<tr>
<td width="50%"><img src="docs/images/office-characters.png" alt="Character creator on the Accessories tab: sunglasses and headphones picked for the build agent, locked hats marked with their level"><br><sub><b>Character creator.</b> Tabs, picture tiles, any colour, random look.</sub></td>
<td width="50%"><img src="docs/images/office-looks.png" alt="The same agent four ways: sunglasses and headphones; cap, full beard and scarf; pirate costume; clean shaven with glasses and a tie"><br><sub><b>One agent, four looks.</b> Glasses or not, beards, hats, costumes, hair colours.</sub></td>
</tr>
</table>

<img src="docs/images/office-week.png" alt="Weekly summary: the team card (all agents together, their sum) and one card per agent, with rarity, level, stats, active days, achievements and share of the week" width="900">

</details>

<details>
<summary><b>Levels, achievements and the pet</b></summary>

- **Agent levels:** each agent name earns experience from tools (1), subagents (2), skills (3) and finished turns (5), **never from tokens**. Levels unlock hair, accessories and two rooms (Arcade, Autumn terrace).
- **Achievements:** badges for work done, counted by the server even while the page is closed.
- **Pet levels:** only the **active** pet gains experience, from finished turns, skills and recovered errors. Each pet keeps its own level; every new level gives **10 stars** for its shop. You can switch pets at any time.
- **Pet care:** mood, energy and food bars; treats are earned by your agents' work, never by tokens. Seven minigames, tricks taught by drawing, walks, a shop with try-on previews, and a **Photo** button that downloads a picture of your pet with its name. When it sleeps in the care window it sleeps in the office too.
- **Weekly summary:** pixel-art trading cards of the last 7 days (1600×1000 PNG), the first for the whole team (the sum of all agents, drawn as a group), then one per agent with its level, stats, active days and share of the week. The more XP, the rarer the card (Common, Rare, Epic, Legendary). Made in your browser, without accounts or models.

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
| 🔀 **Autoswitch** | Nothing: the model *OpenCode Harbor Autoswitch* moved the request to another free account of yours. | Nothing. |
| 🛑 **No free model left** | When the next refill is, in your time zone. | Use a paid model, or wait. |

> [!IMPORTANT]
> **OpenCode Harbor Autoswitch is a model you choose, and only while you turn it on.** In **Settings → Free accounts** you switch it on; then pick **OpenCode Harbor Autoswitch** in OpenCode's `/models`, or start Claude Code with `och claude --model och-autoswitch` (the setting shows the command to copy and a script to download). It uses your **free** accounts, also across providers, and moves to the next one when one hits a limit: never a paid one, always shown in Usage. Off, it answers with an error that says so. Every other model uses only its own account. Keep to each provider's terms: every account must be yours.

<img src="docs/images/autoswitch.png" alt="Settings, Free accounts: the Autoswitch switch and the Account priority list, drag to reorder, with each account's models" width="900">

<details>
<summary><b>When do quotas refill?</b></summary>

Gemini limits are **per project and per model**, in requests and tokens **per minute** and **per day**. The daily quota refills at **midnight Pacific time** (shown in your time zone, e.g. 09:00 in Madrid). OpenRouter free models allow 20 requests per minute and 50 a day (1000 once you have bought 10 credits), reset at midnight UTC. OpenCode Harbor reads which of the two applies from your key, so free OpenRouter models show a bar; all your free models share that count.

</details>

---

## 🌍 Remote access

Open your dashboard from another computer or your phone, without commands and without opening ports.

1. In the dashboard, go to **Settings → Remote** and click **Turn on**. The website is always `opencodeharbor.dev`: there is no address to type.
2. Copy the **token**.
3. On the OpenCode Harbor website, paste the token and click **Connect**. You see your dashboard's sign-in page at `/dashboard/`; sign in as usual. The website's home page stays where it was, with **Open my dashboard** and **Disconnect** while you are connected.

How it works: your computer connects out to the website (a Cloudflare Worker) and keeps that connection open. The website passes your browser's requests along it. Only the dashboard goes through; the model proxy that OpenCode and Claude Code use stays on your computer.

- **Two locks:** the token (32 random bytes) and then your dashboard password. Use a strong password.
- **New token**, **Turn off** or another website address sign out every browser connected from outside, which goes back to the website with a notice. Your session on the computer stays.
- If your computer stops answering for 20 seconds (OpenCode Harbor stopped, Remote turned off, the computer asleep), the remote session ends and the browser goes back to the website, which says the connection has ended. A shorter cut only shows a notice. The website's home page only says **Connected** while your computer is really online.
- From outside the dashboard has **no Remote tab** (the backend refuses it too): remote access is managed only on the computer. Signing out there also closes the website's session.
- **TLS ends at Cloudflare.** Traffic is encrypted on the way, but Cloudflare passes it along in clear, including your password and what the dashboard shows. If that is not acceptable, leave Remote off.
- **As an app on your phone:** after connecting, tap **Install app** (the download arrow in the header), or add the dashboard to the home screen yourself (Android: browser menu, **Install app**; iPhone: **Share**, **Add to Home Screen**). It gets the OpenCode Harbor icon and opens full screen; it is still the page loaded through the website, so your computer must be on. The local dashboard can be installed the same way on a desktop.
- Requests up to 10 MB, 32 at a time. The live Office and the Agents chat work; WebSockets are not passed along (the dashboard does not use them).

## 💬 Chat: OpenCode and Claude Code from the dashboard (experimental)

The **Chat** page talks to OpenCode or Claude Code on your computer: your agents and your models, Autoswitch included. With Remote on, it also works from your phone, where the open chat covers the whole screen.

<table>
<tr>
<td width="76%"><img src="docs/images/chat.png" alt="Chat page, Claude Code tab, Projects view: sessions grouped by folder, and a reply with its folded actions, the files it touched and highlighted code"><br><sub><b>Sessions per project.</b> Folded actions, the files it touched, highlighted code with Copy.</sub></td>
<td width="24%"><img src="docs/images/chat-phone.png" alt="The same chat on a phone, through Remote"><br><sub><b>On your phone</b>, through Remote.</sub></td>
</tr>
</table>

1. `och start` starts a small **runner** (or `och runner start`). It runs its own OpenCode server on `127.0.0.1` with a random password, starts Claude Code when you write to a Claude session, and connects out to the dashboard. Nothing new listens for other computers.
2. With the gear at the top of the list, set the folders the chat may open (one per line). Only those and the folders inside them are used.
3. Choose **OpenCode** or **Claude Code**. **Chats** (the speech bubble) are general conversations; **Projects** (`</>`) groups the sessions by folder. **+ New** asks for the folder: one of the list or another one. **Enter** sends, **Shift+Enter** adds a line. A new session is named after your first message.

- **Models**: everything you have on the computer, each provider in a section of its own. This app's models come first, with Autoswitch on top when it is on; then the providers of your own OpenCode config (**Choose providers…** hides some); for Claude Code, the models of your own Claude plan. Type to search. The panel button at the top of the session list hides the list of sessions.
- **Photos and documents**: the clip button, pasting or dropping files on the message box attaches them (up to 8, 6 MB in all). Pictures, PDFs and text go to the model; other files (Word, Excel, zip…) are saved under `~/.config/opencode-accounts-manager/uploads` and the message tells the agent where. Files the agent writes, and file names in its answers, have a download button: they download to the device you are using, from inside the allowed folders only.
- **Effort**: for models that have levels (Claude's own: low to max), a chip next to the model picks it; Claude starts at **medium**.
- **Voice**: the microphone button writes what you say into the message box (in browsers that offer speech recognition).
- **Permissions**, next to the model: **Ask permissions** (you answer each one), **Accept edits**, **Plan mode** (Claude Code) or **Bypass permissions**. For OpenCode the runner answers in your place. Every new session starts in **Ask**; a mode you choose for a session stays until you sign out of the dashboard or OpenCode Harbor restarts.
- **Claude Code** uses **your own Claude plan** (its default model or Opus, Sonnet, Haiku…: the ones your recent Claude Code sessions used, read from your own transcripts) or, through the proxy, a model of this app or Autoswitch. Its transcripts are only read; the list shows only the sessions started from this chat (not those of the Claude app or of `claude` in a terminal), and deleting one only hides it.
- **Through Remote:** off until you tick **Also through Remote**, on the computer itself. Then there is no "Always allow", **Bypass permissions** only if you also tick that, and each action is written to the server log, without the text you send.
- After changing accounts, models or the Store, click **Restart OpenCode** at the bottom of the list: OpenCode reads its config only when it starts.
- Avoid writing to a session that is working in another window at the same time.
- Not yet: OpenCode or Claude Code installed only on Windows (the runner runs where `och` runs).

## 🤖 Claude Code

Your **Claude API key** accounts also work in Claude Code. From your project folder:

```bash
och claude
```

A plain `claude` keeps working as before: only that process gets the settings.

<details>
<summary><b>Options, desktop app and other providers</b></summary>

- Several Claude accounts? Choose one: `och claude --account "Work"`. `--model <ID>` picks another model, `--dir <folder>` where it starts; other options go to Claude Code (`och claude -p "hello"`).
- **On Windows** the same command works in Command Prompt and PowerShell and starts the Windows Claude Code, also when the app runs in WSL.
- **Desktop app:** `och claude desktop` prints what to type in its third-party inference form.
- **Shortcuts:** `och claude shortcut --model <ID>` asks for a project folder and puts a Claude shortcut on the Windows desktop. The **Claude Code** page shows each command ready to copy. None holds a key.
- **Ask another model from your subscription:** `node scripts/och.mjs claude delegate install` adds one skill to `~/.claude/skills` (`delegate remove` takes it away).
- **Other providers (experimental):** on the **Claude Code** page, **Enable** a Gemini, OpenRouter or OpenAI model. Requests are translated, so tools may work worse; thinking and web search aren't available, and Codex models aren't supported.
- Sessions started with `och claude` show up in the Office. The Usage page keeps **OpenCode** and **Claude** apart, and its App filter shows one of them. A Claude API account you added shows in both when OpenCode used it, marked *OpenCode Harbor*.
- **Your own Claude Code (Pro/Max subscription)** can show up in the Office too, from the desktop app and the terminal, in Windows and WSL. The installer asks; or run `och claude office install` (`remove`, `status`). It adds a hooks-only plugin to `~/.claude/skills/och-office`, changes none of your settings and writes no token. When a turn ends it sends the token counts of the session (numbers only, never your messages), shown on the Usage page in the **Claude** section, marked *Claude app*. OpenCode's own models (Qwen, DeepSeek...) show in the **OpenCode** section when you turn on *Count the usage of models outside this app* (installer, or Settings > OpenCode). In the Office, its main conversation is `build` (or `plan` in plan mode) and each subagent is its own character.
- **Your Claude plan's limits** (current session and this week, with when they reset) show on the Usage page and in the Office details once you run `och claude limits install`. It sets Claude Code's status line (model and limits under the prompt), the only change this app makes to `~/.claude/settings.json`; a status line of your own is never replaced. Claude Code runs it only in folders you trusted (not in your home folder), and the numbers arrive with the first answer of a session. `och claude limits remove` takes it away.
- Claude Pro and Max subscriptions stay inside Claude Code. If Claude Code isn't found, set `OCH_CLAUDE_BIN`.

</details>

---

## 🧩 Codex on your ChatGPT plan

Your own **Codex** (the ChatGPT coding agent, signed in with ChatGPT) talks to OpenAI directly, so it never goes through OpenCode Harbor. Like Claude Code, it can still show up here:

<img src="docs/images/codex.png" alt="Claude & Codex, Codex tab: connection steps, your ChatGPT plan limits and the tokens Codex spent" width="900">

```bash
och codex office install
```

Then open Codex, run `/hooks` once to review and trust the new hooks (Codex does not run new hooks before that) and start a session. It adds entries to `~/.codex/hooks.json`, keeps yours and marks its own; `och codex office remove` takes only those away, `status` shows them.

- **Office:** each Codex session is a character, like Claude Code's.
- **Usage and Overview:** tokens by model (marked *Codex app*) and how much of your 5-hour and weekly windows is used. A turn ending sends numbers only (states, tool and model names, token counts, limit percentages), never your messages, files or keys. Counting is off when Codex uses an API key or another endpoint, since that is not your plan.
- **Limits come from Codex's own session files**, whose format is not official. If a Codex update changes it, the limits simply stop updating; nothing else breaks.

## ⬆️ Updates

```bash
och update
```

That downloads the latest version (`git pull`) and applies it. If you update yourself (`git pull`, or a new ZIP), just run **`och start`**: it notices the new code and does the same.

Applying an update:

1. **Checks the requirements.** If a new one is missing, it stops and tells you what to install (then open a new terminal and run it again).
2. **Copies your database** to `backups/before-update-<date>/`.
3. **Rebuilds** the containers. The database **migrates itself** when the server starts.
4. **Shows what's new** since your version (from [`CHANGELOG.md`](CHANGELOG.md)).

Then restart OpenCode (and Claude Code) so they load the new model list and plugin. Your accounts, usage and settings are kept.

> [!NOTE]
> **Updating from OC Manager (0.14 or older) or from 0.3.x:** the project is now **OpenCode Harbor** and the command is `och`. The first `och start` (or the old `oc-manager start`, which runs it) migrates the install by itself and says so: a backup of your data and settings in `backups/before-och-<date>/`, `OCM_*`/`FAM_*` in `.env` renamed to `OCH_*` with the same values (your master key, accounts, usage, agents and pets are untouched), containers now `och-backend`/`och-frontend`, the `och` command installed next to the old one, `OCH_API_TOKEN` added where OpenCode reads it, Office plugin and hooks refreshed. The dashboard moves to `http://och.localhost:8788` (the old address redirects). Then close your terminals and restart OpenCode. The old names keep working until 1.0.

---

## 🛠 Commands

Installed by the installer. Works from **any folder**, in WSL/Linux and Windows.

| Command | What it does |
|---|---|
| `och start` | ▶️ Start (installs the first time, applies updates) and show a summary |
| `och stop` | ⏹ Stop. Your data is kept |
| `och status` | 🩺 Is it running? How is each account doing? |
| `och open` | 🌐 Open the dashboard |
| `och update` | ⬆️ Download the latest version and apply it |
| `och help` | ❓ Every command |

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
|---|---|
| `och restart` | Restart the containers |
| `och describe` | URLs, containers and whether every requirement is installed |
| `och check` | Check requirements and find OpenCode, changing nothing |
| `och setup` | Run the installer again (reconfigure) |
| `och sync` | Rewrite the OpenCode config (then restart OpenCode) |
| `och password [user]` | Set or reset the dashboard password (`admin` by default) |
| `och office [status\|on\|off\|demo]` | The Office and its OpenCode plugin |
| `och runner [start\|stop\|status\|run]` | The Agents page runner (`och start` starts it) |
| `och claude` | Claude Code with your Claude accounts |
| `och claude office [install\|remove\|status]` | Your own Claude Code (subscription) in the Office and Usage |
| `och claude limits [install\|remove\|status]` | Your Claude plan's limits in Usage, through Claude Code's status line |
| `och logs` | Follow the server log (`Ctrl+C` to leave) |
| `och backup` | Encrypted backup into `backups/` |
| `och restore <file> [--replace]` | Restore a backup |
| `och uninstall` | Remove the app. Asks whether to keep your data |

No `och` on your PATH? From the project folder: `node scripts/och.mjs <command>`.

</details>

<details>
<summary><b>Backups</b></summary>

`och backup` writes accounts, models, usage, limits and settings (not the dashboard user) to `backups/`, encrypted with your `OCH_MASTER_KEY`. Only the same key can restore it.

```bash
och restore "$OCH_HOME/backups/och-backup-20261204-1030.enc"
```

Restore refuses to overwrite existing data unless you add `--replace`. On a new machine, run `och password` afterwards.

</details>

---

## 🔒 Security and privacy

- 🏠 **Local only:** both ports listen on `127.0.0.1`; unknown `Host` headers are rejected. Don't expose it to a network. The only way in from outside is [Remote access](#-remote-access), which you turn on yourself.
- 🔐 **Keys encrypted at rest** with `OCH_MASTER_KEY`. Never in logs, in the OpenCode config or in API responses (only the last 4 characters are shown).
- 🎫 **OpenCode never sees your provider keys:** it gets a local token that only works with this proxy.
- 🙈 **Prompts are never stored:** only time, model, token counts and errors.
- 🧾 **Official APIs only.** No subscription logins, scraping or cookies.
- 👤 **Single user.** It's a personal tool, not a service for other people.

<details>
<summary><b>Optional: let models read your repositories</b></summary>

During install you can authorize **one development folder** (e.g. `~/devel`). OpenCode then lets every model read and edit files there without asking each time, which helps when OpenCode Desktop on Windows opens a repository that lives in WSL. Your own "deny" rules still apply. To turn it off, run `och setup` and answer `none`.

The installer also offers to add `!.ai` to a `.ignore` file in that folder, so git-excluded `.ai/` folders are searchable by OpenCode. Delete that line to undo it.

</details>

---

## 🧯 Troubleshooting

**Start here:**

| Command | What it tells you |
|---|---|
| `och describe` | Whether it runs, the state of each container and any missing requirement |
| `och logs` | The server log (`Ctrl+C` to leave) |
| `och check` | Requirements and the OpenCode installs found, changing nothing |

<details>
<summary><b>Common problems and fixes</b></summary>

| Symptom | Fix |
|---|---|
| The models don't appear in `/models` | Reopen the terminal, fully quit and reopen OpenCode. Then `och check` and `och sync`. |
| `och: command not found` | Reopen the terminal. Still missing? `node scripts/och.mjs help` from the project folder. |
| `'.\install-och.cmd' is not recognized` | You're not in the project folder, or the project lives in WSL: use `wsl --cd …` (see *Other ways to install*). |
| The installer stops with "missing" | Install what it lists, open a **new** terminal, run the installer again. |
| `Not running. Start it with: och start` | Start Docker first, then `och start`. |
| `401` errors in OpenCode | The local token changed: close and reopen OpenCode and the terminal. |
| An account shows `auth_failed` | The key was revoked or mistyped: update it on **Accounts**. |
| Forgot the dashboard password | `och password` |
| A long chat fails although quota is left | That's the model's **context size**: start a new session or compact it. |
| Windows OpenCode can't reach the server in WSL | WSL and the containers must be running: `och status`. |

</details>

<details>
<summary><b>Updates and changes that don't show up</b></summary>

| Symptom | Fix |
|---|---|
| `och update` says `Already up to date`, but you expected a change | There is nothing newer to apply. The app is rebuilt only when the code changes: in a git clone, when the **commit** changes. |
| You edited the code and `och start` doesn't apply it | Uncommitted edits are not detected in a git clone. Commit them, then `och start`. |
| Did it really update? | An applied update prints `Updating OpenCode Harbor <old> -> <new>`. Without that line nothing was rebuilt. |
| `git pull failed` | Nothing was changed. Run `git status`: usually you have local changes or commits. Set them aside or sort them out, then run `och update` again. |
| The update could not be built or started | Read the error above the message, check Docker, and run `och start` again. Your data is untouched. |
| Updated, but the dashboard looks the same | Reload the page without cache (`Ctrl+F5`). |
| Something went wrong after an update | Your database copy is in `backups/before-update-<date>/`. `och logs` shows the server log. |

</details>

<details>
<summary><b>Store, bundles and the Office</b></summary>

| Symptom | Fix |
|---|---|
| An agent, skill or MCP server you installed or removed hasn't changed in OpenCode | Quit and reopen OpenCode (or start Claude Code again with `och claude`). |
| Bundles can only be global | No projects folder is set up: run `och setup` and choose the folder that holds your projects. |
| The Office shows no activity | `och office status`. If it is off, `och office on`, then restart OpenCode. |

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
<summary><b>Does it switch to the next free account by itself?</b></summary>

Not unless you choose it. Your models stay on their own account, and the message lists alternatives and when the quota refills. If you want a pool of your own free accounts, turn on **OpenCode Harbor Autoswitch** and pick that model: it is your choice each time, it never uses a paid account, and every account must be yours (it is not a way to open accounts to get around a limit).

</details>

<details>
<summary><b>Which providers are supported?</b></summary>

- **Google Gemini** (AI Studio keys, free or paid) → section *OCH - Gemini*.
- **Claude** (Anthropic API keys) → section *OCH - Claude*.
- **OpenAI, including Codex** (API keys) → section *OCH - OpenAI (Codex)*.
- **Groq, Cerebras, Mistral, NVIDIA NIM** (OpenAI-compatible, free or paid keys) → one section each. They do not say whose quota a key is, so every key counts as its own account: add only keys of accounts you really own.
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
och uninstall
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
scripts/    installer, och CLI, OpenCode plugin, helpers
docs/       decisions (ADRs), research, OpenCode setup notes
```

Backend tests (in Docker):

```bash
docker build --target dev -t och-backend-dev backend
```

```bash
docker run --rm -v "$PWD":/srv -u $(id -u):$(id -g) -e HOME=/tmp -w /srv/backend och-backend-dev pytest -q -p no:cacheprovider
```

Frontend (`npm run dev` proxies `/api` to the backend; stop the `frontend` container first, both use port 8788):

```bash
cd frontend && npm install && npm test && npm run build
```

Scripts and the OpenCode plugin:

```bash
node --test scripts/
```

**Releases:** add a `## x.y.z - title` section at the top of [`CHANGELOG.md`](CHANGELOG.md). `och start` and `update` show it to people updating. Database changes go in an Alembic migration; it runs when the server starts.

Configuration variables are in [`.env.example`](.env.example). More: [OpenCode setup and management API](docs/opencode-setup.md) · [Architecture decisions](docs/decisions.md) · [Research notes](docs/research.md)

</details>

## License

[MIT](LICENSE)

---

<div align="center">
<sub>Not affiliated with Google, Anthropic, OpenAI, OpenRouter or OpenCode. Use it with accounts you own and respect each provider's terms.</sub>
</div>

