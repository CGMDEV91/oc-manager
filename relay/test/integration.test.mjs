// End to end on this computer: `wrangler dev` (the real relay) + the real agent + a small local server standing in
// for the dashboard. Run with: cd relay && npm test
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createAgent } from '../../scripts/tunnel.mjs'
import { hashToken, newToken } from '../src/protocol.mjs'

const PORT = 8799
const RELAY = `http://127.0.0.1:${PORT}`
const token = newToken()
const HOST = 'oc-manager.localhost'
const BIG = Buffer.alloc(3 * 1024 * 1024).map((_, i) => i % 253)

let local, wrangler, agent, cookie, streamClosed

const app = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    if (url.pathname === '/echo') {
      res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': ['a=1; Path=/api; HttpOnly', 'b=2'] })
      return res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, size: body.length, sum: [...body].reduce((s, x) => s + x, 0) }))
    }
    if (url.pathname === '/big') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(BIG) }
    if (url.pathname === '/slow') return setTimeout(() => res.end(url.searchParams.get('n')), 300)
    if (url.pathname === '/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: one\n\n')
      const timer = setTimeout(() => res.write('data: two\n\n'), 200)
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 300)   // as the dashboard's stream does
      streamClosed = new Promise((resolve) => res.on('close', () => { clearTimeout(timer); clearInterval(keepAlive); resolve(true) }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('dashboard')
  })
})

const waitFor = async (check, ms = 60_000) => {
  const end = Date.now() + ms
  for (;;) {
    if (await check().catch(() => false)) return
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}
const get = (path, init = {}) => fetch(`${RELAY}${path}`, { redirect: 'manual', ...init, headers: { cookie: cookie ?? '', ...init.headers } })
const signIn = (value, ip = '203.0.113.1') => fetch(`${RELAY}/__ocm/login`, {
  method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip },
  body: new URLSearchParams({ token: value }),
})

before(async () => {
  await new Promise((r) => app.listen(0, '127.0.0.1', r))
  local = `http://127.0.0.1:${app.address().port}`
  wrangler = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1',
    '--var', `COOKIE_SECRET:${'k'.repeat(40)}`, '--var', `ALLOWED_HASHES:${await hashToken(token)}`],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore', detached: true })
  await waitFor(() => fetch(`${RELAY}/__ocm/login`).then((r) => r.status === 200))
}, { timeout: 90_000 })

after(() => {
  agent?.stop()
  try { process.kill(-wrangler.pid, 'SIGTERM') } catch { /* gone */ }
  app.closeAllConnections()
  app.close()
})

test('without a cookie only the token page is shown', async () => {
  for (const path of ['/', '/api/accounts', '/echo']) {
    const r = await get(path)
    assert.equal(r.status, 401)
    assert.match(await r.text(), /Tunnel token/)
  }
  assert.equal((await signIn('wrong')).status, 401)
  assert.equal((await signIn(newToken())).status, 401)          // well formed, but not this relay's
  // fetch() will not let a test set Sec-Fetch headers: a link from another site is imitated with http.
  const bounce = await new Promise((resolve) => http.get(`${RELAY}/`, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } },
    (res) => { let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode, text })) }))
  assert.equal(bounce.status, 200)
  assert.match(bounce.text, /http-equiv="refresh"/)
})

test('the right token gives a protected cookie', async () => {
  const r = await signIn(token)
  assert.equal(r.status, 303)
  const set = r.headers.get('set-cookie')
  for (const flag of ['__Host-ocm_relay=', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(set.includes(flag), flag)
  assert.ok(!set.includes(token))
  cookie = set.split(';')[0]
  assert.equal((await get('/', { headers: { cookie: cookie.replace(/.$/, (c) => (c === '0' ? '1' : '0')) } })).status, 401)
})

test('a computer that is not connected gets the offline page', async () => {
  const r = await get('/')
  assert.equal(r.status, 503)
  assert.match(await r.text(), /not online/)
})

test('an agent with another token is refused', async () => {
  const r = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/__ocm/agent`, { headers: { authorization: `Bearer ${newToken()}` } })
    ws.addEventListener('open', () => resolve('open'))
    ws.addEventListener('error', () => resolve('refused'))
  })
  assert.equal(r, 'refused')
})

test('requests reach the local app with its own host, and answers come back', async () => {
  agent = createAgent({ relay: RELAY, token, target: local, host: HOST })
  await waitFor(() => get('/').then((r) => r.status === 200))
  assert.equal(await (await get('/')).text(), 'dashboard')

  const body = new Uint8Array(700_000).fill(3)
  const r = await get('/echo?q=1', { method: 'POST', body, headers: { cookie: `${cookie}; ocm_session=abc`, origin: RELAY, 'x-ocm-csrf': '1' } })
  assert.equal(r.status, 201)
  const seen = await r.json()
  assert.deepEqual([seen.method, seen.url, seen.size, seen.sum], ['POST', '/echo?q=1', body.length, body.length * 3])
  assert.equal(seen.headers.host, HOST)
  assert.equal(seen.headers.origin, `http://${HOST}`)
  assert.equal(seen.headers.cookie, 'ocm_session=abc')          // the relay's own cookie never reaches the app
  assert.equal(seen.headers['x-ocm-csrf'], '1')
  assert.ok(!Object.keys(seen.headers).some((h) => h.startsWith('cf-')))
  assert.deepEqual(r.headers.getSetCookie(), ['a=1; Path=/api; HttpOnly; Secure', 'b=2; Secure'])
})

test('large answers arrive whole, and several requests run at once', async () => {
  const big = Buffer.from(await (await get('/big')).arrayBuffer())
  assert.equal(big.length, BIG.length)
  assert.ok(big.equals(BIG))
  const started = Date.now()
  const got = await Promise.all(Array.from({ length: 8 }, (_, i) => get(`/slow?n=${i}`).then((r) => r.text())))
  assert.deepEqual(got, ['0', '1', '2', '3', '4', '5', '6', '7'])
  assert.ok(Date.now() - started < 8 * 300)
})

test('server-sent events arrive as they happen, and leaving stops the local request', async () => {
  const abort = new AbortController()
  const r = await get('/stream', { signal: abort.signal })
  assert.equal(r.headers.get('content-type'), 'text/event-stream')
  const reader = r.body.getReader()
  let text = ''
  while (!text.includes('two')) text += new TextDecoder().decode((await reader.read()).value)
  assert.ok(text.includes('data: one'))
  abort.abort()
  assert.equal(await Promise.race([streamClosed, new Promise((resolve) => setTimeout(() => resolve('still open'), 5000))]), true)
}, { timeout: 20_000 })

test('too large a request is refused', async () => {
  const r = await get('/echo', { method: 'POST', body: new Uint8Array(11 * 1024 * 1024) })
  assert.equal(r.status, 413)
})

test('stopping the agent takes the dashboard offline', async () => {
  agent.stop()
  await waitFor(() => get('/').then((r) => r.status === 503), 10_000)
})

test('guessing tokens is slowed down, per address', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await signIn('wrong', '203.0.113.9')).status, 401)
  const locked = await signIn(token, '203.0.113.9')
  assert.equal(locked.status, 429)
  assert.ok(Number(locked.headers.get('retry-after')) > 0)
  assert.equal((await signIn(token, '203.0.113.10')).status, 303)
})
