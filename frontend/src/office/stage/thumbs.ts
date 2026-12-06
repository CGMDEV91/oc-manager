/** Pictures for the shop: each item worn by the pet (or the room, or the toy on the floor), cut out of a rendered stage,
 *  so the shop shows exactly what the pet will look like. */
import type { PetKind } from '../petArt'
import type { Slot } from '../petShop'
import { renderView } from '.'
import { Raster } from './raster'
import { headAt } from './rig'
import { FLOOR, STAGE_H, STAGE_W } from './scene'
import { getPetStyle, setPetStyle, viewAt } from './timeline'

const cache = new Map<string, Raster>()

function crop(src: Raster, x0: number, y0: number, w: number, h: number) {
  const out = new Raster(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.round(x0) + x, sy = Math.round(y0) + y
    if (sx >= 0 && sy >= 0 && sx < src.w && sy < src.h) out.data[y * w + x] = src.data[sy * src.w + sx]
  }
  return out
}

/** The picture of one item for a kind of pet. Rendered once and kept. */
export function itemThumb(kind: PetKind, slot: Slot, id: string): Raster {
  const key = `${kind}:${id}`
  const hit = cache.get(key)
  if (hit) return hit
  const before = getPetStyle()
  setPetStyle({ kind, grow: 1, alt: false, wear: { [slot]: id } })
  const v = viewAt({ kind, status: 'content', asleep: false, anim: null, elapsed: 0, t: 0, reduced: true, hour: 12 })
  const r = renderView(v, new Raster(STAGE_W, STAGE_H))
  setPetStyle(before)
  const head = v.pet ? headAt(v.pet, FLOOR) : { x: 160, y: 100, top: 60 }
  const size = 92
  const out = slot === 'room' ? r
    : slot === 'toy' ? crop(r, 268 - 46, FLOOR - 56, 80, 80)
      : slot === 'hat' ? crop(r, head.x - size / 2, head.top - 42, size, size)
        : slot === 'face' ? crop(r, head.x - size / 2, head.y - size / 2, size, size)
          : crop(r, head.x - size / 2, head.y + (head.y - head.top) * 0.35 - 46, size, size)
  cache.set(key, out)
  return out
}
