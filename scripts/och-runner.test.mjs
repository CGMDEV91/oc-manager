import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { forwardable, inside, OpenCodeServer, OpError, operations, readSse } from './och-runner.mjs'

const ALLOWED = ['/home/me/code', 'C:\\Work']

test('allowed folders: inside, never a neighbour or a parent', () => {
  assert.equal(inside('/home/me/code', ALLOWED), true)
  assert.equal(inside('/home/me/code/app', ALLOWED), true)
  assert.equal(inside('/home/me/code/../../etc', ALLOWED), false)
  assert.equal(inside('/home/me/codex', ALLOWED), false)
  assert.equal(inside('/home/me', ALLOWED), false)
  assert.equal(inside('c:\\work\\site', ALLOWED), true)
  assert.equal(inside('C:\\Workshop', ALLOWED), false)
  assert.equal(inside(undefined, ALLOWED), false)
  assert.equal(inside('/home/me/code', []), false)
})

/** A fake OpenCode: records the calls and answers from a table. */
function fakeOpenCode(answers = {}) {
  const calls = []
  const fetchJson = async (method, route, body) => {
    calls.push([method, route, body])
    const key = Object.keys(answers).find((k) => `${method} ${route}`.startsWith(k))
    if (!key) return null
    return typeof answers[key] === 'function' ? answers[key](route) : answers[key]
  }
  return { calls, fetchJson }
}

test('operations stay inside the allowed folders', async () => {
  const oc = fakeOpenCode({
    'GET /project': [{ id: 'a', worktree: '/home/me/code/app' }, { id: 'b', worktree: '/etc' }],
    'GET /session/ses_mine': { id: 'ses_mine', directory: '/home/me/code/app' },
    'GET /session/ses_other': { id: 'ses_other', directory: '/srv/secret' },
    'GET /session/status': { ses_1: { type: 'busy' } },
    'GET /session?': [{ id: 'ses_1', title: 'One', directory: '/home/me/code/app', time: { created: 1, updated: 2 } },
      { id: 'ses_2', parentID: 'ses_1', directory: '/home/me/code/app' }],
  })
  const ops = operations(oc.fetchJson, () => ALLOWED, async () => {})
  assert.deepEqual((await ops.projects()).map((p) => p.id), ['a'])
  await assert.rejects(ops.sessions({ directory: '/etc' }), (e) => e instanceof OpError && e.status === 403)
  const sessions = await ops.sessions({ directory: '/home/me/code/app' })
  assert.deepEqual(sessions.map((s) => [s.id, s.status]), [['ses_1', 'busy']])
  // A session of a folder that is not allowed, asked for through an allowed one.
  await assert.rejects(ops.prompt({ directory: '/home/me/code/app', session: 'ses_other', text: 'hi' }), (e) => e.status === 403)
  await assert.rejects(ops.prompt({ directory: '/home/me/code/app', session: '../x', text: 'hi' }), (e) => e.status === 400)
  await ops.prompt({ directory: '/home/me/code/app', session: 'ses_mine', text: 'hi', agent: 'build',
    model: { providerID: 'fam-autoswitch', modelID: 'och-autoswitch' } })
  const sent = oc.calls.at(-1)
  assert.equal(sent[0], 'POST')
  assert.equal(sent[1], '/session/ses_mine/prompt_async?directory=%2Fhome%2Fme%2Fcode%2Fapp')
  assert.deepEqual(sent[2], { parts: [{ type: 'text', text: 'hi' }], agent: 'build', model: { providerID: 'fam-autoswitch', modelID: 'och-autoswitch' } })
  await ops.rename({ directory: '/home/me/code/app', session: 'ses_mine', title: '  Fix the login form  ' })
  assert.deepEqual(oc.calls.at(-1), ['PATCH', '/session/ses_mine?directory=%2Fhome%2Fme%2Fcode%2Fapp', { title: 'Fix the login form' }])
  await assert.rejects(ops.rename({ directory: '/home/me/code/app', session: 'ses_other', title: 'x' }), (e) => e.status === 403)
  await assert.rejects(ops.reply({ directory: '/home/me/code', permission: 'per_1', reply: 'yes' }), (e) => e.status === 400)
  await ops.reply({ directory: '/home/me/code', permission: 'per_1', reply: 'once' })
  assert.deepEqual(oc.calls.at(-1), ['POST', '/permission/per_1/reply?directory=%2Fhome%2Fme%2Fcode', { reply: 'once' }])
})

