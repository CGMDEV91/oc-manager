/** The office pet: a small leaf-tailed critter, original art. It sleeps while nobody works, strolls while somebody
 *  does and hops when a turn is finished. It takes no tile, so it can never get in anyone's way. */
import { Grid, key, same } from './grid'
import { makeRng, type Rng } from './rng'
import type { Care } from './petCare'
import type { Pt, Scene } from './types'

export type PetMood = 'sleep' | 'sit' | 'walk' | 'cheer'
export const PET_T = { step: 320, cheer: 2400, rest: 2500, drowsy: 6000, love: 2000, zoom: 4500, spin: 2600, perch: 9000, fast: 130 }
/** How high it sits above the floor tile when it is on a desk, in room pixels. */
export const PERCH_LIFT = 6

/** o outline, c coat, b belly, l leaf, e eye. 12 wide, drawn facing left. */
export const PET_FRAMES: Record<'sit' | 'walk' | 'sleep' | 'cheer', string[]> = {
  sit: [
    '.oo..oo.....',
    '.oco.oco....',
    '.occcccco...',
    'occecceco...',
    'occcccccooo.',
    '.obbbbccollo',
    '.obbbbccoolo',
    '.occcccco.o.',
    '.oo.o.oo....',
  ],
  walk: [
    '.oo..oo.....',
    '.oco.oco.oo.',
    '.occcccoollo',
    'occecceoollo',
    'occcccccooo.',
    '.obbbbccco..',
    '.obbbbccco..',
    '..occccco...',
    '.oo....oo...',
  ],
  sleep: [
    '............',
    '............',
    '............',
    '..oo.oo.....',
    '.ocooocoo...',
    'occcccccco..',
    'ocooccooccoo',
    'obbbbccccllo',
    '.oooooooooo.',
  ],
  cheer: [
    'oo........oo',
    'oco.oo.oo.lo',
    '.occcccco...',
    'occecceco...',
    'occcooccooo.',
    '.obbbbccollo',
    '.obbbbccoolo',
    '..occcco..o.',
    '..oo..oo....',
  ],
}
export const PET_COLOURS: Record<string, string> = { o: '#1d1628', c: '#f0a35e', b: '#fff0d6', l: '#5fbf6a', e: '#1d1628' }

export class Pet {
  pos: Pt
  next: Pt | null = null
  stepT = 0
  mood: PetMood = 'sleep'
  left = true
  private path: Pt[] = []
  private until = 0
  private quietSince = -Infinity
  private cheerUntil = 0
  private lovedUntil = 0
  private now = 0
  private readonly grid: Grid
  private readonly spots: Pt[]
  private readonly rng: Rng
  reducedMotion = false
  /** How it feels, from the care window: asleep it stays asleep, tired it walks slowly, happy it hops, bored it sits. */
  care: Care | null = null
  private nextHop = 0
  /** On a desk: the desk tile it sits on (its floor tile `pos` is where it hops down), and when it hops down. */
  perch: Pt | null = null
  private perchUntil = 0
  private napAt = 0
  /** A silly moment: running laps ('zoom') or chasing its own tail ('spin'). */
  silly: 'zoom' | 'spin' | null = null
  private sillyUntil = 0
  private readonly desks: { tile: Pt; stand: Pt[] }[]

