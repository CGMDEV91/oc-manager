/**
 * Office simulation: characters, their state machine, movement, reservations and the event director.
 * Pure logic with an injected clock and RNG: no DOM, so it is fully testable. See docs/pixel-office-plan.md §2.
 */
import { DIRS, Grid, dirTo, key, same } from './grid'
import { hash, makeRng, type Rng } from './rng'
import { toolCategory, type Dir, type InteractionPoint, type OfficeEvent, type Pt, type Scene, type SessionSnapshot, type ToolCategory } from './types'

export const T = {
  step: 200, sit: 300, typeMin: 1200, search: 1500, coffeePrep: 2000, coffeeDrink: 2500, plant: 3000, sofa: 6000,
  chat: 5000, chatWait: 8000, meeting: 9000, meetingEvery: 30000, cup: 60000, bubbleMin: 800, pauseMin: 4000, pauseMax: 12000, stale: 10000, blockedReplan: 300,
  fade: 300, fadeReduced: 150,
}

export type Intent = 'leave' | 'wait' | 'skill' | 'work' | 'sleep' | 'leisure' | 'wander'
const PRIO: Record<Intent, number> = { leave: 6, wait: 5, skill: 3, work: 2, sleep: 1.5, leisure: 1, wander: 0 }

export type Pose = 'stand' | 'walk' | 'sit-type' | 'sit-read' | 'sit-run' | 'sit-idle' | 'sleep' | 'sofa' | 'search' | 'coffee-prep' | 'drink' | 'water' | 'chat'
type Leisure = 'coffee' | 'plant' | 'sofa' | 'chat' | 'meeting'

/** What the session is doing, as far as the events tell. Last write wins. */
export type Activity = {
  work: ToolCategory | null
  /** Name of the tool in use, for the activity word. */
  tool?: string
  /** The character still owes one visible bout of typing for work that came and went in milliseconds. */
  workDebt: boolean
  waiting: 'permission' | 'question' | null
  error: { code: string; retry: boolean } | null
  skill: { at: number; name?: string; started: boolean } | null
  leisure: boolean
  /** The account of its model is blocked: nothing to do until it recovers. */
  asleep: boolean
  ended: boolean
  lastTs: number
}

type Job = {
  intent: Intent
  stage: 'walk' | 'act' | 'done'
  target: Pt | null
  point: string | null
  pose: Pose
  facing?: Dir
  actStart: number
  actUntil: number
  /** Lower-priority intents cannot replace this job before this time. */
  minUntil: number
  leisure?: Leisure
  peer?: string
  sub?: number
  unreachable: number
}

export type Bubble = { kind: 'wait' | 'question' | 'error'; text: string; since: number }

export type Character = {
  id: string
  agent: string
  label: string
  parent?: string
  desk: string | null
  look: number
  pos: Pt
  next: Pt | null
  stepT: number
  dir: Dir
  path: Pt[] | null
  blockedFor: number
  blockedTries: number
  /** After stepping aside: does not walk again before this time, so the other one can get through. */
  holdUntil: number
  act: Activity
  job: Job | null
  bubble: Bubble | null
  alpha: number
  removed: boolean
  animT: number
  /** Holds the coffee it made until this time. */
  cupUntil: number
}

export type Narrate = (text: string) => void

const newActivity = (): Activity => ({ work: null, workDebt: false, waiting: null, error: null, skill: null, leisure: false, asleep: false, ended: false, lastTs: 0 })
const LABEL_RE = /[^A-Z0-9_-]/g

/** What the character is doing, in a word. Waiting and errors have their own bubble. */
export function activityOf(a: Activity): string | null {
  if (a.waiting || a.error || a.asleep || a.ended) return null
  if (a.skill) return 'SKILL'
  if (!a.work) return null
  const tool = a.tool?.toLowerCase() ?? ''
  if (tool === 'task' || tool === 'subagent') return 'DELEGATING'
  if (tool.startsWith('web')) return 'WEB'
  return { reading: 'READING', writing: 'EDITING', running: 'RUNNING', working: 'THINKING' }[a.work]
}

