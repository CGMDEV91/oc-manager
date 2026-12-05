// OpenCode plugin of OpenCode Accounts Manager: tells the local Office tab what each session is doing.
// This file is copied next to the app's own OpenCode config by "sync". Do not edit the copy.
//
// Privacy: everything outgoing is built field by field. Only states, opaque ids, agent/tool/skill/provider/model
// names, token counts and an error code leave OpenCode: never prompts, titles, arguments, output, paths, messages or keys.
//
// Safety (docs/research.md 5.3): only the `event` hook is used, nothing here throws, nothing is printed and no hook
// ever waits for the network. If the server is down, events are dropped.
//
// OpenCode treats every export of a plugin module as a plugin: keep exactly one export.
import { readFileSync } from 'node:fs'

const FLUSH_MS = 150
const TIMEOUT_MS = 500
const BATCH = 20
const QUEUE = 200
const BREAKER_FAILURES = 3
const BREAKER_MS = 30_000
const BUSY_REPEAT_MS = 10_000
const MEMORY = 500
const MAX_AGENTS = 50
// While a session works or waits for the user, say so now and then: the office drops sessions that go silent.
const PING_MS = 30_000
// Closing events (tool.end, skill.end, wait.done) are not in this list: they must not wake a session up again.
const ACTIVE = new Set(['busy', 'tool.start', 'skill.start', 'wait.permission', 'wait.question'])
// Sent at once: `opencode run` exits right after these, and the office must not stay "working" or waiting.
const URGENT = new Set(['idle', 'error', 'wait.permission', 'wait.question', 'wait.done', 'session.end'])

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOOL = /^[A-Za-z0-9_.:-]{1,48}$/
const SKILL = /^[A-Za-z0-9_.:-]{1,64}$/
// A provider id is a name the user chose and may have spaces; it never has a slash.
const PROVIDER = /^[\p{L}\p{N}_@-][\p{L}\p{N} _.:@()+&-]{0,63}$/u
// At most one "/", and never first: a local model may be configured with a file path, which must not leave.
const MODEL = /^(?=.{1,96}$)[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9_.:@-]*)?$/

const id = (v) => (typeof v === 'string' && ID.test(v) ? v : undefined)
const named = (v, re) => (typeof v === 'string' && re.test(v) ? v : undefined)
const agentName = (v) => {
  if (typeof v !== 'string') return undefined
  const name = v.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 32)
  return name || undefined
}
const count = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0)
const status = (v) => (Number.isInteger(v) && v >= 100 && v <= 599 ? v : 'ERR')

const remember = (map, key, value) => {
  map.delete(key)
  map.set(key, value)
  if (map.size > MEMORY) map.delete(map.keys().next().value)
}