test('agents and models are trimmed to what the chat shows', async () => {
  const oc = fakeOpenCode({
    'GET /agent': [{ name: 'build', mode: 'primary' }, { name: 'explore', mode: 'subagent' }, { name: 'title', mode: 'primary', hidden: true }],
    'GET /config/providers': { default: { p: 'm' }, providers: [{ id: 'p', name: 'P', models: { m: { id: 'm', name: 'M', cost: 1 } } }] },
  })
  const ops = operations(oc.fetchJson, () => ALLOWED, async () => {})
  assert.deepEqual((await ops.agents({ directory: '/home/me/code' })).map((a) => a.name), ['build'])
  assert.deepEqual(await ops.models({ directory: '/home/me/code' }), { default: { p: 'm' }, providers: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }] })
})

test('only chat events of allowed folders are forwarded', () => {
  const ev = (type, directory = '/home/me/code') => ({ directory, payload: { type, properties: {} } })
  assert.equal(forwardable(ev('message.part.delta'), ALLOWED).t, 'ev')
  assert.equal(forwardable(ev('pty.created'), ALLOWED), null)
  assert.equal(forwardable(ev('session.idle', '/srv/secret'), ALLOWED), null)
  assert.equal(forwardable({}, ALLOWED), null)
})

test('event stream parsing', async () => {
  const chunks = ['data: {"a":1}\n\n: ping\n\ndata: {"b"', ':2}\n\ndata: nope\n\n'].map((s) => new TextEncoder().encode(s))
  const got = []
  await readSse((async function* () { yield* chunks })(), (d) => got.push(d))
  assert.deepEqual(got, [{ a: 1 }, { b: 2 }])
})

test('the OpenCode server starts with a password and is asked with it', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'och-runner-'))
  const bin = path.join(dir, 'opencode')
  fs.writeFileSync(bin, `#!${process.execPath}
const http = require('node:http')
const auth = 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_SERVER_PASSWORD).toString('base64')
const s = http.createServer((req, res) => {
  if (req.headers.authorization !== auth) { res.statusCode = 401; return res.end() }
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ args: process.argv.slice(2), config: process.env.OPENCODE_CONFIG }))
})
s.listen(0, '127.0.0.1', () => console.log('opencode server listening on http://127.0.0.1:' + s.address().port))
`, { mode: 0o755 })
  const states = []
  const server = new OpenCodeServer({ bin, env: { OPENCODE_CONFIG: '/cfg/opencode.json' }, onState: (up) => states.push(up) })
  await assert.rejects(server.fetchJson('GET', '/x'), (e) => e.status === 503)
  server.start()
  for (let i = 0; i < 100 && !server.url; i++) await new Promise((r) => setTimeout(r, 50))
  const got = await server.fetchJson('GET', '/x')
  assert.deepEqual(got.args, ['serve', '--hostname', '127.0.0.1', '--port', '0'])
  assert.equal(got.config, '/cfg/opencode.json')
  server.password = 'wrong'
  await assert.rejects(server.fetchJson('GET', '/x'), (e) => e.status === 502)
  await server.stop()
  assert.deepEqual(states, [true, false])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('slash commands, shell, summary and undo go to OpenCode inside the allowed folder', async () => {
  const oc = fakeOpenCode({
    'GET /command': [{ name: 'review', description: 'review changes', source: 'command', template: 'x' }, { name: 'pdf', source: 'skill' }],
    'GET /session/ses_mine/message': [{ info: { id: 'msg_1', role: 'user' } }, { info: { id: 'msg_2', role: 'assistant' } }],
    'GET /session/ses_mine': { id: 'ses_mine', directory: '/home/me/code/app' },
    'GET /session/ses_other': { id: 'ses_other', directory: '/srv/secret' },
  })
  const ops = operations(oc.fetchJson, () => ALLOWED, async () => {})
  const where = { directory: '/home/me/code/app', session: 'ses_mine' }
  assert.deepEqual(await ops.commands({ directory: '/home/me/code' }),
    [{ name: 'review', description: 'review changes', source: 'command' }, { name: 'pdf', description: '', source: 'skill' }])
  await ops.command({ ...where, command: '/review', arguments: 'last commit', agent: 'build', model: { providerID: 'p', modelID: 'm' } })
  assert.deepEqual(oc.calls.at(-1).slice(0, 3), ['POST', '/session/ses_mine/command?directory=%2Fhome%2Fme%2Fcode%2Fapp',
    { command: 'review', arguments: 'last commit', agent: 'build', model: 'p/m' }])
  await assert.rejects(ops.command({ ...where, command: 'rm -rf /' }), (e) => e.status === 400)
  await assert.rejects(ops.command({ directory: '/home/me/code/app', session: 'ses_other', command: 'review' }), (e) => e.status === 403)
  await ops.shell({ ...where, text: 'ls -la' })
  assert.deepEqual(oc.calls.at(-1).slice(0, 3), ['POST', '/session/ses_mine/shell?directory=%2Fhome%2Fme%2Fcode%2Fapp', { command: 'ls -la', agent: 'build' }])
  await assert.rejects(ops.compact(where), (e) => e.status === 400)   // a summary needs a model
  await ops.compact({ ...where, model: { providerID: 'p', modelID: 'm' } })
  assert.deepEqual(oc.calls.at(-1).slice(0, 3), ['POST', '/session/ses_mine/summarize?directory=%2Fhome%2Fme%2Fcode%2Fapp', { providerID: 'p', modelID: 'm' }])
  await ops.undo(where)
  assert.deepEqual(oc.calls.at(-1).slice(0, 3), ['POST', '/session/ses_mine/revert?directory=%2Fhome%2Fme%2Fcode%2Fapp', { messageID: 'msg_1' }])
  await ops.undo({ ...where, redo: true })
  assert.equal(oc.calls.at(-1)[1], '/session/ses_mine/unrevert?directory=%2Fhome%2Fme%2Fcode%2Fapp')
})

