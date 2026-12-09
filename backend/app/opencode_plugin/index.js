// OpenCode plugin of OpenCode Harbor: tells the local Office tab what each session is doing.
// This file is copied next to the app's own OpenCode config by "sync". Do not edit the copy.
//
// Privacy: everything outgoing is built field by field. Only states, opaque ids, agent/tool/skill/provider/model
// names, token counts and an error code leave OpenCode: never prompts, titles, arguments, output, paths, messages or keys.
//
// Safety (docs/research.md 5.3): only events are read (no hooks that change anything), nothing here throws, nothing is
// printed and nothing ever waits for the network. If the server is down, events are dropped.
//
// One default export serves both OpenCode lines (docs/decisions.md ADR-026):
//  - OpenCode 1 (1.18.29 and newer) calls `server()` and its `event` hook.
//  - OpenCode 2 reads `id` and calls `setup(ctx)`, whose events come from `ctx.event.subscribe()`.
// OpenCode 1.19.6 also calls `setup` with a context that has no event stream: then it does nothing.
// OpenCode 1 treats every export of a plugin module as a plugin: keep exactly one export.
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

// Where to report, or nothing when switched off, without a token or for another computer.
function target(options) {
  // OCM_* (before OpenCode Harbor) and FAM_* (before 0.4.0) are the older names: an OpenCode started from a terminal
  // opened before the update still has them.
  if ((process.env.OCH_OFFICE ?? process.env.OCM_OFFICE ?? process.env.FAM_OFFICE ?? '').toLowerCase() === 'off') return null
  const token = process.env.OCH_API_TOKEN || process.env.OCM_API_TOKEN || process.env.FAM_API_TOKEN
  const url = options?.url ?? JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8')).url
  // The token only ever goes to this computer.
  if (!token || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) return null
  return { token, url }
}

