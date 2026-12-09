import { describe, expect, it } from 'vitest'
import { defaultLook, FRAMES, validateSheet } from '../office/art/sprites'
import { hasGlyph } from '../office/art/font'
import { DialogQueue, HIDE_AFTER_MS, HOLD_MS } from '../office/dialog'
import { Grid, key } from '../office/grid'
import officeScene from '../office/scenes/office.json'
import type { EventType, OfficeEvent, Scene } from '../office/types'
import { T, World, type Character } from '../office/world'

const scene = officeScene as Scene
const DT = 1000 / 60
let ts = 0
const ev = (type: EventType, session: string, extra: Partial<OfficeEvent> = {}): OfficeEvent => ({ type, session, ts: ++ts, ...extra })

function run(w: World, ms: number, check?: (w: World) => void) {
  for (let t = 0; t < ms; t += DT) { w.tick(DT); check?.(w) }
}
/** Cheap on success (it runs thousands of times per test): it only builds a message when something is wrong. */
function invariants(w: World) {
  const tiles = new Map<string, string>()
  for (const c of w.chars.values()) {
    for (const p of c.next ? [c.pos, c.next] : [c.pos]) {
      if (w.grid.isBlocked(p)) throw new Error(`${c.id} on a blocked tile ${key(p)}`)
      // Walking past someone is fine (one is drawn in front); standing on the same tile is not.
      if (c.next || c.job?.stage === 'walk') continue
      const k = key(p)
      const other = tiles.get(k)
      if (other !== undefined && other !== c.id) throw new Error(`${c.id} and ${other} share ${k}`)
      tiles.set(k, c.id)
    }
  }
  // Each interaction point is used by at most one character, and only its holder stands on it to use it.
  for (const p of w.scene.points) {
    let users = 0
    for (const c of w.chars.values()) if (c.job?.point === p.id && c.job.stage === 'act' && c.pos.x === p.at.x && c.pos.y === p.at.y) users++
    if (users > 1) throw new Error(`point ${p.id} used by ${users}`)
  }
}
const at = (w: World, c: Character, pointId: string) => {
  const p = w.point(pointId)!.at
  return c.pos.x === p.x && c.pos.y === p.y && !c.next
}
function office(n = 3, seed = 7) {
  const lines: string[] = []
  const w = new World(scene, { seed, narrate: (t) => lines.push(t) })
  const ids = ['build', 'plan', 'explore'].slice(0, n)
  ids.forEach((a, i) => w.apply(ev('session.start', `s${i}`, { agent: a })))
  return { w, lines, c: (i: number) => w.chars.get(`s${i}`)! }
}

describe('office grid', () => {
  it('walks around furniture and enters seats only as a destination', () => {
    const g = new Grid(scene)
    expect(g.isBlocked({ x: 1, y: 3 })).toBe(true)  // desk
    expect(g.isSeat({ x: 1, y: 4 })).toBe(true)
    const p = g.path({ x: 0, y: 2 }, { x: 4, y: 4 })!
    expect(p.at(-1)).toEqual({ x: 4, y: 4 })
    expect(p.slice(0, -1).some((t) => g.isSeat(t) || g.isBlocked(t))).toBe(false)
    expect(g.path({ x: 0, y: 2 }, { x: 1, y: 3 })).toBeNull()
  })

  it('treats other characters as walls when asked', () => {
    const g = new Grid(scene)
    const wall = new Set(['3,2', '3,3', '3,4', '3,5', '3,6', '3,7', '3,8', '3,9'])
    expect(g.path({ x: 0, y: 5 }, { x: 5, y: 5 }, (p) => wall.has(key(p)))).toBeNull()
  })
})