test('a changed OpenCode config restarts the server, but only once no session is working', async () => {
  const { BusySessions, reloadOnChange } = await import('./och-runner.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'och-cfg-'))
  const file = path.join(dir, 'opencode.json')
  fs.writeFileSync(file, '{}')
  const busy = new BusySessions()
  let restarts = 0
  let waits = 0
  const watch = reloadOnChange({ file, busy: () => busy.any, restart: async () => { restarts++ }, every: 60_000, onWait: () => { waits++ } })
  await watch.tick()
  assert.equal(restarts, 0)   // nothing changed
  busy.see({ type: 'session.status', properties: { sessionID: 'ses_1', status: { type: 'busy' } } })
  fs.writeFileSync(file, '{"provider":{}}')
  await watch.tick()
  await watch.tick()
  assert.deepEqual([restarts, waits], [0, 1])   // a turn is running: it waits, and says so once
  busy.see({ type: 'session.idle', properties: { sessionID: 'ses_1' } })
  await watch.tick()
  assert.equal(restarts, 1)
  await watch.tick()
  assert.equal(restarts, 1)   // once per change
  watch.stop()
})

test('a session seen busy long ago does not hold a restart forever', async () => {
  const { BusySessions } = await import('./och-runner.mjs')
  let now = 0
  const busy = new BusySessions(() => now)
  busy.see({ type: 'session.status', properties: { sessionID: 'ses_1', status: { type: 'busy' } } })
  assert.equal(busy.any, true)
  now = 3_600_001
  assert.equal(busy.any, false)
})

test("the person's own OpenCode providers: comments allowed, key from the environment, only Chat Completions ones", async () => {
  const { ownProviders, parseJsonc } = await import('./och-runner-own.mjs')
  assert.deepEqual(parseJsonc('{ // note\n "a": "http://x//y", /* b */ "c": [1,], }'), { a: 'http://x//y', c: [1] })
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-own-'))
  fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true })
  fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), `{
    // the person's own
    "provider": {
      "Team OnPremise": { "npm": "@ai-sdk/openai-compatible", "options": { "baseURL": "http://localhost:4666/v1/", "apiKey": "{env:TEAM_KEY}" },
        "models": { "qwen3-coder": { "name": "Qwen3 Coder" } } },
      "anthropic-native": { "npm": "@ai-sdk/anthropic", "options": { "baseURL": "https://x" }, "models": { "m": {} } },
      "no-address": { "models": { "m": {} } },
    },
  }`)
  const list = ownProviders({ env: { TEAM_KEY: 'k-123' }, home })
  assert.deepEqual(list, [{ id: 'Team OnPremise', slug: 'team-onpremise', name: 'Team OnPremise', baseURL: 'http://localhost:4666/v1', key: 'k-123',
    models: [{ id: 'qwen3-coder', name: 'Qwen3 Coder' }] }])
  assert.equal(ownProviders({ env: {}, home })[0].key, '')   // the variable is not set: no key, never the reference text
})