  constructor(scene: Scene, seed = 1) {
    this.grid = new Grid(scene)
    this.rng = makeRng(seed)
    const used = new Set(scene.points.map((p) => key(p.at)))
    this.spots = this.grid.floorTiles().filter((t) => !used.has(key(t)) && !same(t, scene.door))
    this.pos = this.spots.length ? this.rng.pick(this.spots) : scene.door
    // Every desk tile it can climb on, with the floor tiles next to it to climb from.
    this.desks = []
    for (const f of scene.furniture) {
      if (f.kind !== 'desk') continue
      for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) {
        const stand = this.spots.filter((t) => Math.abs(t.x - x) + Math.abs(t.y - y) === 1)
        if (stand.length) this.desks.push({ tile: { x, y }, stand })
      }
    }
  }

  cheer() { this.cheerUntil = this.now + PET_T.cheer }

  /** Is it up on a desk? */
  get onDesk() { return !!this.perch }

  /** Petted: hearts for a moment. */
  love() { this.lovedUntil = this.now + PET_T.love; this.cheer() }
  get loved() { return this.now < this.lovedUntil }

  /** Goes to keep company next to somebody (one who waits for you). */
  visit(at: Pt) {
    if (this.reducedMotion || this.next || this.path.length || this.perch) return
    const near = this.spots.filter((s) => Math.abs(s.x - at.x) + Math.abs(s.y - at.y) <= 2)
    if (!near.length || near.some((s) => same(s, this.pos))) return
    this.path = this.grid.path(this.pos, near[0]) ?? []
    this.until = this.now + PET_T.rest
  }

  /** Room pixels of its tile, interpolated during a step. */
  pixel() {
    if (this.perch) return { x: this.perch.x * 16, y: this.perch.y * 16 - PERCH_LIFT }
    const to = this.next ?? this.pos
    return { x: (this.pos.x + (to.x - this.pos.x) * this.stepT) * 16, y: (this.pos.y + (to.y - this.pos.y) * this.stepT) * 16 }
  }

  tick(dt: number, someoneWorks: boolean) {
    this.now += dt
    if (someoneWorks) this.quietSince = this.now
    if (this.next) {
      this.stepT += dt / ((this.silly === 'zoom' ? PET_T.fast : PET_T.step) * (this.care?.tired ? 1.8 : 1))
      if (this.stepT < 1) return
      this.pos = this.next
      this.next = null
      this.stepT = 0
    }
    if (this.care?.asleep) { this.mood = 'sleep'; this.path = []; this.perchTarget = null; this.silly = null; return }
    if (this.care?.happy && !this.reducedMotion && this.now >= this.nextHop) {
      this.nextHop = this.now + 9000
      this.cheerUntil = this.now + 700
    }
    if (this.now < this.cheerUntil) { this.mood = 'cheer'; return }
    // With no word from the care window it dozes off when nobody works. With it, the care window decides: awake there
    // is awake here (see docs/pet-care-plan.md).
    if (!this.care && this.now - this.quietSince >= PET_T.drowsy) { this.mood = 'sleep'; this.path = []; this.perch = null; this.silly = null; return }
    // On a desk: sits for a while, maybe takes a nap, then hops down.
    if (this.perch) {
      this.mood = this.napAt && this.now >= this.napAt ? 'sleep' : 'sit'
      if (this.now >= this.perchUntil || this.reducedMotion) { this.perch = null; this.mood = 'sit'; this.until = this.now + PET_T.rest }
      return
    }
    // Chasing its tail: it turns around and around on the spot.
    if (this.silly === 'spin') {
      if (this.now < this.sillyUntil) { this.mood = 'sit'; this.left = Math.floor(this.now / 150) % 2 === 0; return }
      this.silly = null; this.until = this.now + PET_T.rest
    }
    if (this.path.length && !this.reducedMotion) {
      const to = this.path.shift()!
      if (to.x !== this.pos.x) this.left = to.x < this.pos.x
      this.next = to
      this.mood = 'walk'
      return
    }
    if (this.silly === 'zoom' && this.now >= this.sillyUntil) { this.silly = null; this.until = this.now + PET_T.rest }
    if (this.silly === 'zoom' && !this.path.length) this.path = (this.grid.path(this.pos, this.rng.pick(this.spots)) ?? []).slice(0, 14)   // another lap
    if (this.perchTarget && this.path.length === 0 && same(this.pos, this.perchTarget.stand)) {   // arrived below the desk: jump up
      this.perch = this.perchTarget.tile
      this.perchTarget = null
      this.mood = 'sit'
      this.perchUntil = this.now + PET_T.perch * (0.8 + this.rng.next())
      this.napAt = this.rng.next() < 0.55 ? this.now + 2500 + this.rng.next() * 3000 : 0
      return
    }
    if (this.mood === 'walk' || this.mood === 'sleep' || this.mood === 'cheer') {
      this.mood = 'sit'
      this.until = this.now + PET_T.rest * (this.care?.bored ? 3 : 1)
    } else if (this.now >= this.until && !this.reducedMotion && this.spots.length) {
      this.choose()
    }
  }

  private perchTarget: { tile: Pt; stand: Pt } | null = null

  /** Idle and awake: a stroll, a climb onto a desk, a lap of zoomies or a chase after its own tail. */
  private choose() {
    const roll = this.rng.next(), idleOk = !this.care?.tired
    this.until = this.now + PET_T.rest
    if (roll < 0.22 && this.desks.length && idleOk) {
      const d = this.rng.pick(this.desks), stand = this.rng.pick(d.stand)
      const path = this.grid.path(this.pos, stand)
      if (path) { this.path = path.slice(0, 14); this.perchTarget = { tile: d.tile, stand }; return }
    }
    if (roll < 0.32 && idleOk) { this.silly = 'zoom'; this.sillyUntil = this.now + PET_T.zoom }
    else if (roll < 0.42) { this.silly = 'spin'; this.sillyUntil = this.now + PET_T.spin; this.path = []; return }
    this.path = (this.grid.path(this.pos, this.rng.pick(this.spots)) ?? []).slice(0, this.silly === 'zoom' ? 14 : 6)
  }
}
