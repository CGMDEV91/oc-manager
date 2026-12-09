// node --test scripts/office-plugin.test.mjs (OpenCode 1; OpenCode 2 is in office-plugin-v2.test.mjs)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as mod from '../backend/app/opencode_plugin/index.js'

const URL_ = 'http://127.0.0.1:8787/office/events'
const SECRET = 'SECRET refactor /home/someone/project'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function start({ reply = () => new Response('{}'), env = {}, url = URL_, input = {}, pingMs } = {}) {
  process.env.OCH_API_TOKEN = 'test-token'
  for (const k of ['OCH_OFFICE', 'OCM_OFFICE', 'OCM_API_TOKEN', 'FAM_OFFICE', 'FAM_API_TOKEN']) delete process.env[k]
  Object.assign(process.env, env)
  const requests = []
  globalThis.fetch = async (target, init) => { requests.push({ target, init, body: JSON.parse(init.body) }); return reply() }
  const hooks = await mod.default.server(input, { url, pingMs })
  const send = async (type, properties) => hooks.event?.({ event: { type, properties } })
  const events = async () => { await sleep(400); return requests.flatMap((r) => r.body.events ?? []) }
  return { hooks, send, events, requests }
}
const tool = (status, name, extra = {}) => ({ part: { type: 'tool', sessionID: 'ses_1', callID: `c-${name}`, tool: name, state: { status, ...extra } } })

test('exports only the plugin and uses only the event hook', async () => {
  assert.deepEqual(Object.keys(mod), ['default'])
  assert.deepEqual(Object.keys(mod.default), ['id', 'setup', 'server'])
  const { hooks } = await start()
  assert.deepEqual(Object.keys(hooks), ['event'])
})

test('OpenCode 1.19.6 also calls setup, without an event stream: that does nothing and blocks nothing', async () => {
  const before = await start()
  assert.equal(mod.default.setup({ options: { url: URL_ }, agent: {}, event: undefined }), undefined)
  assert.equal(mod.default.setup(undefined), undefined)
  const { send, events } = await start()
  await send('session.status', { sessionID: 'ses_9', status: { type: 'busy' } })
  assert.deepEqual((await events()).filter((e) => e.session === 'ses_9').map((e) => e.type), ['busy'])
  assert.ok(before.hooks.event)
})

test('maps a whole turn and never lets text through', async () => {
  const { send, events, requests } = await start()
  await send('session.created', { info: { id: 'ses_1', agent: 'Build', title: SECRET, directory: SECRET } })
  await send('session.created', { info: { id: 'ses_2', parentID: 'ses_1', agent: 'explore' } })
  for (let i = 0; i < 3; i++) await send('session.status', { sessionID: 'ses_1', status: { type: 'busy' } })
  await send('message.part.updated', tool('pending', 'read'))
  await send('message.part.updated', tool('running', 'read', { input: { filePath: SECRET } }))
  await send('message.part.updated', tool('running', 'read', { input: { filePath: SECRET } }))
  await send('message.part.updated', tool('completed', 'read', { output: SECRET }))
  await send('message.part.updated', tool('completed', 'read', { output: SECRET }))
  await send('message.part.updated', tool('error', 'skill', { input: { name: 'git-release', other: SECRET }, error: SECRET }))
  await send('message.part.updated', { part: { type: 'text', sessionID: 'ses_1', text: SECRET } })
  await send('permission.asked', { sessionID: 'ses_1', patterns: [SECRET], metadata: { command: SECRET } })
  await send('permission.replied', { sessionID: 'ses_1', reply: 'once' })
  await send('question.asked', { sessionID: 'ses_1', questions: [SECRET] })
  await send('question.rejected', { sessionID: 'ses_1' })
  await send('session.status', { sessionID: 'ses_1', status: { type: 'retry', message: `429 ${SECRET}` } })
  await send('session.status', { sessionID: 'ses_1', status: { type: 'retry', message: `You have reached your usage limit ${SECRET}` } })
  await send('session.status', { sessionID: 'ses_1', status: { type: 'retry', message: 'Provider is overloaded' } })
  await send('session.status', { sessionID: 'ses_1', status: { type: 'busy' } })
  await send('session.error', { sessionID: 'ses_1', error: { name: 'APIError', data: { statusCode: 500, message: SECRET, responseBody: SECRET } } })
  await send('session.error', { sessionID: 'ses_1', error: { name: 'UnknownError', data: { message: SECRET } } })
  await send('session.status', { sessionID: 'ses_1', status: { type: 'idle' } })
  await send('session.idle', { sessionID: 'ses_1' })
  await send('session.error', { sessionID: 'ses_2', error: { name: 'MessageAbortedError', data: {} } })
  await send('session.deleted', { info: { id: 'ses_2' } })
  const all = await events()
  assert.deepEqual(all.map((e) => e.type), ['session.start', 'session.start', 'busy', 'tool.start', 'tool.end', 'skill.start',
    'skill.end', 'wait.permission', 'wait.done', 'wait.question', 'wait.done', 'error', 'error', 'error', 'busy', 'error', 'error', 'idle', 'idle', 'session.end'])
  assert.equal(all[0].agent, 'build')
  assert.equal(all[1].parent, 'ses_1')
  assert.equal(all.find((e) => e.type === 'tool.start').tool, 'read')
  assert.equal(all.find((e) => e.type === 'skill.start').skill, 'git-release')
  assert.deepEqual(all.filter((e) => e.type === 'error').map((e) => [e.code, !!e.retry]), [[429, true], [429, true], [529, true], [500, false], ['ERR', false]])
  const allowed = ['seq', 'ts', 'type', 'session', 'parent', 'agent', 'tool', 'skill', 'code', 'retry']
  for (const e of all) for (const key of Object.keys(e)) assert.ok(allowed.includes(key), key)
  assert.deepEqual(all.map((e) => e.seq), all.map((_, i) => i + 1))
  assert.ok(!JSON.stringify(requests.map((r) => r.body)).includes('SECRET'))
  for (const r of requests) {
    assert.equal(r.target, URL_)
    assert.equal(r.init.headers.authorization, 'Bearer test-token')
    assert.match(r.body.src, /^[0-9a-f]{8}$/)
    assert.ok(r.body.events.length <= 20)
  }
})

