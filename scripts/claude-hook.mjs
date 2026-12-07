// Claude Code hook of OC Manager: tells the local Office tab what a session is doing (ADR-028).
// Claude Code runs it once per event, in the background, with the event as JSON on stdin.
//
// Privacy: everything outgoing is built field by field. Only states, ids, agent/tool/skill/model names and an error
// code are read: never prompts, titles, arguments, output, paths, messages or keys.
// Safety: it prints nothing and always exits 0, so it can never block or change what Claude Code does.
import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ID = /^[A-Za-z0-9_-]{1,64}$/
const NAME = /^[A-Za-z0-9_.:-]{1,48}$/
const SKILL = /^[A-Za-z0-9_.:-]{1,64}$/
const MODEL = /^(?=.{1,96}$)[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*)?$/
// Claude Code's tool names as the Office knows them (they decide the animation).
const TOOLS = { Read: 'read', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Write: 'write', Bash: 'bash',
  PowerShell: 'shell', Grep: 'grep', Glob: 'glob', WebFetch: 'webfetch', WebSearch: 'websearch', Task: 'task', Agent: 'task',
  TodoWrite: 'todowrite' }
const ERRORS = { rate_limit: 429, authentication_failed: 401, billing_error: 402, invalid_request: 400,
  model_not_found: 404, server_error: 500 }

const named = (v, re) => (typeof v === 'string' && re.test(v) ? v : undefined)
const agentName = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 32) || undefined : undefined)

/** The Office events for one hook input. `env` only matters for the model chosen by `oc-manager claude`. */
export function eventsFor(input, env = {}) {
  const main = named(input?.session_id, ID)
  if (!main) return []
  const sub = named(input.agent_id, ID)
  const session = sub ? `${main.slice(0, 36)}_${sub.slice(0, 27)}` : main
  const base = { session, ...(sub ? { parent: main } : {}), agent: agentName(input.agent_type) ?? 'claude' }
  const ev = (type, extra = {}) => ({ ...base, type, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) })
  const model = () => {
    const id = named(input.model, MODEL) ?? named(env.ANTHROPIC_MODEL, MODEL)
    return id ? [ev('usage', { provider: 'fam-claude', model: id })] : []
  }
  const tool = input.tool_name
  const known = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : named(tool, NAME)

  switch (input.hook_event_name) {
    case 'SessionStart':
      return [ev('session.start'), ...model()]
    case 'UserPromptSubmit':
      return [ev('busy')]
    case 'PreToolUse':
      if (tool === 'AskUserQuestion') return [ev('wait.question')]
      // Of all the arguments, only the skill's name is ever read.
      if (tool === 'Skill') return [ev('skill.start', { skill: named(input.tool_input?.skill, SKILL) })]
      return [ev('tool.start', { tool: known })]
    case 'PostToolUse':
    case 'PostToolUseFailure':
      if (tool === 'AskUserQuestion') return [ev('wait.done')]
      return [ev('wait.done'), ev(tool === 'Skill' ? 'skill.end' : 'tool.end')]
    case 'PermissionRequest':
      return [ev('wait.permission')]
    case 'SubagentStart':
      return sub ? [ev('session.start'), ev('busy')] : []
    case 'SubagentStop':
      return sub ? [ev('idle'), ev('session.end')] : []
    case 'Stop':
      return [ev('idle')]
    case 'StopFailure':
      return [ev('error', { code: ERRORS[input.error] ?? 'ERR' })]
    case 'SessionEnd':
      return [ev('session.end')]
    default:
      return []
  }
}

export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'PermissionRequest', 'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd']

/** OCM_X, or FAM_X as it was called before 0.4.0 (launchers saved by an older version still set those). */
export const envOf = (env, name) => env[`OCM_${name}`] ?? env[`FAM_${name}`]

export async function report(input, env = process.env) {
  const token = envOf(env, 'API_TOKEN'), office = envOf(env, 'OFFICE_URL')
  if ((envOf(env, 'OFFICE') || '').toLowerCase() === 'off' || !office || !token) return
  const url = new URL(office)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return  // the token only goes to this computer
  const now = Date.now()
  const events = eventsFor(input, env).map((e, seq) => ({ seq, ts: now, ...e }))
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
  await report(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {}).finally(() => process.exit(0))
}
