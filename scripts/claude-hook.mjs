// Claude Code hook of OpenCode Harbor: tells the local Office tab what a session is doing (ADR-028).
// Claude Code runs it once per event, in the background, with the event as JSON on stdin.
//
// Privacy: everything outgoing is built field by field. Only states, ids, agent/tool/skill/model names and an error
// code are read: never prompts, titles, arguments, output, paths, messages or keys. With `--official` (the plugin for
// the user's own Claude Code, see claude-office-plugin.mjs) it also sums the token counts of the session's transcript
// when a turn ends: of each line only the message id, the model and the `usage` numbers are kept, nothing else.
// Safety: it prints nothing and always exits 0, so it can never block or change what Claude Code does.
import { randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ID = /^[A-Za-z0-9_-]{1,64}$/
export const NAME = /^[A-Za-z0-9_.:-]{1,48}$/
export const SKILL = /^[A-Za-z0-9_.:-]{1,64}$/
export const MODEL = /^(?=.{1,96}$)[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*)?$/
// Claude Code's tool names as the Office knows them (they decide the animation).
const TOOLS = { Read: 'read', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Write: 'write', Bash: 'bash',
  PowerShell: 'shell', Grep: 'grep', Glob: 'glob', WebFetch: 'webfetch', WebSearch: 'websearch', Task: 'task', Agent: 'task',
  TodoWrite: 'todowrite' }
const ERRORS = { rate_limit: 429, authentication_failed: 401, billing_error: 402, invalid_request: 400,
  model_not_found: 404, server_error: 500, overloaded: 529 }

export const named = (v, re) => (typeof v === 'string' && re.test(v) ? v : undefined)
export const agentName = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 32) || undefined : undefined)

/** The provider name of the user's own Claude Code on their subscription (its tokens are counted in Usage). */
export const SUBSCRIPTION = 'claude-subscription'

/** The Office events for one hook input. `env` only matters for the model chosen by `och claude`. `official`
 *  is for the user's own Claude Code: { provider, usage(path) -> Map(model -> tokens) } for the turns that end. */
export function eventsFor(input, env = {}, official = null) {
  const main = named(input?.session_id, ID)
  if (!main) return []
  const sub = named(input.agent_id, ID)
  const session = sub ? `${main.slice(0, 36)}_${sub.slice(0, 27)}` : main
  // Claude is the provider, not the agent. Like OpenCode, the main conversation is `build`, or `plan` while in plan
  // mode; one started with --agent, and every subagent, goes by its own type.
  const agent = agentName(input.agent_type) ?? (sub ? 'subagent' : input.permission_mode === 'plan' ? 'plan' : 'build')
  const base = { session, ...(sub ? { parent: main } : {}), agent }
  const ev = (type, extra = {}) => ({ ...base, type, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) })
  const model = () => {
    const id = named(input.model, MODEL) ?? named(env.ANTHROPIC_MODEL, MODEL)
    return id ? [ev('usage', { provider: official?.provider ?? 'fam-claude', model: id })] : []
  }
  // The tokens of the whole session so far, per model: the server keeps what is new since the last time.
  const spent = (file, subagent = false) => {
    if (!official?.usage || typeof file !== 'string') return []
    return [...official.usage(file, subagent)].map(([m, tokens]) => ev('usage', { provider: official.provider, model: m, tokens }))
  }
  // The model the session is answering with now, from the end of its transcript: the desktop app does not say it in
  // the hook input, and the first turn has no token totals until it ends. No tokens: nothing is counted from it.
  const latest = () => {
    const file = sub ? input.agent_transcript_path : input.transcript_path
    const id = official?.model && typeof file === 'string' ? official.model(file) : null
    return id ? [ev('usage', { provider: official.provider, model: id })] : []
  }
  const tool = input.tool_name
  const known = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : named(tool, NAME)

  switch (input.hook_event_name) {
    case 'SessionStart':
      // A resumed session already has turns: its model and tokens show at once, not after the next answer.
      return [ev('session.start'), ...model(), ...spent(input.transcript_path)]
    case 'UserPromptSubmit':
      // The model and tokens so far, also for a session that was open before the plugin loaded (it never saw
      // SessionStart). The totals are sent again at every Stop; the server only keeps what is new.
      if (official?.usage) {
        const so = spent(input.transcript_path)
        return [ev('busy'), ...(so.length ? so : [...model(), ...latest()].slice(0, 1))]
      }
      return [ev('busy'), ...model()]
    case 'PreToolUse':
      if (tool === 'AskUserQuestion') return [ev('wait.question')]
      // Of all the arguments, only the skill's name is ever read.
      if (tool === 'Skill') return [ev('skill.start', { skill: named(input.tool_input?.skill, SKILL) })]
      return [ev('tool.start', { tool: known }), ...latest()]
    case 'PostToolUse':
    case 'PostToolUseFailure':
      if (tool === 'AskUserQuestion') return [ev('wait.done')]
      return [ev('wait.done'), ev(tool === 'Skill' ? 'skill.end' : 'tool.end')]
    case 'PermissionRequest':
      return [ev('wait.permission')]
    case 'SubagentStart':
      return sub ? [ev('session.start'), ev('busy')] : []
    case 'SubagentStop':
      return sub ? [...spent(input.agent_transcript_path, true), ev('idle'), ev('session.end')] : []
    case 'Stop':
      return [...spent(input.transcript_path), ev('idle')]
    case 'StopFailure':
      // The turn ended on an API error (a rate or usage limit, a bad key…): the agent stops working, says why, and
      // leaves the office later like one that finished. Only the error's kind is read, never its details.
      return [ev('error', { code: ERRORS[input.error] ?? 'ERR' }), ev('idle')]
    case 'SessionEnd':
      return [ev('session.end')]
    default:
      return []
  }
}

