/** The office pet: a small leaf-tailed critter, original art. It sleeps while nobody works, strolls while somebody
 *  does and hops when a turn is finished. It takes no tile, so it can never get in anyone's way. */
import { Grid, key, same } from './grid'
import { makeRng, type Rng } from './rng'
import type { Care } from './petCare'
import type { Pt, Scene } from './types'

export type PetMood = 'sleep' | 'sit' | 'walk' | 'cheer'
export const PET_T = { step: 320, cheer: 2400, rest: 2500, drowsy: 6000, love: 2000 }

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

  constructor(scene: Scene, seed = 1) {
    this.grid = new Grid(scene)
    this.rng = makeRng(seed)
    const used = new Set(scene.points.map((p) => key(p.at)))
    this.spots = this.grid.floorTiles().filter((t) => !used.has(key(t)) && !same(t, scene.door))
    this.pos = this.spots.length ? this.rng.pick(this.spots) : scene.door
  }

  cheer() { this.cheerUntil = this.now + PET_T.cheer }

  /** Petted: hearts for a moment. */
  love() { this.lovedUntil = this.now + PET_T.love; this.cheer() }
  get loved() { return this.now < this.lovedUntil }

  /** Goes to keep company next to somebody (one who waits for you). */
  visit(at: Pt) {
    if (this.reducedMotion || this.next || this.path.length) return
    const near = this.spots.filter((s) => Math.abs(s.x - at.x) + Math.abs(s.y - at.y) <= 2)
    if (!near.length || near.some((s) => same(s, this.pos))) return
    this.path = this.grid.path(this.pos, near[0]) ?? []
    this.until = this.now + PET_T.rest
  }

  /** Room pixels of its tile, interpolated during a step. */
  pixel() {
    const to = this.next ?? this.pos
    return { x: (this.pos.x + (to.x - this.pos.x) * this.stepT) * 16, y: (this.pos.y + (to.y - this.pos.y) * this.stepT) * 16 }
  }

  tick(dt: number, someoneWorks: boolean) {
    this.now += dt
    if (someoneWorks) this.quietSince = this.now
    if (this.next) {
      this.stepT += dt / (PET_T.step * (this.care?.tired ? 1.8 : 1))
      if (this.stepT < 1) return
      this.pos = this.next
      this.next = null
      this.stepT = 0
    }
    if (this.care?.asleep) { this.mood = 'sleep'; this.path = []; return }
    if (this.care?.happy && !this.reducedMotion && this.now >= this.nextHop) {
      this.nextHop = this.now + 9000
      this.cheerUntil = this.now + 700
    }
    if (this.now < this.cheerUntil) { this.mood = 'cheer'; return }
    if (this.now - this.quietSince >= PET_T.drowsy) { this.mood = 'sleep'; this.path = []; return }
    if (this.path.length && !this.reducedMotion) {
      const to = this.path.shift()!
      if (to.x !== this.pos.x) this.left = to.x < this.pos.x
      this.next = to
      this.mood = 'walk'
      return
    }
    if (this.mood === 'walk' || this.mood === 'sleep' || this.mood === 'cheer') {
      this.mood = 'sit'
      this.until = this.now + PET_T.rest * (this.care?.bored ? 3 : 1)
    } else if (this.now >= this.until && !this.reducedMotion && this.spots.length) {
      this.path = (this.grid.path(this.pos, this.rng.pick(this.spots)) ?? []).slice(0, 6)
      this.until = this.now + PET_T.rest
    }
  }
}