describe('office characters', () => {
  it('goes to its PC and types while working, then takes a break', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    w.apply(ev('tool.start', 's0', { tool: 'edit' }))
    run(w, 8000, invariants)
    expect(at(w, c(0), c(0).desk!)).toBe(true)
    expect(w.pose(c(0))).toBe('sit-type')
    w.apply(ev('tool.start', 's0', { tool: 'read' }))
    run(w, 100)
    expect(w.pose(c(0))).toBe('sit-read')
    w.apply(ev('idle', 's0'))
    run(w, 200)
    expect(c(0).job?.intent).toBe('leisure')
  })

  it('shows millisecond bursts once, ends in the latest state and keeps no backlog', () => {
    const { w, c } = office(1)
    const types: EventType[] = ['busy', 'tool.start', 'tool.end', 'skill.start', 'skill.end', 'idle']
    for (let i = 0; i < 40; i++) w.apply(ev(types[i % types.length], 's0', { tool: 'bash', skill: 'demo' }))
    w.apply(ev('busy', 's0'))
    w.apply(ev('tool.start', 's0', { tool: 'bash' }))
    run(w, 15000, invariants)
    // The pending skill trip happened once, then it sat down to run the command: the latest state.
    expect(c(0).act.skill).toBeNull()
    expect(at(w, c(0), c(0).desk!)).toBe(true)
    expect(w.pose(c(0))).toBe('sit-run')
  })

  it('a busy-idle flash still walks to the PC and types for the minimum time', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    w.apply(ev('idle', 's0'))
    let typed = 0
    run(w, 10000, (w) => { if (w.pose(c(0)) === 'sit-type') typed += DT })
    expect(typed).toBeGreaterThanOrEqual(T.typeMin - DT)
    expect(typed).toBeLessThan(T.typeMin + 500)
  })

  it('a skill sends it to the drawer and back to its PC', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    run(w, 8000)
    w.apply(ev('skill.start', 's0', { skill: 'git-release' }))
    let searched = false
    run(w, 8000, (w) => { if (at(w, c(0), 'drawer') && w.pose(c(0)) === 'search') searched = true })
    expect(searched).toBe(true)
    expect(at(w, c(0), c(0).desk!)).toBe(true)
  })

  it('work interrupts leisure within one step', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    w.apply(ev('idle', 's0'))
    for (let t = 0; t < 12000 && c(0).job?.intent !== 'leisure'; t += 100) run(w, 100)
    expect(c(0).job?.intent).toBe('leisure')
    w.apply(ev('busy', 's0'))
    run(w, T.step + DT)
    expect(c(0).job?.intent).toBe('work')
  })

  it('a permission shows a yellow "!" right away and keeps a seated character seated', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    run(w, 8000)
    w.apply(ev('wait.permission', 's0'))
    run(w, DT)
    expect(c(0).bubble).toMatchObject({ kind: 'wait', text: '!' })
    run(w, 1000)
    expect(at(w, c(0), c(0).desk!)).toBe(true)
    w.apply(ev('wait.done', 's0'))
    run(w, T.bubbleMin + 100)
    expect(c(0).bubble).toBeNull()
    w.apply(ev('wait.question', 's0'))
    run(w, DT)
    expect(c(0).bubble).toMatchObject({ kind: 'question', text: '?' })
  })

  it('errors show only the code, ERR without one, and clear when work resumes', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    w.apply(ev('error', 's0', { code: 429 }))
    run(w, DT)
    expect(c(0).bubble).toMatchObject({ kind: 'error', text: '429' })
    w.apply(ev('idle', 's0'))  // a final error stays after the session stops
    run(w, 2000)
    expect(c(0).bubble?.text).toBe('429')
    w.apply(ev('tool.start', 's0', { tool: 'read' }))
    run(w, T.bubbleMin + 100)
    expect(c(0).bubble).toBeNull()
    w.apply(ev('error', 's0'))
    run(w, DT)
    expect(c(0).bubble?.text).toBe('ERR')
  })

  it('a retry error clears when the session ends fine, and a busy between retries does not hide it', () => {
    const { w, c } = office(1)
    w.apply(ev('busy', 's0'))
    w.apply(ev('error', 's0', { code: 429, retry: true }))
    w.apply(ev('busy', 's0'))
    run(w, 1500)
    expect(c(0).bubble?.text).toBe('429')
    w.apply(ev('idle', 's0'))
    run(w, T.bubbleMin + 100)
    expect(c(0).bubble).toBeNull()
  })

  it('ignores events older than the last one applied', () => {
    const { w, c } = office(1)
    w.apply({ type: 'busy', session: 's0', ts: 1_000_000 })
    w.apply({ type: 'idle', session: 's0', ts: 5 })
    expect(c(0).act.work).toBe('working')
  })

  it('subagents sit near their parent and leave through the door', () => {
    const { w, lines } = office(1)
    w.apply(ev('session.start', 'child', { agent: 'general', parent: 's0' }))
    const child = w.chars.get('child')!
    expect(child.desk).toBe('pc-1')
    expect(lines).toContain('GENERAL JOINED TO HELP BUILD.')
    w.apply(ev('session.end', 'child'))
    run(w, 20000, invariants)
    expect(w.chars.has('child')).toBe(false)
  })

  it('idle characters stand still most of the time', () => {
    const { w } = office(3, 11)
    const ticks = (2 * 60_000) / DT
    run(w, 2 * 60_000, invariants)
    for (const id of ['s0', 's1', 's2']) expect((w.moving.get(id) ?? 0) / ticks).toBeLessThan(0.4)
  })

  it('never shares a tile or an interaction point, and never deadlocks, over many random runs', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const { w } = office(3, seed)
      const types: EventType[] = ['busy', 'tool.start', 'skill.start', 'idle', 'idle', 'wait.permission', 'wait.done', 'error']
      for (let step = 0; step < 40; step++) {
        const s = `s${seed * step % 3}`
        w.apply(ev(types[(seed + step * 7) % types.length], s, { tool: 'read', code: 500 }))
        run(w, 700, invariants)
      }
      for (const s of ['s0', 's1', 's2']) { w.apply(ev('wait.done', s)); w.apply(ev('busy', s)) }
      run(w, 20000, invariants)
      for (const s of ['s0', 's1', 's2']) {
        const c = w.chars.get(s)!
        expect(at(w, c, c.desk!), `seed ${seed}: ${s} reached its PC`).toBe(true)
      }
    }
  }, 30_000)

  it('reduced motion: no wandering and no walking frames', () => {
    const w = new World(scene, { seed: 3, reducedMotion: true })
    w.apply(ev('session.start', 'a', { agent: 'build' }))
    run(w, 30_000)
    expect(w.moving.get('a') ?? 0).toBe(0)
    w.apply(ev('busy', 'a'))
    run(w, 1000)
    const c = w.chars.get('a')!
    expect(at(w, c, c.desk!)).toBe(true)
    expect(w.moving.get('a') ?? 0).toBe(0)
  })
})

