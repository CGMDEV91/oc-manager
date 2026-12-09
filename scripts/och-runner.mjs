#!/usr/bin/env node
// och runner: lets the dashboard's Agents page use OpenCode on this computer, also through Remote.
// It starts its own `opencode serve` on 127.0.0.1 with a random password and connects OUT to the OpenCode Harbor server
// (ws://127.0.0.1:<port>/runner/ws). Nothing new listens for other computers.
// Only a closed list of operations is answered, and only inside the folders allowed in the dashboard.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withLegacy } from './och-migration.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PROTOCOL = 1
export const MACHINE = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac'
  : /microsoft/i.test(os.release()) ? 'wsl' : 'linux'
const SESSION_ID = /^ses_[A-Za-z0-9]{1,64}$/
const PERMISSION_ID = /^per_[A-Za-z0-9]{1,64}$/
export const EVENT_TYPES = new Set(['message.updated', 'message.removed', 'message.part.updated', 'message.part.removed',
  'message.part.delta', 'session.created', 'session.updated', 'session.deleted', 'session.status', 'session.idle',
  'session.error', 'permission.asked', 'permission.replied', 'todo.updated'])

const log = (...a) => console.log(new Date().toISOString(), ...a)

// ------------------------------------------------------------------ folders
const flavour = (p) => (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') ? path.win32 : path.posix)

/** Whether a folder is an allowed one or inside one (the server checks it too). Windows paths compare without case. */
export function inside(dir, allowed) {
  if (typeof dir !== 'string' || !dir) return false
  const mod = flavour(dir)
  const norm = mod.normalize(dir)
  return allowed.some((root) => {
    if (flavour(root) !== mod) return false
    let [a, b] = [norm, mod.normalize(root).replace(/[\\/]+$/, '')]
    if (mod === path.win32) [a, b] = [a.toLowerCase(), b.toLowerCase()]
    return a === b || a.startsWith(b + mod.sep)
  })
}

export class OpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

// ------------------------------------------------------------------ OpenCode HTTP (1.x API)
/** The operations the dashboard may ask for, on top of `fetchJson(method, route, body)` of one OpenCode server. */
export function operations(fetchJson, allowedDirs, reload) {
  const folder = (args) => {
    if (!inside(args?.directory, allowedDirs())) throw new OpError(403, 'That folder is not one of the allowed folders.')
    return args.directory
  }
  const q = (dir, extra = '') => `?directory=${encodeURIComponent(dir)}${extra}`
  const session = async (args) => {
    const dir = folder(args)
    if (!SESSION_ID.test(args.session ?? '')) throw new OpError(400, 'Bad session id.')
    const info = await fetchJson('GET', `/session/${args.session}${q(dir)}`)
    // A session is used only where it was started, so an allowed folder cannot reach one of another project.
    if (!inside(info?.directory, allowedDirs())) throw new OpError(403, 'That session belongs to a folder that is not allowed.')
    return dir
  }
  return {
    async projects() {
      const list = await fetchJson('GET', '/project')
      return (list ?? []).filter((p) => inside(p.worktree, allowedDirs()))
        .map((p) => ({ id: p.id, worktree: p.worktree, updated: p.time?.updated ?? p.time?.created ?? 0 }))
    },
    async sessions(args) {
      const dir = folder(args)
      const [list, status] = await Promise.all([fetchJson('GET', `/session${q(dir, '&roots=true&limit=100')}`),
        fetchJson('GET', `/session/status${q(dir)}`).catch(() => ({}))])
      return (list ?? []).filter((s) => !s.parentID && inside(s.directory, allowedDirs())).map((s) => ({
        id: s.id, title: s.title, directory: s.directory, agent: s.agent ?? null, model: s.model ?? null,
        created: s.time?.created ?? 0, updated: s.time?.updated ?? 0, status: status?.[s.id]?.type ?? 'idle' }))
    },
    async messages(args) {
      const dir = await session(args)
      return fetchJson('GET', `/session/${args.session}/message${q(dir, '&limit=200')}`)
    },
    async create(args) {
      const dir = folder(args)
      return fetchJson('POST', `/session${q(dir)}`, args.title ? { title: String(args.title).slice(0, 120) } : {})
    },
    async prompt(args) {
      const dir = await session(args)
      if (typeof args.text !== 'string' || !args.text) throw new OpError(400, 'Empty message.')
      const body = { parts: [{ type: 'text', text: args.text }] }
      if (typeof args.agent === 'string') body.agent = args.agent
      if (args.model?.providerID && args.model?.modelID) body.model = { providerID: String(args.model.providerID), modelID: String(args.model.modelID) }
      await fetchJson('POST', `/session/${args.session}/prompt_async${q(dir)}`, body)
      return { ok: true }
    },
    async abort(args) {
      const dir = await session(args)
      await fetchJson('POST', `/session/${args.session}/abort${q(dir)}`)
      return { ok: true }
    },
    async agents(args) {
      const list = await fetchJson('GET', `/agent${q(folder(args))}`)
      return (list ?? []).filter((a) => !a.hidden && a.mode !== 'subagent')
        .map((a) => ({ name: a.name, description: a.description ?? '', mode: a.mode }))
    },
    async models(args) {
      const data = await fetchJson('GET', `/config/providers${q(folder(args))}`)
      return { default: data?.default ?? {}, providers: (data?.providers ?? []).map((p) => ({ id: p.id, name: p.name ?? p.id,
        models: Object.values(p.models ?? {}).map((m) => ({ id: m.id, name: m.name ?? m.id })) })) }
    },
    async permissions(args) {
      const dir = folder(args)
      return fetchJson('GET', `/permission${q(dir)}`)
    },
    async reply(args) {
      const dir = folder(args)
      if (!PERMISSION_ID.test(args.permission ?? '') || !['once', 'always', 'reject'].includes(args.reply)) throw new OpError(400, 'Bad reply.')
      await fetchJson('POST', `/permission/${args.permission}/reply${q(dir)}`, { reply: args.reply })
      return { ok: true }
    },
    async reload() { await reload(); return { ok: true } },
  }
}

/** Reads a text/event-stream body and calls `onData` with each parsed `data:` JSON. */
export async function readSse(body, onData) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let at
    while ((at = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, at)
      buffer = buffer.slice(at + 2)
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
      if (!data) continue
      try { onData(JSON.parse(data)) } catch { /* not JSON: skipped */ }
    }
  }
}

