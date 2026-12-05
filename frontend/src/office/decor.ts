/** Things the user puts in a room. A tile can take one only if there is a way round it right there and no passage
 *  becomes one tile wide, so no door, desk or path can ever be blocked. Trophies are earned with achievements. */
import { Grid, key, same } from './grid'
import type { Scene } from './types'

export const DECOR_ITEMS = [
  { id: 'plant', label: 'Potted flower', needs: null },
  { id: 'lamp', label: 'Floor lamp', needs: null },
  { id: 'crates', label: 'Crates', needs: null },
  { id: 'cup', label: 'Golden cup', needs: 'finisher' },
  { id: 'star', label: 'Silver star', needs: 'first_sub' },
  { id: 'shield', label: 'Survivor shield', needs: 'survivor' },
  { id: 'statue', label: 'Marathon statue', needs: 'marathon' },
] as const
export type DecorId = (typeof DECOR_ITEMS)[number]['id']
export type Decor = { item: DecorId; x: number; y: number }
export const MAX_DECOR = 6

export const isTrophy = (id: DecorId) => !!DECOR_ITEMS.find((i) => i.id === id)?.needs
export const available = (unlocked: Set<string>) => DECOR_ITEMS.filter((i) => !i.needs || unlocked.has(i.needs))

/** The room with these things in it. Entries that do not fit (or are not earned any more) are left out. */
export function decorate(scene: Scene, list: Decor[], unlocked?: Set<string>): Scene {
  let room = scene
  let placed = 0
  for (const d of list) {
    const info = DECOR_ITEMS.find((i) => i.id === d.item)
    if (!info || placed >= MAX_DECOR || (info.needs && unlocked && !unlocked.has(info.needs)) || !canPlace(room, d.x, d.y)) continue
    room = { ...room, furniture: [...room.furniture, { kind: 'decor', x: d.x, y: d.y, w: 1, h: 1, item: d.item }] }
    placed++
  }
  return room
}

export function canPlace(room: Scene, x: number, y: number) {
  const grid = new Grid(room)
  const at = { x, y }
  if (!grid.isFloor(at) || same(at, room.door)) return false
  if (room.points.some((p) => key(p.at) === key(at))) return false
  if (room.furniture.some((f) => x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h)) return false
  const floor = (dx: number, dy: number, gone = false) => !(gone && dx === 0 && dy === 0) && grid.isFloor({ x: x + dx, y: y + dy })
  // One way round: going about the tile, its open sides belong to a single unbroken stretch.
  const ring = RING.map(([dx, dy]) => floor(dx, dy))
  const gap = ring.indexOf(false)
  if (gap >= 0) {
    let stretches = 0, side = false
    for (let k = 1; k <= 8; k++) {
      const i = (gap + k) % 8
      if (ring[i]) { if (i % 2 === 0) side = true }
      else { if (side) stretches++; side = false }
    }
    if (stretches > 1) return false
  }
  // No new bottleneck: a neighbour with room to pass (a 2x2 of floor) keeps it.
  const roomy = (nx: number, ny: number, gone: boolean) => [[-1, -1], [0, -1], [-1, 0], [0, 0]].some(([ox, oy]) =>
    [[0, 0], [1, 0], [0, 1], [1, 1]].every(([cx, cy]) => floor(nx + ox + cx, ny + oy + cy, gone)))
  return RING.every(([dx, dy]) => !floor(dx, dy) || !roomy(dx, dy, false) || roomy(dx, dy, true))
}

/** The eight neighbours in order; the even ones touch a side. */
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]