describe('office art and dialog', () => {
  it('every sprite frame is 16x24 and uses only known palette slots', () => {
    expect(validateSheet()).toEqual([])
    const used = ['stand-down', 'blink-down', 'stand-up', 'stand-left', 'type-a', 'type-b', 'type-c', 'sit-front', 'sit-front-blink']
    for (const side of ['down', 'up', 'left']) for (const n of [0, 1]) used.push(`walk-${side}-${n}`)
    for (const name of used) expect(FRAMES).toHaveProperty(name)
  })

  it('the default look is stable per agent and the font covers the narration', () => {
    expect(defaultLook('build')).toEqual(defaultLook('build'))
    for (const ch of 'BUILD IS RETRYING (429). PLAN NEEDS YOUR PERMISSION? GIT-RELEASE') expect(hasGlyph(ch)).toBe(true)
  })

  it('the dialog types letter by letter, holds, moves on and hides', () => {
    const d = new DialogQueue()
    d.push('BUILD JOINED.'); d.push('PLAN JOINED.')
    d.update(0)
    expect(d.visible).toBe(true); expect(d.text).toBe('BUILD JOINED.'); expect(d.shown).toBe(0)
    d.update(100); expect(d.shown).toBe(4)
    d.update(400); expect(d.shown).toBe(13)
    d.update(400 + HOLD_MS - 1); expect(d.text).toBe('BUILD JOINED.')
    d.update(400 + HOLD_MS); expect(d.text).toBe('PLAN JOINED.')
    d.update(400 + HOLD_MS + 1000); expect(d.shown).toBe(12)
    d.update(400 + HOLD_MS + 1000 + HIDE_AFTER_MS); expect(d.visible).toBe(false)
  })

  it('the dialog drops stale lines and is instant with reduced motion', () => {
    const d = new DialogQueue()
    for (let i = 0; i < 10; i++) d.push(`LINE ${i}`)
    expect(d.pending).toBe(3)
    d.update(0, true)
    expect(d.text).toBe('LINE 7'); expect(d.shown).toBe(6)
  })
})
