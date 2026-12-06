/** Things around the pet in the care window: the petting hand, treats, toys, hearts, sparkles. Original art. */
import { glyph } from '../art/font'
import { FLOOR, STAGE_H, STAGE_W } from './scene'
import { capsule, checker, ellipse, hex, poly, ramp, rect, Raster } from './raster'

export type Prop =
  | { k: 'hand'; x: number; y: number; tilt?: number; down?: boolean; open?: boolean }
  | { k: 'heart'; x: number; y: number }
  | { k: 'sparkle'; x: number; y: number; big?: boolean }
  | { k: 'treat'; x: number; y: number }
  | { k: 'crumb'; x: number; y: number }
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
  | { k: 'blanket'; x: number; drop?: number }
  | { k: 'note'; x: number; y: number }
  | { k: 'cup'; x: number; y: number }
  | { k: 'foam'; x: number; y: number; r: number }
  | { k: 'disc'; x: number; y: number; spin: number }
  | { k: 'duck'; x: number; y: number }
  | { k: 'pad'; x: number; y: number; hue: number; lit: boolean; sel?: boolean }
  | { k: 'trail'; pts: [number, number][] }
  | { k: 'toy'; id: string; x: number }
  | { k: 'present'; x: number; y: number; open: number }

/** Props drawn behind the pet; the rest go in front. */
export const BEHIND = new Set<Prop['k']>(['cushion', 'marker', 'toy', 'present'])

const INK = hex('#2a1626'), WHITE = hex('#ffffff')
const GLOVE = { ...ramp('#ffffff', '#3e2418'), lo: hex('#d6d8e8') }
const COOKIE = ramp('#e9b46c', '#6a3a1a'), RED = ramp('#ef5a5f', '#6a1a26')
const CARD = ramp('#d8a468', '#5a3818'), TAPE = ramp('#f2d9a8', '#8a6a3a'), CUSHION = ramp('#9a7ae0', '#3a2a6a')
const BLANKET = ramp('#6aa8f0', '#2a4a8a'), PRESENT = ramp('#ff7fb0', '#6a1a3a'), FOAM = ramp('#f4fbff', '#5a8ab8'), DUCK = ramp('#ffe04a', '#8a5a10')
const PAD_HUES = [ramp('#ff7a8a', '#7a1a2a'), ramp('#6ab0ff', '#1a3a7a'), ramp('#7ad88a', '#1a5a2a'), ramp('#ffd85a', '#7a5a10')]
const NOTE = ['..kk..', '..kkk.', '..k.kk', '..k...', '.kk...', 'kkk...', '.k....']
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

// The hand: a white cartoon glove pointing with its index finger, like the classic pointer cursor. Drawn as a small
// picture (one character per pixel) at 2x2 stage pixels: k line, w white, g grey shade, c cuff. Original drawing.
const GLOVE_ROWS = [
  '.....kkk.........',
  '....kwwwk........',
  '....kwwwk........',
  '....kwwgk........',
  '....kwwgk........',
  '....kwwgkkk......',
  '....kwwgkwwkkk...',
  '.kkkkwwgkwgkwwk..',
  'kwwwkwwwwwgkwgkk.',
  'kwggkwwwwwwwwgkwk',
  'kwwgwwwwwwwwwwgwk',
  '.kwwgwwwwwwwwwwgk',
  '..kwwwwwwwwwwwwgk',
  '...kwwwwwwwwwwggk',
  '....kwwwwwwwwwgk.',
  '.....kwwwwwwwggk.',
  '.....kkkkkkkkkkk.',
  '.....kcccccccck..',
  '.....kcckcckcck..',
  '.....kkkkkkkkkk..',
]
const GLOVE_COLOURS = { k: hex('#1a1420'), w: WHITE, g: hex('#b8bccc'), c: hex('#e4e6f0') }
const glove = new Raster(GLOVE_ROWS[0].length, GLOVE_ROWS.length)
glove.grid(GLOVE_ROWS, GLOVE_COLOURS, 0, 0)

