import { describe, expect, it } from 'vitest'
import { Grid } from '../office/grid'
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
