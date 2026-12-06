/** Things around the pet in the care window: the petting hand, treats, toys, hearts, sparkles. Original art. */
import { glyph } from '../art/font'
import { FLOOR, STAGE_H, STAGE_W } from './scene'
import { capsule, checker, ellipse, hex, poly, ramp, rect, Raster } from './raster'

export type Prop =
  | { k: 'hand'; x: number; y: number; tilt?: number }
  | { k: 'heart'; x: number; y: number }
  | { k: 'sparkle'; x: number; y: number; big?: boolean }
  | { k: 'treat'; x: number; y: number }
  | { k: 'crumb'; x: number; y: number }
  | { k: 'bag'; x: number; y: number }
  | { k: 'ball'; x: number; y: number; spin: number }
  | { k: 'bubble'; x: number; y: number; r: number; pop?: boolean }
  | { k: 'box'; x: number; open?: number; shake?: number; pick?: boolean }
  | { k: 'sweat'; x: number; y: number }
  | { k: 'z'; x: number; y: number; big?: boolean }
  | { k: 'balloon'; x: number; y: number; text: string }
  | { k: 'cushion'; x: number }
  | { k: 'marker'; x: number; y: number }
  | { k: 'text'; x: number; y: number; text: string; align?: 'left' | 'centre' | 'right' }
  | { k: 'rumble'; x: number; y: number }

/** Props drawn behind the pet; the rest go in front. */
export const BEHIND = new Set<Prop['k']>(['bag', 'cushion', 'marker'])

const INK = hex('#2a1626'), WHITE = hex('#ffffff')
const GLOVE = { ...ramp('#ffffff', '#3e2418'), lo: hex('#d6d8e8') }, CUFF = ramp('#ffd86a', '#2a2040')
const COOKIE = ramp('#e9b46c', '#6a3a1a'), KRAFT = ramp('#d9a25a', '#5a3a1a'), RED = ramp('#ef5a5f', '#6a1a26')
const CARD = ramp('#d8a468', '#5a3818'), TAPE = ramp('#f2d9a8', '#8a6a3a'), CUSHION = ramp('#9a7ae0', '#3a2a6a')
const BUBBLE_EDGE = hex('#5fb8f0'), BUBBLE_IN = hex('#d2f2ff')
const PINK = hex('#ff5c8a'), DEEP = hex('#9a1a4a'), GOLD = hex('#ffd23f'), DROP = ramp('#8fd8ff', '#2a6a9a')

const ARROW = ['.kkkkkkkkk.', 'kyyyyyyyyyk', '.kyyyyyyyk.', '..kyyyyyk..', '...kyyyk...', '....kyk....', '.....k.....']
const HEART = ['.kk...kk.', 'kwpk.kppk', 'kwppkpppk', 'kpppppppk', '.kpppppk.', '..kpppk..', '...kpk...', '....k....']

// A scratch layer for things that get a thick outline all around (hand, Z letters, text).
const layer = new Raster(STAGE_W, STAGE_H)

function outlined(r: Raster, draw: (l: Raster) => void) {
  layer.clear()
  draw(layer)
  layer.outline(-0.8)
  r.blit(layer, 0, 0)
}

export function text(r: Raster, s: string, x: number, y: number, colour: number, scale = 1) {
  let cx = Math.round(x)
  for (const ch of s) {
    glyph(ch).forEach((bits, ry) => {
      for (let rx = 0; rx < 5; rx++) if (bits & (1 << (4 - rx))) r.fillRect(cx + rx * scale, Math.round(y) + ry * scale, scale, scale, colour)
    })
    cx += 6 * scale
  }
}

/** The hand: an open white glove seen from the palm, fingers up, like a pointer cursor with the hand spread. It is the
 *  mouse pointer on the stage and the hand that strokes the pet. (x, y) is the middle of the palm. */
