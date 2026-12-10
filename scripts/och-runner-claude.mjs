// Claude Code for the Agents chat: sessions read from ~/.claude/projects (never written, rule 5), and turns run with
// `claude -p` in stream-json mode, whose output is turned into the same events the chat already reads from OpenCode.
// Permissions come as `can_use_tool` control requests (--permission-prompt-tool stdio) and are answered from the chat.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { claudeEnv } from './claude-launch.mjs'
import { claudeContent, shownParts } from './och-runner-files.mjs'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const MODES = { ask: 'manual', acceptEdits: 'acceptEdits', bypass: 'bypassPermissions', plan: 'plan' }
const IDLE_MS = 10 * 60 * 1000
const MAX_SESSIONS = 100

/** Claude Code's folder name for a project: every character that is not a letter or a digit becomes '-'. */
export const projectSlug = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-')

const textOf = (content) => typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('') : ''
const toolOutput = (content) => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : b?.type === 'image' ? '[image]' : '')).join('\n') : ''
/** User lines that are not something the person wrote: command wrappers, reminders, interrupted markers. */
const machineText = (t) => !t.trim() || /^\s*<(command-|local-command|system-reminder|bash-|user-memory)/.test(t) || t.startsWith('[Request interrupted')
const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0)

/** The chat's messages from the lines of one Claude Code transcript. */
export function messagesFromLines(lines, sessionID) {
  const out = []
  const byId = new Map()
  const tools = new Map()
  for (const raw of lines) {
    let d
    try { d = JSON.parse(raw) } catch { continue }
    if (d.isSidechain || d.isMeta || !d.message) continue
    if (d.type === 'user') {
      const content = d.message.content
      if (Array.isArray(content)) {
        for (const b of content) {
          if (b?.type !== 'tool_result' || !tools.has(b.tool_use_id)) continue
          const part = tools.get(b.tool_use_id)
          part.state = { ...part.state, status: b.is_error ? 'error' : 'completed', output: toolOutput(b.content).slice(0, 20000) }
        }
      }
      const text = textOf(content)
      const id = d.uuid ?? `u${out.length}`
      const files = Array.isArray(content) ? content.filter((b) => (b?.type === 'image' || b?.type === 'document') && b.source?.type === 'base64')
        .map((b, i) => ({ id: `${id}-f${i}`, messageID: id, type: 'file', mime: b.source.media_type, filename: b.title ?? (b.type === 'image' ? 'image' : 'document'),
          url: b.type === 'image' ? `data:${b.source.media_type};base64,${b.source.data}` : '' })) : []
      if (machineText(text) && !files.length) continue
      out.push({ info: { id, sessionID, role: 'user', time: { created: ms(d.timestamp) } },
        parts: [...(machineText(text) ? [] : [{ id: `${id}-0`, messageID: id, type: 'text', text }]), ...files] })
    } else if (d.type === 'assistant') {
      const id = d.message.id ?? d.uuid
      let msg = byId.get(id)
      if (!msg) {
        msg = { info: { id, sessionID, role: 'assistant', modelID: d.message.model, time: { created: ms(d.timestamp) } }, parts: [] }
        byId.set(id, msg)
        out.push(msg)
      }
      for (const b of d.message.content ?? []) {
        if (b.type === 'text' && b.text) msg.parts.push({ id: `${id}-${msg.parts.length}`, messageID: id, type: 'text', text: b.text })
        else if (b.type === 'thinking' && b.thinking) msg.parts.push({ id: `${id}-${msg.parts.length}`, messageID: id, type: 'reasoning', text: b.thinking })
        else if (b.type === 'tool_use') {
          const part = { id: b.id, messageID: id, type: 'tool', tool: b.name, state: { status: 'running', input: b.input } }
          tools.set(b.id, part)
          msg.parts.push(part)
        }
      }
    }
  }
  return out
}