export class World {
  readonly grid: Grid
  readonly scene: Scene
  readonly chars = new Map<string, Character>()
  now = 0
  private nextMeeting = 0
  reducedMotion = false
  /** Debug counters for tests: ticks in which a character was mid-step. */
  moving = new Map<string, number>()
  private readonly occ = new Map<string, string>()
  private readonly holders = new Map<string, string>()
  private readonly points: Map<string, InteractionPoint>
  private readonly rng: Rng
  private readonly narrate: Narrate
  private readonly pointTiles: Set<string>

  constructor(scene: Scene, opts: { seed?: number; narrate?: Narrate; reducedMotion?: boolean } = {}) {
    this.scene = scene
    this.grid = new Grid(scene)
    this.points = new Map(scene.points.map((p) => [p.id, p]))
    this.pointTiles = new Set(scene.points.map((p) => key(p.at)))
    this.rng = makeRng(opts.seed ?? 1)
    this.narrate = opts.narrate ?? (() => {})
    this.reducedMotion = !!opts.reducedMotion
  }

  // ------------------------------------------------------------------ queries (also used by the renderer and tests)
  holderOf(pointId: string) { return this.holders.get(pointId) }
  occupant(p: Pt) { return this.occ.get(key(p)) }
  point(id: string) { return this.points.get(id) }
  intentOf(c: Character): Intent {
    const a = c.act
    if (a.ended) return 'leave'
    if (a.waiting) return 'wait'
    if (a.skill && (a.skill.started || this.now - a.skill.at < T.stale)) return 'skill'
    if (a.work || a.workDebt) return 'work'
    if (a.asleep) return 'sleep'
    if (a.leisure) return 'leisure'
    return 'wander'
  }
  /** Pixel position of the character's feet tile (top-left of the tile), interpolated during a step. */
  pixel(c: Character) {
    const from = c.pos, to = c.next ?? c.pos
    return { x: (from.x + (to.x - from.x) * c.stepT) * 16, y: (from.y + (to.y - from.y) * c.stepT) * 16 }
  }
  pose(c: Character): Pose {
    if (c.next) return 'walk'
    const j = c.job
    if (!j || j.stage !== 'act') return 'stand'
    return j.pose
  }

  setAsleep(id: string, asleep: boolean) {
    const c = this.chars.get(id)
    if (!c || c.act.asleep === asleep) return
    c.act.asleep = asleep
    if (asleep) this.narrate(`${this.title(c)} IS OUT OF QUOTA.`)
    else { c.act.leisure = false; this.narrate(`${this.title(c)} IS BACK.`) }
  }

