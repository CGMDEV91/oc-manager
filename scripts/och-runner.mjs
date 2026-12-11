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
import { ClaudeSessions, EFFORTS, MODES, UUID } from './och-runner-claude.mjs'
import { withLegacy } from './och-migration.mjs'
import { decodeFiles, openCodeParts, readPiece, slim } from './och-runner-files.mjs'
import { ownProviders } from './och-runner-own.mjs'
import { readUsage } from './och-runner-usage.mjs'
import { claudeHomes } from './claude-office-plugin.mjs'
import { HOST } from './plan-side.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PROTOCOL = 1
export const MACHINE = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac'
  : /microsoft/i.test(os.release()) ? 'wsl' : 'linux'
const SESSION_ID = /^ses_[A-Za-z0-9]{1,64}$/
const EDIT_PERMISSIONS = new Set(['edit', 'write', 'patch', 'multiedit'])
const PERMISSION_ID = /^per_[A-Za-z0-9]{1,64}$/
export const EVENT_TYPES = new Set(['message.updated', 'message.removed', 'message.part.updated', 'message.part.removed',
  'message.part.delta', 'session.created', 'session.updated', 'session.deleted', 'session.status', 'session.idle',
  'session.error', 'permission.asked', 'permission.replied', 'todo.updated'])

const EFFORT = /^[a-z]{2,12}$/
const VARIANT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** The variants (reasoning effort levels) OpenCode lists for a model, lowest first, unknown names last; none: nothing. */
export function variants(model) {
  const names = Object.keys(model?.variants && typeof model.variants === 'object' ? model.variants : {}).filter((n) => EFFORT.test(n))
  const rank = (n) => { const i = VARIANT_ORDER.indexOf(n); return i < 0 ? VARIANT_ORDER.length : i }
  return names.length ? { variants: names.sort((a, b) => rank(a) - rank(b)) } : {}
}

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
/** The operations the dashboard may ask for, on top of `fetchJson(method, route, body)` of one OpenCode server.
 *  `onMode(session, directory, mode)` is told when the mode of an OpenCode session changes. `limited` holds the OpenCode
 *  sessions whose last turn came through Remote without bypass allowed (`no_bypass`): a stored bypass acts as ask. */
