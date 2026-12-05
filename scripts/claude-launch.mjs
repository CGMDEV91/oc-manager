// Plans how Claude Code is started against the proxy: environment variables of that one process, and for the Office
// a settings file of our own. No file of Claude Code is read or changed, and the token is never written (ADR-027/028).
import { HOOK_EVENTS } from './claude-hook.mjs'

export const CLIENT_HEADER = 'X-FAM-Client: claude-code'
const SECTION = 'Claude'
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']

/** Splits our own options (--account, --model) from the ones for Claude Code. After `--` everything is Claude's. */
export function parseArgs(args) {
  const own = { account: null, model: null, rest: [] }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') { own.rest.push(...args.slice(i + 1)); break }
    const m = /^--(account|model)(?:=(.*))?$/.exec(args[i])
    if (m) own[m[1]] = m[2] ?? args[++i] ?? ''
    else own.rest.push(args[i])
  }
  return own
}

/** Chooses one account and its models. It never picks between accounts on its own (rule 1). */
export function choose(aliases, { account = null, model = null, bridge = false } = {}) {
  // A model of another provider is only used when it is named and the translation is on: one model for everything.
  const other = model === null ? null : aliases.find((a) => a.alias_id === model && a.enabled && a.section !== SECTION)
  if (other) {
    if (!bridge) return { error: `'${model}' is not a Claude model. Turn on 'Other providers in Claude Code' in the dashboard's Settings to use it.` }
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
  const headers = (base.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n').filter((h) => h && !/^x-fam-client:/i.test(h))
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

/** Adds the MCP servers installed from the Store, next to the user's own. `=` keeps the option from taking what follows. */
export function mcpArgs(file, text) {
  try { return Object.keys(JSON.parse(text).mcpServers ?? {}).length ? [`--mcp-config=${file}`] : [] } catch { return [] }
}

/** Adds the skills and agents installed from the Store: a plugin folder of ours, only for this run. */
export function pluginArgs(dir, exists) {
  return exists(`${dir}/.claude-plugin/plugin.json`) ? [`--plugin-dir=${dir}`] : []
}

/** Settings for `claude --settings`: they add our Office hook to this run, next to the user's own hooks. */
export function officeSettings(node, script) {
  const quoted = (v) => `"${v.replaceAll('\\', '/')}"`
  const hook = { type: 'command', command: `${quoted(node)} ${quoted(script)}`, async: true, timeout: 10 }
  return { hooks: Object.fromEntries(HOOK_EVENTS.map((event) => [event, [{ hooks: [hook] }]])) }
}
