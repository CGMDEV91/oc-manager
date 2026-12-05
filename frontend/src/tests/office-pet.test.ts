import { describe, expect, it } from 'vitest'
import { ANTIC_T, Antics } from '../office/antics'
import { Grid } from '../office/grid'
import { PET_ART } from '../office/petArt'
import { Pet, PET_COLOURS, PET_FRAMES, PET_T } from '../office/pet'
import { SCENES } from '../office/scenes'

const run = (pet: Pet, ms: number, works: boolean, each?: () => void) => { for (let t = 0; t < ms; t += 1000 / 60) { pet.tick(1000 / 60, works); each?.() } }

describe('office pet', () => {
  it('has frames of one size with known colours', () => {
    for (const [name, rows] of Object.entries(PET_FRAMES)) {
      expect(rows, name).toHaveLength(9)
      for (const row of rows) {
        expect(row, name).toHaveLength(12)
        for (const ch of row) if (ch !== '.') expect(PET_COLOURS[ch], `${name}: ${ch}`).toBeTruthy()
      }
    }
  })

  it('sleeps while nobody works, strolls while somebody does, cheers and dozes off again', () => {
    const pet = new Pet(SCENES[0], 3)
    run(pet, 1000, false)
    expect(pet.mood).toBe('sleep')
    const seen = new Set<string>()
    run(pet, 20_000, true, () => seen.add(pet.mood))
    expect([...seen].sort()).toEqual(['sit', 'walk'])
    pet.cheer()
    run(pet, 500, false)
    expect(pet.mood).toBe('cheer')
    run(pet, PET_T.cheer + PET_T.drowsy, false)
    expect(pet.mood).toBe('sleep')
  })

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: only walks on the floor', (_, scene) => {
    const grid = new Grid(scene)
    const pet = new Pet(scene, 5)
    run(pet, 60_000, true, () => expect(grid.isFloor(pet.pos)).toBe(true))
  })

  it('stays put with reduced motion', () => {
    const pet = new Pet(SCENES[0], 3)
    pet.reducedMotion = true
    const start = { ...pet.pos }
    run(pet, 20_000, true)
    expect(pet.pos).toEqual(start)
  })
})

describe('other pets', () => {
  it.each(Object.entries(PET_ART))('%s has frames of one size with known colours', (_, art) => {
    for (const rows of Object.values(art.frames)) {
      expect(rows).toHaveLength(9)
      for (const row of rows) {
        expect(row).toHaveLength(12)
        for (const ch of row) if (ch !== '.') expect(art.colours[ch]).toBeTruthy()
      }
    }
  })
})

describe('funny moments', () => {
  const ev = (type: any, extra = {}) => ({ type, session: 's', ts: 1, ...extra })

  it('three errors in a short time set the monitor on fire, then it is put out', () => {
    const a = new Antics()
    a.event(ev('error', { code: 429, retry: true }))
    expect(a.of('s').moment?.kind).toBe('grumble')
    a.event(ev('error', { code: 500, retry: true }))
    a.event(ev('error', { code: 500, retry: true }))
    expect(a.of('s').moment?.kind).toBe('fire')
    expect(a.burning()).toBe(true)
    a.tick(ANTIC_T.fire)
    expect(a.of('s').moment).toBeUndefined()
  })

  it('a long turn piles up cups and sweat, a finished one is celebrated, waiting gets a wave', () => {
    const a = new Antics()
    a.event(ev('busy'))
    expect(a.of('s')).toMatchObject({ cups: 0, sweat: false })
    a.age('s', 11 * 60_000)
    expect(a.of('s')).toMatchObject({ cups: 3, sweat: true })
    a.event(ev('wait.permission'))
    a.tick(ANTIC_T.wave)
    expect(a.of('s')).toMatchObject({ wave: true, cups: 0 })
    a.event(ev('idle'))
    expect(a.of('s')).toMatchObject({ moment: { kind: 'celebrate' }, wave: false })
  })

  it('a long command shows progress, and a calm office shows nothing', () => {
    const a = new Antics()
    a.event(ev('tool.start', { tool: 'bash' }))
    a.tick(ANTIC_T.progress)
    expect(a.of('s').progress).toBe(true)
    a.calm = true
    expect(a.of('s').progress).toBe(false)
    a.calm = false
    a.event(ev('session.end'))
    expect(a.of('s').progress).toBe(false)
  })
})