export function operations(fetchJson, allowedDirs, reload, claude = null, modes = new Map(), uploadsDir = null, onMode = () => {}, limited = new Set(),
  seenRequests = () => []) {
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
  const isClaude = (args) => {
    if (args?.client !== 'claude') return false
    if (!claude) throw new OpError(404, 'Claude Code is not installed on this computer.')
    return true
  }
  const claudeSession = (args) => {
    const dir = folder(args)
    if (!UUID.test(args.session ?? '') || !claude.belongs(dir, args.session)) throw new OpError(404, 'No such Claude Code session in this folder.')
    return dir
  }
  const mode = (value) => (value === undefined ? 'ask' : Object.hasOwn(MODES, value) ? value : (() => { throw new OpError(400, 'Unknown mode.') })())
  /** A turn with a mode changes the session's; one without keeps the stored one. Through Remote without bypass allowed
   *  the turn runs as ask, and the mode it sends (ask, as the chat always sends one) is stored over a bypass. */
  const turnMode = (args, dir) => {
    if (args.no_bypass === true) limited.add(args.session); else limited.delete(args.session)
    if (args.mode === undefined || (args.no_bypass === true && args.mode === 'bypass')) return
    const value = mode(args.mode)
    setMode(args.session, value)
    Promise.resolve().then(() => onMode(args.session, dir, value)).catch(() => {})
  }
  const setMode = (session, value) => { if (value === 'ask') modes.delete(session); else modes.set(session, value) }
  return {
    async projects() {
      const list = await fetchJson('GET', '/project')
      return (list ?? []).filter((p) => inside(p.worktree, allowedDirs()))
        .map((p) => ({ id: p.id, worktree: p.worktree, updated: p.time?.updated ?? p.time?.created ?? 0 }))
    },
    async sessions(args) {
      if (isClaude(args)) return claude.sessions(folder(args))
      const dir = folder(args)
      const [list, status] = await Promise.all([fetchJson('GET', `/session${q(dir, '&roots=true&limit=100')}`),
        fetchJson('GET', `/session/status${q(dir)}`).catch(() => ({}))])
      return (list ?? []).filter((s) => !s.parentID && inside(s.directory, allowedDirs())).map((s) => ({
        id: s.id, title: s.title, directory: s.directory, agent: s.agent ?? null, model: s.model ?? null,
        created: s.time?.created ?? 0, updated: s.time?.updated ?? 0, status: status?.[s.id]?.type ?? 'idle', client: 'opencode', mode: modes.get(s.id) ?? 'ask' }))
    },
    async messages(args) {
      if (isClaude(args)) return slim(claude.messages(claudeSession(args), args.session))
      const dir = await session(args)
      return slim(await fetchJson('GET', `/session/${args.session}/message${q(dir, '&limit=200')}`))
    },
    async create(args) {
      if (isClaude(args)) return claude.create(folder(args))
      const dir = folder(args)
      return fetchJson('POST', `/session${q(dir)}`, args.title ? { title: String(args.title).slice(0, 120) } : {})
    },
    async rename(args) {
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 120) : ''
      if (!title) throw new OpError(400, 'Empty title.')
      if (isClaude(args)) { claudeSession(args); claude.rename(args.session, title); return { ok: true } }
      const dir = await session(args)
      await fetchJson('PATCH', `/session/${args.session}${q(dir)}`, { title })
      return { ok: true }
    },
    async remove(args) {
      if (isClaude(args)) { claudeSession(args); claude.remove(args.session); return { ok: true } }
      const dir = await session(args)
      await fetchJson('DELETE', `/session/${args.session}${q(dir)}`)
      modes.delete(args.session)
      return { ok: true }
    },
    async mode(args) {
      const value = mode(args.mode)
      if (isClaude(args)) { claudeSession(args); claude.mode(args.session, value); return { ok: true } }
      const dir = await session(args)
      setMode(args.session, value)
      limited.delete(args.session)   // the server never lets a bypass be chosen through Remote without permission
      try { await onMode(args.session, dir, value) } catch { /* the mode is kept: pending requests stay for the person */ }
      return { ok: true }
    },
    async prompt(args) {
      let files
      try { files = decodeFiles(args.files) } catch (err) { throw new OpError(err.status ?? 400, err.message) }
      if (typeof args.text !== 'string' || (!args.text && !files.length)) throw new OpError(400, 'Empty message.')
      if (files.length && !uploadsDir) throw new OpError(400, 'Attachments are not available on this runner.')
      if (isClaude(args)) {
        const dir = claudeSession(args)
        const own = typeof args.claude_model?.own === 'string' && /^[a-z][a-z0-9.\[\]-]{1,60}$/.test(args.claude_model.own) ? args.claude_model.own : null
        const model = own ? { own } : args.claude_model?.id ? { id: String(args.claude_model.id), context: Number(args.claude_model.context) || 128000 } : null
        claude.prompt(dir, args.session, args.text, { mode: args.mode === undefined ? undefined : mode(args.mode), noBypass: args.no_bypass === true,
          agent: typeof args.agent === 'string' ? args.agent : null, model, effort: own && EFFORTS.includes(args.effort) ? args.effort : null }, files)
        return { ok: true }
      }
      const dir = await session(args)
      turnMode(args, dir)
      const body = { parts: files.length ? openCodeParts(args.text, files, uploadsDir, args.session) : [{ type: 'text', text: args.text }] }
      if (typeof args.agent === 'string') body.agent = args.agent
      if (args.model?.providerID && args.model?.modelID) body.model = { providerID: String(args.model.providerID), modelID: String(args.model.modelID) }
      if (EFFORT.test(args.effort ?? '')) body.variant = args.effort   // one of the model's variants (its reasoning effort)
      await fetchJson('POST', `/session/${args.session}/prompt_async${q(dir)}`, body)
      return { ok: true }
    },
    /** Slash commands of this folder: OpenCode's own (`/command`, skills included) or Claude Code's. */
    async commands(args) {
      if (isClaude(args)) return claude.commands(folder(args))
      const list = await fetchJson('GET', `/command${q(folder(args))}`)
      return (list ?? []).filter((c) => typeof c?.name === 'string')
        .map((c) => ({ name: c.name, description: String(c.description ?? '').slice(0, 160), source: c.source === 'skill' ? 'skill' : 'command' }))
    },
    /** Runs one: OpenCode's command API, or the text "/name args" for Claude Code. It does not wait for the reply: the
     *  turn arrives as events, like a prompt. */
    async command(args) {
      const name = typeof args.command === 'string' ? args.command.trim().replace(/^\//, '') : ''
      if (!/^[\w.:-]{1,80}$/.test(name)) throw new OpError(400, 'Unknown command.')
      const rest = typeof args.arguments === 'string' ? args.arguments : ''
      if (isClaude(args)) return this.prompt({ ...args, text: `/${name}${rest ? ` ${rest}` : ''}` })
      const dir = await session(args)
      turnMode(args, dir)
      const body = { command: name, arguments: rest }
      if (typeof args.agent === 'string') body.agent = args.agent
      if (args.model?.providerID && args.model?.modelID) body.model = `${args.model.providerID}/${args.model.modelID}`
      if (EFFORT.test(args.effort ?? '')) body.variant = args.effort
      fetchJson('POST', `/session/${args.session}/command${q(dir)}`, body, { wait: false }).catch(() => undefined)
      return { ok: true }
    },
    /** "!ls": OpenCode runs one shell command in the session (its own `!` in the terminal). */
    async shell(args) {
      if (isClaude(args)) throw new OpError(400, 'Claude Code runs commands through the agent: ask it in a message.')
      if (typeof args.text !== 'string' || !args.text.trim()) throw new OpError(400, 'Empty command.')
      const dir = await session(args)
      const body = { command: args.text, agent: typeof args.agent === 'string' && args.agent ? args.agent : 'build' }
      if (args.model?.providerID && args.model?.modelID) body.model = { providerID: String(args.model.providerID), modelID: String(args.model.modelID) }
      fetchJson('POST', `/session/${args.session}/shell${q(dir)}`, body, { wait: false }).catch(() => undefined)
      return { ok: true }
    },
    /** /compact: a summary replaces the long history (OpenCode) or Claude Code's own /compact. */
    async compact(args) {
      if (isClaude(args)) return this.prompt({ ...args, text: '/compact' })
      const dir = await session(args)
      if (!args.model?.providerID || !args.model?.modelID) throw new OpError(400, 'Choose a model first: it writes the summary.')
      turnMode(args, dir)
      fetchJson('POST', `/session/${args.session}/summarize${q(dir)}`, { providerID: String(args.model.providerID), modelID: String(args.model.modelID) }, { wait: false })
        .catch(() => undefined)
      return { ok: true }
    },
    /** /undo and /redo: OpenCode takes back the last message and its file changes, or brings them back. */
    async undo(args) {
      if (isClaude(args)) throw new OpError(400, 'Undo is not available for Claude Code sessions here.')
      const dir = await session(args)
      if (args.redo) return (await fetchJson('POST', `/session/${args.session}/unrevert${q(dir)}`, {})) ?? { ok: true }
      const messages = await fetchJson('GET', `/session/${args.session}/message${q(dir)}`)
      const last = [...(messages ?? [])].reverse().find((m) => m?.info?.role === 'user')
      if (!last) throw new OpError(400, 'Nothing to undo.')
      return (await fetchJson('POST', `/session/${args.session}/revert${q(dir)}`, { messageID: last.info.id })) ?? { ok: true }
    },
    async abort(args) {
      if (isClaude(args)) { claudeSession(args); claude.abort(args.session); return { ok: true } }
      const dir = await session(args)
      await fetchJson('POST', `/session/${args.session}/abort${q(dir)}`)
      return { ok: true }
    },
    /** A piece of a file of an allowed folder (or an attachment saved by the chat), for the dashboard to download. */
    async file(args) {
      const dir = folder(args)
      if (typeof args.path !== 'string' || !args.path || args.path.length > 4096 || args.path.includes('\0')) throw new OpError(400, 'Bad path.')
      const mod = flavour(dir)
      try { return readPiece(mod.resolve(dir, args.path), args.offset, [...allowedDirs(), ...(uploadsDir ? [uploadsDir] : [])], inside) } catch (err) { throw new OpError(err.status ?? 500, err.message) }
    },
    async agents(args) {
      if (isClaude(args)) return claude.agents(folder(args))
      const list = await fetchJson('GET', `/agent${q(folder(args))}`)
      return (list ?? []).filter((a) => !a.hidden && a.mode !== 'subagent')
        .map((a) => ({ name: a.name, description: a.description ?? '', mode: a.mode }))
    },
    async models(args) {
      if (isClaude(args)) return { own: claude.ownModels() }
      const data = await fetchJson('GET', `/config/providers${q(folder(args))}`)
      return { default: data?.default ?? {}, providers: (data?.providers ?? []).map((p) => ({ id: p.id, name: p.name ?? p.id,
        models: Object.values(p.models ?? {}).map((m) => ({ id: m.id, name: m.name ?? m.id, ...variants(m) })) })) }
    },
    async permissions(args) {
      if (isClaude(args)) return claude.permissions(folder(args))
      const dir = folder(args)
      try {
        return await fetchJson('GET', `/permission${q(dir)}`)
      } catch (err) {
        // OpenCode 1.19 answers 400 for the whole list when one request cannot be written out (a webfetch without
        // timeout: "Expected JSON value ... metadata.timeout"). The requests seen on the event stream are shown instead,
        // so they can still be answered and the session does not stay stuck behind one nobody sees.
        if (!(err instanceof OpError) || err.status !== 502) throw err
        return seenRequests(dir)
      }
    },
    async reply(args) {
      const dir = folder(args)
      if (!PERMISSION_ID.test(args.permission ?? '') || !['once', 'always', 'reject'].includes(args.reply)) throw new OpError(400, 'Bad reply.')
      if (isClaude(args)) {
        if (!claude.reply(args.permission, args.reply)) throw new OpError(404, 'That permission request is no longer open.')
        return { ok: true }
      }
      await fetchJson('POST', `/permission/${args.permission}/reply${q(dir)}`, { reply: args.reply })
      return { ok: true }
    },
    /** Restarts OpenCode's server, or every Claude Code process of this runner (the next message resumes its session). */
    async reload(args) {
      if (isClaude(args)) { claude.stopAll(); return { ok: true } }
      await reload()
      return { ok: true }
    },
  }
}

