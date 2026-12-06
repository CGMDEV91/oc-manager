/** Big anime eyes, little mouths and blush, drawn pixel by pixel. Original art. */
import { checker, ellipse, hex, type Raster } from './raster'

export type Eyes = 'open' | 'closed' | 'happy' | 'sparkle' | 'droopy' | 'wince'
export type Mouth = 'smile' | 'cat' | 'open' | 'o' | 'yawn' | 'chewA' | 'chewB' | 'tongue' | 'flat' | 'pout'

/** Iris from the top (dark) to the bottom (light), lashes, and the skin that covers a sleepy eye. */
export type EyeStyle = { kind: 'anime'; top: number; mid: number; low: number; lash: number; lid: number; lidLine: number } |
  { kind: 'led'; led: number; dim: number }

const WHITE = hex('#ffffff')
const RX = 7, RY = 9.5

/** One eye centred on (cx, cy). `side` is -1 for the eye on the left of the picture, 1 for the right. */
export function eye(r: Raster, cx: number, cy: number, state: Eyes, st: EyeStyle, side: -1 | 1, look = 0) {
  cx = Math.round(cx); cy = Math.round(cy)
  const ink = st.kind === 'anime' ? st.lash : st.led
  const arc = (lift: number) => {   // a curved line two pixels thick: lift > 0 bends up (^), < 0 bends down (u)
    for (let dx = -6; dx <= 6; dx++) {
      const k = 1 - (dx / 6.5) ** 2
      const y = cy + 1 - Math.round(lift * k)
      r.set(cx + dx, y, ink); r.set(cx + dx, y + 1, ink)
    }
    if (st.kind === 'anime') { r.set(cx + side * 6, cy, ink); r.set(cx + side * 7, cy - 1, ink) }   // outer lash
  }
  if (state === 'closed') return arc(-2.5)
  if (state === 'happy') return arc(3.5)
  if (state === 'wince') {   // > on the left eye, < on the right
    for (let i = 0; i <= 5; i++) {
      const x = cx + (side < 0 ? -4 + i : 4 - i), dy = Math.round(i * 0.8)
      for (const y of [cy - 4 + dy, cy + 4 - dy]) { r.set(x, y, ink); r.set(x, y + (y < cy ? 1 : -1), ink) }
    }
    return
  }

  if (st.kind === 'led') {
    for (let y = -5; y <= 5; y++) for (let x = -3; x <= 3; x++) {
      if ((Math.abs(x) === 3 && Math.abs(y) === 5)) continue
      r.set(cx + x, cy + y, y >= 3 ? st.dim : st.led)
    }
    r.set(cx - 2, cy - 4, WHITE); r.set(cx - 1, cy - 4, WHITE); r.set(cx - 2, cy - 3, WHITE)
    if (state === 'sparkle') star(r, cx + 4, cy - 6, WHITE)
    if (state === 'droopy') for (let y = -6; y <= -1; y++) for (let x = -4; x <= 4; x++) r.set(cx + x, cy + y, CLEAR_LED)
    return
  }

  const e = ellipse(cx + 0.5, cy + 0.5, RX, RY)
  const top = cy + 0.5 - RY
  for (let y = e.box.y0; y <= e.box.y1; y++) for (let x = e.box.x0; x <= e.box.x1; x++) {
    if (!e.inside(x, y)) {
      if (e.inside(x - 1, y) || e.inside(x + 1, y) || e.inside(x, y - 1) || e.inside(x, y + 1)) r.set(x, y, st.lash)
      continue
    }
    const t = (y + 0.5 - top) / (2 * RY)
    let c = t < 0.36 ? st.top : t < 0.68 ? st.mid : st.low
    if (Math.abs(t - 0.36) < 0.05 && checker(x, y)) c = st.top
    if (Math.abs(t - 0.68) < 0.05 && checker(x, y)) c = st.mid
    r.set(x, y, c)
  }
  // Pupil, a little towards where it looks.
  const p = ellipse(cx + 0.5 + look, cy + 1.5, 3.2, 4.6)
  for (let y = p.box.y0; y <= p.box.y1; y++) for (let x = p.box.x0; x <= p.box.x1; x++) if (p.inside(x, y) && e.inside(x, y)) r.set(x, y, st.lash)
  // Thicker upper lash and a small lash at the outer corner.
  for (let x = cx - 2; x <= cx + 3; x++) r.set(x, Math.round(top) - 1, st.lash)
  r.set(cx + (side < 0 ? -6 : 7), cy - 3, st.lash)
  r.set(cx + (side < 0 ? -7 : 8), cy - 4, st.lash)
  // Highlights: a big one up on the left and a small one down on the right, the same on both eyes.
  for (const [x, y] of [[-3, -6], [-2, -6], [-4, -5], [-3, -5], [-2, -5], [-1, -5], [-4, -4], [-3, -4], [-2, -4], [-1, -4], [-4, -3], [-3, -3], [-2, -3], [-1, -3], [-3, -2], [-2, -2]]) r.set(cx + x + look, cy + y, WHITE)
  r.set(cx + 2 + look, cy + 4, WHITE); r.set(cx + 3 + look, cy + 4, WHITE); r.set(cx + 3 + look, cy + 3, WHITE); r.set(cx + 4 + look, cy + 3, WHITE)
  if (state === 'sparkle') { star(r, cx + 2, cy - 2, WHITE); r.set(cx - 2, cy + 4, WHITE) }
  if (state === 'droopy') {   // sleepy: the upper lid comes down
    const lidAt = cy - 1
    for (let y = Math.round(top) - 2; y < lidAt; y++) for (let x = cx - 7; x <= cx + 8; x++) if (r.get(x, y) === st.lash || e.inside(x, y) || y === Math.round(top) - 1) r.set(x, y, st.lid)
    for (let x = cx - 5; x <= cx + 6; x++) { r.set(x, lidAt, st.lidLine); r.set(x, lidAt - 1, st.lid) }
  }
}
const CLEAR_LED = hex('#1c2340')