  // ------------------------------------------------------------------ director: events -> activity
  apply(ev: OfficeEvent) {
    let c = this.chars.get(ev.session)
    if (!c) {
      if (ev.type === 'session.end') return
      c = this.spawn(ev.session, ev.agent ?? 'agent', ev.parent)
    }
    const a = c.act
    if (ev.ts < a.lastTs) return  // out of order (e.g. a replay after reconnecting): never rewind
    a.lastTs = ev.ts
    if (ev.agent && ev.agent !== c.agent) this.rename(c, ev.agent)
    const name = this.title(c)
    switch (ev.type) {
      case 'session.start':
        if (ev.parent && !c.parent) c.parent = ev.parent
        break
      case 'busy':
        if (!a.work) {
          if (a.error && !a.error.retry) a.error = null  // a new turn after a final error
          if (!a.workDebt) this.narrate(`${name} STARTED WORKING.`)
        }
        a.work = a.work ?? 'working'
        a.workDebt = true
        a.leisure = false
        break
      case 'tool.start': {
        a.tool = ev.tool
        const cat = toolCategory(ev.tool)
        if (cat !== a.work && cat !== 'working') this.narrate(`${name} IS ${cat.toUpperCase()}.`)
        a.work = cat
        a.workDebt = true
        a.error = null
        a.leisure = false
        break
      }
      case 'tool.end':
        a.tool = undefined
        if (a.work) a.work = 'working'
        break
      case 'skill.start':
        if (!a.skill || a.skill.started) a.skill = { at: this.now, name: ev.skill, started: false }
        this.narrate(`${name} LOOKS UP ${ev.skill ? `SKILL ${ev.skill.toUpperCase()}` : 'A SKILL'}.`)
        a.work = a.work ?? 'working'
        a.workDebt = true
        a.error = null
        a.leisure = false
        break
      case 'skill.end':
        break
      case 'wait.permission':
      case 'wait.question':
        a.waiting = ev.type === 'wait.permission' ? 'permission' : 'question'
        this.narrate(ev.type === 'wait.permission' ? `${name} NEEDS YOUR PERMISSION.` : `${name} HAS A QUESTION.`)
        break
      case 'wait.done':
        a.waiting = null
        break
      case 'error': {
        const code = typeof ev.code === 'number' && ev.code >= 100 && ev.code <= 599 ? String(ev.code) : 'ERR'
        a.error = { code, retry: !!ev.retry }
        this.narrate(ev.retry ? `${name} IS RETRYING (${code}).` : code === '429' ? `${name} HIT A LIMIT (429) AND STOPS.` : `${name} GOT ERROR ${code}.`)
        break
      }
      case 'idle':
        if (a.work || a.skill) {
          a.leisure = true
          if (!a.error || a.error.retry) this.narrate(`${name} IS DONE.`)
        }
        a.work = null
        a.tool = undefined
        a.waiting = null
        if (a.error?.retry) a.error = null  // the retry worked
        break
      case 'session.end':
        a.ended = true
        this.narrate(`${name} LEFT.`)
        break
    }
  }

  /** Makes the office match a full snapshot: no narration of the past and no replay of finished work.
   *  Characters stay where they are and re-plan; sessions that are gone walk out. One the office did not have yet
   *  (the page was just opened or reloaded) was already there: it shows at its desk, not walking in from the door. */
  sync(sessions: SessionSnapshot[]) {
    const live = new Set(sessions.map((s) => s.session))
    for (const c of this.chars.values()) if (!live.has(c.id)) c.act.ended = true
    // Parents first, so a subagent can take a desk near its parent.
    for (const s of [...sessions].sort((a, b) => Number(!!a.parent) - Number(!!b.parent))) {
      const c = this.chars.get(s.session) ?? this.seat(this.spawn(s.session, s.agent ?? 'agent', s.parent, true))
      if (s.agent && s.agent !== c.agent) this.rename(c, s.agent)
      const a = c.act
      const wasBusy = !!a.work
      a.ended = false
      a.lastTs = s.ts
      a.tool = s.tool
      a.work = s.busy ? (s.tool ? toolCategory(s.tool) : a.work ?? 'working') : null
      if (s.busy) { a.workDebt = true; a.leisure = false }
      else if (wasBusy) a.leisure = true
      if (!s.skill) a.skill = a.skill?.started ? a.skill : null
      a.waiting = s.wait ?? null
      a.error = s.error ? { code: String(s.error.code), retry: s.error.retry } : null
    }
  }

  /** Puts a character straight on the chair of its desk, already visible. */
  private seat(c: Character): Character {
    const desk = c.desk ? this.points.get(c.desk) : undefined
    if (!desk || this.occ.has(key(desk.at))) return c
    if (this.occ.get(key(c.pos)) === c.id) this.occ.delete(key(c.pos))
    c.pos = { ...desk.at }
    this.occ.set(key(c.pos), c.id)
    if (desk.facing) c.dir = desk.facing
    c.alpha = 1
    return c
  }

  private rename(c: Character, agent: string) {
    c.agent = agent
    c.label = this.labelFor(agent, c.id)
    c.look = hash(agent)
  }

  /** The full name, for the line at the bottom of the room (the tag over the head is shorter). */
  private title(c: Character) { return this.labelFor(c.agent, c.id, 28) }