/** Title and first message of a transcript, read once per listing. */
export function summaryOf(lines) {
  let title = null
  let first = null
  for (const raw of lines) {
    if (!raw.includes('"type":"custom-title"') && !raw.includes('"type":"summary"') && !raw.includes('"type":"agent-name"') && (first || !raw.includes('"type":"user"'))) continue
    let d
    try { d = JSON.parse(raw) } catch { continue }
    if (d.type === 'custom-title' && d.customTitle) title = d.customTitle
    else if (d.type === 'agent-name' && d.agentName && !title) title = d.agentName
    else if (d.type === 'summary' && d.summary && !title) title = d.summary
    else if (d.type === 'user' && !first && !d.isMeta && !d.isSidechain) {
      const t = textOf(d.message?.content)
      if (!machineText(t)) first = t
    }
  }
  return { title, first }
}

/** Turns the stream-json output of one turn into chat events. One translator per running process. */
export class Translator {
  constructor(sessionID) {
    this.sessionID = sessionID
    this.current = null      // message id being streamed
    this.blocks = new Map()  // stream index -> part id
    this.counts = new Map()  // message id -> parts finished from full assistant events
    this.tools = new Map()   // tool_use id -> part
  }

  partEvent(part) { return { type: 'message.part.updated', properties: { sessionID: this.sessionID, part: { ...part, sessionID: this.sessionID } } } }

  /** Events for one line of output. */
  events(d) {
    const sid = this.sessionID
    const out = []
    if (d.type === 'system' && d.subtype === 'status' && d.status === 'requesting') {
      out.push({ type: 'session.status', properties: { sessionID: sid, status: { type: 'busy' } } })
    } else if (d.type === 'stream_event') {
      const e = d.event ?? {}
      if (e.type === 'message_start' && e.message?.id) {
        this.current = e.message.id
        this.blocks.clear()
        out.push({ type: 'message.updated', properties: { info: { id: e.message.id, sessionID: sid, role: 'assistant', modelID: e.message.model, time: { created: Date.now() } } } })
      } else if (e.type === 'content_block_start' && this.current) {
        const b = e.content_block ?? {}
        if (b.type === 'text' || b.type === 'thinking') {
          const id = `${this.current}-s${e.index}`
          this.blocks.set(e.index, id)
          out.push(this.partEvent({ id, messageID: this.current, type: b.type === 'text' ? 'text' : 'reasoning', text: '' }))
        }
      } else if (e.type === 'content_block_delta' && this.blocks.has(e.index)) {
        const delta = e.delta?.text ?? e.delta?.thinking
        if (typeof delta === 'string' && delta) {
          out.push({ type: 'message.part.delta', properties: { sessionID: sid, messageID: this.current, partID: this.blocks.get(e.index), field: 'text', delta } })
        }
      }
    } else if (d.type === 'assistant' && d.message) {
      const id = d.message.id ?? d.uuid
      for (const b of d.message.content ?? []) {
        if (b.type === 'tool_use') {
          const part = { id: b.id, messageID: id, type: 'tool', tool: b.name, state: { status: 'running', input: b.input } }
          this.tools.set(b.id, part)
          out.push(this.partEvent(part))
        } else if ((b.type === 'text' || b.type === 'thinking') && id !== this.current) {
          // Not streamed (no partial messages for this one): the whole block at once.
          const n = (this.counts.get(id) ?? 0) + 1
          this.counts.set(id, n)
          if (n === 1) out.push({ type: 'message.updated', properties: { info: { id, sessionID: sid, role: 'assistant', modelID: d.message.model, time: { created: Date.now() } } } })
          out.push(this.partEvent({ id: `${id}-f${n}`, messageID: id, type: b.type === 'text' ? 'text' : 'reasoning', text: b.text ?? b.thinking ?? '' }))
        }
      }
    } else if (d.type === 'user' && Array.isArray(d.message?.content)) {
      for (const b of d.message.content) {
        const part = b?.type === 'tool_result' && this.tools.get(b.tool_use_id)
        if (!part) continue
        part.state = { ...part.state, status: b.is_error ? 'error' : 'completed', output: toolOutput(b.content).slice(0, 20000) }
        out.push(this.partEvent(part))
      }
    } else if (d.type === 'result') {
      if (d.is_error && d.subtype !== 'error_during_execution') {
        out.push({ type: 'session.error', properties: { sessionID: sid, error: { name: 'APIError', data: { message: String(d.result ?? d.subtype ?? 'Claude Code stopped with an error.').slice(0, 500) } } } })
      }
      out.push({ type: 'session.status', properties: { sessionID: sid, status: { type: 'idle' } } })
      out.push({ type: 'session.idle', properties: { sessionID: sid } })
    }
    return out
  }
}