/** The reply the runner gives by itself to a permission, from the mode of its session: null means ask the person. */
export function autoReply(mode, permission) {
  if (mode === 'bypass') return 'once'
  if (mode === 'acceptEdits' && EDIT_PERMISSIONS.has(permission)) return 'once'
  return null
}

/** The mode chosen for each chat session (OpenCode and Claude Code ids never collide), kept in this app's own
 *  `data/chat-modes.json` so a session reopened, or the runner restarted, keeps it. "ask" is the default: not stored. */
export class ChatModes {
  /** Kept in memory only: a mode chosen for a session lasts until the dashboard is logged out or the app restarts.
   *  Every session starts in ask. `file`, if given, is an old saved copy (before 0.28.1): removed, never read. */
  constructor(file, { max = 2000 } = {}) {
    this.max = max
    this.map = new Map()
    if (file) try { fs.rmSync(file, { force: true }) } catch { /* not there */ }
  }
  get(id) { return this.map.get(id) }
  has(id) { return this.map.has(id) }
  set(id, mode) {
    if (mode === 'ask') { this.delete(id); return this }
    this.map.delete(id)   // newest last: the oldest go first when there are too many
    this.map.set(id, mode)
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value)
    return this
  }
  delete(id) { return this.map.delete(id) }
  /** The sessions that had another mode than ask; all go back to ask. */
  clear() { const ids = [...this.map.keys()]; this.map.clear(); return ids }
}