export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'PermissionRequest', 'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd']

/** OCH_X, or OCM_X (before the rename to OpenCode Harbor), or FAM_X (before 0.4.0): launchers saved by an older version
 *  still set those. */
export const envOf = (env, name) => env[`OCH_${name}`] ?? env[`OCM_${name}`] ?? env[`FAM_${name}`]

/** Token counts of a transcript (JSON lines), per model. A message is written several times while it streams: the
 *  last copy of each id counts. Only lines with usage numbers are parsed; their text is never kept. */
export function usageOf(text, { subagent = false } = {}) {
  const byId = new Map()
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue
    let entry
    try { entry = JSON.parse(line) } catch { continue }
    // A subagent's messages may also be in the main transcript: they count for the subagent, from its own file.
    if (!subagent && entry?.isSidechain === true) continue
    const m = entry?.message
    const model = named(m?.model, MODEL), u = m?.usage
    if (!model || model === '<synthetic>' || typeof m.id !== 'string' || !u || typeof u !== 'object') continue
    byId.set(m.id, { model, u })
  }
  const n = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0)
  const out = new Map()
  for (const { model, u } of byId.values()) {
    const t = out.get(model) ?? { input: 0, output: 0, reasoning: 0, cached: 0 }
    t.input += n(u.input_tokens) + n(u.cache_creation_input_tokens)
    t.output += n(u.output_tokens)
    t.cached += n(u.cache_read_input_tokens)
    out.set(model, t)
  }
  return out
}

/** The model of the last answer in a transcript's text (its last lines), or null. */
export function lastModelOf(text) {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line.includes('"assistant"') || !line.includes('"model"')) continue
    let entry
    try { entry = JSON.parse(line) } catch { continue }
    const model = named(entry?.message?.model, MODEL)
    if (model && model !== '<synthetic>') return model
  }
  return null
}

/** A transcript path as this side sees it: C:\\... from WSL, /home/... from Windows (through \\wsl.localhost). */
export function localPath(file, platform = process.platform, distro = '') {
  if (platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(file)) return file.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/')
  if (platform === 'win32' && file.startsWith('/') && distro) return `\\\\wsl.localhost\\${distro}${file.replaceAll('/', '\\')}`
  return file
}

const MAX_TRANSCRIPT = 256 * 1024 * 1024
const TAIL = 512 * 1024
function readLastModel(file, distro) {
  let fd
  try {
    const local = localPath(file, process.platform, distro)
    if (path.basename(local).slice(-6) !== '.jsonl') return null
    const size = statSync(local).size, length = Math.min(size, TAIL), buf = Buffer.alloc(length)
    fd = openSync(local, 'r')
    readSync(fd, buf, 0, length, size - length)
    return lastModelOf(buf.toString('utf8'))
  } catch { return null } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* closed */ } }
}
function readUsage(file, distro, subagent) {
  try {
    const local = localPath(file, process.platform, distro)
    if (path.basename(local).slice(-6) !== '.jsonl' || statSync(local).size > MAX_TRANSCRIPT) return new Map()
    return usageOf(readFileSync(local, 'utf8'), { subagent })
  } catch { return new Map() }
}

/** The settings of the user's own Claude Code, from this app's .env. None when `och claude` started the session:
 *  its own hook reports it (and its tokens go through the proxy, which counts them already). */
export function officialSettings(env, envText) {
  if (envOf(env, 'OFFICE_URL')) return null
  const file = Object.fromEntries(envText.split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  const token = envOf(file, 'API_TOKEN')
  if (!token) return null
  // A Claude Code pointed at another endpoint or an API key is not the subscription: shown, but its tokens not counted.
  // The desktop app sets the official endpoint itself.
  let official = !env.ANTHROPIC_BASE_URL
  try { official ||= /(^|\.)anthropic\.com$/.test(new URL(env.ANTHROPIC_BASE_URL).hostname) } catch { /* not a URL */ }
  const subscription = official && !env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN
  return { token, office: `http://127.0.0.1:${envOf(file, 'PORT') || '8787'}/office/events`, off: envOf(file, 'OFFICE'),
    provider: subscription ? SUBSCRIPTION : 'claude-api', counts: subscription }
}

export async function report(input, env = process.env, official = null) {
  const token = official?.token ?? envOf(env, 'API_TOKEN'), office = official?.office ?? envOf(env, 'OFFICE_URL')
  if ((official?.off || '').toLowerCase() === 'off') return
  if ((envOf(env, 'OFFICE') || '').toLowerCase() === 'off' || !office || !token) return
  const url = new URL(office)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return  // the token only goes to this computer
  const now = Date.now()
  const events = eventsFor(input, env, official && { provider: official.provider, usage: official.counts ? official.usage : null, model: official.model }).map((e, seq) => ({ seq, ts: now, ...e }))
  if (!events.length) return
  // Each run is its own source, so no counter has to be kept between runs.
  await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ v: 1, client: 'claude-code', src: randomBytes(4).toString('hex'), events }),
  }).then((r) => r.arrayBuffer())
}

async function main() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const args = process.argv.slice(2)
  if (!args.includes('--official')) return report(input)
  const distro = args.includes('--distro') ? args[args.indexOf('--distro') + 1] ?? '' : ''
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let text = ''
  try { text = readFileSync(path.join(root, '.env'), 'utf8') } catch { return }
  const official = officialSettings(process.env, text)
  if (official) await report(input, process.env, { ...official, usage: (f, subagent) => readUsage(f, distro, subagent), model: (f) => readLastModel(f, distro) })
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {}).finally(() => process.exit(0))
}