  private labelFor(agent: string, id: string, max = 16) {
    const base = agent.toUpperCase().replace(LABEL_RE, '').slice(0, max) || 'AGENT'
    const same = [...this.chars.values()].filter((o) => o.id !== id && o.agent === agent && !o.removed).length
    return same ? `${base} ${same + 1}` : base
  }

  spawn(id: string, agent: string, parent?: string, quiet = false): Character {
    const door = this.scene.door
    const start = this.occ.has(key(door)) ? this.nearestFree(door) ?? door : door
    const c: Character = {
      id, agent, label: '', parent, desk: null, look: hash(agent), pos: start, next: null, stepT: 0, dir: 'up', path: null,
      blockedFor: 0, blockedTries: 0, holdUntil: 0, act: newActivity(), job: null, bubble: null, alpha: 0, removed: false, animT: 0, cupUntil: 0,
    }
    c.label = this.labelFor(agent, id)
    c.desk = this.pickDesk(c)
    this.chars.set(id, c)
    this.occ.set(key(start), id)
    const p = parent ? this.chars.get(parent) : undefined
    if (!quiet) this.narrate(p ? `${this.title(c)} JOINED TO HELP ${this.title(p)}.` : `${this.title(c)} JOINED.`)
    return c
  }

  private pickDesk(c: Character): string | null {
    const taken = new Set([...this.chars.values()].map((o) => o.desk))
    const desks = this.scene.points.filter((p) => p.kind === 'pc' && !taken.has(p.id))
    if (!desks.length) return null
    const parentDesk = c.parent ? this.points.get(this.chars.get(c.parent)?.desk ?? '') : undefined
    if (!parentDesk) return desks[0].id
    const d = (p: InteractionPoint) => Math.abs(p.at.x - parentDesk.at.x) + Math.abs(p.at.y - parentDesk.at.y)
    return desks.reduce((best, p) => (d(p) < d(best) ? p : best)).id
  }

  private nearestFree(from: Pt): Pt | null {
    let best: Pt | null = null, bd = Infinity
    for (const t of this.grid.floorTiles()) {
      const d = Math.abs(t.x - from.x) + Math.abs(t.y - from.y)
      if (d < bd && !this.occ.has(key(t))) { best = t; bd = d }
    }
    return best
  }

  // ------------------------------------------------------------------ simulation
  tick(dt: number) {
    this.now += dt
    for (const c of this.chars.values()) this.tickChar(c, dt)
    for (const [id, c] of this.chars) if (c.removed) {
      this.release(c)
      this.free(c, c.pos)
      if (c.next) this.free(c, c.next)
      this.chars.delete(id)
    }
  }

  private tickChar(c: Character, dt: number) {
    c.animT += dt
    const fade = this.reducedMotion ? T.fadeReduced : T.fade
    if (c.job?.intent !== 'leave' || c.job.stage !== 'act') c.alpha = Math.min(1, c.alpha + dt / fade)
    this.updateBubble(c)
    if (c.next) {
      this.moving.set(c.id, (this.moving.get(c.id) ?? 0) + 1)
      c.stepT += dt / T.step
      if (c.stepT < 1) return  // finish the tile before anything else: interruptions wait for this safe point
      this.free(c, c.pos)
      c.pos = c.next
      c.next = null
      c.stepT = 0
    }
    this.decide(c)
    if (c.job) this.run(c, c.job, dt)
    if (!c.next && !c.removed && c.job?.stage !== 'walk') this.settle(c)
  }

  /** Someone who stops where it was passing by (a question came up on the way) takes that tile, or steps off it
   *  when another one stands there. */
  private settle(c: Character) {
    const holder = this.occ.get(key(c.pos))
    if (!holder) this.occ.set(key(c.pos), c.id)
    else if (holder !== c.id && this.now >= c.holdUntil) {
      const other = this.chars.get(holder)
      if (other) this.sidestep(c, other)
      else this.occ.set(key(c.pos), c.id)
    }
  }

