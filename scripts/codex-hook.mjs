// Codex hook of OpenCode Harbor: tells the local Office tab what a Codex session is doing and counts the tokens and plan
// limits of the user's own Codex on their ChatGPT plan. Codex runs it once per event, in the background, with the
// event as JSON on stdin (https://developers.openai.com/codex/hooks).
//
// Privacy, like claude-hook.mjs: everything outgoing is built field by field. Only states, ids, agent/tool/model names
// and numbers are read: never prompts, messages, tool arguments or output, paths or keys. When a turn ends it reads the
// last `token_count` entry at the end of the session file: of it only the token totals and the plan's usage percentages.
// Safety: it prints nothing (a bare `{}` for the events that expect JSON) and always exits 0.
import { randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentName, envOf, ID, localPath, named, NAME, officialSettings, SKILL } from './claude-hook.mjs'
import { sideOf } from './plan-side.mjs'

// Codex's tool names as the Office knows them (they decide the animation). Others are shown by their own name.
const TOOLS = { Bash: 'bash', exec_command: 'bash', shell: 'bash', local_shell: 'bash', apply_patch: 'edit', Edit: 'edit', Write: 'write',
  update_plan: 'todowrite', spawn_agent: 'task', Agent: 'task', web_search: 'websearch', view_image: 'read' }
const MODEL = /^(?=.{1,96}$)[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*)?$/

/** The provider name of the user's own Codex on their ChatGPT plan (its tokens are counted in Usage). */
export const CHATGPT_PLAN = 'chatgpt-subscription'

export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
  'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt', 'SessionEnd']
/** Events that must answer with JSON, even if it is empty. */
const ANSWERS = new Set(['Stop', 'SubagentStop'])
export const answerFor = (input) => (ANSWERS.has(input?.hook_event_name) ? '{}' : '')

const n = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

/** The Office events for one hook input. `official` is { provider, total(file) -> tokens | null } for the turns that end. */
export function eventsFor(input, official = null) {
  const main = named(input?.session_id, ID)
  if (!main) return []
  const sub = named(input.agent_id, ID)
  const session = sub ? `${main.slice(0, 36)}_${sub.slice(0, 27)}` : main
  const agent = agentName(input.agent_type) ?? (sub ? 'subagent' : input.permission_mode === 'plan' ? 'plan' : 'build')
  const base = { session, ...(sub ? { parent: main } : {}), agent }
  const ev = (type, extra = {}) => ({ ...base, type, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) })
  const model = () => {
    const id = named(input.model, MODEL)
    return id && official ? [ev('usage', { provider: official.provider, model: id })] : []
  }
  // The session's total so far, with the model in use: the server keeps what is new since the last report.
  const spent = (file) => {
    const id = named(input.model, MODEL)
    const tokens = official?.total && id && typeof file === 'string' ? official.total(file) : null
    return tokens ? [ev('usage', { provider: official.provider, model: id, tokens })] : []
  }
  const tool = input.tool_name
  const known = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : named(tool, NAME)

  switch (input.hook_event_name) {
    case 'SessionStart': return [ev('session.start'), ...model(), ...spent(input.transcript_path)]
    case 'UserPromptSubmit': return [ev('busy'), ...model()]
    case 'PreToolUse':
      // Of all the arguments, nothing is read.
      return [ev('tool.start', { tool: known })]
    case 'PostToolUse': return [ev('wait.done'), ev('tool.end')]
    case 'PermissionRequest': return [ev('wait.permission')]
    case 'SubagentStart': return sub ? [ev('session.start'), ev('busy')] : []
    case 'SubagentStop': return sub ? [ev('idle'), ev('session.end')] : []
    case 'Stop': return [...spent(input.transcript_path), ev('idle')]
    case 'Interrupt': return [ev('wait.done'), ev('idle')]
    case 'SessionEnd': return [ev('session.end')]
    default: return []
  }
}

/** The last `token_count` entry of a session file's text: the running token total and the plan limits, as numbers only.
 *  The format is Codex's own and not documented: anything that does not look right is left out. */
