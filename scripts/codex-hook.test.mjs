import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerFor, codexSettings, eventsFor, tokenCountOf } from './codex-hook.mjs'

const SID = '019a1111-2222-3333-4444-555555555555'
const input = (hook_event_name, extra = {}) => ({ session_id: SID, hook_event_name, cwd: '/home/SECRET', transcript_path: '/SECRET/rollout.jsonl', model: 'gpt-5.5-codex', ...extra })
const types = (events) => events.map((e) => e.type)
const official = { provider: 'chatgpt-subscription', total: () => ({ input: 100, output: 20, reasoning: 0, cached: 50 }) }

test('a turn: only names, states and numbers leave', () => {
  const all = [
    input('SessionStart', { source: 'startup' }),
    input('UserPromptSubmit', { prompt: 'SECRET' }),
    input('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'SECRET' } }),
    input('PostToolUse', { tool_name: 'Bash', tool_response: 'SECRET' }),
    input('PreToolUse', { tool_name: 'apply_patch', tool_input: { command: 'SECRET' } }),
    input('PermissionRequest', { tool_name: 'Bash', tool_input: { description: 'SECRET' } }),
    input('Stop', { last_assistant_message: 'SECRET' }),
    input('SessionEnd'),
  ].flatMap((i) => eventsFor(i, official))
  assert.deepEqual(types(all), ['session.start', 'usage', 'usage', 'busy', 'usage', 'tool.start', 'wait.done', 'tool.end',
    'tool.start', 'wait.permission', 'usage', 'idle', 'session.end'])
  assert.deepEqual(all.filter((e) => e.type === 'tool.start').map((e) => e.tool), ['bash', 'edit'])
  assert.ok(!JSON.stringify(all).includes('SECRET'))
  assert.ok(all.every((e) => e.agent === 'build' && e.session === SID))
  const tokens = all.find((e) => e.tokens)
  assert.deepEqual(tokens, { ...tokens, provider: 'chatgpt-subscription', model: 'gpt-5.5-codex', tokens: { input: 100, output: 20, reasoning: 0, cached: 50 } })
})

test('without the plan nothing is counted, and an unknown event or bad ids send nothing', () => {
  assert.deepEqual(types(eventsFor(input('Stop'), null)), ['idle'])
  assert.deepEqual(eventsFor(input('PreCompact')), [])
  assert.deepEqual(eventsFor({ ...input('Stop'), session_id: '../x' }), [])
  assert.deepEqual(eventsFor({ hook_event_name: 'Stop' }), [])
})

test('subagents are their own characters, with their parent', () => {
  const sub = { agent_id: 'agent-7', agent_type: 'Reviewer' }
  const start = eventsFor(input('SubagentStart', sub), official)
  assert.deepEqual(types(start), ['session.start', 'busy'])
  assert.equal(start[0].agent, 'reviewer')
  assert.equal(start[0].parent, SID)
  assert.deepEqual(types(eventsFor(input('SubagentStop', sub), official)), ['idle', 'session.end'])
  assert.deepEqual(eventsFor(input('SubagentStart'), official), [])   // no agent id: it is the main session
})

test('plan mode shows as the plan agent', () => {
  assert.equal(eventsFor(input('UserPromptSubmit', { permission_mode: 'plan' }))[0].agent, 'plan')
})

test('Stop and SubagentStop answer with empty JSON; the others print nothing', () => {
  assert.equal(answerFor(input('Stop')), '{}')
  assert.equal(answerFor(input('SubagentStop')), '{}')
  assert.equal(answerFor(input('PreToolUse')), '')
  assert.equal(answerFor(null), '')
})

const line = (payload) => JSON.stringify({ timestamp: '2026-12-09T10:00:00Z', type: 'event_msg', payload })
const counted = (extra = {}) => line({ type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 80, reasoning_output_tokens: 30, total_tokens: 1080 } },
  rate_limits: { primary: { used_percent: 12.5, window_minutes: 300, resets_at: 1796745000 }, secondary: { used_percent: 41, window_minutes: 10080, resets_in_seconds: 86400 } }, ...extra })

test('the last token_count gives the totals and the plan limits, and nothing else', () => {
  const text = [line({ type: 'agent_message', message: 'SECRET' }), counted(), line({ type: 'user_message', message: 'SECRET' })].join('\n')
  const got = tokenCountOf(text)
  assert.deepEqual(got.total, { input: 600, output: 80, reasoning: 0, cached: 400 })   // cached is inside the input
  assert.deepEqual(got.limits.five_hour, { used_percentage: 12.5, resets_at: 1796745000, window_minutes: 300 })
  assert.equal(got.limits.seven_day.used_percentage, 41)
  assert.equal(got.limits.seven_day.window_minutes, 10080)
  assert.ok(got.limits.seven_day.resets_at > 1.7e9)
  assert.ok(!JSON.stringify(got).includes('SECRET'))
})

test('a format that is not what it looks like is ignored', () => {
  assert.equal(tokenCountOf(''), null)
  assert.equal(tokenCountOf('not json token_count\n{"payload":{"type":"token_count"}}'), null)
  assert.equal(tokenCountOf(line({ type: 'token_count', info: { total_token_usage: { input_tokens: 'many' } } })), null)
  const old = tokenCountOf([counted(), line({ type: 'token_count', info: null, rate_limits: null })].join('\n'))
  assert.equal(old.total.output, 80)   // the newest entry says nothing: the one before is used
  assert.equal(tokenCountOf(counted({ rate_limits: { primary: { used_percent: -3 } } })).limits, null)
})

test('settings: the ChatGPT plan counts, an API key or another endpoint does not', () => {
  const envText = 'OCM_API_TOKEN=secret-token\nOCM_PORT=8787\n'
  assert.deepEqual(codexSettings({}, envText), { token: 'secret-token', office: 'http://127.0.0.1:8787/office/events', off: undefined, provider: 'chatgpt-subscription', counts: true })
  assert.equal(codexSettings({ OPENAI_API_KEY: 'k' }, envText).counts, false)
  assert.equal(codexSettings({ OPENAI_BASE_URL: 'https://example.org/v1' }, envText).provider, 'openai-api')
  assert.equal(codexSettings({}, ''), null)
})