function star(r: Raster, x: number, y: number, c: number) {
  r.set(x, y, c); r.set(x - 1, y, c); r.set(x + 1, y, c); r.set(x, y - 1, c); r.set(x, y + 1, c); r.set(x, y - 2, c); r.set(x, y + 2, c)
}

const MOUTHS: Record<Mouth, string[]> = {
  smile: ['k...k', '.kkk.'],
  cat: ['k..k..k', '.kk.kk.'],
  open: ['.kkkkk.', 'kmmmmmk', 'kmmttmk', '.kkkkk.'],
  o: ['.kk.', 'kmmk', 'kmmk', '.kk.'],
  yawn: ['..kkk..', '.kmmmk.', 'kmmmmmk', 'kmmmmmk', 'kmmttmk', '.kkkkk.'],
  chewA: ['.kkkk.'],
  chewB: ['k....k', '.kkkk.'],
  tongue: ['k.....k', '.kkkkk.', '..kttk.', '..kttk.', '...kk..'],
  flat: ['kkkkk'],
  pout: ['.kkk.', 'k...k'],
}

export function mouth(r: Raster, cx: number, cy: number, m: Mouth, ink: number) {
  const rows = MOUTHS[m]
  r.grid(rows, { k: ink, m: hex('#8e2a3c'), t: hex('#ff8fa8') }, Math.round(cx - rows[0].length / 2), Math.round(cy))
}

/** Rosy cheeks, dithered like on a handheld screen. */
export function blush(r: Raster, cx: number, cy: number, c: number) {
  for (let y = -1; y <= 1; y++) for (let x = -5; x <= 5; x++) {
    if (Math.abs(x) + Math.abs(y) * 3 > 6) continue
    if (y === 0 || checker(Math.round(cx) + x, Math.round(cy) + y)) r.set(cx + x, cy + y, c)
  }
}
