import { describe, expect, it } from 'vitest'
import { flatten, refine, scale2x } from '../office/art/refine'
import { defaultLook, FRAME_H, FRAME_W, FRAMES, layersOf, paletteOf } from '../office/art/sprites'

describe('finer art from the same grids', () => {
  it('doubles a grid and rounds its diagonals', () => {
    expect(scale2x(['o.', '.o'])).toEqual(['oo..', 'ooo.', '.ooo', '..oo'])
  })

  it('every frame doubles its size, keeps its silhouette box and uses known tones', () => {
    const known = new Set(['.', ...Object.keys(paletteOf(defaultLook('x'))), ...'1234567890CDBE'])
    for (const name of Object.keys(FRAMES)) {
      const out = refine(flatten(layersOf(name, defaultLook('x'))))
      expect(out, name).toHaveLength(FRAME_H * 2)
      for (const row of out) {
        expect(row, name).toHaveLength(FRAME_W * 2)
        for (const ch of row) expect(known.has(ch), `${name} ${ch}`).toBe(true)
      }
    }
  })

  it('paints later layers over earlier ones', () => {
    expect(flatten([['ss', 'ss'], ['h.']])).toEqual(['hs', 'ss'])
  })
})