/** One event of OpenCode's /global/event to forward, or null. Only chat events of allowed folders leave. */
export function forwardable(global, allowed) {
  const event = global?.payload
  if (!event || !EVENT_TYPES.has(event.type) || !inside(global.directory, allowed)) return null
  return { t: 'ev', directory: global.directory, event }
}

// ------------------------------------------------------------------ the OpenCode server
export class OpenCodeServer {
  constructor({ bin = 'opencode', env = {}, onState = () => {} } = {}) {
    Object.assign(this, { bin, env, onState })
    this.password = randomBytes(24).toString('base64url')
    this.url = null
    this.child = null
    this.stopping = false
    this.attempt = 0
  }

  get auth() { return 'Basic ' + Buffer.from(`opencode:${this.password}`).toString('base64') }

  start() {
    this.stopping = false
    const child = spawn(this.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
      env: { ...process.env, ...this.env, OPENCODE_SERVER_PASSWORD: this.password },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32',
    })
    this.child = child
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
      const m = out.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)
      if (m && !this.url) { this.url = m[1]; this.attempt = 0; log(`OpenCode server on ${this.url}`); this.onState(true) }
    })
    child.stderr.on('data', () => {})
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      this.url = null
      this.onState(false)
      if (this.stopping) return
      const wait = Math.min(60, 2 ** this.attempt++) * 1000
      log(`OpenCode server stopped (${code}); starting again in ${wait / 1000} s`)
      setTimeout(() => { if (!this.stopping && !this.child) this.start() }, wait)
    })
    child.on('error', (err) => log(`Cannot start ${this.bin}: ${err.message}`))
  }

  async stop() {
    this.stopping = true
    const child = this.child
    if (!child) return
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
      child.kill()
    })
  }

  async restart() { await this.stop(); this.start() }

  async fetchJson(method, route, body) {
    if (!this.url) throw new OpError(503, 'The OpenCode server is starting. Try again in a few seconds.')
    const res = await fetch(this.url + route, {
      method, signal: AbortSignal.timeout(25_000),
      headers: { authorization: this.auth, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    if (!res.ok) throw new OpError(res.status === 404 ? 404 : 502, `OpenCode answered ${res.status}.`)
    return text ? JSON.parse(text) : null
  }
}

// ------------------------------------------------------------------ main loop
function readEnv() {
  const file = path.join(ROOT, '.env')
  if (!fs.existsSync(file)) return {}
  return withLegacy(Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
}

const version = (bin) => {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15_000, shell: process.platform === 'win32' })
  return r.status === 0 ? r.stdout.trim().split(/\s+/)[0] : null
}

export async function run({ env = readEnv(), bin = process.env.OCH_RUNNER_OPENCODE || 'opencode' } = {}) {
  const port = env.OCH_PORT || '8787'
  const token = env.OCH_API_TOKEN
  if (!token) { log('No OCH_API_TOKEN in .env: run och setup first.'); return 1 }
  const configDir = path.join(env.OCH_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager')
  let allowed = []
  let socket = null
  let attempt = 0
  const send = (frame) => { if (socket?.readyState === 1) socket.send(JSON.stringify(frame)) }
  const versions = { opencode: version(bin) }
  const server = new OpenCodeServer({ bin, onState: (up) => { send({ t: 'server', up }); if (up) pumpEvents() } })
  const ops = operations((...a) => server.fetchJson(...a), () => allowed, () => server.restart())

  let pumping = false
  async function pumpEvents() {
    if (pumping) return
    pumping = true
    try {
      while (server.url) {
        try {
          const res = await fetch(server.url + '/global/event', { headers: { authorization: server.auth, accept: 'text/event-stream' } })
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          await readSse(res.body, (global) => { const frame = forwardable(global, allowed); if (frame) send(frame) })
        } catch (err) {
          if (server.url) log(`Event stream: ${err.message}`)
        }
        await new Promise((r) => setTimeout(r, 1000))
      }
    } finally { pumping = false }
  }

  async function answer(frame) {
    const op = ops[frame.op]
    try {
      if (!op || !Object.hasOwn(ops, frame.op)) throw new OpError(400, 'Unknown operation.')
      send({ t: 'res', id: frame.id, ok: true, data: await op(frame.args ?? {}) })
    } catch (err) {
      send({ t: 'res', id: frame.id, ok: false, status: err.status ?? 502, error: err instanceof OpError ? err.message : 'The runner failed.' })
    }
  }

  function connect() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/runner/ws`)
    socket = ws
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, token, machine: MACHINE, client: 'opencode', versions }))
    ws.onmessage = (msg) => {
      let frame
      try { frame = JSON.parse(String(msg.data)) } catch { return }
      if (frame.t === 'welcome') {
        attempt = 0
        allowed = Array.isArray(frame.allowed_dirs) ? frame.allowed_dirs : []
        log(`Connected to OpenCode Harbor as ${frame.id}. Allowed folders: ${allowed.join(', ') || 'none yet'}`)
        if (!server.child) {
          server.env = { OPENCODE_CONFIG: path.join(configDir, path.basename(frame.config_file || 'opencode.json')), OCH_API_TOKEN: token }
          server.start()
        } else send({ t: 'server', up: Boolean(server.url) })
      } else if (frame.t === 'config') {
        allowed = Array.isArray(frame.allowed_dirs) ? frame.allowed_dirs : []
      } else if (frame.t === 'req' && Number.isInteger(frame.id)) {
        answer(frame)
      }
    }
    ws.onclose = (e) => {
      if (socket !== ws) return
      socket = null
      if (e.code === 4401) { log('OpenCode Harbor refused the token: run och start again.') }
      const wait = Math.min(60, 2 ** attempt++) * 1000
      setTimeout(connect, wait)
    }
    ws.onerror = () => {}
  }

  const quit = async () => { await server.stop(); process.exit(0) }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  connect()
  return new Promise(() => {})
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
