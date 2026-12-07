import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitScale, maxScale } from '../office/size'
import { SCREEN_W } from '../office/types'

const pointer = (coarse: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: coarse }))

describe('office size', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is at most as wide as the pet window on desktop', () => {
    pointer(false)
    expect(SCREEN_W * fitScale(1300, 1000, maxScale())).toBe(600)
  })

  it('fills the width on phones and tablets', () => {
    pointer(true)
    expect(SCREEN_W * fitScale(360, 800, maxScale())).toBe(360)
    expect(SCREEN_W * fitScale(760, 1100, maxScale())).toBe(760)
  })

  it('shrinks to fit a short window', () => {
    pointer(false)
    expect(SCREEN_W * fitScale(1300, 400, maxScale())).toBeCloseTo(408)
  })
})
