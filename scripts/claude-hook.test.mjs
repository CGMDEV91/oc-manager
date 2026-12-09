import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { envOf, eventsFor, lastModelOf } from './claude-hook.mjs'

const SID = '11111111-2222-3333-4444-555555555555'
const input = (hook_event_name, extra = {}) => ({ session_id: SID, hook_event_name, cwd: '/home/SECRET', transcript_path: '/SECRET', ...extra })
const types = (events) => events.map((e) => e.type)

test('a turn: only names, states and codes leave', () => {
  const all = [
    input('SessionStart', { model: 'sonnet-a', session_title: 'SECRET' }),
    input('UserPromptSubmit', { prompt: 'SECRET' }),
    input('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'SECRET' } }),
    input('PostToolUse', { tool_name: 'Read', tool_response: 'SECRET' }),
    input('PreToolUse', { tool_name: 'Skill', tool_input: { skill: 'review', args: 'SECRET' } }),
    input('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'SECRET' } }),
    input('StopFailure', { error: 'rate_limit', error_details: 'SECRET', last_assistant_message: 'SECRET' }),
    input('Stop', { last_assistant_message: 'SECRET' }),
    input('SessionEnd'),
  ].flatMap((i) => eventsFor(i))
  assert.deepEqual(types(all), ['session.start', 'usage', 'busy', 'tool.start', 'wait.done', 'tool.end', 'skill.start',
    'wait.permission', 'error', 'idle', 'idle', 'session.end'])
  assert.equal(JSON.stringify(all).includes('SECRET'), false)
  assert.equal(all[3].tool, 'read')
  assert.equal(all[6].skill, 'review')
  assert.equal(all[8].code, 429)
  assert.equal(all[0].agent, 'build')
})

test('Claude is the provider, not the agent: build, plan, --agent and subagents by their type', () => {
  assert.equal(eventsFor(input('UserPromptSubmit', { permission_mode: 'default' }))[0].agent, 'build')
  assert.equal(eventsFor(input('UserPromptSubmit', { permission_mode: 'plan' }))[0].agent, 'plan')
  assert.equal(eventsFor(input('UserPromptSubmit', { agent_type: 'Reviewer' }))[0].agent, 'reviewer')
  assert.equal(eventsFor(input('SubagentStart', { agent_id: 'a1', permission_mode: 'plan' }))[0].agent, 'subagent')
})

test('own Claude Code: model and tokens show from the first prompt, also in a session opened before the plugin', () => {
  const official = { provider: 'claude-subscription', usage: () => new Map([['claude-opus-5-5', { input: 3, output: 2, reasoning: 0, cached: 1 }]]) }
  const [busy, usage] = eventsFor(input('UserPromptSubmit'), {}, official)
  assert.equal(busy.type, 'busy')
  assert.deepEqual([usage.type, usage.provider, usage.model, usage.tokens.output], ['usage', 'claude-subscription', 'claude-opus-5-5', 2])
  assert.deepEqual(types(eventsFor(input('SessionStart', { model: 'claude-opus-5-5' }), {}, official)), ['session.start', 'usage', 'usage'])
})

test('own Claude Code (desktop app too): the model shows during the first turn, from the transcript', () => {
  const official = { provider: 'claude-subscription', usage: () => new Map(), model: () => 'claude-opus-5-5' }
  const first = eventsFor(input('UserPromptSubmit'), {}, official)
  assert.deepEqual(first.map((e) => [e.type, e.provider, e.model, e.tokens]), [['busy', undefined, undefined, undefined], ['usage', 'claude-subscription', 'claude-opus-5-5', undefined]])
  const tool = eventsFor(input('PreToolUse', { tool_name: 'Read' }), {}, official)
  assert.deepEqual(types(tool), ['tool.start', 'usage'])
  assert.equal(tool[1].tokens, undefined)                                   // shown, never counted
  assert.deepEqual(types(eventsFor(input('PreToolUse', { tool_name: 'Read' }), {}, { ...official, model: () => null })), ['tool.start'])
  assert.deepEqual(types(eventsFor(input('PreToolUse', { tool_name: 'Read' }))), ['tool.start'])   // och claude: its own hook
})

test('the model of the last answer in a transcript', () => {
  const line = (model, extra = {}) => JSON.stringify({ type: 'assistant', message: { id: 'm', model, content: [{ type: 'text', text: 'SECRET' }] }, ...extra })
  assert.equal(lastModelOf([line('claude-sonnet-5-5'), line('claude-opus-5-5'), '{"type":"user"}', 'broken {"assistant" "model"'].join('\n')), 'claude-opus-5-5')
  assert.equal(lastModelOf([line('claude-opus-5-5'), line('<synthetic>')].join('\n')), 'claude-opus-5-5')
  assert.equal(lastModelOf('partial line cut at the start"}\n'), null)
  assert.equal(lastModelOf(line('bad model name with spaces; rm -rf')), null)
})

test('subagents are their own sessions under the main one', () => {
  const extra = { agent_id: 'agent-abc', agent_type: 'Explore' }
  const [start, busy] = eventsFor(input('SubagentStart', extra))
  assert.equal(start.session, `${SID}_agent-abc`)
  assert.equal(start.parent, SID)
  assert.equal(start.agent, 'explore')
  assert.equal(busy.type, 'busy')
  assert.deepEqual(types(eventsFor(input('SubagentStop', extra))), ['idle', 'session.end'])
  assert.ok(`${SID}_${'x'.repeat(60)}`.length > 64 && eventsFor(input('Stop', { agent_id: 'x'.repeat(60) }))[0].session.length === 64)
})

test('questions, odd input and unknown events', () => {
  assert.deepEqual(types(eventsFor(input('PreToolUse', { tool_name: 'AskUserQuestion' }))), ['wait.question'])
  assert.equal(eventsFor(input('PreToolUse', { tool_name: '/etc/passwd' }))[0].tool, undefined)
  assert.deepEqual(eventsFor(input('Notification')), [])
  assert.deepEqual(eventsFor({ session_id: '../x', hook_event_name: 'Stop' }), [])
  assert.deepEqual(eventsFor(null), [])
})

test('run as a hook: posts to this computer only, prints nothing, always exits 0', async () => {
  const got = []
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c
    got.push({ auth: req.headers.authorization, body: JSON.parse(body) }); res.end('{}')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const run = (env, stdin) => new Promise((resolve) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('./claude-hook.mjs', import.meta.url))], { env: { PATH: process.env.PATH, ...env } })
    let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => resolve({ code, out }))
    p.stdin.end(stdin)
  })
  const env = { OCH_OFFICE_URL: `http://127.0.0.1:${server.address().port}/office/events`, OCH_API_TOKEN: 't' }
  for (const [e, stdin] of [[env, JSON.stringify(input('Stop'))], [env, 'not json'], [{ ...env, OCH_OFFICE: 'off' }, JSON.stringify(input('Stop'))],
    [{ ...env, OCH_OFFICE_URL: 'http://example.com/office/events' }, JSON.stringify(input('Stop'))]]) {
    assert.deepEqual(await run(e, stdin), { code: 0, out: '' })
  }
  server.close()
  assert.equal(got.length, 1)
  assert.equal(got[0].auth, 'Bearer t')
  assert.equal(got[0].body.client, 'claude-code')
  assert.match(got[0].body.src, /^[0-9a-f]{8}$/)
})

test('reads the names from before the rename when the new ones are missing (launchers saved by an older version)', () => {
  assert.equal(envOf({ FAM_API_TOKEN: 'old' }, 'API_TOKEN'), 'old')
  assert.equal(envOf({ OCM_API_TOKEN: 'ocm', FAM_API_TOKEN: 'old' }, 'API_TOKEN'), 'ocm')
  assert.equal(envOf({ OCH_API_TOKEN: 'new', FAM_API_TOKEN: 'old' }, 'API_TOKEN'), 'new')
  assert.equal(envOf({}, 'OFFICE'), undefined)
})
