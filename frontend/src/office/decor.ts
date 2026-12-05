/** Decorating a room: things the user adds, and things of the room itself that can be taken away.
 *
 * What agents use (desks, chairs, the drawer, the coffee corner, the sofa, the door) never moves. Anything else is
 * decoration: it can be removed from its room and any of it can be put in any room.
 *
 * A thing that blocks the way can only go where it leaves the floor in one piece, every place an agent uses
 * reachable from the door, and no passage one tile wide that was wider before. So no door, desk or path is ever
 * blocked. Trophies are earned with achievements. */
import { Grid, key, same } from './grid'
import type { Furniture, FurnitureKind, Pt, Scene } from './types'

/** wall: hangs on the top wall. flat: lies on the floor and can be walked over. floor: stands and blocks. */
export type Place = 'wall' | 'flat' | 'floor'
export type Group = 'Plants' | 'Furniture' | 'Fun' | 'Wall' | 'Trophies'
export type DecorItem = {
  id: string; label: string; group: Group; kind: FurnitureKind; w: number; h: number; place: Place
  style?: string; variant?: number; needs?: string
}

const item = (id: string, label: string, group: Group, kind: FurnitureKind, place: Place, extra: Partial<DecorItem> = {}): DecorItem =>
  ({ id, label, group, kind, w: 1, h: 1, place, ...extra })

export const DECOR_ITEMS: DecorItem[] = [
  item('plant', 'Potted flower', 'Plants', 'decor', 'floor'),
  item('potplant', 'Pot plant', 'Plants', 'plant', 'floor', { style: 'pot', variant: 0 }),
  item('bush', 'Tall plant', 'Plants', 'plant', 'floor', { style: 'pot', variant: 1 }),
  item('pine', 'Snowy pine', 'Plants', 'plant', 'floor', { style: 'pine' }),
  item('palm', 'Palm tree', 'Plants', 'plant', 'floor', { style: 'palm' }),
  item('dome', 'Plant dome', 'Plants', 'plant', 'floor', { style: 'dome' }),
  item('cactus', 'Cactus', 'Plants', 'decor', 'floor'),
  item('lamp', 'Floor lamp', 'Furniture', 'decor', 'floor'),
  item('bookshelf', 'Bookshelf', 'Furniture', 'shelf', 'floor'),
  item('sidetable', 'Side table', 'Furniture', 'table', 'floor'),
  item('crates', 'Crates', 'Furniture', 'decor', 'floor'),
  item('beanbag', 'Beanbag', 'Furniture', 'decor', 'floor'),
  item('aquarium', 'Aquarium', 'Furniture', 'decor', 'floor'),
  item('fireplace', 'Fireplace', 'Furniture', 'fireplace', 'floor', { w: 2 }),
  item('rug', 'Square rug', 'Furniture', 'rug', 'flat', { w: 2, h: 2 }),
  item('longrug', 'Long rug', 'Furniture', 'rug', 'flat', { w: 3 }),
  item('arcade', 'Arcade machine', 'Fun', 'decor', 'floor'),
  item('globe', 'Globe', 'Fun', 'decor', 'floor'),
  item('snowman', 'Snowman', 'Fun', 'decor', 'floor'),
  item('surfboard', 'Surfboard', 'Fun', 'surfboard', 'floor'),
  item('console', 'Control panel', 'Fun', 'console', 'floor', { w: 2 }),
  item('tent', 'Tent', 'Fun', 'tent', 'floor', { w: 2 }),
  item('campfire', 'Campfire', 'Fun', 'campfire', 'floor'),
  item('ball', 'Beach ball', 'Fun', 'ball', 'flat'),
  item('starfish', 'Starfish', 'Fun', 'starfish', 'flat'),
  item('window', 'Window', 'Wall', 'window', 'wall', { w: 2, h: 2 }),
  item('clock', 'Clock', 'Wall', 'clock', 'wall', { h: 2 }),
  item('board', 'Whiteboard', 'Wall', 'board', 'wall', { w: 3, h: 2 }),
  item('cup', 'Golden cup', 'Trophies', 'decor', 'floor', { needs: 'finisher' }),
  item('star', 'Silver star', 'Trophies', 'decor', 'floor', { needs: 'first_sub' }),
  item('shield', 'Survivor shield', 'Trophies', 'decor', 'floor', { needs: 'survivor' }),
  item('statue', 'Marathon statue', 'Trophies', 'decor', 'floor', { needs: 'marathon' }),
]
export const GROUPS: Group[] = ['Plants', 'Furniture', 'Fun', 'Wall', 'Trophies']
export type DecorId = string
export type Decor = { item: DecorId; x: number; y: number }
/** Things added per room. Taking away what the room had is not limited. */
export const MAX_DECOR = 12