/** What a permission card shows for a tool call: the command, the file or the address. */
export function permissionPatterns(tool, input = {}) {
  const v = input.command ?? input.file_path ?? input.notebook_path ?? input.path ?? input.url ?? input.pattern ?? input.prompt
  return [`${v ?? JSON.stringify(input)}`.slice(0, 2000)]
}

/** The Claude Code side of a runner. `emit(directory, event)` sends an event to the dashboard. */
const OWN_MODEL = /^claude-[a-z0-9.-]{1,60}$/
const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku']

/** "claude-opus-5-5" -> "Opus 5.5", "claude-haiku-4-5-20251001" -> "Haiku 4.5". */
export function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  if (!m) return id
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

/** The models of the person's own Claude plan: those their recent Claude Code sessions answered with (read only), newest
 *  version of each family, and the family aliases Claude Code knows for the families not seen yet. */
export function ownModels(home, { files = 30, tail = 256 * 1024 } = {}) {
  const root = path.join(home, '.claude', 'projects')
  const seen = new Set()
  let list = []
  try {
    for (const d of fs.readdirSync(root)) {
      const dir = path.join(root, d)
      try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) list.push(path.join(dir, f)) } catch { /* not a folder */ }
    }
    list = list.map((f) => { try { return [f, fs.statSync(f).mtimeMs] } catch { return [f, 0] } }).sort((a, b) => b[1] - a[1]).slice(0, files).map(([f]) => f)
  } catch { list = [] }
  for (const f of list) {
    try {
      const size = fs.statSync(f).size
      const fd = fs.openSync(f, 'r')
      const buf = Buffer.alloc(Math.min(size, tail))
      fs.readSync(fd, buf, 0, buf.length, size - buf.length)
      fs.closeSync(fd)
      for (const m of buf.toString('utf8').matchAll(/"model":"(claude-[a-z0-9.-]+)"/g)) if (OWN_MODEL.test(m[1])) seen.add(m[1])
    } catch { /* unreadable */ }
  }
  const version = (id) => (/-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id) ?? []).slice(1).map((n) => Number(n ?? 0))
  const newer = (a, b) => { const [x, y] = [version(a), version(b)]; return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0) }
  const out = [{ id: '', name: 'Default (your Claude Code setting)' }]
  for (const family of FAMILIES) {
    const ids = [...seen].filter((id) => id.startsWith(`claude-${family}-`)).sort(newer).reverse()
    if (ids.length) out.push({ id: ids[0], name: modelName(ids[0]) })
    else if (family !== 'fable') out.push({ id: family, name: `${family[0].toUpperCase()}${family.slice(1)} (latest)` })
  }
  return out
}

export class ClaudeSessions {
  constructor({ bin = 'claude', home = os.homedir(), dataDir, configDir, token, proxyUrl, emit, spawnFn = spawn }) {
    Object.assign(this, { bin, home, dataDir, configDir, token, proxyUrl, emit, spawnFn })
    this.live = new Map()      // session id -> { proc, directory, key, translator, timer }
    this.pending = new Map()   // permission id -> { session, requestId, input }
    this.fresh = new Map()     // session id -> directory, created here and not started yet
  }

  projectDir(dir) { return path.join(this.home, '.claude', 'projects', projectSlug(dir)) }

