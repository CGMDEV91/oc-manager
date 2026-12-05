import type { Dir, Pt, Scene } from './types'

const BLOCKING = new Set(['desk', 'cabinet', 'counter', 'coffee', 'plant', 'table', 'shelf', 'fireplace', 'console', 'tent', 'campfire', 'surfboard', 'decor'])
export const key = (p: Pt) => `${p.x},${p.y}`
export const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y
export const DIRS: [Dir, number, number][] = [['up', 0, -1], ['down', 0, 1], ['left', -1, 0], ['right', 1, 0]]
export const dirTo = (a: Pt, b: Pt): Dir => (b.x > a.x ? 'right' : b.x < a.x ? 'left' : b.y < a.y ? 'up' : 'down')

/** Static walkability of a scene: walls and furniture block; seats can only be entered as a destination. */
export class Grid {
  readonly w: number
  readonly h: number
  private readonly blocked: boolean[]
  private readonly seats: boolean[]

  constructor(scene: Scene) {
    this.h = scene.tiles.length
    this.w = scene.tiles[0].length
    this.blocked = []
    this.seats = []
    scene.tiles.forEach((row, y) => [...row].forEach((c, x) => {
      this.blocked[y * this.w + x] = c === '#'
      this.seats[y * this.w + x] = c === 's'
    }))
    for (const f of scene.furniture) {
      if (!BLOCKING.has(f.kind)) continue
      for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) this.blocked[y * this.w + x] = true
    }
  }

  inside(p: Pt) { return p.x >= 0 && p.y >= 0 && p.x < this.w && p.y < this.h }
  isBlocked(p: Pt) { return !this.inside(p) || this.blocked[p.y * this.w + p.x] }
  isSeat(p: Pt) { return this.inside(p) && this.seats[p.y * this.w + p.x] }
  /** Can be walked through (not only entered as the end of a path). */
  isFloor(p: Pt) { return !this.isBlocked(p) && !this.isSeat(p) }

  floorTiles() {
    const out: Pt[] = []
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (this.isFloor({ x, y })) out.push({ x, y })
    return out
  }

  /** A* on a 4-neighbour grid. `occupied` tiles are walls for this search, except the goal check below.
   *  Returns the steps after `from` (empty when already there), or null when unreachable. */
  path(from: Pt, to: Pt, occupied: (p: Pt) => boolean = () => false): Pt[] | null {
    if (same(from, to)) return []
    if (this.isBlocked(to) || occupied(to)) return null
    const w = this.w
    const idx = (p: Pt) => p.y * w + p.x
    const g = new Map<number, number>([[idx(from), 0]])
    const came = new Map<number, number>()
    const open: { i: number; f: number; p: Pt }[] = [{ i: idx(from), f: 0, p: from }]
    const closed = new Set<number>()
    while (open.length) {
      let best = 0
      for (let k = 1; k < open.length; k++) if (open[k].f < open[best].f) best = k
      const cur = open.splice(best, 1)[0]
      if (cur.i === idx(to)) {
        const steps: Pt[] = []
        for (let i = cur.i; i !== idx(from); i = came.get(i)!) steps.push({ x: i % w, y: Math.floor(i / w) })
        return steps.reverse()
      }
      if (closed.has(cur.i)) continue
      closed.add(cur.i)
      for (const [, dx, dy] of DIRS) {
        const n = { x: cur.p.x + dx, y: cur.p.y + dy }
        const isGoal = same(n, to)
        if (!this.inside(n) || this.isBlocked(n)) continue
        if (!isGoal && (this.isSeat(n) || occupied(n))) continue
        const ni = idx(n)
        const cost = g.get(cur.i)! + 1
        if (cost < (g.get(ni) ?? Infinity)) {
          g.set(ni, cost)
          came.set(ni, cur.i)
          open.push({ i: ni, f: cost + Math.abs(n.x - to.x) + Math.abs(n.y - to.y), p: n })
        }
      }
    }
    return null
  }
}
