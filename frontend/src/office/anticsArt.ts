/** Drawings of the funny moments: fire and extinguisher, grumbles, stars, cups, sweat, progress bar, chatter. */
import type { Look } from './antics'
import { drawText } from './art/font'
import type { Pt } from './types'

type Ctx = CanvasRenderingContext2D
const OUT = '#1d1628'
const fill = (ctx: Ctx, color: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h) }

function balloon(ctx: Ctx, x: number, y: number, w: number, h: number) {
  fill(ctx, OUT, x, y + 1, w, h - 2); fill(ctx, OUT, x + 1, y, w - 2, h)
  fill(ctx, '#ffffff', x + 1, y + 1, w - 2, h - 2)
  fill(ctx, OUT, x + 4, y + h, 2, 2)
}

function fire(ctx: Ctx, screen: Pt, age: number, still: boolean) {
  const f = still ? 0 : Math.floor(age / 110) % 3
  const smoke = (n: number) => {
    for (let i = 0; i < n; i++) {
      const rise = still ? i * 5 : (Math.floor(age / 90) + i * 7) % 18
      fill(ctx, 'rgba(120,120,130,0.8)', screen.x + 2 + ((i * 5) % 9), screen.y - 3 - rise, 3, 3)
    }
  }
  if (age < 1500) { smoke(3); return }
  if (age < 5600) {
    const size = age > 4200 ? 0.5 : 1   // shrinking under the foam
    for (let i = 0; i < 5; i++) {
      const h = Math.round((4 + ((i + f) % 3) * 3) * size)
      fill(ctx, '#ff7a30', screen.x + i * 2, screen.y + 7 - h, 2, h)
      fill(ctx, '#ffd23f', screen.x + i * 2, screen.y + 7 - Math.ceil(h / 2), 1, Math.ceil(h / 2))
    }
    smoke(2)
  } else smoke(3)
  if (age >= 2800 && age < 5800) {   // the extinguisher and its spray
    const x = screen.x + 18, y = screen.y + 8
    fill(ctx, OUT, x - 1, y - 1, 6, 11); fill(ctx, '#e5484d', x, y, 4, 9); fill(ctx, '#d0d4dc', x + 1, y - 3, 2, 2); fill(ctx, OUT, x - 3, y - 2, 4, 1)
    for (let i = 0; i < 9; i++) {
      const k = still ? i : (i + Math.floor(age / 70)) % 9
      fill(ctx, '#f4f8ff', x - 3 - k * 2, y - 2 + ((i % 3) - 1) * Math.ceil(k / 2), 2, 2)
    }
  }
}

/** Things on the desk: under the characters' bubbles, over the room. `screen`: top-left of the monitor. */
export function drawDeskAntics(ctx: Ctx, look: Look, screen: Pt, t: number, still: boolean) {
  for (let i = 0; i < look.cups; i++) {
    const x = screen.x + 13 + (i % 2) * 5, y = screen.y + 6 - Math.floor(i / 2) * 5
    fill(ctx, OUT, x - 1, y - 1, 6, 6); fill(ctx, '#f4f1e8', x, y, 4, 4); fill(ctx, '#7a4c2e', x, y, 4, 1)
  }
  if (look.progress) {
    fill(ctx, OUT, screen.x - 1, screen.y - 6, 14, 5)
    fill(ctx, '#3a4a6a', screen.x, screen.y - 5, 12, 3)
    fill(ctx, '#5fbf6a', screen.x, screen.y - 5, still ? 6 : Math.floor(t / 250) % 13, 3)
  }
  if (look.moment?.kind === 'fire') fire(ctx, screen, look.moment.age, still)
}

/** Things around the head. `head`: top-left of the character's 16x24 sprite. */
export function drawHeadAntics(ctx: Ctx, look: Look, head: Pt, t: number, still: boolean) {
  const { x, y } = head
  if (look.sweat && (still || Math.floor(t / 700) % 3 !== 0)) {
    const fall = still ? 0 : Math.floor(t / 140) % 5
    fill(ctx, '#7fd0ff', x + 14, y + 2 + fall, 2, 3); fill(ctx, '#d8f4ff', x + 14, y + 2 + fall, 1, 1)
  }
  if (look.wave) {
    const k = still ? 0 : Math.floor(t / 180) % 2
    for (const side of [-1, 1]) { fill(ctx, '#ffd23f', x + 8 + side * (9 + k), y - 8, 2, 1); fill(ctx, '#ffd23f', x + 8 + side * (10 + k), y - 5, 2, 1) }
  }
  const kind = look.moment?.kind
  if (kind === 'celebrate') {
    for (let i = 0; i < 6; i++) {
      const spread = still ? 9 : 6 + (Math.floor(look.moment!.age / 120) % 8)
      const a = (i / 6) * Math.PI * 2
      const sx = Math.round(x + 8 + Math.cos(a) * spread), sy = Math.round(y + 4 + Math.sin(a) * spread)
      const color = ['#ffd23f', '#5fd0c4', '#ff8ab0'][i % 3]
      fill(ctx, color, sx, sy - 1, 1, 3); fill(ctx, color, sx - 1, sy, 3, 1)
    }
  } else if (kind === 'grumble' || (look.scribble && !kind)) {
    const text = kind === 'grumble' ? '#@!' : '?!'
    const bx = Math.max(1, x + 10), by = Math.max(1, y - 8)
    balloon(ctx, bx, by, text.length * 6 + 3, 11)
    drawText(ctx, text, bx + 2, by + 2, kind === 'grumble' ? '#c0262c' : OUT)
  }
}

/** Small talk as pictures: coffee, a bug, a rocket. Never words. */
export function drawChatter(ctx: Ctx, head: Pt, t: number) {
  const turn = Math.floor(t / 1500)
  if (turn % 2) return   // pauses between lines
  const x = Math.max(1, head.x + 3), y = Math.max(1, head.y - 10)
  balloon(ctx, x, y, 13, 11)
  const ix = x + 3, iy = y + 2
  switch ((turn / 2 + head.x) % 3 | 0) {
    case 0: fill(ctx, '#7a4c2e', ix + 1, iy + 3, 4, 4); fill(ctx, '#7a4c2e', ix + 5, iy + 4, 2, 2); fill(ctx, '#8d96a8', ix + 2, iy, 1, 2); fill(ctx, '#8d96a8', ix + 4, iy, 1, 2); break
    case 1: fill(ctx, '#3f9a4a', ix + 2, iy + 1, 3, 6); for (const d of [1, 3, 5]) { fill(ctx, OUT, ix, iy + d, 2, 1); fill(ctx, OUT, ix + 5, iy + d, 2, 1) } break
    default: fill(ctx, '#8d96a8', ix + 2, iy + 1, 3, 4); fill(ctx, '#e5484d', ix + 3, iy, 1, 1); fill(ctx, '#e5484d', ix + 1, iy + 4, 1, 2); fill(ctx, '#e5484d', ix + 5, iy + 4, 1, 2); fill(ctx, '#ff9d2e', ix + 3, iy + 5, 1, 2)
  }
}