// The open hand, same glove style with five fingers, for when the pointer only hovers. Built from a mask: a cell is
// white inside, grey on its right edge, and a dark line around it.
const OPEN_W = 19, OPEN_H = 19
const OPEN_ROWS = (() => {
  const mask = Array.from({ length: OPEN_H }, () => Array<boolean>(OPEN_W).fill(false))
  const fill = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y][x] = true }
  ;[[4, 3], [7, 1], [10, 0], [13, 2]].forEach(([x, top]) => fill(x, x + 1, top, 9))   // index, middle, ring, pinky
  fill(3, 15, 9, 14)                                 // the palm
  fill(1, 4, 8, 11); fill(0, 2, 7, 9)                // the thumb, out to the left
  fill(4, 14, 15, 15)                                // the wrist
  const at = (x: number, y: number) => !!mask[y]?.[x]
  const rows: string[] = []
  for (let y = 0; y < OPEN_H; y++) {
    let row = ''
    for (let x = 0; x < OPEN_W; x++) row += at(x, y) ? (!at(x + 1, y) || !at(x, y + 1) ? 'g' : 'w')
      : at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1) ? 'k' : '.'
    rows.push(row)
  }
  rows.push('....kccccccccccck....', '....kcckcckcckcck....', '....kkkkkkkkkkkkk....')
  return rows.map((r) => r.slice(0, OPEN_W).padEnd(OPEN_W, '.'))
})()
const openHand = new Raster(OPEN_W, OPEN_ROWS.length)
openHand.grid(OPEN_ROWS, GLOVE_COLOURS, 0, 0)

/** The mouse pointer and the petting hand on the stage. (x, y) is the fingertip. Pointing down, it strokes the head
 *  with its finger; tilt slides it a little while stroking. */
function pointerHand(r: Raster, x: number, y: number, tilt: number, down: boolean, open = false) {
  if (open) {   // hovering: a flat open hand with the cursor on the palm
    const ox = Math.round(x - OPEN_W), oy = Math.round(y - 8 * 2)
    for (let yy = 0; yy < openHand.h; yy++) for (let xx = 0; xx < openHand.w; xx++) { const c = openHand.data[yy * openHand.w + xx]; if (c) r.fillRect(ox + xx * 2, oy + yy * 2, 2, 2, c) }
    return
  }
  const ox = Math.round(x - 5 * 2 + tilt * 6), oy = Math.round(down ? y - glove.h * 2 : y)
  for (let yy = 0; yy < glove.h; yy++) for (let xx = 0; xx < glove.w; xx++) {
    const c = glove.data[(down ? glove.h - 1 - yy : yy) * glove.w + xx]
    if (c) r.fillRect(ox + xx * 2, oy + yy * 2, 2, 2, c)
  }
}

function drawDuck(r: Raster, x: number, y: number, k: number) {
  r.shape(ellipse(x, y - 5 * k, 9 * k, 6 * k), DUCK)
  r.shape(ellipse(x + 5 * k, y - 13 * k, 5.5 * k, 5 * k), DUCK)
  r.shape(rect(x + 9 * k, y - 13 * k, 5 * k, 3 * k), ramp('#ff9a3a', '#7a3a10'), { flat: true })
  r.set(Math.round(x + 6 * k), Math.round(y - 15 * k), INK)
}