test('never throws, never waits for the network and stops trying when the server is down', async () => {
  const { send, requests } = await start({ reply: () => new Promise(() => {}) })
  const from = performance.now()
  for (let i = 0; i < 100; i++) await send('session.status', { sessionID: `s${i}`, status: { type: 'busy' } })
  await send('message.part.updated', undefined)
  await send('session.created', { info: null })
  assert.ok(performance.now() - from < 50)
  await sleep(300)
  assert.equal(requests.length, 1)  // one in flight at a time, so events keep their order

  const down = await start({ reply: () => { throw new Error('refused') } })
  for (let i = 0; i < 6; i++) {
    await down.send('session.status', { sessionID: `s${i}`, status: { type: 'busy' } })
    await sleep(200)
  }
  assert.equal(down.requests.length, 3)
})

test('reports the names of the agents it can use, and only the names', async () => {
  let asked = 0
  const agents = [{ name: 'build', native: true }, { name: 'Team/Lead', prompt: SECRET, description: SECRET }, { name: 'title', hidden: true }]
  const { send, events, requests } = await start({ input: { client: { app: { agents: async () => { asked++; return { data: agents } } } } } })
  assert.equal(asked, 0)  // not while loading
  await send('session.created', { info: { id: 'ses_1' } })
  await send('session.created', { info: { id: 'ses_2' } })
  await sleep(400)
  assert.equal(asked, 1)
  const listing = requests.find((r) => String(r.target) === 'http://127.0.0.1:8787/office/agents')
  assert.deepEqual(listing.body, { v: 1, agents: ['build', 'team-lead'] })
  assert.equal(listing.init.headers.authorization, 'Bearer test-token')
  assert.ok(!JSON.stringify(requests.map((r) => r.body)).includes('SECRET'))
})

