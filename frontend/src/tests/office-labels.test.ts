import { describe, expect, it } from 'vitest'
import { characterAt, placeLabel } from '../office/labels'
import { SCREEN_W } from '../office/types'

describe('office name tags', () => {
  const figures = [{ id: 'back', pos: { x: 32, y: 48 } }, { id: 'front', pos: { x: 32, y: 64 } }]

  it('finds the character under the pointer, the front one when two overlap', () => {
    expect(characterAt(figures, { x: 40, y: 42 })).toBe('back')   // head, above its tile
    expect(characterAt(figures, { x: 40, y: 60 })).toBe('front')
    expect(characterAt(figures, { x: 60, y: 60 })).toBeNull()
  })

  it('sits under the character, over it near the bottom, and never leaves the screen', () => {
    const tag = placeLabel({ x: 96, y: 64 }, 'PLAN', false)
    expect(tag.y).toBe(85)
    expect(Math.abs(tag.x + tag.w / 2 - 104)).toBeLessThanOrEqual(1)
    expect(placeLabel({ x: 96, y: 64 }, 'PLAN', true).w).toBeGreaterThan(tag.w)
    expect(placeLabel({ x: 96, y: 144 }, 'PLAN', false).y).toBe(127)
    expect(placeLabel({ x: 0, y: 64 }, 'DOCUMENTATIO', false).x).toBe(0)
    const right = placeLabel({ x: SCREEN_W - 16, y: 64 }, 'DOCUMENTATIO', false)
    expect(right.x + right.w).toBe(SCREEN_W)
  })
})