/** OpenCode has no permission modes of its own: in "accept edits" and "bypass" the runner answers for the person, also
 *  for the subagents a session starts (child sessions take the mode of the session at the top). */
export class AutoAnswer {
  constructor({ modes, fetchJson, allowed, limited = new Set() }) {
    Object.assign(this, { modes, fetchJson, allowed, limited })
    this.parents = new Map()   // session -> its parent session, or null for a session at the top
  }

  /** Remembers which session started which, from the event stream. */
  see(global) {
    const ev = global?.payload
    if (ev?.type !== 'session.created' && ev?.type !== 'session.updated') return
    const info = ev.properties?.info
    if (typeof info?.id !== 'string') return
    if (this.parents.size > 5000) this.parents.clear()   // only a cache: asked again when needed
    this.parents.set(info.id, typeof info.parentID === 'string' ? info.parentID : null)
  }

  /** The session at the top of a session's chain, asking OpenCode for a session not seen yet. */
  async root(id, directory) {
    for (let i = 0; i < 8 && id; i++) {
      if (!SESSION_ID.test(id)) return id
      if (!this.parents.has(id)) {
        try {
          const info = await this.fetchJson('GET', `/session/${id}?directory=${encodeURIComponent(directory)}`)
          this.parents.set(id, typeof info?.parentID === 'string' ? info.parentID : null)
        } catch { return id }
      }
      const parent = this.parents.get(id)
      if (!parent) return id
      id = parent
    }
    return id
  }