function hand(l: Raster, x: number, y: number, tilt = 0, k = 1) {
  const c = Math.cos(tilt), sn = Math.sin(tilt)
  const P = (dx: number, dy: number): [number, number] => [x + (dx * c - dy * sn) * k, y + (dx * sn + dy * c) * k]
  const cap = (a: [number, number], b: [number, number], rr: number) => capsule(a[0], a[1], b[0], b[1], rr * k)
  const [cx, cy] = P(0, 14)
  l.shape(ellipse(cx, cy, 8 * k, 3.5 * k, tilt), CUFF, { flat: true })
  const [px, py] = P(0, 3)
  l.shape(ellipse(px, py, 10 * k, 9.5 * k, tilt), GLOVE, { rim: true })
  // Fingers, spread a little: index, middle, ring, little.
  for (const [fx, len, lean] of [[-6, 13, -1.6], [-2, 15, -0.5], [2.5, 14, 0.6], [6.5, 10, 1.8]]) {
    l.shape(cap(P(fx, -2), P(fx + lean, -2 - len), 2.6), GLOVE, { rim: true })
  }
  l.shape(cap(P(-7, 6), P(-15, -2), 2.8), GLOVE, { rim: true })   // thumb
}

// Half resolution layer, so the hand has the same chunky pixels as the pets (2x2 here, 3x3 for the pets).
const half = new Raster(Math.ceil(STAGE_W / 2), Math.ceil(STAGE_H / 2))

function chunkyHand(r: Raster, x: number, y: number, tilt: number) {
  half.clear()
  hand(half, x / 2, y / 2, tilt, 0.75)
  half.outline(-0.85)
  for (let yy = 0; yy < half.h; yy++) for (let xx = 0; xx < half.w; xx++) {
    const c = half.data[yy * half.w + xx]
    if (c) r.fillRect(xx * 2, yy * 2, 2, 2, c)
  }
}