  private updateBubble(c: Character) {
    const a = c.act
    const want: Bubble | null = a.waiting
      ? { kind: a.waiting === 'permission' ? 'wait' : 'question', text: a.waiting === 'permission' ? '!' : '?', since: this.now }
      : a.error ? { kind: 'error', text: a.error.code, since: this.now } : null
    const cur = c.bubble
    if (!want) {
      if (cur && this.now - cur.since >= T.bubbleMin) c.bubble = null
      return
    }
    if (!cur || cur.kind !== want.kind || cur.text !== want.text) c.bubble = want
  }

  /** At a safe point: keep the job, or replace it with one for the current intent. */
  private decide(c: Character) {
    const want = this.intentOf(c)
    const j = c.job
    if (j && j.stage !== 'done') {
      if (j.intent === want) return
      // Work keeps a seated character seated while it waits for a permission.
      const higher = PRIO[want] > PRIO[j.intent]
      if (!higher && this.now < j.minUntil) return
    }
    this.release(c)
    c.job = this.plan(c, want)
  }

  private release(c: Character) {
    const j = c.job
    if (!j) return
    if (j.point && this.holders.get(j.point) === c.id) this.holders.delete(j.point)
    if (j.intent === 'leisure' && j.leisure === 'chat' && j.peer) {
      const peer = this.chars.get(j.peer)
      if (peer?.job?.leisure === 'chat' && peer.job.stage !== 'done') peer.job.actUntil = Math.min(peer.job.actUntil, this.now)
    }
    c.path = null
  }

  private job(intent: Intent, target: Pt | null, point: string | null, pose: Pose, extra: Partial<Job> = {}): Job {
    return { intent, stage: target ? 'walk' : 'act', target, point, pose, actStart: this.now, actUntil: Infinity, minUntil: Infinity, unreachable: 0, ...extra }
  }

  private plan(c: Character, intent: Intent): Job | null {
    switch (intent) {
      case 'leave':
        return this.job('leave', this.scene.door, null, 'stand')
      case 'wait': {
        // Stay where it is. A character seated at its PC stays seated.
        const seated = c.job?.intent === 'work' && c.job.stage === 'act'
        return this.job('wait', null, null, seated ? 'sit-idle' : 'stand', { facing: seated ? 'up' : 'down', minUntil: 0 })
      }
      case 'skill': {
        const drawer = this.freePoint('drawer', c)
        if (!drawer) return this.job('skill', null, null, 'stand', { minUntil: 0, actUntil: this.now + 500 })  // try again soon
        this.holders.set(drawer.id, c.id)
        c.act.skill!.started = true
        return this.job('skill', drawer.at, drawer.id, 'search', { facing: drawer.facing })
      }
      case 'work': {
        const pc = c.desk ? this.points.get(c.desk)! : null
        if (!pc) return this.job('work', null, null, 'stand', { facing: 'down' })  // visitor without a desk works standing
        return this.job('work', pc.at, pc.id, 'sit-type', { facing: pc.facing })
      }
      case 'sleep': {
        // At its own desk; without one, where it stands.
        const pc = c.desk ? this.points.get(c.desk)! : null
        return this.job('sleep', pc?.at ?? null, pc?.id ?? null, 'sleep', { facing: pc?.facing ?? 'down', minUntil: 0 })
      }
      case 'leisure':
        return this.planLeisure(c)
      case 'wander':
        return this.planMeeting(c) ?? this.planWander(c)
    }
  }

  private freePoint(kind: string, c: Character) {
    const free = this.scene.points.filter((p) => p.kind === kind && !this.holders.has(p.id) && this.reachable(c, p.at))
    return free.length ? this.rng.pick(free) : null
  }

  private reachable(c: Character, to: Pt) {
    return this.grid.path(c.pos, to) !== null
  }

