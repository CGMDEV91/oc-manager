// node --test scripts/office-plugin-v2.test.mjs
// The OpenCode 2 side of the Office plugin. The events below follow the ones OpenCode 2.4.5 sent in a real run
// (docs/research.md 8), with secrets put in every field the plugin must not read.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import plugin from '../backend/app/opencode_plugin/index.js'

const URL_ = 'http://127.0.0.1:8787/office/events'
const SECRET = 'SECRET refactor /home/someone/project'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const S1 = 'ses_db7f890a0ffeokYHhJW8M75FqD', S2 = 'ses_db7f7e745ffefoU0mrHvwooYCh'

/** A fake plugin context: events are pushed by the test into `ctx.event.subscribe()`. */
function start({ reply = () => new Response('{}'), env = {}, options = { url: URL_ }, agents = [] } = {}) {
  process.env.OCH_API_TOKEN = 'test-token'
  for (const k of ['OCH_OFFICE', 'OCM_OFFICE', 'OCM_API_TOKEN', 'FAM_OFFICE', 'FAM_API_TOKEN']) delete process.env[k]
  Object.assign(process.env, env)
  const requests = [], waiting = [], pending = []
  let subscribed = null
  globalThis.fetch = async (target, init) => { requests.push({ target, init, body: JSON.parse(init.body) }); return reply() }
  const ctx = {
    options,
    agent: { list: async () => ({ location: { directory: SECRET }, data: agents }) },
    event: {
      subscribe: ({ types, signal } = {}) => {
        subscribed = { types, signal }
        return {
          [Symbol.asyncIterator]: () => ({
            next: () => (signal?.aborted ? Promise.resolve({ done: true })
              : pending.length ? Promise.resolve({ value: pending.shift(), done: false })
              : new Promise((resolve) => { waiting.push(resolve); signal?.addEventListener('abort', () => resolve({ done: true })) })),
          }),
        }
      },
    },
  }
  const cleanup = plugin.setup(ctx)
  const send = async (type, data) => {
    const event = { id: `evt_${Math.random()}`, created: Date.now(), type, data, metadata: { secret: SECRET } }
    const w = waiting.shift()
    if (w) w({ value: event, done: false })
    else pending.push(event)
    await sleep(1)
  }
  const events = async () => { await sleep(400); return requests.flatMap((r) => r.body.events ?? []) }
  return { ctx, cleanup, send, events, requests, subscribed: () => subscribed }
}

const err = (type, status) => ({ type, message: SECRET, ...(status ? { status } : {}), response: { body: SECRET } })
const tools = (send, sid, call, name, input) => [
  () => send('session.tool.input.started', { sessionID: sid, assistantMessageID: 'msg_1', id: call, name }),
  () => send('session.tool.input.ended', { sessionID: sid, assistantMessageID: 'msg_1', id: call, text: JSON.stringify(input) }),
  () => send('session.tool.called', { sessionID: sid, assistantMessageID: 'msg_1', id: call, input, executed: false }),
]

test('subscribes only to what it needs and stops cleanly', async () => {
  const { cleanup, subscribed } = start()
  assert.equal(typeof cleanup, 'function')
  assert.ok(subscribed().types.includes('session.tool.called') && !subscribed().types.includes('session.text.delta'))
  cleanup()
  assert.equal(subscribed().signal.aborted, true)
})

test('maps a whole turn of OpenCode 2 and never lets text through', async () => {
  const { send, events, requests, cleanup } = start()
  // A session that was running before the plugin loaded has no "created" event.
  await send('session.inbox.enqueued', { sessionID: S1, item: { payload: { text: SECRET } } })
  await send('session.execution.started', { sessionID: S1 })
  await send('session.step.started', { sessionID: S1, assistantMessageID: 'msg_1', agent: 'build', model: { id: 'fake', providerID: 'fake' }, started: 1 })
  for (const step of tools(send, S1, 'call_1', 'read', { path: SECRET })) await step()
  await send('session.tool.success', { sessionID: S1, assistantMessageID: 'msg_1', id: 'call_1', content: [{ type: 'text', text: SECRET }], executed: false })
  for (const step of tools(send, S1, 'call_2', 'skill', { id: 'demo-skill', other: SECRET })) await step()
  await send('session.tool.failed', { sessionID: S1, assistantMessageID: 'msg_1', id: 'call_2', error: err('tool.execution') })
  await send('permission.asked', { id: 'per_1', sessionID: S1, action: 'read', resources: [SECRET], save: ['*'] })
  await send('permission.replied', { sessionID: S1, requestID: 'per_1', reply: 'reject' })
  await send('form.created', { form: { id: 'frm_1', sessionID: S1, title: SECRET, fields: [] } })
  await send('form.cancelled', { id: 'frm_1', sessionID: S1 })
  // A subagent: its session says who started it.
  for (const step of tools(send, S1, 'call_3', 'subagent', { agent: 'explore', prompt: SECRET })) await step()
  await send('session.created', { sessionID: S2, parentID: S1, agent: 'explore', title: SECRET, slug: 'cosmic-wolf', location: { directory: SECRET } })
  await send('session.tool.success', { sessionID: S1, assistantMessageID: 'msg_1', id: 'call_3', content: [{ type: 'text', text: SECRET }], executed: false })
  await send('session.execution.started', { sessionID: S2 })
  await send('session.execution.succeeded', { sessionID: S2 })
  await send('session.retry.scheduled', { sessionID: S1, assistantMessageID: 'msg_1', attempt: 2, at: 1, error: err('provider.rate-limit', 429) })
  await send('session.step.started', { sessionID: S1, assistantMessageID: 'msg_2', agent: 'build', model: { id: 'fake', providerID: 'fake' }, started: 2 })
  await send('session.execution.failed', { sessionID: S1, error: err('provider.auth', 401) })
  await send('session.execution.started', { sessionID: S1 })
  await send('session.execution.interrupted', { sessionID: S1, reason: 'user' })
  await send('session.deleted', { sessionID: S2 })
  const all = await events()
  assert.deepEqual(all.map((e) => e.type), ['session.start', 'busy', 'tool.start', 'tool.end', 'skill.start', 'skill.end',
    'wait.permission', 'wait.done', 'wait.question', 'wait.done', 'tool.start', 'session.start', 'tool.end', 'busy', 'idle',
    'error', 'busy', 'error', 'busy', 'idle', 'session.end'])
  // The agent of a turn is known from its first step on.
  assert.equal(all.find((e) => e.type === 'tool.start').agent, 'build')
  assert.equal(all.find((e) => e.type === 'tool.start').tool, 'read')
  assert.equal(all.find((e) => e.type === 'skill.start').skill, 'demo-skill')
  assert.deepEqual(all.filter((e) => e.session === S2 && e.type === 'session.start').map((e) => [e.parent, e.agent]), [[S1, 'explore']])
  assert.deepEqual(all.filter((e) => e.type === 'error').map((e) => [e.code, !!e.retry]), [[429, true], [401, false]])
  const allowed = ['seq', 'ts', 'type', 'session', 'parent', 'agent', 'tool', 'skill', 'code', 'retry']
  for (const e of all) for (const key of Object.keys(e)) assert.ok(allowed.includes(key), key)
  assert.deepEqual(all.map((e) => e.seq), all.map((_, i) => i + 1))
  assert.ok(!JSON.stringify(requests.map((r) => r.body)).includes('SECRET'))
  for (const r of requests) assert.equal(r.init.headers.authorization, 'Bearer test-token')
  cleanup()
})