export function tokenCountOf(text) {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('token_count')) continue
    let entry
    try { entry = JSON.parse(lines[i]) } catch { continue }
    const p = entry?.payload
    if (p?.type !== 'token_count') continue
    const u = p.info?.total_token_usage
    // OpenAI counts cached tokens inside the input, and reasoning inside the output.
    const sums = u && typeof u === 'object'
      ? { input: Math.max(0, n(u.input_tokens) - n(u.cached_input_tokens)), output: n(u.output_tokens), reasoning: 0, cached: n(u.cached_input_tokens) }
      : null
    const total = sums && (sums.input || sums.output || sums.cached) ? sums : null
    const window = (w) => {
      const pct = w?.used_percent
      if (!Number.isFinite(pct) || pct < 0) return undefined
      const out = { used_percentage: Math.min(100, pct) }
      const at = Number.isFinite(w.resets_at) ? w.resets_at : Number.isFinite(w.resets_in_seconds) ? Math.floor(Date.now() / 1000) + w.resets_in_seconds : 0
      if (at > 0 && at < 1e11) out.resets_at = Math.floor(at)
      if (Number.isSafeInteger(w.window_minutes) && w.window_minutes > 0) out.window_minutes = w.window_minutes
      return out
    }
    const r = p.rate_limits ?? p.info?.rate_limits
    const limits = { five_hour: window(r?.primary), seven_day: window(r?.secondary) }
    if (!total && !limits.five_hour && !limits.seven_day) continue
    return { total,
      limits: limits.five_hour || limits.seven_day ? Object.fromEntries(Object.entries(limits).filter(([, v]) => v)) : null }
  }
  return null
}

const TAIL = 1024 * 1024
function readTail(file, distro) {
  let fd
  try {
    const local = localPath(file, process.platform, distro)
    if (path.basename(local).slice(-6) !== '.jsonl') return ''
    const size = statSync(local).size, length = Math.min(size, TAIL), buf = Buffer.alloc(length)
    fd = openSync(local, 'r')
    readSync(fd, buf, 0, length, size - length)
    return buf.toString('utf8')
  } catch { return '' } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* closed */ } }
}

/** The settings of the user's own Codex, from this app's .env. Codex with an API key or another endpoint is shown in the
 *  Office, but its tokens are not counted as the plan's. */
export function codexSettings(env, envText) {
  const base = officialSettings({ ...env, OCH_OFFICE_URL: undefined, OCM_OFFICE_URL: undefined, FAM_OFFICE_URL: undefined }, envText)
  if (!base) return null
  let plan = !env.OPENAI_API_KEY && !env.CODEX_API_KEY
  try { if (env.OPENAI_BASE_URL) plan &&= /(^|\.)(openai|chatgpt)\.com$/.test(new URL(env.OPENAI_BASE_URL).hostname) } catch { plan = false }
  return { token: base.token, office: base.office, off: base.off, provider: plan ? CHATGPT_PLAN : 'openai-api', counts: plan }
}

const post = (url, token, body) => fetch(url, {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1000),
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then((r) => r.arrayBuffer())

export async function report(input, official, distro = '') {
  if (!official || (official.off || '').toLowerCase() === 'off') return
  const url = new URL(official.office)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return  // the token only goes to this computer
  // One read of the end of the session file serves the tokens and the limits.
  let seen
  const read = (file) => (seen ??= tokenCountOf(readTail(file, distro)))
  const now = Date.now()
  const events = eventsFor(input, { provider: official.provider, total: official.counts ? (f) => read(f)?.total ?? null : null })
    .map((e, seq) => ({ seq, ts: now, ...e }))
  if (!events.length) return
  await post(url, official.token, { v: 1, client: 'codex', src: randomBytes(4).toString('hex'), events })
  if (input.hook_event_name === 'Stop' && typeof input.transcript_path === 'string' && !named(input.agent_id, ID)) {
    const limits = read(input.transcript_path)?.limits
    const side = sideOf(input.transcript_path)
    if (limits) await post(new URL('limits', url), official.token, { v: 1, app: 'codex', ...limits, ...(side ? { side } : {}) })
  }
}

async function main() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  let input = null
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* not ours */ }
  const answer = answerFor(input)
  if (answer) process.stdout.write(answer)
  if (!input) return
  const args = process.argv.slice(2)
  const distro = args.includes('--distro') ? args[args.indexOf('--distro') + 1] ?? '' : ''
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let text = ''
  try { text = readFileSync(path.join(root, '.env'), 'utf8') } catch { return }
  await report(input, codexSettings(process.env, text), distro)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {}).finally(() => process.exit(0))
}