  private planLeisure(c: Character): Job {
    const options: Leisure[] = []
    if (this.freePoint('coffee', c)) options.push('coffee', 'coffee')  // the usual way to end a task
    if (this.freePoint('plant', c)) options.push('plant')
    if (this.freePoint('sofa', c)) options.push('sofa')
    const partner = this.chatPartner(c)
    if (partner) options.push('chat')
    c.act.leisure = false
    if (!options.length) return this.planWander(c)
    const kind = this.rng.pick(options)
    if (kind === 'chat') return this.startChat(c, partner!)
    const p = this.freePoint(kind, c)!
    this.holders.set(p.id, c.id)
    const pose: Pose = kind === 'coffee' ? 'coffee-prep' : kind === 'plant' ? 'water' : 'sofa'
    return this.job('leisure', p.at, p.id, pose, { leisure: kind, facing: p.facing })
  }

  /** Two or more subagents with nothing to do get together now and then. Real work interrupts it, as any break. */
  private planMeeting(c: Character): Job | null {
    if (this.reducedMotion || !c.parent || this.now < this.nextMeeting) return null
    const others = [...this.chars.values()].filter((o) => o !== c && o.parent && !o.removed && this.intentOf(o) === 'wander' && (!o.job || o.job.intent === 'wander'))
    if (!others.length) return null
    const spots = this.meetingSpots(c, Math.min(4, others.length + 1))
    if (!spots) return null
    this.nextMeeting = this.now + T.meetingEvery
    const meet = (spot: { at: Pt; facing: Dir }) => this.job('leisure', spot.at, null, 'chat', { leisure: 'meeting', facing: spot.facing })
    others.slice(0, spots.length - 1).forEach((o, i) => { this.release(o); o.job = meet(spots[i + 1]) })
    this.narrate('SUBAGENTS ARE HAVING A MEETING.')
    return meet(spots[0])
  }

  /** Places around a free tile in open floor, so that nobody standing there can close a way through. */
  private meetingSpots(c: Character, count: number): { at: Pt; facing: Dir }[] | null {
    const open = (p: Pt) => this.grid.isFloor(p) && !this.pointTiles.has(key(p)) && !same(p, this.scene.door)
      && (!this.occ.has(key(p)) || this.occ.get(key(p)) === c.id)
    const around = (p: Pt) => DIRS.map(([, dx, dy]) => ({ x: p.x + dx, y: p.y + dy }))
    const roomy = (p: Pt) => open(p) && around(p).every((n) => this.grid.isFloor(n))
    const anchors = this.grid.floorTiles().filter((t) => roomy(t) && around(t).every(open) && this.reachable(c, t))
    if (!anchors.length) return null
    const anchor = this.rng.pick(anchors)
    // Left and right first: two of them end up face to face.
    const places = around(anchor).sort((a, b) => Number(a.y !== anchor.y) - Number(b.y !== anchor.y))
    return places.slice(0, count).map((at) => ({ at, facing: dirTo(at, anchor) }))
  }

  /** An idle colleague (wandering, not walking anywhere special) and a free pair of chat spots. */
  private chatPartner(c: Character) {
    const spots = this.scene.points.filter((p) => p.kind === 'chat' && p.pair && !this.holders.has(p.id) && !this.holders.has(p.pair))
    if (!spots.length) return null
    const idle = [...this.chars.values()].filter((o) => o !== c && !o.removed && this.intentOf(o) === 'wander' && (!o.job || o.job.intent === 'wander'))
    return idle.length ? this.rng.pick(idle) : null
  }

  private startChat(c: Character, partner: Character): Job {
    const spot = this.scene.points.find((p) => p.kind === 'chat' && p.pair && !this.holders.has(p.id) && !this.holders.has(p.pair))!
    const other = this.points.get(spot.pair!)!
    this.holders.set(spot.id, c.id)
    this.holders.set(other.id, partner.id)
    this.release(partner)
    partner.job = this.job('leisure', other.at, other.id, 'chat', { leisure: 'chat', facing: other.facing, peer: c.id })
    this.narrate(`${this.title(c)} AND ${this.title(partner)} TAKE A BREAK.`)
    return this.job('leisure', spot.at, spot.id, 'chat', { leisure: 'chat', facing: spot.facing, peer: partner.id })
  }