test('adds up the tokens of a session and follows its model, never sending a path', async () => {
  const { send, events } = await start()
  const message = (id, input, output, model = 'm-one') => send('message.updated', { info: { id, sessionID: 'ses_1', role: 'assistant',
    providerID: 'free-accounts', modelID: model, path: { cwd: SECRET }, tokens: { input, output, reasoning: 0, cache: { read: 3, write: 1 } } } })
  await message('msg_1', 0, 0)
  await message('msg_1', 10, 2)
  await message('msg_1', 10, 2)  // repeated: nothing new
  await message('msg_2', 20, 4)
  await message('msg_3', 1, 1, '/home/someone/model.gguf')
  await send('message.updated', { info: { id: 'msg_4', sessionID: 'ses_1', role: 'assistant', providerID: 'Example AI - OnPremise', modelID: 'qwen-coder', tokens: {} } })
  const all = await events()
  assert.deepEqual(all.map((e) => e.type), ['usage', 'usage', 'usage', 'usage', 'usage'])
  assert.deepEqual([all[4].provider, all[4].model], ['Example AI - OnPremise', 'qwen-coder'])
  assert.deepEqual(all[2].tokens, { input: 32, output: 6, reasoning: 0, cached: 6 })
  assert.equal(all[2].model, 'm-one')
  assert.equal(all[3].model, undefined)
  assert.ok(!JSON.stringify(all).includes('someone'))
})

test('pings only the sessions still working or waiting', async () => {
  const { send, requests } = await start({ pingMs: 100 })
  const pings = () => requests.flatMap((r) => r.body.events ?? []).filter((e) => e.type === 'ping').map((e) => e.session)
  await send('session.status', { sessionID: 'ses_1', status: { type: 'busy' } })
  await send('permission.asked', { sessionID: 'ses_2' })
  await sleep(450)
  assert.ok(pings().includes('ses_1') && pings().includes('ses_2'))
  await send('session.idle', { sessionID: 'ses_1' })
  await send('session.deleted', { info: { id: 'ses_2' } })
  await sleep(300)
  const after = pings().length
  await sleep(350)
  assert.equal(pings().length, after)
})

test('late updates of a finished turn do not keep a session alive', async () => {
  const { send, requests } = await start({ pingMs: 100 })
  const all = () => requests.flatMap((r) => r.body.events ?? [])
  await send('session.status', { sessionID: 'ses_1', status: { type: 'busy' } })
  await send('message.part.updated', tool('running', 'read'))
  await send('session.error', { sessionID: 'ses_1', error: { name: 'MessageAbortedError', data: {} } })
  // Aborted tools are closed after the session already went idle; permissions get rejected too.
  await send('message.part.updated', tool('error', 'read'))
  await send('message.part.updated', tool('completed', 'grep'))
  await send('permission.replied', { sessionID: 'ses_1' })
  await sleep(400)
  const before = all().filter((e) => e.type === 'ping').length
  await sleep(350)
  assert.equal(all().filter((e) => e.type === 'ping').length, before)
  assert.deepEqual(all().filter((e) => e.type.startsWith('tool.')).map((e) => e.type), ['tool.start'])
  // The next turn is followed again.
  await send('session.status', { sessionID: 'ses_1', status: { type: 'busy' } })
  await send('message.part.updated', tool('running', 'edit'))
  await sleep(350)
  assert.ok(all().some((e) => e.type === 'tool.start' && e.tool === 'edit'))
  assert.ok(all().filter((e) => e.type === 'ping').length > before)
  await send('session.deleted', { info: { id: 'ses_1' } })
})

test('does nothing when switched off, without a token or for another computer', async () => {
  assert.deepEqual((await start({ env: { OCH_OFFICE: 'off' } })).hooks, {})
  assert.deepEqual((await start({ env: { OCH_API_TOKEN: '' } })).hooks, {})
  assert.deepEqual((await start({ url: 'http://example.com/office/events' })).hooks, {})
  assert.deepEqual((await start({ url: 'not a url' })).hooks, {})
})

test('an OpenCode started with the names from before 0.4.0 still reports, and FAM_OFFICE=off still switches it off', async () => {
  const legacy = await start({ env: { OCH_API_TOKEN: '', FAM_API_TOKEN: 'old-token' } })
  assert.notDeepEqual(legacy.hooks, {})
  delete process.env.FAM_API_TOKEN
  assert.deepEqual((await start({ env: { FAM_OFFICE: 'off' } })).hooks, {})
  delete process.env.FAM_OFFICE
})

test('an OpenCode started before the rename to OpenCode Harbor (OCM_ names) still reports, and OCM_OFFICE=off still switches it off', async () => {
  const legacy = await start({ env: { OCH_API_TOKEN: '', OCM_API_TOKEN: 'ocm-token' } })
  assert.notDeepEqual(legacy.hooks, {})
  delete process.env.OCM_API_TOKEN
  assert.deepEqual((await start({ env: { OCM_OFFICE: 'off' } })).hooks, {})
  delete process.env.OCM_OFFICE
})