  async replyFor(sessionID, permission, directory) {
    if (!SESSION_ID.test(sessionID ?? '')) return null
    const top = this.modes.has(sessionID) ? sessionID : await this.root(sessionID, directory)
    return autoReply(this.modeOf(top), permission)
  }

  /** A stored bypass acts as ask while the session's last turn came through Remote without bypass allowed. */
  modeOf(session) {
    const mode = this.modes.get(session)
    return mode === 'bypass' && this.limited.has(session) ? 'ask' : mode
  }

  /** A `permission.asked` of an allowed folder: true when the runner answered it (then it is not shown). */
  async handle(global) {
    const ev = global?.payload
    const p = ev?.properties ?? {}
    if (ev?.type !== 'permission.asked' || !inside(global.directory, this.allowed()) || !PERMISSION_ID.test(p.id ?? '')) return false
    const reply = await this.replyFor(p.sessionID, p.permission, global.directory)
    if (!reply) return false
    try {
      await this.fetchJson('POST', `/permission/${p.id}/reply?directory=${encodeURIComponent(global.directory)}`, { reply })
      return true
    } catch { return false }
  }

  /** The mode of a session changed: the requests already waiting that it covers are answered (its subagents' too). */
  async modeChanged(session, directory, chosen) {
    const mode = this.modes.get(session) === chosen ? this.modeOf(session) : chosen
    if (mode !== 'bypass' && mode !== 'acceptEdits') return
    const list = await this.fetchJson('GET', `/permission?directory=${encodeURIComponent(directory)}`)
    for (const p of Array.isArray(list) ? list : []) {
      if (!PERMISSION_ID.test(p?.id ?? '') || !SESSION_ID.test(p?.sessionID ?? '')) continue
      if (p.sessionID !== session && await this.root(p.sessionID, directory) !== session) continue
      const reply = autoReply(mode, p.permission)
      if (reply) await this.fetchJson('POST', `/permission/${p.id}/reply?directory=${encodeURIComponent(directory)}`, { reply }).catch(() => {})
    }
  }
}

/** Streamed text comes as one `message.part.delta` per token: the deltas of one part within `ms` go as one event (same
 *  shape, the texts joined). Any other frame first sends what is waiting, so the order never changes. */
export class DeltaBatcher {
  constructor(send, { ms = 40, timers = { setTimeout, clearTimeout } } = {}) {
    Object.assign(this, { out: send, ms, timers })
    this.held = null
    this.timer = null
  }

  static key(frame) {
    const p = frame?.t === 'ev' && frame.event?.type === 'message.part.delta' ? frame.event.properties : null
    return p && typeof p.delta === 'string' ? JSON.stringify([frame.directory, p.sessionID, p.messageID, p.partID, p.field]) : null
  }

  send(frame) {
    const key = DeltaBatcher.key(frame)
    if (key && this.held?.key === key) {
      this.held.frame.event.properties.delta += frame.event.properties.delta
      return
    }
    this.flush()
    if (!key) { this.out(frame); return }
    this.held = { key, frame: { ...frame, event: { ...frame.event, properties: { ...frame.event.properties } } } }
    this.timer = this.timers.setTimeout(() => { this.timer = null; this.flush() }, this.ms)
    this.timer?.unref?.()
  }

