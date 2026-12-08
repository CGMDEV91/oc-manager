/**
 * Fixed-step loop around the World and the renderer.
 * - 60 Hz simulation, at most 5 steps per frame: after a stall the backlog is dropped, never replayed.
 * - Stops while the tab is hidden; on return it carries on from the current state (no fast-forward).
 * - Honours prefers-reduced-motion (no wandering or walking, instant text, no wipes).
 */
import { Antics } from './antics'
import type { Look } from './art/sprites'
import { clockIn, hourOf, lightAt, type Light, type Phase } from './daylight'
import { DialogQueue } from './dialog'
import type { Energy } from './energy'
import { characterAt } from './labels'
import { Pet } from './pet'
import type { PetKind } from './petArt'
import { paintRoom, render, type Level } from './render'
import { DETAIL, SCREEN_H, SCREEN_W, type OfficeEvent, type Scene, type SessionSnapshot } from './types'
import { World } from './world'

const DT = 1000 / 60
const WIPE_MS = 500

export type EngineOptions = { seed?: number; reducedMotion?: boolean; looks?: Record<string, Look> }

export class OfficeEngine {
  world: World
  debug = false
  /** Null: follow the clock. A fixed part of the day can be picked instead. */
  phase: Phase | null = null
  /** Timezone of the settings; null follows this computer. */
  timeZone: string | null = null
  /** A word over each working character. */
  activity = true
  readonly antics = new Antics()
  petKind: PetKind = 'critter'
  petName = ''
  /** Shown in the name tags. */
  levels = new Map<string, Level>()
  petLevel: Level | null = null
  private lit: { key: string; at: number; light: Light } | null = null
  showPet = true
  pet: Pet
  looks: Record<string, Look>
  /** Where the mouse is, in room pixels: that character shows its name. */
  pointer: { x: number; y: number } | null = null
  /** The character whose details are open: its name stays visible. */
  selected: string | null = null
  /** Quota of each session, as energy. */
  private energy = new Map<string, Energy>()
  private scene: Scene
  private ctx: CanvasRenderingContext2D | null = null
  private room: HTMLCanvasElement | OffscreenCanvas | null = null
  private raf = 0
  private last = 0
  private acc = 0
  private running = false
  private reduced: boolean
  readonly dialog = new DialogQueue()
  private wipe = { from: 1, to: 0, start: 0 }
  private pendingScene: Scene | null = null
  private readonly onVisibility = () => (document.hidden ? this.pause() : this.resume())

  constructor(scene: Scene, opts: EngineOptions = {}) {
    this.scene = scene
    this.reduced = !!opts.reducedMotion
    this.looks = opts.looks ?? {}
    this.world = this.makeWorld(scene, opts.seed)
    this.pet = this.makePet(scene)
  }

  private makePet(scene: Scene) {
    const pet = new Pet(scene, Date.now())
    pet.reducedMotion = this.reduced
    pet.care = this.pet?.care ?? null
    return pet
  }

  private makeWorld(scene: Scene, seed?: number) {
    return new World(scene, { seed: seed ?? Date.now(), reducedMotion: this.reduced, narrate: (t) => this.say(t) })
  }

  /** Draws into this canvas. `wipe: false` when the same office comes back into view: no curtain, it just carries on. */
  attach(canvas: HTMLCanvasElement, { wipe = true } = {}) {
    canvas.width = SCREEN_W * DETAIL
    canvas.height = SCREEN_H * DETAIL
    this.ctx = canvas.getContext('2d')
    this.paintRoom()
    document.addEventListener('visibilitychange', this.onVisibility)
    if (wipe) this.wipe = { from: this.reduced ? 0 : 1, to: 0, start: performance.now() }
    if (!document.hidden) this.resume()
  }

  detach() {
    this.pause()
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.ctx = null
  }

  setReducedMotion(on: boolean) {
    this.reduced = on
    this.world.reducedMotion = on
    this.pet.reducedMotion = on
  }

  apply(ev: OfficeEvent) {
    if (ev.type === 'idle' && this.world.chars.get(ev.session)?.act.work) this.pet.cheer()
    this.antics.event(ev)
    this.world.apply(ev)
  }
  sync(sessions: SessionSnapshot[]) { this.world.sync(sessions) }

  setEnergy(energy: Map<string, Energy>) {
    this.energy = energy
    this.rest()
  }

  private rest() {
    for (const id of this.world.chars.keys()) this.world.setAsleep(id, !!this.energy.get(id)?.asleep)
  }