  // Titles set and sessions removed from the chat live in our own file: Claude Code's files are never written.
  own() {
    try { return JSON.parse(fs.readFileSync(path.join(this.dataDir, 'claude-chat.json'), 'utf8')) } catch { return { titles: {}, hidden: [] } }
  }

  saveOwn(data) {
    fs.mkdirSync(this.dataDir, { recursive: true })
    fs.writeFileSync(path.join(this.dataDir, 'claude-chat.json'), `${JSON.stringify(data)}\n`)
  }

  sessions(dir) {
    const own = this.own()
    const folder = this.projectDir(dir)
    let files = []
    try { files = fs.readdirSync(folder).filter((f) => f.endsWith('.jsonl') && UUID.test(f.slice(0, -6))) } catch { /* no session here yet */ }
    const list = files.map((f) => ({ f, mtime: fs.statSync(path.join(folder, f)).mtimeMs }))
      .filter(({ f }) => !own.hidden.includes(f.slice(0, -6)))
      .sort((a, b) => b.mtime - a.mtime).slice(0, MAX_SESSIONS)
      .map(({ f, mtime }) => {
        const id = f.slice(0, -6)
        const { title, first } = summaryOf(fs.readFileSync(path.join(folder, f), 'utf8').split('\n'))
        return { id, title: own.titles[id] ?? title ?? first?.slice(0, 80) ?? '', directory: dir, created: mtime, updated: mtime,
          status: this.live.get(id)?.busy ? 'busy' : 'idle', client: 'claude' }
      })
    for (const [id, d] of this.fresh) {
      if (d === dir && !list.some((s) => s.id === id)) list.unshift({ id, title: own.titles[id] ?? '', directory: dir, created: Date.now(), updated: Date.now(), status: 'idle', client: 'claude' })
    }
    return list
  }

  belongs(dir, id) {
    return this.fresh.get(id) === dir || fs.existsSync(path.join(this.projectDir(dir), `${id}.jsonl`))
  }

  messages(dir, id) {
    try { return messagesFromLines(fs.readFileSync(path.join(this.projectDir(dir), `${id}.jsonl`), 'utf8').split('\n'), id) } catch { return [] }
  }

  create(dir) {
    const id = randomUUID()
    this.fresh.set(id, dir)
    return { id, directory: dir, title: '' }
  }

  rename(id, title) { const own = this.own(); own.titles[id] = title; this.saveOwn(own) }

  remove(id) {
    const own = this.own()
    if (!own.hidden.includes(id)) own.hidden.push(id)
    this.saveOwn(own)
    this.stop(id)
    this.fresh.delete(id)
  }

