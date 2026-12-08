#!/usr/bin/env node
// The tunnel agent: opens an outgoing WebSocket to your own relay and answers its requests with the dashboard on this
// computer. Nothing listens for incoming connections. It runs as the `tunnel` service of docker-compose.
// No dependencies: Node 22+ (global WebSocket).
import http from 'node:http'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { forwardable, frames, hashToken, isToken, MAX_IN_FLIGHT, MAX_REQUEST_BODY, parse, PING, PONG, tunnelId, unframe } from '../relay/src/protocol.mjs'

const HEARTBEAT_MS = 25_000
const SILENCE_MS = 60_000
const MAX_BACKOFF_MS = 60_000
const BUFFER_LIMIT = 8 * 1024 * 1024

/** The relay's WebSocket address. Only HTTPS, except a relay running on this computer (development). */
export function agentUrl(relay) {
  const url = new URL('/__ocm/agent', relay)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The relay address must start with https://')
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

/** The headers the local dashboard receives: it only answers to its own name, so Host and Origin are rewritten. */
export function localHeaders(pairs, host) {
  const out = {}
  for (const [name, value] of forwardable(pairs)) {
    if (name === 'referer' || name === 'accept-encoding') continue
    const v = name === 'origin' ? `http://${host}` : value
    out[name] = name in out ? `${out[name]}${name === 'cookie' ? '; ' : ', '}${v}` : v
  }
  out.host = host
  return out
}

export const backoff = (attempt, random = Math.random()) => Math.round(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt) * (0.5 + random / 2))

/** Connects and keeps connected until `stop()`. `target` is the only thing the tunnel can reach. */
export function createAgent({ relay, token, target = 'http://127.0.0.1:8788', host = 'oc-manager.localhost', log = () => {}, WebSocketImpl = WebSocket }) {
  if (!isToken(token)) throw new Error('The tunnel token is missing or malformed. Run: oc-manager tunnel token --rotate')
  const url = agentUrl(relay)
  const base = new URL(target)
  const requests = new Map()   // id -> { head, chunks, size, req }
  let socket = null, stopped = false, attempt = 0, retry = null, beat = null, heard = 0

  const send = (data) => { if (socket?.readyState === 1) socket.send(data) }
  const control = (m) => send(JSON.stringify(m))
  const abortAll = () => { for (const r of requests.values()) r.req?.destroy(); requests.clear() }

  function fail(id, status) {
    requests.get(id)?.req?.destroy()
    requests.delete(id)
    control({ t: 'err', id, status })
  }

  function run(id) {
    const r = requests.get(id)
    const body = Buffer.concat(r.chunks)
    r.chunks = []
    const headers = localHeaders(r.head.headers, host)
    if (body.length || !['GET', 'HEAD'].includes(r.head.method)) headers['content-length'] = String(body.length)
    // The path comes from the other side: it is only ever a path of `target`, never another address.
    r.req = http.request({ host: base.hostname, port: base.port || 80, method: r.head.method, path: r.head.url, headers }, (res) => {
      const pairs = []
      for (let i = 0; i < res.rawHeaders.length; i += 2) pairs.push([res.rawHeaders[i], res.rawHeaders[i + 1]])
      control({ t: 'res', id, enc: 'none', status: res.statusCode, headers: forwardable(pairs) })
      res.on('data', (chunk) => {
        for (const part of frames(id, chunk, false)) send(part)
        // The WebSocket has no drain event: wait while too much is queued.
        if (socket?.bufferedAmount > BUFFER_LIMIT) {
          res.pause()
          const wait = setInterval(() => { if (!socket || socket.bufferedAmount < BUFFER_LIMIT / 2) { clearInterval(wait); res.resume() } }, 50)
        }
      })
      res.on('end', () => { for (const part of frames(id, new Uint8Array(0), true)) send(part); requests.delete(id) })
      res.on('error', () => fail(id, 502))
    })
    r.req.on('error', () => { if (requests.has(id)) fail(id, 502) })
    r.req.end(body)
  }

  function onMessage(data) {
    heard = Date.now()
    if (typeof data === 'string') {
      if (data === PONG) return
      const m = parse(data)
      if (!m) return
      if (m.t === 'abort') { requests.get(m.id)?.req?.destroy(); requests.delete(m.id); return }
      if (m.t !== 'req') return
      if (requests.size >= MAX_IN_FLIGHT) return control({ t: 'err', id: m.id, status: 429 })
      requests.set(m.id, { head: m, chunks: [], size: 0, req: null })
      if (!m.body) run(m.id)
      return
    }
    const part = unframe(data)
    const r = part && requests.get(part.id)
    if (!r || r.req) return
    r.size += part.bytes.length
    if (r.size > MAX_REQUEST_BODY) return fail(part.id, 413)
    r.chunks.push(Buffer.from(part.bytes))
    if (part.last) run(part.id)
  }

  function again(delay) {
    clearInterval(beat)
    abortAll()
    socket = null
    if (stopped) return
    log(`Disconnected. Trying again in ${Math.round(delay / 1000)} s.`)
    retry = setTimeout(connect, delay)
  }

  function connect() {
    let done = false
    const ws = new WebSocketImpl(url, { headers: { authorization: `Bearer ${token}` } })
    ws.binaryType = 'arraybuffer'
    socket = ws
    const lost = (code) => {
      if (done) return
      done = true
      // Another computer took this tunnel: do not fight over it.
      again(code === 4000 ? MAX_BACKOFF_MS : backoff(attempt++))
    }
    ws.addEventListener('open', () => {
      attempt = 0
      heard = Date.now()
      log('Connected to the relay.')
      beat = setInterval(() => {
        if (Date.now() - heard > SILENCE_MS) { ws.close(); return lost(1006) }
        send(PING)
      }, HEARTBEAT_MS)
    })
    ws.addEventListener('message', (e) => onMessage(e.data))
    ws.addEventListener('close', (e) => lost(e.code))
    ws.addEventListener('error', () => { if (ws.readyState !== 1) lost(1006) })
  }

  connect()
  return {
    stop() {
      stopped = true
      clearTimeout(retry)
      clearInterval(beat)
      abortAll()
      socket?.close(1000)
    },
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { OCM_TUNNEL_URL: relay, OCM_TUNNEL_TOKEN: token, OCM_TUNNEL_TARGET: target, OCM_DASHBOARD_HOST: host } = process.env
  const log = (m) => console.log(`${new Date().toISOString()} ${m}`)   // never the token, a header or a body
  if (!relay || !token) {
    console.error('No tunnel set up. Run: oc-manager tunnel setup')
    process.exit(0)   // not a crash: Docker must not restart it in a loop
  }
  const agent = createAgent({ relay, token, target: target || undefined, host: host || undefined, log })
  log(`Tunnel ${tunnelId(await hashToken(token))} to ${relay}`)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { agent.stop(); process.exit(0) })
}