  characterAt(point: { x: number; y: number }) {
    return characterAt([...this.world.chars.values()].map((c) => ({ id: c.id, pos: this.world.pixel(c) })), point)
  }

  /** Switches room with a wipe: the characters keep their sessions and re-enter by the door. */
  setScene(scene: Scene) {
    const now = this.pendingScene ?? this.scene
    // The same room with other things in it counts as a change.
    if (scene.id === now.id && JSON.stringify(scene.furniture) === JSON.stringify(now.furniture)) return
    if (this.reduced || !this.running) { this.pendingScene = null; return this.swapScene(scene) }
    this.pendingScene = scene
    this.wipe = { from: 0, to: 1, start: performance.now() }
  }

  private swapScene(scene: Scene) {
    const old = this.world
    this.scene = scene
    this.world = this.makeWorld(scene)
    this.pet = this.makePet(scene)
    for (const c of old.chars.values()) {
      if (c.act.ended) continue
      const n = this.world.spawn(c.id, c.agent, c.parent, true)
      n.act = { ...c.act }
    }
    this.paintRoom()
  }

  private paintRoom() {
    if (!this.ctx) return
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(SCREEN_W * DETAIL, SCREEN_H * DETAIL) : Object.assign(document.createElement('canvas'), { width: SCREEN_W * DETAIL, height: SCREEN_H * DETAIL })
    const ctx = cv.getContext('2d') as CanvasRenderingContext2D | null
    if (!ctx) return
    paintRoom(ctx, this.scene)
    this.room = cv
  }

  private say(text: string) { this.dialog.push(text) }

  private pause() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  private resume() {
    if (this.running || !this.ctx) return
    this.running = true
    this.last = performance.now()
    this.acc = 0
    this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    if (!this.running) return
    // One frame that fails must not stop the office (it froze or stayed black): the next one is asked for first.
    this.raf = requestAnimationFrame(this.frame)
    try { this.step(now) } catch (err) {
      if (!this.failed) console.error('Office frame failed:', err)
      this.failed = true
    }
  }
  private failed = false

  private step(now: number) {
    this.acc += Math.min(now - this.last, 250)
    this.last = now
    let steps = 0
    while (this.acc >= DT && steps < 5) { this.world.tick(DT); this.petTick(); this.antics.tick(DT); this.acc -= DT; steps++ }
    if (steps === 5) this.acc = 0
    this.dialog.update(now, this.reduced)
    const wipe = this.wipeAmount(now)
    if (this.ctx && this.room) render(this.ctx, this.room as CanvasImageSource, this.world, now, {
      pointer: this.pointer, selected: this.selected, energy: this.energy, debug: this.debug, looks: this.looks, dialog: this.dialog, wipe, pet: this.showPet ? this.pet : null, reducedMotion: this.reduced, light: this.light(now), activity: this.activity, antics: this.antics, petKind: this.petKind, petName: this.petName, levels: this.levels, petLevel: this.petLevel,
    })
  }

  private petTick() {
    const chars = [...this.world.chars.values()]
    const waiting = chars.find((c) => c.act.waiting && !c.act.ended)
    if (waiting) this.pet.visit(waiting.pos)
    this.pet.tick(DT, !!waiting || chars.some((c) => !!c.act.work))
  }

  /** A click on the pet pets it, and the page opens its care window. */
  stroke(point: { x: number; y: number }) {
    const at = this.pet.pixel()
    const hit = this.showPet && point.x >= at.x && point.x < at.x + 16 && point.y >= at.y && point.y < at.y + 16
    if (hit) this.pet.love()
    return hit
  }

  /** Read once a second: the light changes slowly. */
  private light(now: number): Light {
    const key = `${this.phase}|${this.timeZone}`
    if (!this.lit || this.lit.key !== key || now - this.lit.at > 1000) {
      const clock = clockIn(this.timeZone)
      this.lit = { key, at: now, light: lightAt(this.phase ? { ...clock, hour: hourOf(this.phase, clock.day) } : clock) }
    }
    return this.lit.light
  }

  private wipeAmount(now: number) {
    const k = Math.min(1, (now - this.wipe.start) / WIPE_MS)
    const v = this.wipe.from + (this.wipe.to - this.wipe.from) * k
    if (k >= 1 && this.pendingScene && this.wipe.to === 1) {
      this.swapScene(this.pendingScene)
      this.pendingScene = null
      this.wipe = { from: 1, to: 0, start: now }
    }
    return v
  }
}