/** Agents use these, or they are part of the building. */
const FIXED = new Set<FurnitureKind>(['desk', 'chair', 'cabinet', 'counter', 'coffee', 'sofa', 'door', 'parasol'])
export const isFixed = (f: Furniture) => FIXED.has(f.kind)
const WALL = new Set<FurnitureKind>(['window', 'clock', 'board'])
const FLAT = new Set<FurnitureKind>(['rug', 'ball', 'starfish'])

export const itemOf = (id: string) => DECOR_ITEMS.find((i) => i.id === id)
export const available = (unlocked: Set<string>) => DECOR_ITEMS.filter((i) => !i.needs || unlocked.has(i.needs))
/** How a thing of the room is named when it is taken away. */
export const removedKey = (f: Furniture) => `${f.kind}:${f.x}:${f.y}`
export const nameOf = (f: Furniture, plants?: string) => (f.tag ? itemOf(f.item ?? '')?.label : undefined)
  ?? (f.kind === 'plant' ? DECOR_ITEMS.find((i) => i.kind === 'plant' && i.style === (f.style ?? plants ?? 'pot') && (i.style !== 'pot' || i.variant === (f.variant ? 1 : 0)))?.label : undefined)
  ?? DECOR_ITEMS.find((i) => i.kind === f.kind && (f.kind !== 'decor' || i.id === f.item))?.label
  ?? f.kind[0].toUpperCase() + f.kind.slice(1)

const covers = (f: { x: number; y: number; w: number; h: number }, p: Pt) => p.x >= f.x && p.x < f.x + f.w && p.y >= f.y && p.y < f.y + f.h
export const thingAt = (room: Scene, p: Pt) => [...room.furniture].reverse().find((f) => f.kind !== 'door' && covers(f, p))

function tiles(at: Pt, it: DecorItem) {
  const out: Pt[] = []
  for (let dy = 0; dy < it.h; dy++) for (let dx = 0; dx < it.w; dx++) out.push({ x: at.x + dx, y: at.y + dy })
  return out
}

function furnitureOf(it: DecorItem, at: Pt, tag: string): Furniture {
  return { kind: it.kind, x: at.x, y: at.y, w: it.w, h: it.h, tag, item: it.id, ...(it.style ? { style: it.style } : {}), ...(it.variant !== undefined ? { variant: it.variant } : {}) }
}

/** The room without some of its things. A plant takes away the spot where agents water it. */
export function withoutThings(scene: Scene, removed: string[]): Scene {
  const gone = scene.furniture.filter((f) => !isFixed(f) && removed.includes(removedKey(f)))
  if (!gone.length) return scene
  const plants = gone.filter((f) => f.kind === 'plant')
  return {
    ...scene,
    furniture: scene.furniture.filter((f) => !gone.includes(f)),
    points: scene.points.filter((p) => p.kind !== 'plant' || !plants.some((f) => Math.abs(f.x - p.at.x) + Math.abs(f.y - p.at.y) === 1)),
  }
}

/** Whether `it` fits with its top-left tile at `at`. */
export function canPlace(room: Scene, it: DecorItem, at: Pt): boolean {
  const grid = new Grid(room)
  const where = tiles(at, it)
  if (!where.every((p) => grid.inside(p))) return false
  if (it.place === 'wall') {
    // On the top wall, beside other things hanging there.
    return at.y === 0 && where.every((p) => room.tiles[p.y][p.x] === '#' && !room.furniture.some((f) => WALL.has(f.kind) && covers(f, p)))
  }
  const free = (p: Pt) => !grid.isBlocked(p) && !same(p, room.door) && !room.furniture.some((f) => !WALL.has(f.kind) && covers(f, p))
  if (it.place === 'flat') return where.every(free)
  const used = new Set(room.points.map((p) => key(p.at)))
  if (!where.every((p) => grid.isFloor(p) && free(p) && !used.has(key(p)))) return false
  return keepsTheWay(room, grid, at, it, where)
}