  private planWander(c: Character): Job {
    const pause = this.rng.int(T.pauseMin, T.pauseMax)
    if (this.reducedMotion || this.rng.next() < 0.35) return this.job('wander', null, null, 'stand', { actUntil: this.now + pause, minUntil: 0 })
    const near = this.grid.floorTiles().filter((t) =>
      Math.abs(t.x - c.pos.x) + Math.abs(t.y - c.pos.y) <= 6 && !same(t, c.pos) && !this.pointTiles.has(key(t))
      && !same(t, this.scene.door) && !this.occ.has(key(t)))
    const target = near.length ? this.rng.pick(near) : null
    return this.job('wander', target, null, 'stand', { actUntil: pause, minUntil: 0, sub: pause })
  }

  // ------------------------------------------------------------------ running a job
  private run(c: Character, j: Job, dt: number) {
    if (j.stage === 'walk') {
      if (j.target && same(c.pos, j.target)) return this.arrive(c, j)
      return this.walk(c, j, dt)
    }
    if (j.stage !== 'act') return
    if (j.facing) c.dir = j.facing
    switch (j.intent) {
      case 'work': {
        const cat = c.act.work ?? 'working'
        j.pose = this.now - j.actStart < T.sit ? 'sit-idle' : cat === 'reading' ? 'sit-read' : cat === 'running' ? 'sit-run' : 'sit-type'
        if (!c.desk) j.pose = 'stand'
        if (this.now >= j.actStart + T.sit + T.typeMin) c.act.workDebt = false
        j.minUntil = j.actStart + T.sit + T.typeMin
        break
      }
      case 'skill':
        if (this.now < j.actUntil) break
        if (j.point) c.act.skill = null  // searched the drawer: trip done
        j.stage = 'done'  // without a drawer (all taken) the next decision tries again until the request goes stale
        break
      case 'wait':
      case 'sleep':
        break
      case 'leisure':
        this.runLeisure(c, j)
        break
      case 'wander':
        if (this.now >= j.actUntil) j.stage = 'done'
        break
      case 'leave':
        c.alpha = Math.max(0, c.alpha - dt / (this.reducedMotion ? T.fadeReduced : T.fade))
        if (c.alpha <= 0) c.removed = true
        break
    }
  }

  private arrive(c: Character, j: Job) {
    j.stage = 'act'
    j.actStart = this.now
    if (j.facing) c.dir = j.facing
    switch (j.intent) {
      case 'skill': j.actUntil = this.now + T.search; j.minUntil = j.actUntil; break
      case 'work': j.minUntil = this.now + T.sit + T.typeMin; break
      case 'wander': j.actUntil = this.now + (j.sub ?? T.pauseMin); j.minUntil = 0; break
      case 'leisure': {
        const dur = j.leisure === 'meeting' ? T.meeting : j.leisure === 'coffee' ? T.coffeePrep + T.coffeeDrink : j.leisure === 'plant' ? T.plant : j.leisure === 'sofa' ? T.sofa : T.chatWait
        j.actUntil = this.now + dur
        j.minUntil = j.actUntil
        break
      }
      default: break
    }
  }

  private runLeisure(c: Character, j: Job) {
    if (j.leisure === 'coffee') j.pose = this.now - j.actStart < T.coffeePrep ? 'coffee-prep' : 'drink'
    if (j.leisure === 'coffee' && j.pose === 'drink') { j.facing = 'down'; c.cupUntil = this.now + T.cup }
    if (j.leisure === 'chat') {
      const peer = j.peer ? this.chars.get(j.peer) : undefined
      const peerHere = peer?.job?.leisure === 'chat' && peer.job.stage === 'act'
      const peerGone = !peer || peer.removed || peer.job?.leisure !== 'chat' || peer.job.stage === 'done'
      if (peerGone) { j.stage = 'done'; return }
      if (peerHere && j.sub === undefined) { j.sub = 1; j.actUntil = this.now + T.chat; j.minUntil = j.actUntil }
      j.pose = peerHere ? 'chat' : 'stand'
    }
    if (this.now >= j.actUntil) j.stage = 'done'
  }