export function drawProp(r: Raster, p: Prop) {
  switch (p.k) {
    case 'hand': return pointerHand(r, p.x, p.y, p.tilt ?? 0, p.down ?? false, p.open ?? false)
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
      for (const side of [-1, 1]) r.shape(ellipse(p.x + side * 50, FLOOR - 3, 2.5, 3), ramp('#ffd86a', '#2a2040'), { flat: true })
      return
    }
    case 'marker': {
      for (let i = -6; i <= 6; i++) if (checker(i, 0)) { r.set(p.x + i, p.y, GOLD); r.set(p.x + i, p.y + 1, GOLD) }
      r.grid(ARROW, { k: INK, y: GOLD }, p.x - 5, p.y - 16)
      return
    }
    case 'blanket': {
      const x = Math.round(p.x + 8), y = Math.round(FLOOR - 9 - (p.drop ?? 0))
      const e = ellipse(x, y, 46, 12)
      r.shape(e, BLANKET)
      for (let yy = e.box.y0; yy <= e.box.y1; yy++) for (let xx = e.box.x0; xx <= e.box.x1; xx++) {
        if (e.inside(xx, yy) && (xx - x + 400) % 16 < 5 && yy > y - 7) r.set(xx, yy, hex('#9ccaff'))
        else if (e.inside(xx, yy) && !e.inside(xx, yy - 2) && checker(xx, yy)) r.set(xx, yy, hex('#c8e2ff'))   // the folded top edge
      }
      return
    }
    case 'note': return r.grid(NOTE, { k: hex('#7a3ac0') }, Math.round(p.x) - 3, Math.round(p.y) - 7)
    case 'cup': {
      const x = Math.round(p.x), y = Math.round(p.y)
      r.shape(rect(x - 8, y - 10, 16, 12), ramp('#fff4e2', '#6a4a3a'), { flat: true })
      r.fillRect(x - 7, y - 9, 14, 3, hex('#ffffff'))
      r.shape(ellipse(x + 10, y - 4, 3.5, 4), ramp('#fff4e2', '#6a4a3a'), { noLine: false, flat: true })
      for (const [dx, dy] of [[-3, -16], [0, -20], [3, -15]]) { r.set(x + dx, y + dy, hex('#ffffff')); r.set(x + dx, y + dy + 1, hex('#ffffff')) }
      return
    }
    case 'foam': {
      r.shape(ellipse(p.x, p.y, p.r, p.r * 0.85), FOAM, { shadow: 0.2 })
      r.set(Math.round(p.x - p.r * 0.4), Math.round(p.y - p.r * 0.4), WHITE); r.set(Math.round(p.x - p.r * 0.4) + 1, Math.round(p.y - p.r * 0.4), WHITE)
      r.set(Math.round(p.x + p.r * 0.4), Math.round(p.y + p.r * 0.35), hex('#ffc6e4'))
      return
    }
    case 'disc': {
      const squash = 2 + Math.abs(Math.sin(p.spin)) * 3
      r.shape(ellipse(p.x, p.y, 10, squash), ramp('#ff9a3a', '#7a3a10'))
      r.shape(ellipse(p.x, p.y, 5, squash * 0.5), ramp('#ffd23f', '#7a3a10'), { flat: true, noLine: true })
      return
    }
    case 'duck': return drawDuck(r, p.x, p.y, 1)
    case 'pad': {
      const hue = PAD_HUES[p.hue % PAD_HUES.length], x = Math.round(p.x), y = Math.round(p.y)
      if (p.lit) for (let i = 0; i < 12; i++) r.blend(x + Math.round(Math.cos(i / 12 * 6.28) * 28), y + Math.round(Math.sin(i / 12 * 6.28) * 18), WHITE, 0.6)
      r.shape(ellipse(x, y + 6, 17, 11), p.lit ? { ...hue, base: hue.hi, hi: WHITE } : hue)
      for (const dx of [-11, -4, 4, 11]) r.shape(ellipse(x + dx, y - 9 + Math.abs(dx) / 3, 4.5, 4.5), p.lit ? { ...hue, base: hue.hi, hi: WHITE } : hue)
      if (p.sel) r.grid(ARROW, { k: INK, y: GOLD }, x - 5, y - 32)
      return
    }
    case 'trail': {
      for (let i = 1; i < p.pts.length; i++) r.line(p.pts[i - 1][0], p.pts[i - 1][1], p.pts[i][0], p.pts[i][1], WHITE)
      for (let i = 0; i < p.pts.length; i += 3) r.fillRect(p.pts[i][0] - 1, p.pts[i][1] - 1, 3, 3, GOLD)
      return
    }
    case 'toy': {
      const x = Math.round(p.x)
      if (p.id === 'toy_duck') return drawDuck(r, x, FLOOR - 4, 0.8)
      r.shape(ellipse(x, FLOOR - 7, 8, 7), ramp('#c89060', '#5a3a20'))   // plush: a little bear
      r.shape(ellipse(x, FLOOR - 17, 7, 6), ramp('#c89060', '#5a3a20'))
      for (const side of [-1, 1]) r.shape(ellipse(x + side * 6, FLOOR - 22, 2.5, 2.5), ramp('#c89060', '#5a3a20'))
      r.set(x - 3, FLOOR - 18, INK); r.set(x + 3, FLOOR - 18, INK); r.fillRect(x - 1, FLOOR - 15, 2, 2, INK)
      return
    }
    case 'present': {
      const x = Math.round(p.x), y = Math.round(p.y), lid = Math.round(p.open * 12)
      r.shape(rect(x - 11, y - 14, 22, 15), PRESENT)
      r.fillRect(x - 1, y - 14, 3, 15, GOLD)
      r.shape(rect(x - 13, y - 21 - lid, 26, 7), PRESENT)
      r.fillRect(x - 1, y - 21 - lid, 3, 7, GOLD)
      r.shape(ellipse(x - 4, y - 24 - lid, 3.5, 2.5), ramp('#ffd23f', '#7a5a10'), { flat: true })
      r.shape(ellipse(x + 4, y - 24 - lid, 3.5, 2.5), ramp('#ffd23f', '#7a5a10'), { flat: true })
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
