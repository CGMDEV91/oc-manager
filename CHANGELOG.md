# Changelog

`och start` and `och update` show the sections newer than the version you had. Newest first.

## 0.28.11 - A loading screen while the dashboard opens

- Opening the dashboard (through the website, from the installed app or locally) shows an animated loading screen in the app's colours at once, instead of a blank page while it arrives. It fades out when the panel or the login is ready, follows your light or dark theme, and after a few seconds says that through Remote your computer must be on and connected.
- The website shows the same screen from the moment you press Connect or Open my dashboard, so one leads into the other.

## 0.28.10 - A stuck chat no longer opens empty

- **Fixed**: a chat whose agent was waiting for a permission that OpenCode could not list (OpenCode 1.19 answers 400 for the whole list when a web fetch has no time limit) opened with no messages and "OpenCode answered 400". The conversation now always shows, and the waiting request is offered from what the chat saw, so it can be answered and the session goes on. A request asked before the runner started cannot be recovered that way: **Restart OpenCode** in the chat ends that turn.

## 0.28.9 - An Install app button in the dashboard

- A new button in the header (the download arrow, next to the bell). In Chrome or Edge it opens the browser's own install dialog. On an iPhone, or a phone browser that cannot install by itself, it shows the steps instead. It is not shown inside the installed app, nor on a desktop browser that cannot install the page.

## 0.28.8 - Install the dashboard as an app

- The dashboard can be added to the home screen (Android: Install app; iPhone: Share, Add to Home Screen) and opens full screen with the OpenCode Harbor icon. Through Remote it is still the page loaded through the website; the local dashboard installs the same way on a desktop.
- The website serves the app's manifest and icons itself, so they are there even without a session or with your computer off.

## 0.28.7 - A remote dashboard that knows when your computer has gone

- Through the website, the dashboard now reads the website's mark on its answers (`x-ocm-relay`; it looked for `x-och-relay`, which the website never sends), so it learns when the session ends or the computer stops answering.
- If your computer stays away for 20 seconds (OpenCode Harbor stopped, Remote turned off), the remote session ends and you are taken to the website's home page, which says the connection has ended. A shorter outage only shows a notice and goes away by itself; a phone without network just waits.
- A dashboard left alone asks the website every 20 seconds, so it notices too.

## 0.28.6 - Autoswitch without the long list of models

- Settings › Free accounts: the numbered list of every model with its score is gone. **Account priority** is the one place that orders the accounts; **Your order / Smart** stays.

## 0.28.5 - No "Bad session id" when switching between OpenCode and Claude Code

- **Fixed**: moving between OpenCode and Claude Code conversations could show "Bad session id.": a list of sessions that arrived after switching, or a refresh, sent a session of one client to the other. The lists of the other client are dropped when you switch, and a session id is only sent to the client it belongs to.

## 0.28.4 - A bigger search box, a hand over what can be pressed, a clearer office legend

- The search box at the top of the model, agent and other lists is taller, with bigger text, and no longer shrinks when the list is long.
- The pointer turns into a hand over everything that can be pressed in the whole app: buttons, tabs, list options, foldable sections, switches, links. Over something disabled it shows it is not allowed. In the office, a hand only over a character.
- The office legend is grouped: over a character, where it is, under a character, and how to use it; each symbol in a chip of its own beside what it means.

## 0.28.3 - Only this chat's Claude Code sessions

- **Fixed**: the Claude Code session list of a project showed every session ever run in that folder, from the Claude app and from `claude` in a terminal too. It now shows only the sessions started from this chat (those of before are recognised by how they ran). Nothing is deleted: the others are still in the Claude app and in `claude --resume`.

## 0.28.2 - A quieter session list

- In Code, the open session is marked with a soft background and a short line instead of a big box; rows are a little more compact and each folder's sessions hang from a thin line.
- The button above the list reads **+ New** (its tooltip still says New session or New chat).

## 0.28.1 - Ask by default, clearer model list, models without tools

