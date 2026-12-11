/** Texts of the "How does this work?" panels, kept in one place so pages stay readable. */
export const HELP = {
  overview: (
    <>
      <p>Everything used <b>today</b>, whatever the app, in one place. Each block says where its numbers come from: <b>Claude Code</b> and <b>Codex</b> run on your own plans, outside this app; <b>OpenCode</b> uses the accounts you added here, through its proxy.</p>
      <ul>
        <li><b>Top figures</b>: requests and tokens add up all three. Errors are only those of the accounts you added.</li>
        <li><b>Claude Code and Codex</b>: how much of your 5-hour session and your week is used and when each resets, and today's tokens by model. They show once you connect them (<code>och claude limits install</code>, <code>och codex office install</code>).</li>
        <li><b>OpenCode</b>: one row per account, the one used last first. The bar is its quota (for Gemini, the daily one; it only shows when the provider reports the limit). Open a row for that account's details.</li>
      </ul>
      <p>Per-minute limits refill by themselves and OpenCode waits for them. All figures are local estimates.</p>
    </>
  ),
  usage: (
    <>
      <p>What was spent, when and on what. The live state of each account (quota, status) is on the Overview.</p>
      <ul>
        <li><b>Period</b> (top right): quota day, 7 days, 30 days or all time. It changes the totals, not the limit bars.</li>
        <li><b>App</b> (top right): everything, only the OpenCode section or only the Claude section. Limit bars always count every app, because the provider does.</li>
        <li><b>OpenCode</b> section: what OpenCode used of your accounts, by account and by model, and its own providers when they are counted (Settings &gt; OpenCode). <b>Details</b> opens an account's quota windows and history.</li>
        <li><b>Claude</b> section: your plan's limits and what your own Claude Code spent on it (marked <b>Claude app</b>, outside OpenCode Harbor), then what Claude Code ran through OpenCode Harbor (for example a free OpenRouter or NVIDIA model started from the Claude Code page), by account and by model.</li>
        <li>An account both apps used shows in each section with that app's numbers only, and an <b>also OpenCode</b> or <b>also Claude Code</b> mark.</li>
        <li>A Claude API account you added shows in both sections when OpenCode used it, marked <b>OpenCode Harbor</b>: it is not your Claude subscription.</li>
      </ul>
      <p>When a model runs out of quota, OpenCode tells you which other models still have quota. You switch with <code>/models</code>. Nothing switches automatically.</p>
    </>
  ),
  limits: (
    <>
      <p>Gemini limits are per Google Cloud project and per model:</p>
      <ul>
        <li><b>Requests / input tokens per minute</b> (RPM, TPM): refill every minute. OpenCode waits and retries by itself.</li>
        <li><b>Requests per quota day</b> (RPD): refills once a day at midnight Pacific time. When it runs out, the account is blocked until then.</li>
      </ul>
      <p>Claude and OpenAI report their per-minute limits on every response, so their bars fill from the first request. A <b>spend cap</b> (Claude) or <b>no credit left</b> (OpenAI) blocks the account until you raise it in the provider's console.</p>
      <p>A bar appears only when the provider has reported the limit. Google does not let an API key ask for it: it arrives in the error once the limit is reached. You can always check it in <a className="link" href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer">AI Studio</a>.</p>
    </>
  ),
  byModel: <p>Requests, tokens and errors of every account added together, per provider model, in the selected period. The bar compares token use between models.</p>,
  byApp: <p>Which coding app sent the requests. The app is recognised from each request; requests logged before this existed show as Not recorded.</p>,
  messages: <p>Notifications about this account only: limits reached, recoveries, credential problems and changes. Mark them as read in Notifications.</p>,
  limitHistory: <p>Every time the provider rejected a request of this account for a limit, in the period shown.</p>,
  accounts: (
    <>
      <p><b>The one place to add things.</b> One account = one API key. Each provider has its own section in OpenCode's <code>/models</code>:</p>
      <ul>
        <li><b>Gemini</b> appears under <b>OCH - Gemini</b>. One key per Google Cloud project (quota belongs to the project).</li>
        <li><b>Claude</b> (Anthropic API key) appears under <b>Claude</b>.</li>
        <li><b>OpenAI / Codex</b> (OpenAI API key) appears under <b>OCH - OpenAI (Codex)</b>.</li>
        <li><b>OpenRouter</b> (OpenRouter API key): free models appear under <b>OCH - OpenRouter Free</b> and paid ones under <b>OCH - OpenRouter</b>. Limits belong to your OpenRouter user, so two keys of one user count as one account.</li>
      </ul>
      <p>Only API keys work. Claude Pro/Max and ChatGPT Plus/Pro subscriptions cannot be used here: their terms only allow their own apps.</p>
      <ul>
        <li><b>Add account</b>: enter the key, press <b>Load models</b> and tick every model you want. Each one becomes its own entry in OpenCode, named “account - model” (e.g. “Team Claude - Claude Haiku 4.5” and “Team Claude - Claude Sonnet 5”), sharing the key and its quota.</li>
        <li><b>Operations</b>: the dropdown on each row with everything you can do with that account.</li>
        <li><b>Add or remove models</b>: the models the key can use now, with the ones already in OpenCode ticked. Tick to add, untick to remove. A summary shows what changes. Also in <b>Edit</b>.</li>
        <li><b>Test</b>: checks the key works. <b>Quota</b>: limits and known values. <b>Edit</b>, <b>Disable</b> (hide it from OpenCode, keep its data), <b>Delete</b> (removes the account with its models, usage history, errors and limits; it cannot be undone).</li>
      </ul>
      <p>After any change, restart OpenCode to see it in <code>/models</code>.</p>
    </>
  ),
  accountForm: (
    <>
      <ul>
        <li><b>Provider</b>: Gemini (<a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">AI Studio</a>), Claude (<a className="link" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">Anthropic Console</a>) or OpenAI (<a className="link" href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">OpenAI Platform</a>). The key is stored encrypted.</li>
        <li><b>Project</b> (Gemini): the Google Cloud project of the key. <b>Tier</b>: <code>free</code> without billing, <code>paid</code> with billing. Claude and OpenAI are always billed per token.</li>
        <li><b>Load models</b>: asks the provider which models this key can use. Tick several to add each as its own model. The name you give is what you pick in <code>/models</code>.</li>
      </ul>
      <p>Free Gemini tier: Google may use prompts to improve its products. Use accounts you legitimately own.</p>
    </>
  ),
  quota: <p>Limits of this account per model. "provider" means the provider reported it, "configured" means you entered it. Enter a value from AI Studio to see percentages, or leave it empty to remove yours.</p>,
  addModel: <p>The list comes from the provider with this account's key. Every ticked model uses the same key and shares its quota. Context and output limits come from the provider or the public models.dev catalogue. For a model neither knows, enter them (they are model limits, not quota). Unticking a model removes it from OpenCode and deletes its usage, errors and limits; to keep them, disable it on the Models page instead.</p>,
  claude: <p>The shortcut opens Claude Code in its own terminal window (not the Claude desktop app) that uses the chosen model and your API key for it. Free models have small daily limits and may handle files and commands worse than Claude. Subscription models never go through this app.</p>,
  autoSwitch: (
    <>
      <p><b>OpenCode Harbor Autoswitch</b> is a model of its own, not a setting of your accounts. While it is on, choosing it in OpenCode or Claude Code sends each request to your <b>free</b> accounts one after another: when one cannot answer (daily or per-minute limit, down, or key rejected), the same request goes to the next one, even of another provider.</p>
      <ul>
        <li><b>You decide each time:</b> pick Autoswitch to use the pool, or any other model to use one account only. Off, Autoswitch answers with an error that says it is off.</li>
        <li><b>Never paid:</b> only accounts marked <b>Free</b> take part.</li>
        <li><b>Stays put:</b> it keeps using the account that answers until that one is limited, so a conversation does not change model every turn.</li>
        <li><b>Honest numbers:</b> the failed try stays on the first account in Usage, the answer is counted on the one that gave it, and the reply names it in <code>x-och-routed-via</code>.</li>
        <li><b>Not moved mid-answer:</b> once an answer has started streaming it is not changed.</li>
      </ul>
      <p>Each account must be yours, with its own legitimate use: it helps you across <i>your</i> accounts and providers, it is not a reason to open more to get around a limit. Two keys from one Google project share one quota and are never listed as two.</p>
    </>
  ),
  codex: (
    <>
      <p>Codex is OpenAI's coding agent. Your own Codex, signed in with ChatGPT, talks to OpenAI directly, so it never goes through this app. What you see here comes from <b>hooks</b> that Codex runs, which you add with <code>och codex office install</code> and trust once with <code>/hooks</code>.</p>
      <ul>
        <li><b>Office</b>: each Codex session is a character, like Claude Code's.</li>
        <li><b>Plan limits</b>: how much of your 5-hour and weekly windows is used, read from Codex's own session file when a turn ends. That file's format is not official, so it may stop working after a Codex update.</li>
        <li><b>Tokens</b>: totals by model, counted once however many times they are reported.</li>
      </ul>
    </>
  ),
  models: (
    <>
      <p><b>Ready in</b> says whether OpenCode and Claude Code can use each one; Claude Code models are enabled on the Claude Code page. Every model OpenCode shows in <code>/models</code>, each bound to one account. <b>Section</b> is the group it appears under: OCH - Gemini, OCH - Claude, OCH - OpenAI (Codex), OCH - OpenRouter Free or OCH - OpenRouter.</p>
      <ul>
        <li><b>Display name</b>: the name you see in OpenCode and in the dashboard, always “account - model”. To change it, edit the account's display name.</li>
        <li><b>Capabilities</b>: tools, images (vision) and reasoning that OpenCode may use with it.</li>
        <li><b>Disable</b>: hides it from OpenCode without deleting it.</li>
        <li><b>Delete</b>: removes it from OpenCode and deletes its usage, errors and limits. It cannot be undone.</li>
      </ul>
      <p>To add a model, go to <a className="link" href="#accounts">Accounts</a>. Restart OpenCode after changes.</p>
    </>
  ),
  errors: (
    <>
      <p>Every request that reached the provider and failed. <b>Warnings</b> are limits: they clear when the provider refills them. <b>Errors</b> need attention, like a rejected key or a provider failure.</p>
      <p>Filter by account, model, level and period. <b>Clear all</b> in Notifications also empties this page.</p>
    </>
  ),
  notifications: (
    <>
      <p>Everything the app noticed: limits reached, quota warnings (80 % and 95 % of a known limit), recoveries, rejected keys and new accounts or models.</p>
      <p><b>Clear all</b> deletes the notifications and also resets the error counters per account and model, the limit history and each account's last error. Successful requests, tokens and active limit blocks are kept.</p>
      <p>Choose which kinds you get in <a className="link" href="#settings">Settings &gt; Notifications</a>.</p>
    </>
  ),
  office: (
    <>
      <p>One character per OpenCode session, with its look chosen by agent name. Point at one (or tap it) to see that name; subagents have a turquoise ↳ badge. Click it, or its button under the room, for account, model, tokens and quota; Esc closes. They react to what the agent is doing:</p>
      <ul>
        <li><b>At the PC</b>: working. Typing while it writes, reading the screen while it reads code, typing fast while it runs a command.</li>
        <li><b>At the drawer</b>: using a skill, then back to the PC.</li>
        <li><b>Yellow “!”</b>: waiting for your permission. <b>Yellow “?”</b>: waiting for your answer.</li>
        <li><b>Red bubble</b>: only the error code (429, 500...), or ERR without one. It goes away when the agent works again.</li>
        <li><b>Bar under it</b>: quota left of its model, the tightest limit; green, yellow from 80% used, red from 95%. Grey when no limit is known. Consumption is a local estimate.</li>
        <li><b>Zzz</b>: the account is blocked by the provider; it sleeps until it recovers.</li>
        <li><b>Done</b>: a break (coffee, plants, sofa, a chat), often keeping its cup; idle subagents also meet. Then it walks around now and then. Real work always interrupts the break.</li>
        <li><b>Leaving</b>: 2 minutes without use, or after OpenCode is closed. One out of quota stays asleep.</li>
      </ul>
      <p>The light of the room follows your clock: morning, day, evening and night.</p>
      <p>The <b>pet</b> sleeps while nobody works and hops when a turn is finished; untick it to hide it. Click it, or press <b>Look after it</b>, to see its mood, energy and fullness (the bars at the top of the screen, with its treats and bond days) and to pet it, give it a treat, play or let it rest with the buttons under the screen. On the screen the pointer is a white glove: move it over the pet to stroke it. In <b>Demo</b> the window shows a practice pet that you can wake up at any time and that this browser remembers (stars and all); your real pet is not touched. The pet in the room is the same one as in the window: it sleeps and wakes with it, a rested one wakes by itself after 5 to 20 minutes, and while awake it strolls, climbs on desks to nap, runs laps and chases its tail. <b>Play</b> lets you choose a minigame: <b>Fetch</b>, <b>Hide and seek</b>, <b>Bubbles</b>, <b>Disc</b> (throw it far, but it must catch it), <b>Catch</b> (treats fall, dodge the ducks), <b>Paws</b> (repeat the pattern) or <b>Brush</b> (rub the foam off). Each finished game is one play round that earns 1 to 3 stars by score, and stopping half way counts nothing. Under <b>Tricks</b> you teach it Sit, Spin, High five, Roll over or Bow by drawing a shape on the screen (two new tricks a day). Stroke the head, the cheeks (ticklish) or the body (belly rub) for different reactions. <b>Treat</b> lets you choose a food: its favourite is found by trying. While it sleeps you can <b>Tuck it in</b> or give <b>Warm milk</b> to recover faster, and when your team finishes a turn it hears a lullaby. With stars the <b>Shop</b> buys hats, neck wear, glasses, room themes and toys, a <b>Walk</b> every half hour can find presents, after 7 and 30 days together it can <b>Grow up</b> (you pick one of two looks), and <b>Photo</b> downloads a picture of the pet, named after it. Playing tires it: with no energy left it falls asleep for about half an hour. Treats come from finished work (turns, skills, recovered errors), up to 10 a day, never from tokens. It never gets sick, and nothing bad happens while you are away.</p>
      <p><b>Decorate room</b> shows the room without agents, with the things to add on the right by category: pick one (click it again or press Escape to put it away), take away what agents do not use and add things from any room, plus earned trophies, only where they block nobody. Press <b>Apply</b> to save.</p>
      <p><b>Weekly summary</b> makes pictures of your last 7 days, one for everyone and one per agent, that you can download and share.</p>
      <p>Pick the room with <b>Scene</b>. Open <b>Customize agents</b> to give each agent its own look, including any colour, and press <b>Apply</b>. Both are saved on this server.</p>
      <p><b>Sounds</b> (off by default) tell you when an agent needs you or a main session finishes. Keep this page open; after reloading, click once so the browser allows audio.</p>
      <p><b>Achievements and levels</b> reward work done, never tokens spent. Each agent levels up and unlocks new hair, accessories and rooms. This server counts them, also with the page closed, and stores only numbers per day, agent name and tool name. <b>Reset progress</b> erases them.</p>
      <p>The list has the agents OpenCode reports, your own ones too. One added to a single project appears after you use OpenCode there.</p>
      <p>Only states, IDs, agent, tool, skill and model names, token counts and error codes are ever shown: never prompts, code, paths or messages. The Live view shows what reaches this server; the Demo view runs only in your browser.</p>
    </>
  ),
  store: (
    <>
      <p>Agents, skills and MCP servers for OpenCode and Claude Code. Every search asks the source; nothing is saved here except what you install.</p>
      <ul>
        <li><b>Agents</b> and <b>skills</b> come from Anthropic (official) and from community collections on GitHub. Their names and folders are searched. GitHub allows a limited number of requests per hour.</li>
        <li><b>MCP servers</b> come from the official MCP Registry, which searches <b>names only</b>. Filters are applied to what it returns, and <b>Load more</b> reads further.</li>
        <li><b>Category</b> is the one the source publishes when it has one. Otherwise it is guessed from the words, so it can be wrong.</li>
        <li>Press a card to <b>review before installing</b>: the safety notes, what you have to fill in, every file or the exact text that will be written, and the license.</li>
        <li><b>Official</b> and <b>Community</b> say who published it. Neither means the code was reviewed.</li>
        <li><b>Copy for a model</b> puts a prompt and the files on your clipboard to ask Claude Code or OpenCode about them. <b>Import an edited copy</b> shows what would change before using it.</li>
        <li>Installing writes only to this app's own files. In Claude Code it is available when you start it with <code>och claude</code>.</li>
      </ul>
    </>
  ),
  installed: <><p>Choose where each item is used, edit its files or values, disable it without losing it, update it when the source has a newer version, or remove it. Changes apply the next time OpenCode or Claude Code start.</p><p><b>Own bundles</b> group agents and skills. A global bundle loads in every project; a project bundle writes its files only into the projects you add (inside the projects folder chosen in the installer), after showing them. Files that are not from OpenCode Harbor are never overwritten, and git ignores the ones written.</p></>,
  agents: (
    <>
      <p>Chat with <b>OpenCode</b> or <b>Claude Code</b> on this computer: pick up a session you started in the terminal or the desktop app, or start a new one, with your agents and your models (Autoswitch too).</p>
      <ul>
        <li>A small <b>runner</b> does the work on this computer. <code>och start</code> starts it (or <code>och runner start</code>). It runs its own OpenCode server, reachable only from this computer, and starts Claude Code when you write to a Claude session. It connects out to this dashboard: nothing new listens for other computers.</li>
        <li><b>Allowed folders</b> (the gear, only on the computer itself): the chat only opens these folders and the ones inside them.</li>
        <li><b>Chats and Projects</b> (the two buttons at the top): general chats are about anything and live in a folder of this app's own; projects are your allowed folders, each with its sessions under it (click a project to fold it, <b>+</b> starts a session there). <b>New session</b> asks for the folder: one of the list, or another one, which is added to the allowed folders when it is outside them (only on the computer itself).</li>
        <li><b>Models</b>: this app's first, then your own OpenCode providers. <b>Choose providers…</b> at the bottom of the list hides the ones you do not want here. For Claude Code, the models of your own Claude plan are listed too.</li>
        <li><b>Photos and documents</b>: the clip button, pasting or dropping files on the message box attaches them (up to 8, 6 MB in all). Files the agent writes, and file names in its answers, have a download button for the device you are on.</li>
        <li><b>Enter</b> sends, <b>Shift+Enter</b> starts a new line. A new session is named after what your first message asks for.</li>
        <li><b>Commands</b>: type <code>/</code> to pick one of OpenCode's or Claude Code's commands (yours, the project's and skills), or <code>/new</code>, <code>/compact</code>, and in OpenCode <code>/undo</code> and <code>/redo</code>. <code>!ls</code> runs a shell command in OpenCode (through Remote only if bypass is allowed there).</li>
        <li>A new conversation starts with the first model of the list. The page remembers OpenCode or Claude Code, the folder, the session, the model and the agent in this browser, so going to another page and back leaves everything as it was.</li>
        <li><b>Permissions</b>, next to the model: <b>Ask permissions</b> (you answer each one in the chat), <b>Accept edits</b> (file edits go through, commands are still asked), <b>Plan mode</b> (Claude Code only: it plans and changes nothing) and <b>Bypass permissions</b> (nothing is asked). For OpenCode the runner answers for you in the last two.</li>
        <li><b>Claude Code</b>: “Claude with your own plan” uses your claude.ai login and plan, as when you run <code>claude</code> in a terminal (no proxy); a model of this app or Autoswitch goes through the proxy. Store agents and MCP servers are loaded like with <code>och claude</code>.</li>
        <li><b>Delete</b> (bin next to a session): OpenCode sessions are deleted; Claude Code sessions only leave this list, Claude Code keeps its own file.</li>
        <li><b>Also through Remote</b>: off by default. Then <b>Always allow</b> is not offered, and <b>Bypass permissions</b> only if you allowed it too, on the computer.</li>
        <li>After changing accounts, models or the Store, the chat's OpenCode restarts by itself to read them, as soon as none of its sessions is working. <b>Restart OpenCode</b> at the bottom of the session list does it at once.</li>
      </ul>
    </>
  ),
  remote: (
    <>
      <p>Reach this dashboard from another computer or your phone, without opening ports or running commands.</p>
      <ul>
        <li><b>Turn on remote access</b>: this dashboard connects out to the OpenCode Harbor website and makes a <b>token</b>.</li>
        <li>On the website, paste the token and click <b>Connect</b>. You then see this dashboard's sign-in page, and your password is still needed.</li>
        <li><b>New token</b>, <b>Turn off</b> or changing the website address signs out everyone connected from outside, and their browser goes back to the website. Your session here stays.</li>
        <li>Opened from outside, the dashboard has no Remote tab in Settings: it is managed only on this computer. Signing out there also leaves the website's connection.</li>
        <li>The connection is encrypted between your browser and the website, and between the website and this computer. The website (Cloudflare) passes your pages along without keeping them.</li>
        <li>On a phone you can add the dashboard to the home screen once you are connected: tap <b>Install app</b> (the download arrow in the header), or do it yourself (Android: browser menu, <b>Install app</b>; iPhone: <b>Share</b>, <b>Add to Home Screen</b>). It opens full screen, but it is still this page loaded through the website, so it needs your computer on.</li>
        <li>Only the dashboard is reachable. The model proxy that OpenCode and Claude Code use stays on this computer.</li>
      </ul>
    </>
  ),
  settings: <p>Most values come from the <code>.env</code> file and change only by running <code>och setup</code>. The OpenCode and notification options below are saved here.</p>,
  server: (
    <ul>
      <li><b>Listen host / port</b>: where the proxy runs, reachable only from this computer.</li>
      <li><b>URL OpenCode uses</b>: the address written in OpenCode's config.</li>
      <li><b>HTTP status for daily/monthly limits</b>: 403 shows the message at once, while 429 would make OpenCode retry.</li>
    </ul>
  ),
  opencode: (
    <ul>
      <li><b>Sync now</b>: rewrites the OpenCode config with your current models (WSL and Windows copies). Restart OpenCode afterwards.</li>
      <li><b>Config file name</b> and <b>format</b>: leave the defaults unless you know you need another.</li>
    </ul>
  ),
  notificationSettings: <p><b>Thresholds</b>: warn when an account reaches these percentages of a known limit. <b>Keep logs</b>: events and failed requests are deleted after 7 days unless you choose 30 days, or clearing them every time the app starts. <b>Notify me about</b>: untick a kind to stop receiving it.</p>,
  backup: <p>Downloads an encrypted copy of accounts, models, limits, usage and notifications. It can only be restored with the same <code>OCH_MASTER_KEY</code> (<code>och restore &lt;file&gt;</code>).</p>,
}