  private walk(c: Character, j: Job, dt: number) {
    const target = j.target!
    if (this.reducedMotion) {
      // No walking animation: fade out here, appear there.
      if (this.occ.has(key(target)) && this.occ.get(key(target)) !== c.id) return this.stuck(c, j, dt)
      this.free(c, c.pos)
      c.pos = target
      this.occ.set(key(target), c.id)
      c.alpha = 0
      return this.arrive(c, j)
    }
    if (this.now < c.holdUntil) return
    if (!c.path || !c.path.length) {
      c.path = this.grid.path(c.pos, target)
      if (!c.path) return this.stuck(c, j, dt)
    }
    const next = c.path[0]
    // People only passing by walk past each other (one is drawn in front of the other). Only the place itself is
    // taken: two never share a desk, a sofa seat or the coffee machine; the second one waits for the first.
    const last = same(next, target)
    const who = this.occ.get(key(next))
    if (last && who && who !== c.id) return this.blocked(c, j, dt, who)
    c.path.shift()
    c.blockedFor = 0
    c.blockedTries = 0
    c.dir = dirTo(c.pos, next)
    c.next = next
    c.stepT = 0
    if (last) this.occ.set(key(next), c.id)
  }

  /** Lets go of a tile, only if this character holds it (someone passing by never holds the tile it crosses). */
  private free(c: Character, p: Pt) {
    if (this.occ.get(key(p)) === c.id) this.occ.delete(key(p))
  }

  private yieldsTo(c: Character, other: Character) {
    const mine = c.job ? PRIO[c.job.intent] : 0, theirs = other.job ? PRIO[other.job.intent] : 0
    return mine < theirs || (mine === theirs && c.id > other.id)
  }

  private stuck(c: Character, j: Job, dt: number) {
    c.blockedFor += dt
    if (c.blockedFor < 500) return
    c.blockedFor = 0
    j.unreachable++
    c.path = null
    if (j.unreachable < 10) return
    if (j.intent === 'leave') this.arrive(c, j)
    else j.stage = 'done'  // give up; the next decision picks something else
  }

  private blocked(c: Character, j: Job, dt: number, who: string) {
    c.blockedFor += dt
    if (c.blockedFor < T.blockedReplan) return
    c.blockedFor = 0
    c.blockedTries++
    c.path = null  // replan around the blocker
    const other = this.chars.get(who)
    if (!other) return
    // The target itself is taken by someone standing still: wait, or give up after a while.
    if (j.target && same(j.target, other.pos) && !other.next) {
      // Someone only standing around on the spot this character has booked moves out of the way.
      if (j.point && this.holders.get(j.point) === c.id && other.job?.point !== j.point) this.sidestep(other, c)
      if (c.blockedTries >= 10) {
        if (j.intent === 'leave') return this.arrive(c, j)  // the door is taken: fade out where it stands
        j.stage = 'done'
      }
      return
    }
    if (c.blockedTries < 3) return
    if (this.yieldsTo(c, other) || c.blockedTries >= 6) this.sidestep(c, other)
  }

  private sidestep(c: Character, other: Character) {
    const free = DIRS.map(([, dx, dy]) => ({ x: c.pos.x + dx, y: c.pos.y + dy }))
      .filter((p) => this.grid.isFloor(p) && !this.occ.has(key(p)) && !(other.next && same(p, other.next)) && !(other.path?.[0] && same(p, other.path[0])))
    if (!free.length) return
    // Preferably somewhere that is not on the other one's way.
    const route = other.job?.target ? this.grid.path(other.pos, other.job.target) ?? [] : []
    const clear = free.filter((p) => !route.some((r) => same(r, p)))
    const p = this.rng.pick(clear.length ? clear : free)
    c.holdUntil = this.now + this.rng.int(600, 1600)
    c.dir = dirTo(c.pos, p)
    c.next = p
    c.stepT = 0
    this.occ.set(key(p), c.id)
    c.blockedTries = 0
  }
}
