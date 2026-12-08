// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import officeScene from '../office/scenes/office.json'
import type { Scene } from '../office/types'

const draw = vi.hoisted(() => vi.fn())
vi.mock('../office/render', async (real) => ({ ...(await real<typeof import('../office/render')>()), render: draw, paintRoom: () => undefined }))
import { OfficeEngine } from '../office/engine'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('office loop', () => {
  it('keeps drawing after a frame fails, and says so once', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return {} } })
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const canvas = document.createElement('canvas')
    canvas.getContext = (() => ({})) as unknown as typeof canvas.getContext
    const e = new OfficeEngine(officeScene as Scene, { seed: 1 })
    e.attach(canvas)
    draw.mockImplementationOnce(() => { throw new Error('bad frame') }).mockImplementationOnce(() => { throw new Error('bad frame') })
    for (let i = 1; i <= 4; i++) frames[frames.length - 1](i * 16)
    expect(draw).toHaveBeenCalledTimes(4)
    expect(frames).toHaveLength(5)   // the first request, then one more after every frame, failed or not
    expect(said).toHaveBeenCalledTimes(1)
    e.detach()
  })
})