export default async function famOffice(input, options) {
  try {
    if ((process.env.FAM_OFFICE || '').toLowerCase() === 'off') return {}
    const token = process.env.FAM_API_TOKEN
    const url = options?.url ?? JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8')).url
    // The token only ever goes to this computer.
    if (!token || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) return {}

    const src = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')
    const queue = []
    const sessions = new Map()  // id -> { agent, parent, busyAt }
    const tools = new Map()     // callID -> 'tool' | 'skill', removed when it ends
    const done = new Map()      // callIDs already ended
    const messages = new Map()  // assistant message id -> its token counts
    const active = new Set()    // sessions working or waiting for the user
    let seq = 0, timer = null, sending = false, failures = 0, openUntil = 0

    const post = async (target, body) => {
      const res = await fetch(target, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      await res.arrayBuffer()
      if (!res.ok) throw new Error()
    }

    // The names of the agents this OpenCode can use (built-in and custom), so the Office can offer a look for each.
    // Asked after the first event, never while the plugin loads: OpenCode is not ready to answer then.
    let listed = false, first = true
    const listAgents = async () => {
      listed = true
      try {
        const { data } = await input.client.app.agents()
        // Of each agent, only the name is read: it also carries its prompt and description.
        const names = [...new Set(data.filter((a) => !a.hidden).map((a) => agentName(a.name)).filter(Boolean))]
        if (names.length) await post(new URL('./agents', url), { v: 1, agents: names.slice(0, MAX_AGENTS) })
      } catch {
        listed = false  // tried again with the next new session
      }
    }

    const flush = async () => {
      clearTimeout(timer)
      timer = null
      if (sending || !queue.length) return
      if (Date.now() < openUntil) { queue.length = 0; return }
      sending = true  // one request at a time: the server drops events that arrive out of order
      try {
        const events = queue.splice(0, BATCH)
        await post(url, { v: 1, src, events })
        failures = 0
      } catch {
        if (++failures >= BREAKER_FAILURES) { openUntil = Date.now() + BREAKER_MS; queue.length = 0 }
      }
      sending = false
      if (queue.length) {
        if (queue.some((e) => URGENT.has(e.type))) flush()
        else schedule(FLUSH_MS)
      }
    }

    const schedule = (ms) => {
      if (timer || sending) return
      timer = setTimeout(flush, ms)
      timer.unref?.()
    }

    const emit = (type, session, extra = {}) => {
      if (ACTIVE.has(type) || (type === 'error' && extra.retry)) active.add(session)
      else if (type === 'idle' || type === 'error' || type === 'session.end') active.delete(session)
      // A turn that is over stays over until OpenCode says busy again.
      const state = sessions.get(session)
      if (state && (type === 'idle' || (type === 'error' && !extra.retry))) state.over = true
      else if (state && type === 'error') state.over = false
      if (Date.now() < openUntil) return
      const known = sessions.get(session) ?? {}
      const event = { seq: ++seq, ts: Date.now(), type, session }
      if (known.parent) event.parent = known.parent
      if (known.agent) event.agent = known.agent
      for (const [key, value] of Object.entries(extra)) if (value !== undefined) event[key] = value
      queue.push(event)
      if (queue.length > QUEUE) queue.shift()
      if (URGENT.has(type)) flush()  // not awaited; flush never rejects
      else if (queue.length >= BATCH) schedule(0)
      else schedule(FLUSH_MS)
    }

    setInterval(() => { for (const sid of active) emit('ping', sid) }, options?.pingMs ?? PING_MS).unref?.()

    const session = (sid) => {
      const state = sessions.get(sid) ?? {}
      remember(sessions, sid, state)
      return state
    }
    const busy = (sid) => {
      const state = session(sid)
      state.over = false
      // OpenCode repeats "busy" many times per turn; send it again now and then in case the server restarted.
      if (state.busyAt && Date.now() - state.busyAt < BUSY_REPEAT_MS) return
      state.busyAt = Date.now()
      emit('busy', sid)
    }
    const idle = (sid) => {
      const state = session(sid)
      if (state.busyAt === 0) return  // "session.status idle" and "session.idle" arrive together
      state.busyAt = 0
      emit('idle', sid)
    }

    // Model and tokens of a session. Every step of a turn is its own message, updated several times: the total is
    // the sum of the latest figures of each one, since this OpenCode process started.
    const usage = (info) => {
      const sid = id(info.sessionID), message = id(info.id)
      if (!sid || !message) return
      const state = session(sid)
      const t = info.tokens ?? {}
      const now = [count(t.input) + count(t.cache?.write), count(t.output), count(t.reasoning), count(t.cache?.read)]
      const before = messages.get(message) ?? [0, 0, 0, 0]
      remember(messages, message, now)
      state.tokens = (state.tokens ?? [0, 0, 0, 0]).map((total, i) => total + now[i] - before[i])
      const [input, output, reasoning, cached] = state.tokens
      const extra = { provider: named(info.providerID, PROVIDER), model: named(info.modelID, MODEL), tokens: { input, output, reasoning, cached } }
      const key = JSON.stringify(extra)
      if (key === state.usage) return
      state.usage = key
      emit('usage', sid, extra)
    }

    const toolPart = (part) => {
      const sid = id(part.sessionID), call = part.callID, phase = part.state?.status
      if (!sid || typeof call !== 'string' || done.has(call)) return
      const finished = phase === 'completed' || phase === 'error'
      if (phase !== 'running' && !finished) return
      // An aborted turn closes its tools after going idle: that is not new work.
      if (sessions.get(sid)?.over) { tools.delete(call); remember(done, call, true); return }
      let kind = tools.get(call)
      if (!kind) {
        kind = part.tool === 'skill' ? 'skill' : 'tool'
        remember(tools, call, kind)
        // Of all the arguments, only the skill's name is ever read.
        if (kind === 'skill') emit('skill.start', sid, { skill: named(part.state?.input?.name, SKILL) })
        else emit('tool.start', sid, { tool: named(part.tool, TOOL) })
      }
      if (finished) {
        tools.delete(call)
        remember(done, call, true)
        emit(`${kind}.end`, sid)
      }
    }

    const handle = ({ type, properties: p = {} }) => {
      const sid = id(p.sessionID)
      switch (type) {
        case 'session.created': {
          const own = id(p.info?.id)
          if (!own) return
          const state = session(own)
          state.parent = id(p.info.parentID)
          state.agent = agentName(p.info.agent) ?? state.agent
          emit('session.start', own)
          return
        }
        case 'session.deleted': {
          const own = id(p.info?.id) ?? sid
          if (!own) return
          emit('session.end', own)
          sessions.delete(own)
          return
        }
        case 'message.updated': {
          const own = id(p.info?.sessionID)
          const agent = p.info?.role === 'user' ? agentName(p.info.agent) : undefined
          if (own && agent) session(own).agent = agent  // sent with the next event
          if (p.info?.role === 'assistant') usage(p.info)
          return
        }
        case 'session.status':
          if (!sid) return
          if (p.status?.type === 'busy') busy(sid)
          else if (p.status?.type === 'idle') idle(sid)
          else if (p.status?.type === 'retry') {
            // The message stays here: only a status number found in it leaves.
            const found = String(p.status.message ?? '').match(/\b[45]\d\d\b/)
            session(sid).busyAt = undefined
            emit('error', sid, { code: found ? Number(found[0]) : 'ERR', retry: true })
          }
          return
        case 'session.idle':
          if (sid) idle(sid)
          return
        case 'session.error':
          if (!sid) return
          if (p.error?.name === 'MessageAbortedError') idle(sid)  // the user pressed Esc
          else emit('error', sid, { code: p.error?.name === 'APIError' ? status(p.error.data?.statusCode) : 'ERR' })
          return
        case 'message.part.updated':
          if (p.part?.type === 'tool') toolPart(p.part)
          return
        case 'permission.asked':
        case 'permission.updated':
          if (sid) emit('wait.permission', sid)
          return
        case 'question.asked':
          if (sid) emit('wait.question', sid)
          return
        case 'permission.replied':
        case 'question.replied':
        case 'question.rejected':
          if (sid) emit('wait.done', sid)
          return
      }
    }

    return {
      event: async ({ event } = {}) => {
        try {
          if (!listed && (first || event.type === 'session.created')) listAgents()  // not awaited; never rejects
          first = false
          handle(event)
        } catch { /* never reaches OpenCode */ }
      },
    }
  } catch {
    return {}
  }
}