/** Blocking `where` leaves a way round it, no passage narrower than it was, and everything reachable that was. */
function keepsTheWay(room: Scene, grid: Grid, at: Pt, it: DecorItem, where: Pt[]) {
  const taken = new Set(where.map(key))
  const floor = (p: Pt, after: boolean) => grid.isFloor(p) && !(after && taken.has(key(p)))
  // A way round: going about the thing, its open sides make a single unbroken stretch.
  const ring: { p: Pt; side: boolean }[] = []
  const x0 = at.x - 1, y0 = at.y - 1, x1 = at.x + it.w, y1 = at.y + it.h
  for (let x = x0; x < x1; x++) ring.push({ p: { x, y: y0 }, side: x !== x0 })
  for (let y = y0; y < y1; y++) ring.push({ p: { x: x1, y }, side: y !== y0 })
  for (let x = x1; x > x0; x--) ring.push({ p: { x, y: y1 }, side: x !== x1 })
  for (let y = y1; y > y0; y--) ring.push({ p: { x: x0, y }, side: y !== y1 })
  const open = ring.map((r) => floor(r.p, false))
  const gap = open.indexOf(false)
  if (gap >= 0) {
    let stretches = 0, side = false
    for (let k = 1; k <= ring.length; k++) {
      const i = (gap + k) % ring.length
      if (open[i]) side ||= ring[i].side
      else { if (side) stretches++; side = false }
    }
    if (stretches > 1) return false
  }
  const roomy = (p: Pt, after: boolean) => [[-1, -1], [0, -1], [-1, 0], [0, 0]].some(([ox, oy]) =>
    [[0, 0], [1, 0], [0, 1], [1, 1]].every(([cx, cy]) => floor({ x: p.x + ox + cx, y: p.y + oy + cy }, after)))
  for (const t of where) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const n = { x: t.x + dx, y: t.y + dy }
    if (floor(n, true) && roomy(n, false) && !roomy(n, true)) return false
  }
  // What could be reached from the door still can: floor, seats and every place agents use.
  const reach = (after: boolean) => {
    const seen = new Set([key(room.door)])
    const queue = [room.door]
    while (queue.length) {
      const p = queue.pop()!
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = { x: p.x + dx, y: p.y + dy }
        if (seen.has(key(n))) continue
        if (floor(n, after)) { seen.add(key(n)); queue.push(n) }
        else if (grid.isSeat(n)) seen.add(key(n))
      }
    }
    return seen
  }
  const after = reach(true)
  return [...reach(false)].every((k) => taken.has(k) || after.has(k)) && room.points.every((p) => after.has(key(p.at)))
}

/** Where `it` fits in this room. */
export function spotsFor(room: Scene, it: DecorItem): Pt[] {
  const out: Pt[] = []
  room.tiles.forEach((row, y) => [...row].forEach((_, x) => { if (canPlace(room, it, { x, y })) out.push({ x, y }) }))
  return out
}

/** The room as decorated: its things minus the ones taken away, plus the ones added that still fit (and are still
 *  earned). Added things are tagged with their place in `list`. */
export function decorate(scene: Scene, list: Decor[], unlocked?: Set<string>, removed: string[] = []): Scene {
  let room = withoutThings(scene, removed)
  let placed = 0
  list.forEach((d, i) => {
    const it = itemOf(d.item)
    if (!it || placed >= MAX_DECOR || (it.needs && unlocked && !unlocked.has(it.needs)) || !canPlace(room, it, d)) return
    room = { ...room, furniture: [...room.furniture, furnitureOf(it, d, `added:${i}`)] }
    placed++
  })
  return room
}

/** The thing as it would stand at `at`, for previews. */
export const ghostOf = (it: DecorItem, at: Pt) => furnitureOf(it, at, 'ghost')