  /** Our agents (Store plugin) and the person's own, read only. */
  /** Slash commands Claude Code runs in this folder: the person's and the project's `.claude/commands` (sub folders give
   *  "a:b" names), and their skills. They are sent as the text "/name args", which Claude Code expands itself. */
  commands(dir) {
    const out = new Map()
    const describe = (file) => {
      try {
        const text = fs.readFileSync(file, 'utf8').slice(0, 4000)
        const m = text.match(/^---\n([\s\S]*?)\n---/)
        const d = m?.[1].match(/^description:\s*(.+)$/m)?.[1]
        return (d ?? text.replace(/^---[\s\S]*?---/, '').trim().split('\n')[0] ?? '').replace(/^["']|["']$/g, '').slice(0, 160)
      } catch { return '' }
    }
    const walk = (root, prefix, source) => {
      let entries = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const full = path.join(root, e.name)
        if (e.isDirectory()) walk(full, `${prefix}${e.name}:`, source)
        else if (e.name.endsWith('.md')) { const name = `${prefix}${e.name.slice(0, -3)}`; if (!out.has(name)) out.set(name, { name, description: describe(full), source }) }
      }
    }
    const skills = (root) => {
      let entries = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const file = path.join(root, e.name, 'SKILL.md')
        if (e.isDirectory() && fs.existsSync(file) && !out.has(e.name)) out.set(e.name, { name: e.name, description: describe(file), source: 'skill' })
      }
    }
    walk(path.join(dir, '.claude', 'commands'), '', 'command')
    walk(path.join(this.home, '.claude', 'commands'), '', 'command')
    skills(path.join(dir, '.claude', 'skills'))
    skills(path.join(this.home, '.claude', 'skills'))
    skills(path.join(this.configDir, 'claude-plugin', 'skills'))
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  agents(dir) {
    const names = new Set()
    for (const d of [path.join(this.home, '.claude', 'agents'), path.join(dir, '.claude', 'agents'), path.join(this.configDir, 'claude-plugin', 'agents')]) {
      try { for (const f of fs.readdirSync(d)) if (f.endsWith('.md')) names.add(f.slice(0, -3)) } catch { /* none */ }
    }
    return [...names].sort().map((name) => ({ name, description: '', mode: 'primary' }))
  }

  ownModels() { return ownModels(this.home) }

  args(id, { mode, agent, model }, resume) {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-prompt-tool', 'stdio', '--permission-mode', MODES[mode] ?? 'manual', resume ? '--resume' : '--session-id', id]
    if (agent) args.push('--agent', agent)
    if (model?.own) args.push('--model', model.own)   // a model of the person's own plan
    const settings = path.join(this.dataDir, 'claude-settings.json')   // the Office hook, written by och when the Office is on
    if (fs.existsSync(settings)) args.push('--settings', settings)
    const mcp = path.join(this.configDir, 'claude-mcp.json')
    try { if (Object.keys(JSON.parse(fs.readFileSync(mcp, 'utf8')).mcpServers ?? {}).length) args.push(`--mcp-config=${mcp}`) } catch { /* none */ }
    if (fs.existsSync(path.join(this.configDir, 'claude-plugin', '.claude-plugin', 'plugin.json'))) args.push(`--plugin-dir=${path.join(this.configDir, 'claude-plugin')}`)
    return args
  }

  /** A clean environment: nothing of a Claude Code session that started the runner leaks into the child. */
  env(model) {
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE_CODE_') && k !== 'CLAUDECODE'))
    const office = { OCH_OFFICE_URL: this.proxyUrl.replace(/\/anthropic$/, '/office/events'), OCH_API_TOKEN: this.token }
    if (!model || model.own) return { ...base, ...office }
    const all = Object.fromEntries(['opus', 'sonnet', 'haiku', 'fable'].map((f) => [f, model.id]))
    return { ...claudeEnv(base, { url: this.proxyUrl, token: this.token, choice: { main: { alias_id: model.id, context_limit: model.context ?? 128000 }, families: all } }), ...office }
  }

  start(dir, id, opts) {
    const key = JSON.stringify([opts.agent ?? null, opts.model?.id ?? null, opts.model?.own ?? null])
    const old = this.live.get(id)
    if (old && old.key === key) return old
    if (old) this.stop(id)
    const resume = fs.existsSync(path.join(this.projectDir(dir), `${id}.jsonl`))
    const [cmd, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', this.bin, ...this.args(id, opts, resume)]] : [this.bin, this.args(id, opts, resume)]
    const proc = this.spawnFn(cmd, args, { cwd: dir, env: this.env(opts.model), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    const entry = { proc, directory: dir, key, translator: new Translator(id), busy: false, timer: null, mode: opts.mode, counter: 0 }
    this.live.set(id, entry)
    let buf = ''
    proc.stdout.on('data', (chunk) => {
      buf += chunk
      let at
      while ((at = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, at)
        buf = buf.slice(at + 1)
        let d
        try { d = JSON.parse(line) } catch { continue }
        this.handle(id, entry, d)
      }
    })
    proc.on('exit', () => {
      if (this.live.get(id) !== entry) return
      this.live.delete(id)
      if (entry.busy) {
        this.emit(dir, { type: 'session.error', properties: { sessionID: id, error: { name: 'APIError', data: { message: 'Claude Code stopped.' } } } })
        this.emit(dir, { type: 'session.idle', properties: { sessionID: id } })
      }
      for (const [pid, p] of this.pending) if (p.session === id) this.pending.delete(pid)
    })
    proc.on('error', () => {})
    this.fresh.delete(id)
    return entry
  }

  handle(id, entry, d) {
    if (d.type === 'control_request' && d.request?.subtype === 'can_use_tool') {
      const permission = `per_${String(d.request_id).replace(/[^A-Za-z0-9]/g, '').slice(0, 60)}`
      this.pending.set(permission, { session: id, requestId: d.request_id, input: d.request.input, tool: d.request.tool_name })
      this.emit(entry.directory, { type: 'permission.asked', properties: { id: permission, sessionID: id, permission: d.request.tool_name,
        patterns: permissionPatterns(d.request.tool_name, d.request.input), metadata: {} } })
      return
    }
    if (d.type === 'result') entry.busy = false
    for (const ev of entry.translator.events(d)) this.emit(entry.directory, ev)
    if (d.type === 'result') this.idleLater(id, entry)
  }

  idleLater(id, entry) {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => this.stop(id), IDLE_MS)
    entry.timer.unref?.()
  }

  prompt(dir, id, text, opts, files = []) {
    const entry = this.start(dir, id, opts)
    if (entry.mode !== opts.mode) this.mode(id, opts.mode)
    clearTimeout(entry.timer)
    entry.busy = true
    const uid = `user-${Date.now()}`
    this.emit(dir, { type: 'message.updated', properties: { info: { id: uid, sessionID: id, role: 'user', time: { created: Date.now() } } } })
    if (text) this.emit(dir, entry.translator.partEvent({ id: `${uid}-0`, messageID: uid, type: 'text', text }))
    shownParts(files).forEach((p, i) => this.emit(dir, entry.translator.partEvent({ id: `${uid}-f${i}`, messageID: uid, ...p })))
    this.emit(dir, { type: 'session.status', properties: { sessionID: id, status: { type: 'busy' } } })
    const content = files.length ? claudeContent(text, files, path.join(this.configDir, 'uploads'), id) : text
    entry.proc.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`)
  }

  control(entry, request) {
    entry.counter += 1
    entry.proc.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: `och-${entry.counter}`, request })}\n`)
  }

  mode(id, mode) {
    const entry = this.live.get(id)
    if (!entry || !MODES[mode]) return
    entry.mode = mode
    this.control(entry, { subtype: 'set_permission_mode', mode: MODES[mode] })
  }

  abort(id) {
    const entry = this.live.get(id)
    if (entry) this.control(entry, { subtype: 'interrupt' })
  }

  reply(permission, answer) {
    const p = this.pending.get(permission)
    const entry = p && this.live.get(p.session)
    if (!entry) return false
    this.pending.delete(permission)
    const response = answer === 'reject'
      ? { behavior: 'deny', message: 'The person rejected this in the OpenCode Harbor chat.' }
      : { behavior: 'allow', updatedInput: p.input }
    entry.proc.stdin.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: p.requestId, response } })}\n`)
    this.emit(entry.directory, { type: 'permission.replied', properties: { sessionID: p.session, requestID: permission, reply: answer } })
    return true
  }

  permissions(dir) {
    return [...this.pending.entries()].filter(([, p]) => this.live.get(p.session)?.directory === dir)
      .map(([id, p]) => ({ id, sessionID: p.session, permission: p.tool, patterns: permissionPatterns(p.tool, p.input) }))
  }

  stop(id) {
    const entry = this.live.get(id)
    if (!entry) return
    this.live.delete(id)
    clearTimeout(entry.timer)
    try { entry.proc.stdin.end(); entry.proc.kill() } catch { /* already gone */ }
  }

  stopAll() { for (const id of [...this.live.keys()]) this.stop(id) }
}