- **Changed**: every new chat session starts in **Ask**. A mode you choose for a session (Accept edits, Bypass…) lasts until you log out of the dashboard or OpenCode Harbor restarts; it is no longer saved on disk.
- The model list shows each provider as its own section: its name, where it comes from (e.g. OCH), how many models, and a coloured line along its models. The name stays at the top while you scroll.
- **Fixed**: a model whose provider answers that it has no tool calling (e.g. Groq's allam-2-7b) is marked as a model without tools the first time, and OpenCode stops sending it tools; send the message again.
- When OpenCode summarizes a session whose context is full, the summary is folded ("Conversation summarized") instead of filling the chat, and its "Continue…" note is not shown as your message. An error is shown once.

## 0.28.0 - Effort level and voice dictation in the chat

- **New**: an Effort selector next to the model, for the models that have one: your own Claude models in Claude Code (low, medium, high, xhigh, max; medium by default) and the OpenCode models that offer levels (medium by default when they have it). Remembered per model and per session. A change during a running Claude Code turn applies from the next one.
- **New**: dictation. The microphone button writes what you say into the message box, with the browser's own speech recognition (Edge and Chrome, also on the phone; hidden where the browser has none).
- New Send and Stop buttons.

## 0.27.0 - The chat works like Claude Code Desktop, for OpenCode and Claude Code alike

- **Fixed**: accept-edits and bypass no longer ask for every permission. The mode is kept per session (also after reloading the page, reopening it or restarting the runner), and it covers OpenCode's subagents too. Through Remote, bypass only applies when Remote bypass is on.
- **New**: Restart Claude Code, next to Restart OpenCode. Turns cut by a restart end cleanly instead of staying "Working…".
- **New**: when models or accounts change, OpenCode and Claude Code reload them by themselves; meanwhile the message box shows "Loading models…".
- The inherited Claude models list only the real models: no "Default" entry.
- **Conversation**:
  - Free scroll: new text no longer drags you to the bottom; "Jump to latest" brings you back.
  - The agent's actions fold into one row per step ("Ran 5 actions"), and Claude Code's internal messages are hidden.
  - Copy buttons on your messages, on the answers and on every code block; code is coloured like in an editor.
  - Long pasted text becomes an attachment ("Pasted text · 90 lines") you can open or remove.
- **Files**: only files the agent wrote or that were shared in the chat have a chip, and it opens a preview (images, PDF, text, Markdown, code) with a Download button. Mentioning a file name no longer offers a download.
- **Faster, also through Remote**: text arrives in small batches, the page no longer reloads every session list every 15 seconds, and a reconnect picks up the open conversation without emptying it.
- The green dot of a working session is no longer cut off, and also shows on a folded folder.
- Needs the runner restarted once (`och start` does it).

## 0.26.1 - The same plan card on Overview and Usage, and moving stripes on every usage bar

- The Claude Code and Codex cards look the same on the Overview and on Usage: both windows side by side, with the share used and left, when each resets, and where and when it was read.
- Every usage bar has the moving stripes that only blocked quotas had (red still means blocked). They stay still if your system asks for reduced motion.
- **Fixed**: some Overview cards showed a small scrollbar with nothing to scroll.

## 0.26.0 - Plan usage from WSL or Windows, your choice

- **New**: Settings › Plan usage: choose where the share used of your Claude and ChatGPT plans is read when Claude Code or Codex is logged in on more than one side of the computer (WSL and Windows can each have another account). Automatic shows the freshest; each side lists its account and whether its login has expired.
- The runner reads Claude Code's login on both sides (WSL and, through `/mnt/c`, Windows) and the Codex hook and Claude Code's status line say which side they ran on. Each side's figures are kept apart.
- The Claude card says where its figures come from: "from the login of Claude Code in WSL for you@example.com".
- Needs the runner restarted once (`och start` does it).

## 0.25.3 - The Claude plan card says when its login is another one, or has expired

- **Fixed**: after switching account in the Claude desktop app, the Claude Code card kept showing the old account's figures without a word. The runner reads the login of Claude Code in a terminal (`~/.claude/.credentials.json`), not the desktop app's, which keeps its own out of reach; that login was the old account and its token had expired. The card now says for which account the figures were read and, when that login has expired, is missing or is refused, says so and how to fix it: run `claude` in a terminal to renew it, or `/login` there to switch account.
- A `/login` is picked up within seconds (the runner watches the login file), and the same figures are sent again every 10 minutes so "Read … ago" stays true.
- Needs the runner restarted once (`och start` does it).

## 0.25.2 - Your Claude plan's usage, as claude.ai shows it

- **Fixed**: the Claude Code card (current session and week) fell behind what claude.ai shows: it only changed while Claude Code's status line was open in a terminal, and the desktop app never reports it. The runner now asks Anthropic every 2 minutes, with the login Claude Code already keeps on this computer (only read: never renewed or written; when its token has expired it waits until Claude Code renews it). Only the two percentages and their reset times reach this app.
- Needs the runner restarted once (`och start` does it).

## 0.25.1 - The dashboard no longer stalls with chats open (Remote too)

- **Fixed**: with the chat open in a few tabs or through Remote, the dashboard got slow and unreliable: projects did not load, the model list did not open, requests failed after 30 seconds. Each open chat kept a database connection for as long as the page stayed open, and chat calls kept one while waiting for the runner; once 15 were taken, everything else waited and failed ("QueuePool limit … reached"). The chat's access check now uses a connection only for an instant, and connections to the local database are no longer capped.

## 0.25.0 - Your own OpenCode providers in the chat's Claude Code

- **Claude Code in the chat can use the providers of your own OpenCode config** (for example an on-premise Qwen or DeepSeek behind a company gateway). They are listed after this app's models, one group per provider; **Choose providers…** hides the ones you do not want, now also for Claude Code.
- How: the runner reads your global OpenCode config (only reads it) and, for each OpenAI-compatible provider with an address, sends this app its models, address and key (a key written as `{env:NAME}` is taken from the runner's environment). The key stays **in memory** on the server, is never stored, logged or shown, and goes away when the runner disconnects. Claude Code's requests are translated to Chat Completions and sent to that address with your key; inside Docker, `localhost` in the address means your computer.
- These are not accounts of this app: no quota, usage or Autoswitch for them.
- Needs the runner restarted once (`och start` does it).

## 0.24.0 - Free or paid for every provider, and the chat's OpenCode follows your changes

- **Every list of models sorts them into Free, Paid and Not confirmed**, with a filter (*All · Free · Paid · Not confirmed*, with counts). On the free tier it starts on *Free*. Each model says why, on hover:
  - the provider says it itself: Gemini, OpenRouter, Kilo, Pollinations, Z.ai, and now **Vercel** (from its models page, which marks the models of its free credit; the API does not say);
  - the provider's free plan covers every model, with limits: Groq, Cerebras, NVIDIA, Cloudflare, Cohere;
  - it answered for one of your free accounts of that provider in the last 30 days;
  - it was refused with "add credits or subscribe" (402): **paid**, whatever else said otherwise.
- **Check which are free**: for the providers that do not say (Ollama Cloud, Mistral, LLM7, Hugging Face…), one button sends one tiny request (1 token) to each model not confirmed, up to 40, and sorts them. It uses a few requests of the key's free limits; the result is remembered for 30 days.
- **No more endless "Session compacted"** with small free plans: Groq refuses a whole OpenCode turn with 413 when it is bigger than the free plan's tokens per minute (`gpt-oss-20b`: 8,000). OpenCode took that 413 for a full context, summarised the session and tried again, over and over. Now it gets a plain error saying the plan's allowance is smaller than one turn, and Autoswitch moves on to another account.
- **The chat's OpenCode restarts by itself** when accounts, models or the Store change its config, as soon as none of its sessions is working, so the new models appear without pressing *Restart OpenCode*. The chat also asks for the model list again when you come back to its tab (Claude Code's list too). Needs the runner restarted once (`och start` does it).

## 0.23.0 - Vercel AI Gateway

- **New provider: Vercel AI Gateway.** One key (created at vercel.com/~/ai-gateway/api-keys) for hundreds of models of other providers, at their own prices with no markup. Add it in Accounts like the others; the models list shows the language models only (323 today, not image, video or voice) with context, abilities and **the price of each**, USD per 1M tokens.
- No free/paid filter for it, on purpose: Vercel gives every team a monthly free credit for a *subset* of models, but that subset is not in its API, and a price of 0 covers only a handful of them. It would hide models the free credit does cover. The guide says so.
- Database migration 0016 (runs by itself on start).
- **A model the provider refuses with 402** ("add usage credits or subscribe", as Ollama Cloud and Mistral do for models outside the free plan) is now treated as *not in this account's plan*: that model is switched off, with a notice, and the account and its other models keep working. The chat says "needs a paid plan or credits on this account". In *Add or remove models* it is marked **needs a paid plan** and left out of the list for 30 days.
- **Providers that do not say which models are free** (Ollama Cloud, Mistral, Groq, Cerebras, Cohere, NVIDIA, Hugging Face, LLM7, Cloudflare, Vercel) now say so above their list of models, instead of a list that looks filtered.
- **Groq**: `openai/gpt-oss-20b` and other reasoning models failed from the second message (400 "reasoning_content is unsupported"). Earlier reasoning is no longer sent back to Groq.
- **Add or remove models**: adding and removing at once asks one **Save changes?** with **Save**, saying what is removed (and that its history is deleted) and what is added. Removing only still asks **Remove**.

## 0.22.0 - Free or paid models for more providers

- **Free tier lists only free models** now also for **Kilo Gateway** (its own `isFree` marker), **Pollinations** (its `paid_only` flag) and **Z.ai** (a price of 0 in the models.dev catalogue: the GLM Flash models). With the **Paid** tier the list is split into *Free* and *Paid*. Where the provider does not say, the model is shown as such, never guessed.
- Not for the others, on purpose: Groq, Cerebras, Mistral, Cohere, NVIDIA, Cloudflare and Hugging Face give their free plan to (almost) every model by rate limit or credits, and their price lists are the pay-as-you-go rates, so filtering by price would hide models that work. Ollama Cloud and LLM7 do not say in their listings which models are free; a model the provider refuses still shows "refused by the provider".
- **Accounts**: after **Save changes** in *Add or remove models* the form closes and you are back on the list of accounts, with the result message at the top.
- **Office**: "Your agents at work" (it is not only OpenCode agents any more).

## 0.21.1 - Edit and the other account forms come into view

- **Accounts**: **Edit**, **Add or remove models** and **Quota** open their form above or below the list, out of sight when the list was scrolled: it looked as if the button did nothing. The page now goes to the form when it opens.

## 0.21.0 - Every model on your computer, photos and documents in the chat

- **Claude Code in the chat uses the models of your own Claude plan**: its default, or Opus, Sonnet and Haiku as your recent Claude Code sessions used them (read from your own transcripts, nothing written), next to this app's models and Autoswitch. OpenCode already listed every provider of your own config.
- **Photos and documents**: attach pictures, PDFs and files with the clip button, by pasting or by dropping them on the message box (up to 8, 6 MB in all). Pictures, PDFs and text files go to the model; other kinds are saved under the app's `uploads` folder and the message says where, so the agent can open them. A picture the browser cannot open is refused before sending, instead of the turn failing silently.
- **Files come back to you**: a file the agent writes, and a file name in its answer, have a download button. The file downloads to the device you are using, also through Remote, and only from inside the allowed folders (links that lead outside are refused).
- Attached pictures show in the conversation; very large ones are left out of what the runner sends back, so a long conversation always loads.
- The runner needs a restart to offer these (`och start` does it when its code changed).

## 0.20.0 - New session in any folder, simpler general chats, Ollama model sizes

- **New session** in Projects asks where, as Claude Code does: one of the projects in the list, or **another folder**. A folder inside your allowed folders is used as it is; one outside them is added to them first (only on the computer itself). The new folder shows in the list straight away, with its session inside.
- **General chats** show only the model and the permissions: no agent picker.
- Which account Autoswitch used for the last answer is now a small note **under** the pickers, not between them.
- **Phone**: the model list no longer closes by itself in the full-screen chat. Opening it does not raise the keyboard; tapping search does, and the list moves above the keyboard.
- **Ollama Cloud**: when you add a key, each model now comes with its real context size and what it can do (tools, images, thinking), read from Ollama itself, so there is nothing to fill in.
- For a model whose provider does not say its size, **Context limit** and **Output limit** are now optional: left empty, they use 128,000 and 8,192. OpenCode only uses them to decide when to compact a long conversation.
- **Chat**: coming back from another page reopens the conversation you were in. Before, a project the runner lists (not one of your allowed folders) was replaced by the first folder before the list arrived.

## 0.19.0 - Chat: general chats and sessions grouped by project

- **Chats and Projects**, like Claude Code: the two buttons at the top of the session list switch between **general chats** (about anything, not a project) and your **projects**. General chats live in a folder of this app's own on your computer, so they never mix with a project's sessions.
- In **Projects** each folder is a group with its sessions under it: click its name to fold or unfold it, and the **+** next to it starts a session there. **New session** (or **New chat**) is next to the switch. The page remembers which view you were in and which projects were unfolded.
- **Your own OpenCode providers** (for example on-premise Qwen or DeepSeek) are listed in the model picker after this app's models. **Choose providers…** at the bottom of the list leaves out the ones you do not want in the chat; OpenCode itself keeps them.
- In Claude Code's model list, "Your Claude login" is now **Claude with your own plan**, with a line saying what it means: your claude.ai login and plan, as when you run `claude` in a terminal.
- The runner needs a restart to offer general chats (`och start` does it when its code changed).

## 0.18.1 - The Agents runner follows updates

- **`och start` and `och update` restart the Agents runner when its code changed.** Before, a runner already running kept the old code after an update, so new chat features (like the `/` commands) answered "not found" until `och runner stop` and `och runner start`. A runner on current code is left alone, and `och update` never starts one that was stopped. `och runner status` says when it runs on older code.

## 0.18.0 - Free models that call tools, a smarter Autoswitch and eight more providers

- **Tool calls written as text are repaired.** Some free models (Qwen, Llama, Kimi, DeepSeek, GLM) sometimes write a tool call as text instead of calling the tool, and OpenCode or Claude Code then stops. When that text is a call to one of the request's tools, it now reaches them as a real call, streamed or not. On by default; **Settings > OpenCode > Repair tool calls written as text** turns it off. Logs counts each repair.
- **Autoswitch reads what the provider says is left.** Groq, Cerebras, Mistral, NVIDIA, OpenAI and OpenRouter say on every answer how many requests and tokens are left. Autoswitch now skips a model with nothing left until its reset, instead of spending a request to find out, and tries one with under 10% left after the others. **Usage** shows it under each model: "12 of 30 requests this minute left".
- **Autoswitch order: Your order or Smart.** In **Settings > Free accounts**, **Smart** tries first the model that worked best in the last 24 hours (answers without error, speed and quota left, much lower for 10 minutes after a limit), and keeps a conversation on the same model for 30 minutes. The list shows the order it would use now and why.
- **Optional note for the new model** when Autoswitch moves a conversation to another one (one system line, off by default).
- **A model the provider removed, or one the free plan does not include, is switched off** with a notification, instead of being retried, and a "this model needs a subscription" answer no longer marks the whole account as a wrong key.
- **Eight more providers:** Cohere (trial key), Z.ai (free GLM Flash models), Hugging Face, Ollama Cloud, LLM7, Kilo Gateway, Pollinations and Cloudflare Workers AI (with its account ID). Each has a guide with its own limits page: free tiers change, so check them there.
- **Chat:** OpenCode's and Claude Code's commands (your own and your project's, and skills) are in the message box: type `/` to pick one. `/new`, `/compact` (and `/undo`, `/redo` in OpenCode) work too, and `!command` runs a shell command in OpenCode (through Remote only if bypass is allowed there).
- **Chat:** a new conversation starts with the first model of the list, shown in the picker. With Autoswitch, the account and model that answered last appear next to the pickers.
- **Chat:** it remembers where you were: OpenCode or Claude Code, the folder, the open session, the model and the agent. Go to another page and back, or reload, and it is all as you left it (kept in this browser only).

## 0.17.1 - The app's own confirmations and a clearer model picker

- Every question the app asks before deleting or changing something (accounts, models, bundles, Store items, Remote token, notifications, achievements, chat sessions) now opens in one of the app's own windows instead of the browser's box. Delete buttons are red.
- **Chat:** the model picker lists this app's models first, one group per provider, with **Autoswitch** on top when it is on, and then the other providers. Each model shows its name first and the account under it, and the list can be searched. Agent, model and permissions are compact chips under the message box; on a phone they share one row and open as a sheet from the bottom, with no sideways scrolling.
- **Chat:** the session list can be hidden (the panel button at its top) to give the conversation the whole width. Sessions still without a name show "New session", without the date. A greeting such as "hola" no longer names a session: the next message does.
- **Chat:** the message box says "Ask anything...", and the agent and model are no longer written above each reply.

## 0.17.0 - Chat: Claude Code, permission modes and a full-screen chat

- The **Agents** page is now **Chat**, and it uses the whole window: sessions on the left, the conversation in one column in the middle and the message box at the bottom, like OpenCode, in the dashboard's colours. Replies show as formatted text (headings, lists, code); tools and thinking fold away.
- **Enter** sends and **Shift+Enter** starts a new line. A new session is named after what your first message asks for. The session list shows only the names, with a dot while one is working.
- **Claude Code in the chat.** Switch between **OpenCode** and **Claude Code** at the top of the list: your Claude Code sessions of that folder, picked up where you left them, or a new one. Choose **Your Claude login** (your own plan, as in the terminal), a model of this app or **Autoswitch**, and one of your agents or the Store's.
- **Permission modes**, next to the model: **Ask permissions**, **Accept edits**, **Plan mode** (Claude Code) and **Bypass permissions**. They work for OpenCode too: the runner answers for you. Through Remote, bypass is offered only if you allow it in the chat's access settings, on the computer.
- **Delete sessions** with the bin next to each one. OpenCode sessions are deleted; Claude Code sessions only leave the list, Claude Code keeps its own file.
- **On a phone** the open chat covers the whole screen, with a back button to the folder and its sessions.
- Access settings and help moved to the gear and the ⓘ at the top of the list. **Restart OpenCode** is at the bottom.

## 0.16.0 - Agents: chat with OpenCode from the dashboard (experimental)

- New **Agents** page: chat with OpenCode on your computer from the dashboard. Pick up a session you started in the terminal or the desktop app, or start a new one, with your agents and your models (Autoswitch too). Replies, tools and the permissions the agent asks for show up live.
- It works through **Remote** too, so you can keep working from your phone or another computer. Off by default: tick **Also through Remote** in the Agents page, on the computer itself.
- The chat only opens the **folders you allow** in that page, and their subfolders. Every permission (edit a file, run a command) is answered by you in the chat; through Remote only one at a time, never "always".
- A small **runner** does the work on your computer: `och start` starts it, and `och runner start|stop|status` manage it. It runs its own OpenCode server, reachable only from your computer and only with a password it keeps, and connects out to the dashboard. Nothing new listens for other computers.
- Needs OpenCode installed on the same side as `och` (WSL or Linux). A runner for OpenCode installed only on Windows, and Claude Code in the chat, come later.

## 0.15.2 - Remote connects after the rename

- Fixed: after updating from OC Manager, Remote kept trying the old website and the new one answered "no OpenCode Harbor is online with that token". The old address is now replaced when the server starts too.

## 0.15.1 - Models grouped by provider

- In OpenCode's `/models` each provider now has its own group named **OCH - <provider>**: **OCH - Gemini**, **OCH - Claude**, **OCH - OpenAI (Codex)**, **OCH - OpenRouter**, **OCH - OpenRouter Free**, **OCH - Groq**, **OCH - Cerebras**, **OCH - Mistral** and **OCH - NVIDIA NIM**.
- Autoswitch sits in its own last group, **OpenCode Harbor**, with the **OpenCode Harbor Autoswitch** model under it. Before, the group and the model had the same name.
- Only the names shown change: model ids and provider ids are the same, so agents and shortcuts keep working. Restart OpenCode to see it.

## 0.15.0 - OC Manager is now OpenCode Harbor

- **New name, new command, new address.** The project is **OpenCode Harbor**, the command is `och` (`och start`, `och status`, `och claude`, `och codex`...), the website is `opencodeharbor.dev` and the dashboard is `http://och.localhost:8788`.
- **Nothing to do by hand.** The first `och start` (or the old `oc-manager start`) on an existing install backs up your data and settings to `backups/before-och-<date>/`, renames the `OCM_*`/`FAM_*` settings in `.env` to `OCH_*` keeping every value, moves the containers to `och-backend` and `och-frontend`, rewrites the `och` and `oc-manager` commands (Linux, WSL and Windows), and refreshes the Office plugin and hooks of Claude Code and Codex if you had them. Your accounts, keys, usage, agents and pets stay as they were: the database and the master key are not touched.
- **The old command still works** until 1.0: `oc-manager start` runs `och start` and says that from now on `och start` is the one to use. The old dashboard address `oc-manager.localhost` redirects to `och.localhost`; sign in once at the new address (browser preferences such as theme start fresh there, everything stored by the app stays).
- **Old names keep working until 1.0**: `OCM_*`/`FAM_*` variables, the `ocm-autoswitch` model id, the old cookie and header names and the old OpenCode plugin folders are still read, so a terminal or a shortcut made before the update does not break.
- Remote access now always uses `opencodeharbor.dev`: the address box is gone from the Remote page (an address saved for the old site is replaced; one you typed for your own test site is kept).

## 0.14.0 - OC Manager Autoswitch

- The jump between free accounts is now a model of its own: **OC Manager Autoswitch** (`ocm-autoswitch`). It shows in OpenCode's `/models` in its own section and works from Claude Code. Your other models never switch accounts, so you choose each time between the pool and one account.
- It is available only while the switch in Settings > Free accounts is on; off, it answers with an error that says to turn it on. It uses free accounts across providers, oldest first, stays on one until it is limited, and never uses a paid account.
- In Settings you choose which free accounts take part and reorder them by dragging, in a collapsible "Account priority" list that shows each account's models (put one provider's accounts first to try it first). Autoswitch also appears in the model list of the Claude Code launcher while it is on.
- With it on, Settings shows the command to start Claude Code with it (`oc-manager claude --model ocm-autoswitch`) and a script to download. Removed: the option to allow different models.

## 0.13.0 - Groq, Cerebras, Mistral and NVIDIA

- Four more providers with a free tier, using the OpenAI-compatible API: Groq, Cerebras, Mistral and NVIDIA NIM. Add a key in Accounts, load its models and they appear in OpenCode in their own section. Adding another is one catalog entry.
- Guides has a card for each, with the sign-up and key pages, a link to the provider's current free limits and its terms. No free limit is stated by this app: they change, so limits come from the provider's headers or from you.
- Each key is its own account (these providers do not say whose quota it is), so a free account asks you to confirm it has its own legitimate owner. The jump to another free account (0.12.0) works between accounts of the same one of these providers too.

## 0.12.0 - Jump to another free account (opt-in; replaced in 0.14.0 by the Autoswitch model)

- New switch in Settings → Free accounts (and on the Overview): when a free account hits a limit, is down or has its key rejected, the same request goes to the next free account of the same provider that is usable, before OpenCode sees an error. It never goes to, or leaves, a paid account, and it is off until you turn it on.
- Same model on another free account first, then the same family, then (optional) a different free model that can do what the request needs.
- Usage stays exact: the failed try is on the first account, the answer on the one that gave it, and the reply names it in `x-ocm-routed-via`. A stream that has started is never moved.
- Chat requests through OC Manager from OpenCode (Gemini, OpenRouter, OpenAI); Claude accounts are paid and are not part of it.

## 0.11.0 - A clearer dashboard, and Codex

- Overview rewritten: one thin row per OpenCode account (provider, quota bar, today, last used), no models or big tiles. It now covers every app: requests and tokens add up OpenCode, Claude Code and Codex, and your Claude Code and Codex plan limits have their own blocks. Blocks and accounts go last used first, and a "Needs attention" strip shows only when something is wrong.
- Menu grouped with tabs (Accounts: Accounts and Models; Apps: Claude Code and Codex; Store: Store and Installed; Logs: Events and Failed requests; Settings: General and Remote). Guides keeps its own entry before Settings and has a button on the Overview. Usage filtered by Codex shows only Codex. Old links still work.
- Clickable breadcrumb in the header (`Overview › Usage › account`).
- Codex on your ChatGPT plan: `oc-manager codex office install` shows your Codex in the Office, its tokens in Usage and your 5-hour and weekly limits. Opt-in, numbers only. New Apps > Codex tab.

## 0.10.3 - Free OpenRouter bars, lit screens

- OpenRouter free models (`:free`) now show a usage bar: OC Manager asks OpenRouter whether your key is still on the free tier and sets the documented limits, 50 requests a day (1000 once you have bought 10 credits) and 20 a minute. It checks again from time to time, so buying credits updates the bar. The day resets at midnight UTC, and all your free models share the count, as on OpenRouter. A limit you set by hand still wins.
- Office: typing looks like typing. The body and head stay still and only the hands tap, in an uneven rhythm with short pauses.
- Office: a working screen lights up with scrolling code and throws a soft stepped light on the agent, pulsing slowly: blue reading, green editing, amber running a command, red on a 429 or another error. Still when your system asks for reduced motion.
- Office: agents walk past each other instead of stopping or making detours; only a desk, a sofa seat or the coffee machine is taken, and the second one waits for it.
- Decorate room: you can put things along the walls and beside the desks. A spot is only refused when it would cut off part of the room or stand right next to a chair, the sofa or another place agents use.

## 0.10.2 - Choose your dashboard user

- The installer asks for the dashboard user name, with `[admin]` shown as the default (press Enter to keep it), then the password twice. It says plainly that no strength rule is forced: protecting your local environment is up to you.

## 0.10.1 - Sharper cards, clearer limits

- Remote access: the dashboard opens at `/dashboard/` on the website, so its home page stays reachable while you are connected, with **Open my dashboard** and **Disconnect**. On phones, the token and sign-in fields no longer zoom the page.
- Office: when Claude Code or OpenCode stops on a rate or usage limit (429), or keeps retrying it for 90 seconds, the agent stops working, says why ("hit a limit") and leaves the office like one that finished, instead of staying at the computer. The details panel names each error (rate or usage limit, provider overloaded, key refused…).
- Weekly summary: new trading-card design at 1600×1000, with rarity by XP, level, big stats, active days and achievement badges, and each agent's share of the week.
- Customize agents: redone as a character creator (turn and walk preview, tabs, picture tiles, swatches, random look); the colour picker floats over the page instead of pushing it down.

## 0.10.0 - Remote access

- New **Remote** page: turn on remote access and copy the token. Paste it on the OC Manager website to open your dashboard from any browser or phone. Your dashboard password is still asked. No commands, and no ports opened: this computer connects out to the website.
- **New token** makes the old one stop working and signs out whoever used it. **Turn off** cuts the connection at once. Only the dashboard is reachable, never the model proxy.
- From outside there is no Remote page. **New token**, **Turn off** and signing out end the remote session and take the browser back to the website with a notice; if the connection to your computer is lost, the dashboard says so.

## 0.9.2 - Claude Code through OC Manager, by account and model

- Usage, Claude section: what Claude Code ran through OC Manager (for example a free OpenRouter or NVIDIA model started from the Claude Code page) now has its own totals, **By account** with the models used and per day, and **By model**. Before, it only showed as one line further down, and By account and By model in OpenCode showed zero.
- An account both apps used shows in each section with that app's numbers, marked **also OpenCode** or **also Claude Code**, in By account and in By model.
- Office: your own Claude Code, also from the desktop app, shows its provider and model during the first answer, not only after it ends.

## 0.9.1 - Usage: Claude and OpenCode apart

- The Usage page has two sections, **OpenCode** first and then **Claude**; the App filter shows only the one it names.
- Every block says where its numbers come from: **Claude app** (your subscription), **OC Manager** (accounts you added) or **OpenCode provider**. A Claude API account you added appears in both sections when OpenCode used it, marked as an OC Manager account.
- Your Claude plan shows the share used and left, or how to turn it on.

## 0.9.0 - Your Claude plan's limits

- Usage shows the limits of your Claude subscription like Claude does: the current session and this week, how much is used and when each resets. The details of a Claude Code session in the Office show them too.
- They come from Claude Code's status line: `oc-manager claude limits install` sets one (model and limits under the prompt) and sends only those numbers to this app. It is the only change this app makes to `~/.claude/settings.json`, only when you run it, and a status line of your own is never replaced. `oc-manager claude limits remove` takes it away; uninstalling this app does too.

## 0.8.1 - Your Claude plan in By app

- Usage, By app: what your own Claude Code spent on your Claude plan (and OpenCode on its own providers) shows as its own row, marked outside this app, instead of "No requests from any app".

## 0.8.0 - Claude Code agents by name, no more black Office

- Fixed: pressing Demo while Live agents were working left the page black.
- A page that fails now says so, with Try again and Reload, instead of going blank. The Office keeps drawing if one frame fails.
- Your Claude Code in the Office: Claude is the provider, not the agent. The main conversation is `build`, or `plan` in plan mode, like in OpenCode; subagents keep their own type (`explore`, `general-purpose`...) and one started with `--agent` uses that name.
- Its details show Claude Code, your Claude plan, the provider and the model from the first prompt, also for a session that was open before the plugin loaded.

## 0.7.1 - Smaller activity labels, typing with both hands

- The word over a working agent (RUNNING, READING...) is half the size, like the name tags.
- Typing at the desk: both hands take turns, not only the left one.

## 0.7.0 - Beards, costumes and several accessories at once

- Customize agents: beards (stubble, moustache, goatee, full, long), eye colour, five more hair styles (buzz, side part, quiff, pigtails, wavy) and costumes (cowboy, astronaut, frog, pirate, chef, ninja).
- Several accessories at once, one per place: a hat, glasses, headphones and something at the neck. New: party hat, bow tie and necklace. Combinations that do not fit (headphones over a crown) are not offered, and a costume covers the places it uses.
- Looks you saved keep how they were.
- Fixed: your own Claude Code no longer leaves the Office while it thinks for a long time.

## 0.6.0 - Clearer Overview and Usage, and usage outside this app

- Overview shows how things are today: the account you used last comes first, and each card lists the models it used today with their tokens.
- Usage is for the history: the account rows are now one **By account** table for the period and app you choose, with the models each account used. The detail of each account stays as it was.
- New **Guides** page (in the menu, and **Start for free** on the Overview): how to create a free Google AI Studio or OpenRouter account, get its API key and add it here.
- New **Outside this app** in Usage: what you spend with your own Claude Code (Pro/Max plan) and with OpenCode's own models (Qwen, DeepSeek...), apart from the totals of this app. Only token counts are kept. The installer, and the next `oc-manager start`, ask once; change it in Settings > OpenCode.

## 0.5.1 - Asked after updating

- If you installed before 0.5.0, the next `oc-manager start` or `oc-manager update` asks once whether to connect your own Claude Code to the Office and Usage. The answer is remembered: a no is not asked again. Change it any time with `oc-manager claude office install` or `remove`.
- `oc-manager update` now finishes with the code it just downloaded, so what a new version adds also runs on that update.

## 0.5.0 - Your own Claude Code in the Office

- Your own Claude Code, on your Pro or Max plan, can now show up in the Office: desktop app and terminal, in Windows and WSL. The installer asks; or run `oc-manager claude office install` (`remove` and `status` too).
- When a turn ends it reports the session's tokens. The Usage page shows them in **Your Claude subscription**, by model, apart from the traffic of this app. Only numbers are sent, never your messages.
- It is a small hooks-only plugin in `~/.claude/skills/oc-manager-office`. None of your settings change and no token is written there. Start a new Claude Code session to see it.

## 0.4.3 - Demo is a clean sandbox

- Office Demo now always starts from the default office: default room, pet, looks, view and sound, whatever you chose in Live. What you try there is never saved, never reaches Live, and is gone when you go back to Live, leave the page or reload.
- Fixed: pressing Demo could leave the office black, and Live could come back changing room.

## 0.4.2 - Short Claude commands and a steady office

- The Claude Code page now copies a short command, `oc-manager claude --model <id>`, the same in Command Prompt, PowerShell, Linux and WSL. On Windows it starts the Windows Claude Code. `--dir <folder>` chooses where it starts.
- Desktop shortcuts: `oc-manager claude shortcut --model <id>` asks for the folder and creates it. The Windows `oc-manager` command is updated by `oc-manager start`; shortcuts made before keep working.
- Office: going to another page of the dashboard and back no longer makes the agents walk in by the door again. They are where you left them.

## 0.4.1 - Claude commands work in any Windows terminal

- The Windows command and desktop shortcut on the Claude Code page are now one line that runs in PowerShell, Command Prompt or Windows Terminal. Before, pasting them into Command Prompt failed line by line.
- Copy them again: commands copied before still need PowerShell. Shortcuts you already made keep working.

## 0.4.0 - New names: OCM instead of FAM

- The app's own names now start with OCM: the `.env` settings (`OCM_MASTER_KEY`, `OCM_API_TOKEN`...), the token variable OpenCode reads, and the containers `ocm-backend` and `ocm-frontend`.
- Nothing to do by hand: the first `oc-manager start` after the update renames the settings (same values, so your keys and backups stay readable), keeps a copy of the old `.env` in `backups/`, adds `OCM_API_TOKEN` where OpenCode reads it, and replaces the old containers and images.
- Close your terminals and restart OpenCode and Claude Code afterwards. Launchers saved before this version keep working.
- Model groups in OpenCode keep their names (`fam-claude`, `fam-openai`, `fam-openrouter`), so your agents and choices still find them.

## 0.3.2 - Smaller office on desktop

- On desktop the office is at most as wide as the pet's care window. Phones and tablets use the whole width.

## 0.3.1 - Bundles install and uninstall

- Uninstalling a bundle now really unloads its agents and skills, including the ones you had installed before adding them to it. Installing loads and lists them again.
- Bundle cards mark the items you disabled with "(off)". The "Only through bundles" and "Also load it everywhere" buttons are gone.
- Restart OpenCode after installing or uninstalling.

## 0.3.0 - Own bundles

- Own bundles in Installed: group agents and skills, install them for every project or only for the projects you choose (type the path or browse). Cards show each name, "View details" lists everything.
- Files go only inside the projects folder you choose in the installer (`oc-manager setup`). Nothing that is not from OC Manager is overwritten, and git ignores what is written (`.git/info/exclude`).
- From the Store, an agent or skill can be installed straight into a bundle.
- Office: smaller name tags with each agent's level and a progress bar, the pet's level bar inside its button. Demo never saves anything: Live keeps its own room, pet and looks.

## 0.2.0 - Office pet and easier updates

- Office pet: add a cat, dog, leaf critter or robot to the office. Only the active pet levels up, from your agents' finished work, and every level gives stars.
- Care window like a handheld console: pet it, feed it, play seven minigames, teach tricks by drawing, walks, a shop with try-on previews and a photo button.
- The pet lives in the office: it sleeps and wakes with the care window, climbs on desks and gets up to mischief, in the same scene as your office.
- Office page: Live/Demo on top, a one-row toolbar with Agents and Office dropdowns and the pet buttons, demo controls in a collapsed "Test activity" section, bigger room on phones.
- Menu reordered. Errors and Notifications are now Logs, at the end, with Events and Failed requests tabs.
- Logs keep events and failed requests for 7 days by default. In Settings → Notifications you can keep them 30 days, or clear them every time the app starts.
- Demo never saves anything: the practice pet starts over when you switch to Live, leave the page or restart.
- README rewritten: short install first, details collapsed, Office screenshots. Full agent names in the Office narration.
- `oc-manager start` installs on first use, applies updates (checks requirements, copies the database, rebuilds, shows what is new) and ends with a summary. It no longer starts with the computer.

## 0.1.0 - First release

- Proxy for Gemini free tier accounts in OpenCode and Claude Code, dashboard with usage, limits and errors.
- Store for agents, skills and MCP servers. Office tab with your agents at work.