  flush() {
    if (this.timer) { this.timers.clearTimeout(this.timer); this.timer = null }
    const held = this.held
    this.held = null
    if (held) this.out(held.frame)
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
  return { t: 'ev', directory: global.directory, event: slim(event) }
}

// ------------------------------------------------------------------ config changes
/** OpenCode sessions working right now, from the event stream (an entry older than an hour is taken as missed). */
export class BusySessions {
  constructor(now = () => Date.now()) { this.now = now; this.since = new Map(); this.where = new Map(); this.asked = new Map() }
  see(event, directory) {
    const p = event?.properties ?? {}
    if (event?.type === 'session.status' && p.sessionID) {
      if (p.status?.type === 'busy' || p.status?.type === 'retry') { this.since.set(p.sessionID, this.now()); this.where.set(p.sessionID, directory) }
      else this.since.delete(p.sessionID)
    } else if ((event?.type === 'session.idle' || event?.type === 'session.error' || event?.type === 'session.deleted') && (p.sessionID || p.info?.id)) {
      this.since.delete(p.sessionID ?? p.info.id)
    } else if (event?.type === 'permission.asked' && typeof p.id === 'string') {
      this.asked.set(p.id, { sessionID: p.sessionID, directory, request: p })
    } else if (event?.type === 'permission.replied') {
      this.asked.delete(p.requestID ?? p.permissionID ?? p.id)
    }
  }
  clear() { this.since.clear(); this.where.clear(); this.asked.clear() }

  /** The requests asked in this folder and not answered yet, as the event stream showed them. */
  requests(directory) {
    return [...this.asked.values()].filter((a) => a.directory === directory && a.request).map((a) => a.request)
  }