test("the Claude plan's usage is read with Claude Code's own login, only read, and only percentages leave", async () => {
  const { readUsage, windowsOf } = await import('./och-runner-usage.mjs')
  assert.deepEqual(windowsOf({ five_hour: { utilization: 56, utilization_precise: 56.04, resets_at: '2026-12-10T13:29:59.845Z' },
    seven_day: { utilization: 99, utilization_precise: 99.5, resets_at: '2026-12-13T15:59:59Z' }, seven_day_opus: null }),
  { five_hour: { used_percentage: 56, resets_at: 1796909400 }, seven_day: { used_percentage: 99.5, resets_at: 1797177599 } })
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-usage-'))
  const seen = []
  let status = 200
  const fetchFn = async (url, init) => { seen.push([url, init.headers.authorization]); return new Response(JSON.stringify({ five_hour: { utilization: 10 } }), { status }) }
  assert.deepEqual(await readUsage({ home, fetchFn }), { limits: null, account: null, problem: 'no-login' })
  fs.mkdirSync(path.join(home, '.claude'))
  const file = path.join(home, '.claude', '.credentials.json')
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'tok', expiresAt: Date.now() + 3_600_000, accountUuid: 'a1' } }))
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'me@example.com', accountUuid: 'a1' } }))
  const before = fs.readFileSync(file, 'utf8')
  assert.deepEqual(await readUsage({ home, fetchFn }), { limits: { five_hour: { used_percentage: 10 } }, account: 'me@example.com', problem: null })
  assert.deepEqual(seen, [['https://api.anthropic.com/api/oauth/usage', 'Bearer tok']])
  assert.equal(fs.readFileSync(file, 'utf8'), before)   // never written
  status = 401
  assert.deepEqual(await readUsage({ home, fetchFn }), { limits: null, account: 'me@example.com', problem: 'refused' })
  status = 503
  assert.deepEqual(await readUsage({ home, fetchFn }), { limits: null, account: 'me@example.com', problem: null })   // next time
  // Claude Code's settings name another account than the login file (switched elsewhere): no email is said
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'other@example.com', accountUuid: 'b2' } }))
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'tok', expiresAt: Date.now() - 1, accountUuid: 'a1' } }))
  assert.deepEqual(await readUsage({ home, fetchFn }), { limits: null, account: null, problem: 'expired' })   // Claude Code renews it, not us
  assert.equal(seen.length, 3)
})

test('the plan usage says on which side it was read, and the runner reads both sides of a Windows computer', async () => {
  const { sideOf } = await import('./plan-side.mjs')
  assert.equal(sideOf('C:\\Users\\me\\.claude\\projects\\x.jsonl', 'wsl'), 'windows')
  assert.equal(sideOf('/home/me/.claude/projects/x.jsonl', 'wsl'), 'wsl')
  assert.equal(sideOf('/home/me/.codex/sessions/x.jsonl', 'windows'), 'wsl')
  assert.equal(sideOf('\\\\wsl.localhost\\Ubuntu\\home\\me\\x.jsonl', 'windows'), 'wsl')
  assert.equal(sideOf('/mnt/c/Users/me/x.jsonl', 'wsl'), 'windows')
  assert.equal(sideOf('/Users/me/x.jsonl', 'mac'), 'mac')
  assert.equal(sideOf(undefined, 'wsl'), null)
  const { usageSides } = await import('./och-runner.mjs')
  assert.deepEqual(usageSides('wsl', () => [{ side: 'wsl', dir: '/home/me/.claude' }, { side: 'windows', dir: '/mnt/c/Users/me/.claude' }]),
    [{ side: 'wsl', home: '/home/me' }, { side: 'windows', home: '/mnt/c/Users/me' }])
  assert.deepEqual(usageSides('linux', () => { throw new Error('no') }), [{ side: 'linux', home: os.homedir() }])
})