export function drawProp(r: Raster, p: Prop) {
  switch (p.k) {
    case 'hand': return chunkyHand(r, p.x, p.y, p.tilt ?? 0)
    case 'heart': return r.grid(HEART, { k: DEEP, p: PINK, w: WHITE }, p.x - 4, p.y - 4)
    case 'sparkle': {
      const n = p.big ? 4 : 2
      for (let i = -n; i <= n; i++) { r.set(p.x + i, p.y, GOLD); r.set(p.x, p.y + i, GOLD) }
      r.set(p.x, p.y, WHITE)
      if (p.big) { r.set(p.x - 1, p.y - 1, GOLD); r.set(p.x + 1, p.y + 1, GOLD); r.set(p.x + 1, p.y - 1, GOLD); r.set(p.x - 1, p.y + 1, GOLD) }
      return
    }
    case 'treat': {
      r.shape(ellipse(p.x, p.y, 7, 5.5), COOKIE)
      for (const [dx, dy] of [[-3, -1], [2, -2], [0, 2], [4, 1]]) { r.set(p.x + dx, p.y + dy, hex('#6a3a1a')); r.set(p.x + dx + 1, p.y + dy, hex('#6a3a1a')) }
      return
    }
    case 'crumb': { r.set(p.x, p.y, COOKIE.base); r.set(p.x + 1, p.y, COOKIE.lo); return }
    case 'bag': {
      const { x, y } = p
      r.shape(ellipse(x, y - 15, 15, 16), KRAFT)
      r.shape(poly([[x - 9, y - 40], [x + 9, y - 40], [x + 5, y - 28], [x - 5, y - 28]]), KRAFT)
      r.shape(rect(x - 7, y - 31, 14, 3), RED, { flat: true })
      r.shape(ellipse(x, y - 13, 8, 7), ramp('#fff6e6', '#5a3a1a'), { flat: true })
      r.grid(['.p.p.', 'ppppp', '.ppp.', '..p..'], { p: PINK }, x - 2, y - 15)
      return
    }
    case 'ball': {
      r.shape(ellipse(p.x, p.y, 7, 7), RED)
      const s = ellipse(p.x, p.y, 7, 7)
      for (let y = s.box.y0; y <= s.box.y1; y++) for (let x = s.box.x0; x <= s.box.x1; x++) {
        if (!s.inside(x, y)) continue
        const u = ((x - p.x) * Math.cos(p.spin) + (y - p.y) * Math.sin(p.spin))
        if (Math.abs(u) < 1.6) r.set(x, y, WHITE)
      }
      r.set(p.x - 3, p.y - 3, WHITE); r.set(p.x - 2, p.y - 4, WHITE)
      return
    }
    case 'bubble': {
      const e = ellipse(p.x, p.y, p.r, p.r), inner = ellipse(p.x, p.y, p.r - 1.6, p.r - 1.6)
      for (let y = e.box.y0; y <= e.box.y1; y++) for (let x = e.box.x0; x <= e.box.x1; x++) {
        if (!e.inside(x, y)) continue
        const ring = !inner.inside(x, y)
        if (p.pop) { if (ring && checker(x, y)) r.set(x, y, BUBBLE_EDGE); continue }
        if (ring) r.set(x, y, !e.inside(x - 1, y) || !e.inside(x, y - 1) || !e.inside(x + 1, y) || !e.inside(x, y + 1) ? BUBBLE_EDGE : BUBBLE_IN)
        else r.blend(x, y, hex('#ffffff'), 0.22)
      }
      if (!p.pop) {
        const hx = Math.round(p.x - p.r * 0.45), hy = Math.round(p.y - p.r * 0.45)
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [2, -1], [-1, 2]]) r.set(hx + dx, hy + dy, WHITE)
        r.set(Math.round(p.x + p.r * 0.5), Math.round(p.y + p.r * 0.45), hex('#ffc6e4'))
      }
      return
    }
    case 'box': {
      const x = Math.round(p.x + (p.shake ?? 0)), top = FLOOR - 34, open = p.open ?? 0
      r.shape(rect(x - 22, top, 44, 36), CARD)
      r.fillRect(x - 21, top + 1, 42, 2, CARD.lo)   // shadow under the flaps
      r.shape(rect(x - 4, top + 1, 8, 12), TAPE, { flat: true, noLine: true })
      // Flaps, lifting when it opens.
      const lift = open * 14
      r.shape(poly([[x - 23, top], [x - 1, top], [x - 4, top - 6 - lift], [x - 26, top - 4 - lift * 0.6]]), CARD)
      r.shape(poly([[x + 1, top], [x + 23, top], [x + 26, top - 4 - lift * 0.6], [x + 4, top - 6 - lift]]), CARD)
      if (p.pick) r.grid(ARROW, { k: INK, y: GOLD }, x - 5, top - 18)
      return
    }
    case 'sweat': {
      r.shape(poly([[p.x, p.y - 5], [p.x + 3, p.y], [p.x - 3, p.y]]), DROP, { flat: true })
      r.shape(ellipse(p.x, p.y + 1, 3, 3), DROP, { flat: true })
      r.set(p.x - 1, p.y, WHITE)
      return
    }
    case 'z': return outlined(r, (l) => text(l, 'Z', p.x, p.y, WHITE, p.big ? 2 : 1))
    case 'balloon': {
      const w = p.text.length * 6 + 7, x = Math.round(p.x), y = Math.round(p.y)
      r.shape(rect(x, y, w, 13), ramp('#ffffff', '#2a1626'), { flat: true })
      r.grid(['kwwk', '.kwk', '..kk', '...k'], { k: INK, w: WHITE }, x + 4, y + 12)
      text(r, p.text, x + 4, y + 3, INK)
      return
    }
    case 'cushion': {
      r.shape(ellipse(p.x, FLOOR - 3, 50, 12), CUSHION)
      r.shape(ellipse(p.x, FLOOR - 6, 40, 7), ramp('#b9a0f0', '#3a2a6a'), { noLine: true })
      for (const side of [-1, 1]) r.shape(ellipse(p.x + side * 50, FLOOR - 3, 2.5, 3), CUFF, { flat: true })
      return
    }
    case 'marker': {
      for (let i = -6; i <= 6; i++) if (checker(i, 0)) { r.set(p.x + i, p.y, GOLD); r.set(p.x + i, p.y + 1, GOLD) }
      r.grid(ARROW, { k: INK, y: GOLD }, p.x - 5, p.y - 16)
      return
    }
    case 'text': {
      const w = p.text.length * 12 - 2
      return outlined(r, (l) => text(l, p.text, p.align === 'centre' ? p.x - w / 2 : p.align === 'right' ? p.x - w : p.x, p.y, WHITE, 2))
    }
    case 'rumble': {
      for (const [dx, dy] of [[0, 0], [3, 4], [0, 8]]) r.fillRect(p.x + dx, p.y + dy, 5, 1, INK)
      return
    }
  }
}