test('reports the session totals with the model of its last step, never a path', async () => {
  const { send, events, cleanup } = start()
  const usage = (input, output, read = 0) => send('session.usage.updated', { sessionID: S1, cost: 0, tokens: { input, output, reasoning: 0, cache: { read, write: 1 } } })
  await send('session.step.started', { sessionID: S1, assistantMessageID: 'msg_1', agent: 'build', model: { id: 'gemini-flash', providerID: 'free-accounts' }, started: 1 })
  await usage(120, 30)
  await usage(120, 30)  // repeated: nothing new
  await usage(360, 90, 5)
  await send('session.step.started', { sessionID: S1, assistantMessageID: 'msg_2', agent: 'build', model: { id: '/home/someone/model.gguf', providerID: 'local' }, started: 2 })
  await usage(400, 100, 5)
  const all = (await events()).filter((e) => e.type === 'usage')
  assert.equal(all.length, 3)
  assert.deepEqual([all[0].provider, all[0].model, all[0].tokens], ['free-accounts', 'gemini-flash', { input: 121, output: 30, reasoning: 0, cached: 0 }])
  assert.deepEqual(all[1].tokens, { input: 361, output: 90, reasoning: 0, cached: 5 })
  assert.equal(all[2].model, undefined)
  assert.ok(!JSON.stringify(all).includes('someone'))
  cleanup()
})

test('reports the ids of the agents it can use, not their names or prompts', async () => {
  const agents = [{ id: 'build', name: 'Build', system: SECRET, hidden: false }, { id: 'Team/Lead', name: SECRET, hidden: false },
    { id: 'title', name: 'Title', hidden: true }]
  const { send, requests, cleanup } = start({ agents })
  await send('session.execution.started', { sessionID: S1 })
  await sleep(400)
  const listing = requests.find((r) => String(r.target) === 'http://127.0.0.1:8787/office/agents')
  assert.deepEqual(listing.body, { v: 1, agents: ['build', 'team-lead'] })
  assert.ok(!JSON.stringify(requests.map((r) => r.body)).includes('SECRET'))
  cleanup()
})

test('pings a working session until its turn ends, and stops pinging after cleanup', async () => {
  const { send, requests, cleanup } = start({ options: { url: URL_, pingMs: 100 } })
  const pings = () => requests.flatMap((r) => r.body.events ?? []).filter((e) => e.type === 'ping').length
  await send('session.execution.started', { sessionID: S1 })
  await sleep(450)
  assert.ok(pings() > 0)
  await send('session.execution.succeeded', { sessionID: S1 })
  await sleep(300)
  const after = pings()
  await sleep(350)
  assert.equal(pings(), after)
  await send('session.execution.started', { sessionID: S1 })
  cleanup()
  await sleep(200)   // a ping that was due just before cleanup may still be on its way
  const settled = pings()
  await sleep(350)
  assert.equal(pings(), settled)
})

test('never throws on odd events, and does nothing when switched off, without a token or for another computer', async () => {
  const { send, events, cleanup } = start()
  await send('session.tool.called', undefined)
  await send('session.execution.started', { sessionID: '../../etc' })
  await send('form.created', { form: null })
  await send('session.execution.failed', { sessionID: S1, error: null })
  assert.deepEqual((await events()).map((e) => [e.type, e.code]), [['session.start', undefined], ['error', 'ERR']])
  cleanup()
  assert.equal(start({ env: { OCH_OFFICE: 'off' } }).cleanup, undefined)
  assert.equal(start({ env: { OCH_API_TOKEN: '' } }).cleanup, undefined)
  assert.equal(start({ options: { url: 'http://example.com/office/events' } }).cleanup, undefined)
})

test('once OpenCode 2 reports, a call from the other line does nothing', async () => {
  const { cleanup } = start()
  assert.deepEqual(await plugin.server({}, { url: URL_ }), {})
  cleanup()
})
