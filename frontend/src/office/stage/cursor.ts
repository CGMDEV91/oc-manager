/** The petting hand as a mouse cursor, from the same pixels as the hand on the stage. */
import { drawProp } from './props'
import { Raster } from './raster'
import { STAGE_H, STAGE_W } from './scene'

let cached: string | null = null

export function handCursor(): string {
  if (cached) return cached
  cached = 'pointer'
  try {
    const r = new Raster(STAGE_W, STAGE_H)
    const tipX = 20, tipY = 80
    drawProp(r, { k: 'hand', x: tipX, y: tipY })
    let x0 = STAGE_W, y0 = STAGE_H, x1 = 0, y1 = 0
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (r.get(x, y)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    const w = x1 - x0 + 1, h = y1 - y0 + 1
    if (w <= 0 || w > 128 || h > 128) return cached
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const ctx = c.getContext('2d')
    if (!ctx) return cached
    const img = ctx.createImageData(w, h)
    const out = new Uint32Array(img.data.buffer)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = r.get(x0 + x, y0 + y)
    ctx.putImageData(img, 0, 0)
    cached = `url(${c.toDataURL()}) ${tipX - x0} ${tipY - y0}, pointer`
  } catch { /* no canvas: the normal pointer is fine */ }
  return cached
}
