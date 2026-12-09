// Plans how Claude Code is started against the proxy: environment variables of that one process, and for the Office
// a settings file of our own. No file of Claude Code is read or changed, and the token is never written (ADR-027/028).
import { HOOK_EVENTS } from './claude-hook.mjs'

export const CLIENT_HEADER = 'X-OCH-Client: claude-code'
const SECTION = 'Claude'
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']

/** Splits our own options (--account, --model, --dir) from the ones for Claude Code. After `--` everything is Claude's. */
export function parseArgs(args) {
  const own = { account: null, model: null, dir: null, rest: [] }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') { own.rest.push(...args.slice(i + 1)); break }
    const m = /^--(account|model|dir)(?:=(.*))?$/.exec(args[i])
    if (m) own[m[1]] = m[2] ?? args[++i] ?? ''
    else own.rest.push(args[i])
  }
  return own
}

/** Chooses one account and its models. It never picks between accounts on its own (rule 1). */
export const AUTOSWITCH = 'och-autoswitch'

export function choose(aliases, { account = null, model = null, bridge = false, autoswitch = false } = {}) {
  if (model === AUTOSWITCH || model === 'ocm-autoswitch') {   // the id before the rename keeps working for saved shortcuts   // the virtual model that uses the free accounts one after another (backend/services/autoswitch.py)
    if (!autoswitch) return { error: 'OpenCode Harbor Autoswitch is turned off. Turn it on in the dashboard (Settings > Free accounts), or choose a model of one account.' }
    const main = { alias_id: AUTOSWITCH, display_name: 'OpenCode Harbor Autoswitch', context_limit: 128000 }
    return { account: 'free accounts (Autoswitch)', main, families: Object.fromEntries(FAMILIES.map((f) => [f, AUTOSWITCH])), bridged: true }
  }
  // A model of another provider is only used when it is named and the translation is on: one model for everything.
  const other = model === null ? null : aliases.find((a) => a.alias_id === model && a.enabled && a.section !== SECTION)
  if (other) {
    if (!bridge || other.claude_code === 'off') return { error: `'${model}' is not enabled for Claude Code. Enable it on the Claude Code page of the dashboard.` }
    if (account !== null && account.toLowerCase() !== other.account_name.toLowerCase()) return { error: `'${model}' does not belong to account '${account}'.` }
    return { account: other.account_name, main: other, families: Object.fromEntries(FAMILIES.map((f) => [f, other.alias_id])), bridged: true }
  }
  const claude = aliases.filter((a) => a.section === SECTION && a.enabled)
  if (!claude.length) return { error: 'There is no enabled Claude model. Add a Claude account with an API key in the dashboard first.' }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  let pool = claude
  if (model !== null) {
    const found = claude.find((a) => a.alias_id === model)
    if (!found) return { error: `No enabled Claude model '${model}'. Available: ${claude.map((a) => a.alias_id).join(', ')}` }
    pool = claude.filter((a) => a.account_id === found.account_id)
  }
  if (account !== null) {
    pool = pool.filter((a) => same(a.account_name, account))
    if (!pool.length) return { error: `No Claude model for account '${account}'.` }
  }
  const names = [...new Set(pool.map((a) => a.account_name))]
  if (new Set(pool.map((a) => a.account_id)).size > 1) {
    return { error: `Several Claude accounts: choose one with --account (${names.join(', ')}).` }
  }
  const family = (name) => pool.find((a) => a.upstream_model.includes(name))
  const main = model !== null ? pool.find((a) => a.alias_id === model) : family('sonnet') ?? family('opus') ?? pool[0]
  const families = Object.fromEntries(FAMILIES.map((f) => [f, (main.upstream_model.includes(f) ? main : family(f) ?? main).alias_id]))
  return { account: main.account_name, main, families }
}

/** The environment for the Claude Code process. */
export function claudeEnv(base, { url, token, choice }) {
  const env = { ...base }
  delete env.ANTHROPIC_API_KEY   // a personal key must not travel to the proxy
  const headers = (base.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n').filter((h) => h && !/^x-(och|fam)-client:/i.test(h))
  Object.assign(env, {
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_AUTH_TOKEN: token,
    ANTHROPIC_MODEL: choice.main.alias_id,
    ANTHROPIC_SMALL_FAST_MODEL: choice.families.haiku,
    ANTHROPIC_CUSTOM_HEADERS: [...headers, CLIENT_HEADER].join('\n'),
    CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(choice.main.context_limit),
  })
  for (const [family, alias] of Object.entries(choice.families)) env[`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`] = alias
  return env
}

/** The same for a Claude Code on Windows whose app lives in WSL: each hook runs inside the distribution. The script is
 *  one quoted argument. */
export function windowsOfficeSettings(distro, node, script) {
  const safe = [distro, node, script].every((v) => /^[A-Za-z0-9_./ -]+$/.test(v))
  if (!safe) return null
  // PowerShell, not Git Bash: it is always there, also where Git is missing or broken.
  const hook = { type: 'command', shell: 'powershell', command: `wsl.exe -d "${distro}" -- bash -c "exec '${node}' '${script}'"`, async: true, timeout: 20 }
  return { hooks: Object.fromEntries(HOOK_EVENTS.map((event) => [event, [{ hooks: [hook] }]])) }
}

/** Adds the MCP servers installed from the Store, next to the user's own. `=` keeps the option from taking what follows. */
export function mcpArgs(file, text) {
  try { return Object.keys(JSON.parse(text).mcpServers ?? {}).length ? [`--mcp-config=${file}`] : [] } catch { return [] }
}

/** Adds the skills and agents installed from the Store: a plugin folder of ours, only for this run. */
export function pluginArgs(dir, exists) {
  return exists(`${dir}/.claude-plugin/plugin.json`) ? [`--plugin-dir=${dir}`] : []
}

export const DELEGATE_MARK = '<!-- written by och: claude delegate -->'

/** A skill for the user's own Claude Code: ask one of the dashboard's models something, from a normal session. */
export function delegateSkill(node, script) {
  const run = `"${node.replaceAll('\\', '/')}" "${script.replaceAll('\\', '/')}" claude`
  return `---
name: ask-other-model
description: Ask a model from OpenCode Harbor (Gemini, OpenRouter, OpenAI or another Claude account) for a second opinion or a task. Use only when the user explicitly asks for another model.
---
${DELEGATE_MARK}

# Ask another model

Only do this when the user asked for it in this conversation. Never use it on your own, and never to get around a limit.

1. See what is available: \`${run} models\`
2. If the user did not say which model, ask them. Do not pick one yourself.
3. Send the question on standard input. The other model sees nothing of this conversation, so include what it needs,
   and nothing secret (no keys, no .env contents):

\`\`\`bash
${run} --model MODEL_ID -p <<'QUESTION'
(the question, with the relevant text)
QUESTION
\`\`\`

4. Report its answer as that model's opinion, and check it before acting on it. If it fails, say why; do not try another model.
`
}

/** Settings for `claude --settings`: they add our Office hook to this run, next to the user's own hooks. */
export function officeSettings(node, script) {
  const quoted = (v) => `"${v.replaceAll('\\', '/')}"`
  const hook = { type: 'command', command: `${quoted(node)} ${quoted(script)}`, async: true, timeout: 10 }
  return { hooks: Object.fromEntries(HOOK_EVENTS.map((event) => [event, [{ hooks: [hook] }]])) }
}