// The office side, shared by both OpenCode lines: a queue of small events sent in order, with a breaker.
// `agents()` gives the names of the agents this OpenCode can use.
function office({ token, url }, options, agents) {

  {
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
    let listed = false
    const listAgents = async () => {
      listed = true
      try {
        const names = [...new Set((await agents()).map(agentName).filter(Boolean))]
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

    /** The HTTP status a retry message is about: the number in it, else what its words say ("rate limited",
     *  "usage limit reached", "overloaded"…), else ERR. */
    const retryCode = (message) => {
      const text = String(message ?? '')
      const found = text.match(/\b[45]\d\d\b/)
      if (found) return Number(found[0])
      if (/rate.?limit|too many requests|usage limit|limit reached|quota|exhausted|resource_exhausted/i.test(text)) return 429
      if (/overloaded/i.test(text)) return 529
      return 'ERR'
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

    const pinger = setInterval(() => { for (const sid of active) emit('ping', sid) }, options?.pingMs ?? PING_MS)
    pinger.unref?.()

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

    // Tokens as OpenCode counts them: [input + cache writes, output, reasoning, cache reads].
    const figures = (t = {}) => [count(t.input) + count(t.cache?.write), count(t.output), count(t.reasoning), count(t.cache?.read)]
    // Model and tokens of a session, sent only when they change.
    const report = (sid, state, provider, model) => {
      const [input, output, reasoning, cached] = state.tokens ?? [0, 0, 0, 0]
      const extra = { provider: named(provider, PROVIDER), model: named(model, MODEL), tokens: { input, output, reasoning, cached } }
      const key = JSON.stringify(extra)
      if (key === state.usage) return
      state.usage = key
      emit('usage', sid, extra)
    }

    // OpenCode 1: every step of a turn is its own message, updated several times. The total is the sum of the latest
    // figures of each one, since this OpenCode process started.
    const usage = (info) => {
      const sid = id(info.sessionID), message = id(info.id)
      if (!sid || !message) return
      const state = session(sid)
      const now = figures(info.tokens)
      const before = messages.get(message) ?? [0, 0, 0, 0]
      remember(messages, message, now)
      state.tokens = (state.tokens ?? [0, 0, 0, 0]).map((total, i) => total + now[i] - before[i])
      report(sid, state, info.providerID, info.modelID)
    }

    // A tool call that runs (`skill` is the name of the skill, or undefined) and, when `finished`, ends.
    const toolCall = (sid, call, name, skill, finished) => {
      if (!sid || typeof call !== 'string' || done.has(call)) return
      // An aborted turn closes its tools after going idle: that is not new work.
      if (sessions.get(sid)?.over) { tools.delete(call); remember(done, call, true); return }
      let kind = tools.get(call)
      if (!kind) {
        kind = name === 'skill' ? 'skill' : 'tool'
        remember(tools, call, kind)
        if (kind === 'skill') emit('skill.start', sid, { skill: named(skill, SKILL) })
        else emit('tool.start', sid, { tool: named(name, TOOL) })
      }
      if (finished) {
        tools.delete(call)
        remember(done, call, true)
        emit(`${kind}.end`, sid)
      }
    }

    const toolPart = (part) => {
      const phase = part.state?.status
      const finished = phase === 'completed' || phase === 'error'
      if (phase !== 'running' && !finished) return
      // Of all the arguments, only the skill's name is ever read.
      toolCall(id(part.sessionID), part.callID, part.tool, part.tool === 'skill' ? part.state?.input?.name : undefined, finished)
    }

    const started = (own, parent, agent) => {
      const state = session(own)
      state.parent = parent
      state.agent = agent ?? state.agent
      state.started = true
      emit('session.start', own)
    }
    const ended = (own) => {
      emit('session.end', own)
      sessions.delete(own)
    }

    const handle = ({ type, properties: p = {} }) => {
      const sid = id(p.sessionID)
      switch (type) {
        case 'session.created': {
          const own = id(p.info?.id)
          if (own) started(own, id(p.info.parentID), agentName(p.info.agent))
          return
        }
        case 'session.deleted': {
          const own = id(p.info?.id) ?? sid
          if (own) ended(own)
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
            // The message stays here: only the status it names leaves.
            session(sid).busyAt = undefined
            emit('error', sid, { code: retryCode(p.status.message), retry: true })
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

    // OpenCode 2. Its events carry `data`. A turn is an "execution"; tools are announced with their name, then
    // called, then succeed or fail. Of errors only `status` is read; of tool input only a skill's id.
    const tool2 = new Map()  // call id -> tool name, until it is called
    const handle2 = ({ type, data: d = {} }) => {
      const sid = id(d.sessionID)
      if (!sid) return
      // A session already running when OpenCode started has no "created" event here.
      if (type !== 'session.created' && type !== 'session.deleted' && !sessions.get(sid)?.started) started(sid, undefined, undefined)
      const state = session(sid)
      switch (type) {
        case 'session.created':
          if (!state.started) started(sid, id(d.parentID), agentName(d.agent))
          return
        case 'session.deleted':
          ended(sid)
          return
        case 'session.agent.selected':
          state.agent = agentName(d.agent) ?? state.agent  // sent with the next event
          return
        case 'session.execution.started':
          state.busyAt = undefined  // a new turn is always said, even right after an error
          busy(sid)
          return
        case 'session.step.started':
          state.agent = agentName(d.agent) ?? state.agent
          state.provider = d.model?.providerID
          state.model = d.model?.id
          busy(sid)
          return
        case 'session.usage.updated':
          // The totals of the session.
          state.tokens = figures(d.tokens)
          report(sid, state, state.provider, state.model)
          return
        case 'session.execution.succeeded':
        case 'session.execution.interrupted':
          idle(sid)
          return
        case 'session.execution.failed':
          emit('error', sid, { code: status(d.error?.status) })
          return
        case 'session.retry.scheduled':
          state.busyAt = undefined
          emit('error', sid, { code: status(d.error?.status), retry: true })
          return
        case 'session.tool.input.started':
          if (typeof d.id === 'string') remember(tool2, d.id, d.name)
          return
        case 'session.tool.called': {
          const name = tool2.get(d.id)
          tool2.delete(d.id)
          toolCall(sid, d.id, name, name === 'skill' ? d.input?.id : undefined, false)
          return
        }
        case 'session.tool.success':
        case 'session.tool.failed':
          toolCall(sid, d.id, undefined, undefined, true)
          return
        case 'permission.asked':
          emit('wait.permission', sid)
          return
        case 'permission.replied':
          emit('wait.done', sid)
          return
      }
    }
    // Questions are forms in OpenCode 2, and their session is inside.
    const form2 = ({ type, data: d = {} }) => {
      const sid = id(type === 'form.created' ? d.form?.sessionID : d.sessionID)
      if (sid) emit(type === 'form.created' ? 'wait.question' : 'wait.done', sid)
    }

    let first = true
    const guard = (fn) => (event) => {
      try {
        if (!listed && (first || event.type === 'session.created')) listAgents()  // not awaited; never rejects
        first = false
        fn(event)
      } catch { /* never reaches OpenCode */ }
    }
    return {
      v1: guard(handle),
      v2: guard((event) => (event.type?.startsWith('form.') ? form2(event) : handle2(event))),
      stop: () => clearInterval(pinger),
    }
  }
}

// Only one of the two lines reports from this process, whichever starts first.
let line = null

// OpenCode 1.
async function server(input, options) {
  try {
    if (line === 2) return {}
    const to = target(options)
    if (!to) return {}
    line = 1
    // Of each agent, only the name is read: it also carries its prompt and description.
    const o = office(to, options, async () => (await input.client.app.agents()).data.filter((a) => !a.hidden).map((a) => a.name))
    return { event: async ({ event } = {}) => o.v1(event) }
  } catch {
    return {}
  }
}

// OpenCode 2.
const TYPES = ['session.created', 'session.deleted', 'session.agent.selected', 'session.execution.started',
  'session.execution.succeeded', 'session.execution.interrupted', 'session.execution.failed', 'session.step.started',
  'session.usage.updated', 'session.retry.scheduled', 'session.tool.input.started', 'session.tool.called',
  'session.tool.success', 'session.tool.failed', 'permission.asked', 'permission.replied', 'form.created',
  'form.replied', 'form.cancelled']

function setup(ctx) {
  try {
    if (line === 1 || typeof ctx?.event?.subscribe !== 'function') return undefined
    const to = target(ctx.options)
    if (!to) return undefined
    line = 2
    const o = office(to, ctx.options, async () => {
      const listed = await ctx.agent.list()
      // Of each agent, only the id is read (its name is for display and it also carries its prompt).
      return (Array.isArray(listed) ? listed : listed?.data ?? []).filter((a) => !a.hidden).map((a) => a.id)
    })
    const stop = new AbortController()
    ;(async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: TYPES, signal: stop.signal })) o.v2(event)
      } catch { /* the stream ended: OpenCode is closing or the plugin is unloading */ }
    })()
    return () => { stop.abort(); o.stop(); line = null }
  } catch {
    return undefined
  }
}

export default { id: 'och-office', setup, server }