  /** OpenCode is restarted: what a finished turn says for each session working, and each open request closed, as
   *  `{ directory, event }`. Everything is forgotten. */
  settle() {
    const out = []
    for (const id of this.since.keys()) {
      const directory = this.where.get(id)
      out.push({ directory, event: { type: 'session.status', properties: { sessionID: id, status: { type: 'idle' } } } },
        { directory, event: { type: 'session.idle', properties: { sessionID: id } } })
    }
    for (const [id, { sessionID, directory }] of this.asked) {
      out.push({ directory, event: { type: 'permission.replied', properties: { sessionID, requestID: id, reply: 'reject' } } })
    }
    this.clear()
    return out
  }
  get any() {
    for (const [id, at] of this.since) if (this.now() - at > 3_600_000) this.since.delete(id)
    return this.since.size > 0
  }
}

const stamp = (file) => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}` } catch { return 'none' } }

/** OpenCode reads its config only when it starts: when this app rewrites it (accounts, models, Store), the server is
 *  restarted, but only once none of its sessions is working, so no answer is cut off. `onChange` is told as soon as a
 *  change is seen (before the wait). Returns a function that stops. */
export function reloadOnChange({ file, busy, restart, every = 3000, onWait = () => {}, onChange = () => {} }) {
  let seen = stamp(file)
  let pending = false
  let running = false
  let told = false
  const tick = async () => {
    const now = stamp(file)
    if (now !== seen) { seen = now; pending = true; try { onChange() } catch { /* only a notice */ } }
    if (!pending || running) return
    if (busy()) { if (!told) { told = true; onWait() } return }
    pending = false
    told = false
    running = true
    try { await restart() } finally { running = false }
  }
  const timer = setInterval(() => { void tick() }, every)
  timer.unref?.()
  return { stop: () => clearInterval(timer), tick }
}

/** What the runner does when the app's config changes, and what the chat is told (`models` frames):
 *  - `restart` (once no OpenCode session works): "reloading" for OpenCode only now, so "Loading models…" never covers a
 *    turn waiting for a permission; the turns end, the server restarts, and `up()` says "ready" when it answers.
 *  - `onChange` (at once): Claude Code processes not in a turn end, so the next message starts one with the new setup;
 *    "reloading" only when one ended, then "ready" (the chat reads its model list again). */
export function modelReloads({ send, claude, endTurns, restart, log: say = log }) {
  let pending = false
  return {
    async restart() {
      say('The OpenCode config changed: restarting the chat\'s OpenCode server.')
      pending = true
      send({ t: 'models', client: 'opencode', state: 'reloading' })
      endTurns()
      await restart()
    },
    onChange() {
      if (!claude) return
      if (claude.stopIdle()) send({ t: 'models', client: 'claude', state: 'reloading' })
      send({ t: 'models', client: 'claude', state: 'ready' })
    },
    up() {
      if (!pending) return
      pending = false
      send({ t: 'models', client: 'opencode', state: 'ready' })
    },
  }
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

  /** `{ wait: false }` is for calls that last as long as a turn (command, shell, summary): the caller does not await
   *  them, and they get a long limit so a slow model is not cut off by us. */
  async fetchJson(method, route, body, { wait = true } = {}) {
    if (!this.url) throw new OpError(503, 'The OpenCode server is starting. Try again in a few seconds.')
    const res = await fetch(this.url + route, {
      method, signal: AbortSignal.timeout(wait ? 25_000 : 30 * 60_000),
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

/** Where Claude Code may be logged in, by side: this one, and on Windows with WSL the other one too. */
export function usageSides(host = HOST, homes = claudeHomes) {
  try { return homes(host).map((h) => ({ side: h.side === 'linux' && host === 'mac' ? 'mac' : h.side, home: path.dirname(h.dir) })) } catch { return [{ side: host, home: os.homedir() }] }
}

export async function run({ env = readEnv(), bin = process.env.OCH_RUNNER_OPENCODE || 'opencode' } = {}) {
  const port = env.OCH_PORT || '8787'
  const token = env.OCH_API_TOKEN
  if (!token) { log('No OCH_API_TOKEN in .env: run och setup first.'); return 1 }
  const configDir = path.join(env.OCH_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager')
  // General conversations (not about a project) live in a folder of this app's own, always allowed.
  const chatsDir = path.join(configDir, 'chats')
  try { fs.mkdirSync(chatsDir, { recursive: true }) } catch (err) { log(`Could not create ${chatsDir}: ${err.message}`) }
  const withChats = (dirs) => [...(Array.isArray(dirs) ? dirs : []), chatsDir]
  let allowed = []
  let socket = null
  let attempt = 0
  // Every frame goes through the batcher: streamed text leaves in pieces of ~40 ms instead of one frame per token.
  const batcher = new DeltaBatcher((frame) => { if (socket?.readyState === 1) socket.send(JSON.stringify(frame)) })
  const send = (frame) => batcher.send(frame)
  const claudeBin = process.env.OCH_CLAUDE_BIN || 'claude'
  const versions = { opencode: version(bin), claude: version(claudeBin) }
  const server = new OpenCodeServer({ bin, onState: (up) => {
    send({ t: 'server', up })
    if (!up) return
    pumpEvents()
    reloads.up()
  } })
  const modes = new ChatModes(path.join(ROOT, 'data', 'chat-modes.json'))   // session -> mode chosen in the chat
  const claude = versions.claude ? new ClaudeSessions({ bin: claudeBin, dataDir: path.join(ROOT, 'data'), configDir, token,
    proxyUrl: `http://127.0.0.1:${port}/anthropic`, modes, log,
    emit: (directory, event) => { if (inside(directory, allowed)) send({ t: 'ev', directory, event: slim(event) }) } }) : null
  let boot = null   // the start of OpenCode Harbor this runner talks to
  function resetModes(why) {
    const ids = modes.clear()
    // A Claude Code process still running in another mode goes back to ask too.
    for (const id of ids) if (claude?.live?.has(id)) try { claude.mode(id, 'ask') } catch { /* gone */ }
    if (ids.length) log(`${why}: ${ids.length} chat session(s) back to Ask.`)
  }
  const busy = new BusySessions()
  let watching = null
  const fetchJson = (...a) => server.fetchJson(...a)
  const limited = new Set()   // OpenCode sessions whose last turn came through Remote without bypass allowed
  const auto = new AutoAnswer({ modes, fetchJson, allowed: () => allowed, limited })
  /** OpenCode restarted: the turns that were running end in the chat as finished ones do, their requests close. */
  const endTurns = () => {
    for (const { directory, event } of busy.settle()) if (inside(directory, allowed)) send({ t: 'ev', directory, event })
  }
  const reloads = modelReloads({ send, claude, endTurns, restart: () => server.restart() })
  const ops = operations(fetchJson, () => allowed, async () => { endTurns(); await server.restart() }, claude, modes, path.join(configDir, 'uploads'),
    (session, directory, mode) => auto.modeChanged(session, directory, mode), limited, (directory) => busy.requests(directory))

  let pumping = false
  async function pumpEvents() {
    if (pumping) return
    pumping = true
    try {
      while (server.url) {
        try {
          const res = await fetch(server.url + '/global/event', { headers: { authorization: server.auth, accept: 'text/event-stream' } })
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          await readSse(res.body, (global) => {
            busy.see(global?.payload, global?.directory)
            auto.see(global)
            const frame = forwardable(global, allowed)
            if (!frame) return
            // A request the mode answers by itself is never shown, not even for a moment.
            if (frame.event.type === 'permission.asked') auto.handle(global).then((done) => { if (!done) send(frame) }, () => send(frame))
            else send(frame)
          })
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
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, token, machine: MACHINE, client: 'opencode', versions, chats: chatsDir }))
    ws.onmessage = (msg) => {
      let frame
      try { frame = JSON.parse(String(msg.data)) } catch { return }
      if (frame.t === 'welcome') {
        // Another start of the app: the modes chosen before go back to ask.
        if (frame.boot && boot && frame.boot !== boot) resetModes('OpenCode Harbor restarted')
        boot = frame.boot ?? boot
        attempt = 0
        allowed = withChats(frame.allowed_dirs)
        sendOwn(true)
        log(`Connected to OpenCode Harbor as ${frame.id}. Allowed folders: ${allowed.join(', ') || 'none yet'}`)
        if (!server.child) {
          const file = path.join(configDir, path.basename(frame.config_file || 'opencode.json'))
          server.env = { OPENCODE_CONFIG: file, OCH_API_TOKEN: token }
          server.start()
          // Accounts or models changed in the dashboard: the chat's OpenCode picks them up by itself.
          watching ??= reloadOnChange({ file, busy: () => busy.any, restart: reloads.restart, onChange: reloads.onChange,
            onWait: () => log('The OpenCode config changed: restarting OpenCode when its sessions finish.') })
        } else send({ t: 'server', up: Boolean(server.url) })
      } else if (frame.t === 'config') {
        allowed = withChats(frame.allowed_dirs)
      } else if (frame.t === 'reset_modes') {
        resetModes('The dashboard was logged out')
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

  // The person's own OpenCode providers, for the chat's Claude Code: sent on connecting and when they change.
  let ownSent = ''
  function sendOwn(force = false) {
    let list = []
    try { list = ownProviders() } catch { list = [] }
    const text = JSON.stringify(list)
    if (!force && text === ownSent) return
    ownSent = text
    send({ t: 'own', providers: list })
  }
  setInterval(() => sendOwn(), 30_000).unref?.()

  // The person's own Claude plan usage, as claude.ai shows it, every 2 minutes, from each side Claude Code is logged in
  // on (WSL and Windows can each have another account): a change goes at once, the same figures again every 10 minutes
  // (so "read 3 minutes ago" is true), and right after Claude Code's login file changes here (a /login).
  const usageHomes = versions.claude ? usageSides() : []
  const usageSent = new Map()
  async function sendUsage() {
    for (const { side, home } of usageHomes) {
      const { limits, account, problem } = await readUsage({ home })
      if (!limits && !problem) continue   // no answer: next time
      if (problem === 'no-login' && side !== HOST) continue   // no Claude Code login on the other side: nothing to say
      const body = JSON.stringify({ v: 1, ...(limits || {}), ...(account ? { account } : {}), ...(problem ? { problem } : {}), side })
      const last = usageSent.get(side)
      if (last && last.body === body && Date.now() - last.at < 600_000) continue
      try {
        const r = await fetch(`http://127.0.0.1:${port}/office/limits`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body })
        await r.arrayBuffer()
        if (r.ok) usageSent.set(side, { body, at: Date.now() })
      } catch { /* the server is restarting: next time */ }
    }
  }
  setTimeout(() => void sendUsage(), 5_000).unref?.()
  setInterval(() => void sendUsage(), 120_000).unref?.()
  let loginChanged = null
  try {
    fs.watch(path.join(os.homedir(), '.claude'), { persistent: false }, (_, name) => {
      if (name && name !== '.credentials.json') return
      clearTimeout(loginChanged)
      loginChanged = setTimeout(() => void sendUsage(), 2_000)
    })
  } catch { /* no ~/.claude: Claude Code is not set up here */ }

  const quit = async () => { claude?.stopAll(); await server.stop(); process.exit(0) }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  connect()
  return new Promise(() => {})
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
