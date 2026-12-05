/** Demo mode: simulated OpenCode sessions, so every behaviour can be triggered without OpenCode. */
import type { ModelInfo } from './info'
import { makeRng } from './rng'
import type { EventType, OfficeEvent } from './types'

export const DEMO_SESSIONS = [
  { id: 'demo-build', agent: 'build' },
  { id: 'demo-plan', agent: 'plan' },
  { id: 'demo-review', agent: 'review' },
  { id: 'demo-long', agent: 'documentation-writer' },  // a long name, to see how it is cut
] as const

/** One account of each kind: plenty left, nearly used up, unknown limits, and a model that is not of this app. */
const DEMO_MODELS: Record<string, { provider: string; model: string }> = {
  'demo-build': { provider: 'demo', model: 'demo-pro' },
  'demo-plan': { provider: 'demo', model: 'demo-mini' },
  'demo-review': { provider: 'other', model: 'external-model' },
  'demo-long': { provider: 'demo', model: 'demo-open' },
}
/** Requests used of 50 a day; null: the limit is not known. */
const DEMO_USED: Record<string, number | null> = { 'demo-pro': 41, 'demo-mini': 12, 'demo-open': null }

export class Demo {
  private tokens = new Map<string, number>()
  private exhausted = new Set<string>()

  /** Blocks or frees the model of a session, so every session sharing it follows. */
  setExhausted(session: string, on: boolean) {
    const { model } = DEMO_MODELS[session] ?? DEMO_MODELS['demo-plan']
    if (on) this.exhausted.add(model)
    else this.exhausted.delete(model)
    this.usage(session)
    if (!on) this.fire('busy', session), this.fire('idle', session)
  }

  model(provider: string, model: string): Promise<ModelInfo> {
    if (provider !== 'demo') return Promise.resolve({ known: false })
    const used = DEMO_USED[model]
    const until = this.exhausted.has(model) ? new Date(Date.now() + 3_600_000).toISOString() : null
    const limit = used === null ? null : 50
    return Promise.resolve({
      known: true, account: `Demo account ${model.slice(5)}`, upstream_model: model, blocked_until: until,
      windows: [
        { dimension: 'rpm', used: 2, limit: null, limit_source: null, percent: null, blocked_until: null },
        { dimension: 'rpd', used: used ?? 7, limit, limit_source: limit ? 'configured' : null, percent: limit ? (used! * 100) / limit : null, blocked_until: until },
      ],
    })
  }
  private seq = Date.now()
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private randomTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private working = new Map<string, boolean>()
  private subs = 0
  private rng = makeRng()

  constructor(private readonly apply: (e: OfficeEvent) => void) {}

  start() {
    for (const s of DEMO_SESSIONS) {
      this.fire('session.start', s.id, { agent: s.agent })
      this.usage(s.id)
    }
  }

  fire(type: EventType, session: string, extra: Partial<OfficeEvent> = {}) {
    if (type === 'busy' || type === 'tool.start' || type === 'skill.start') this.working.set(session, true)
    if (type === 'idle') this.working.set(session, false)
    this.apply({ type, session, ts: ++this.seq, ...extra })
    if (type === 'tool.start') this.usage(session)
  }

  /** Each step of work costs some made-up tokens. */
  private usage(session: string) {
    const n = (this.tokens.get(session) ?? 0) + 1
    this.tokens.set(session, n)
    const of = DEMO_MODELS[session] ?? DEMO_MODELS['demo-plan']
    this.apply({ type: 'usage', session, ts: ++this.seq, ...of, tokens: { input: n * 1200, output: n * 240, reasoning: 0, cached: n * 300 } })
  }

  private later(ms: number, fn: () => void) {
    const t = setTimeout(() => { this.timers.delete(t); fn() }, ms)
    this.timers.add(t)
  }

  /** 40 events in about 200 ms, like a real agent turn: the office must end in the latest state. */
  burst(session: string) {
    const types: [EventType, Partial<OfficeEvent>][] = [
      ['busy', {}], ['tool.start', { tool: 'read' }], ['tool.end', {}], ['tool.start', { tool: 'grep' }], ['tool.end', {}],
      ['skill.start', { skill: 'demo-skill' }], ['skill.end', {}], ['tool.start', { tool: 'edit' }], ['tool.end', {}],
    ]
    for (let i = 0; i < 40; i++) {
      const [type, extra] = types[i % types.length]
      this.later(i * 5, () => this.fire(type, session, extra))
    }
    this.later(205, () => this.fire('tool.start', session, { tool: 'bash' }))
  }

  subagent(parent: string) {
    const id = `demo-sub-${++this.subs}`
    this.fire('session.start', id, { agent: 'general', parent })
    this.fire('busy', id)
    this.fire('tool.start', id, { tool: 'read' })
    this.later(5000, () => this.fire('tool.start', id, { tool: 'grep' }))
    this.later(9000, () => this.fire('idle', id))
    this.later(30000, () => this.fire('session.end', id))  // long enough to see them meet
  }

  /** Every session follows a random but plausible script. */
  setRandom(on: boolean) {
    for (const t of this.randomTimers.values()) clearTimeout(t)
    this.randomTimers.clear()
    if (!on) return
    for (const s of DEMO_SESSIONS) this.scheduleRandom(s.id)
  }

  private scheduleRandom(id: string) {
    const t = setTimeout(() => { this.randomStep(id); this.scheduleRandom(id) }, this.rng.int(1500, 4500))
    this.randomTimers.set(id, t)
  }

  private randomStep(id: string) {
    const r = this.rng.next()
    if (!this.working.get(id)) {
      if (r < 0.45) { this.fire('busy', id); this.fire('tool.start', id, { tool: this.rng.pick(['read', 'grep', 'edit', 'bash', 'write']) }) }
      return
    }
    if (r < 0.5) this.fire('tool.start', id, { tool: this.rng.pick(['read', 'grep', 'glob', 'edit', 'write', 'bash']) })
    else if (r < 0.58) this.fire('skill.start', id, { skill: this.rng.pick(['git-release', 'docs-style', 'deploy']) })
    else if (r < 0.64) { this.fire('wait.permission', id); this.later(this.rng.int(2000, 4000), () => this.fire('wait.done', id)) }
    else if (r < 0.68) { this.fire('error', id, { code: 429, retry: true }); this.later(1500, () => this.fire('busy', id)) }
    else if (r < 0.7) { this.fire('error', id, { code: 500 }); this.fire('idle', id) }
    else if (r < 0.9) this.fire('idle', id)
  }

  stop() {
    this.setRandom(false)
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
  }
}
