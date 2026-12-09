import { describe, expect, it } from 'vitest'
import { clockIn, hourOf, lightAt, phaseOf, sunTimes } from '../office/daylight'
import { activityOf } from '../office/world'
import { SCENES } from '../office/scenes'
import { World } from '../office/world'
import type { EventType } from '../office/types'

const FRAME = 1000 / 60
const run = (w: World, ms: number, each?: () => void) => { for (let t = 0; t < ms; t += FRAME) { w.tick(FRAME); each?.() } }

function office(scene: (typeof SCENES)[number], seed: number, said: string[] = []) {
  const w = new World(scene, { seed, narrate: (t) => said.push(t) })
  let ts = 0
  const send = (type: EventType, session: string, parent?: string) => w.apply({ type, session, ts: ++ts, tool: 'read', parent, agent: session })
  send('session.start', 'a')
  for (const id of ['b', 'c', 'd', 'e', 'f']) send('session.start', id, 'a')
  return { w, send }
}

describe('office life', () => {
  it('follows the clock', () => {
    expect([5, 6, 9, 17, 18, 21, 23].map(phaseOf)).toEqual(['night', 'morning', 'day', 'day', 'evening', 'night', 'night'])
  })

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: idle subagents meet, and work still gets everyone to their PC', (_, scene) => {
    for (let seed = 1; seed <= 40; seed++) {
      const said: string[] = []
      const { w, send } = office(scene, seed, said)
      const apart = () => {
        const at = [...w.chars.values()].filter((c) => !c.next && c.job?.stage !== 'walk').map((c) => `${c.pos.x},${c.pos.y}`)
        if (new Set(at).size !== at.length) throw new Error(`seed ${seed}: two characters on one tile`)
      }
      run(w, 8000 + seed * 200, apart)
      expect(said, `seed ${seed}`).toContain('SUBAGENTS ARE HAVING A MEETING.')
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) send('busy', id)
      run(w, 30_000, apart)
      for (const c of w.chars.values()) expect(c.pos, `seed ${seed}: ${c.id}`).toEqual(w.point(c.desk!)!.at)
    }
  }, 30_000)

  it('keeps the coffee after the break', () => {
    let cups = 0
    for (let seed = 1; seed <= 20; seed++) {
      const { w, send } = office(SCENES[0], seed)
      send('busy', 'a'); run(w, 4000); send('idle', 'a'); run(w, 12_000)
      if (w.chars.get('a')!.cupUntil > w.now) cups++
    }
    expect(cups).toBeGreaterThan(0)
  })
})

describe('light of the real clock', () => {
  it('reads the clock of the chosen timezone and survives an unknown one', () => {
    const date = new Date('2026-12-05T12:30:00Z')
    expect(clockIn('Europe/Madrid', date).hour).toBe(13.5)
    expect(clockIn('America/New_York', date).hour).toBe(7.5)
    expect(clockIn('Nowhere/Land', date).hour).toBe(date.getHours() + date.getMinutes() / 60)
  })

  it('moves sunrise and sunset with the season and changes smoothly', () => {
    const summer = sunTimes(172), winter = sunTimes(355)
    expect(summer.set - summer.rise).toBeGreaterThan(14.5)
    expect(winter.set - winter.rise).toBeLessThan(9.5)
    const at = (hour: number) => lightAt({ hour, day: 172 })
    expect(at(13)).toMatchObject({ tint: null, night: false, glow: 0 })
    expect(at(2)).toMatchObject({ night: true, glow: 1 })
    for (let h = 0.1; h < 24; h += 0.1) expect(Math.abs(at(h).glow - at(h - 0.1).glow)).toBeLessThan(0.12)
    for (const day of [1, 172]) {
      expect(lightAt({ hour: hourOf('day', day), day }).night).toBe(false)
      expect(lightAt({ hour: hourOf('night', day), day }).night).toBe(true)
    }
  })

  it('names the activity from the state and the tool only', () => {
    const act = { work: 'reading' as const, workDebt: false, waiting: null, error: null, skill: null, leisure: false, asleep: false, ended: false, lastTs: 0 }
    expect(activityOf(act)).toBe('READING')
    expect(activityOf({ ...act, work: 'working', tool: 'task' })).toBe('DELEGATING')
    expect(activityOf({ ...act, tool: 'webfetch' })).toBe('WEB')
    expect(activityOf({ ...act, waiting: 'permission' })).toBeNull()
    expect(activityOf({ ...act, work: null })).toBeNull()
  })
})
