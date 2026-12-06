/**
 * The status shown on the stage itself, like a handheld game: name, status and treats with three small bars at the top,
 * and one or two lines of text at the bottom. Drawn on the raster, so it scales with the pixels.
 */
import { text } from './props'
import { hex, Raster } from './raster'
import { STAGE_H, STAGE_W } from './scene'

export type Hud = {
  name: string; status: string
  mood: number; energy: number; fullness: number
  treats: number; stars: number; bond: number
  /** Its level, from the agents' finished work while it is the pet in the office. */
  level?: number
  /** A text window over the middle of the screen (the album): a title and lines. */
  panel?: { title: string; lines: string[] }
  /** The bottom line: a hint, a game message, a reason or an error. */
  line: string
  /** Shows the line as an error. */
  alert?: boolean
}

const DARK = hex('#1a1430'), INK = hex('#120c1e'), WHITE = hex('#ffffff'), GOLD = hex('#ffd23f'), SOFT = hex('#c9c2e0')
const EMPTY = hex('#3a3252'), RED = hex('#ff8a8a')

// Icons, one character per pixel.
const ICONS = {
  mood: { rows: ['.kk.kk.', 'kppkppk', 'kpppppk', '.kpppk.', '..kpk..', '...k...'], c: { k: INK, p: hex('#ff6f9c') } },
  energy: { rows: ['...kkk', '..kyyk', '.kyyk.', 'kyyyyk', '.kkyk.', '..kyk.', '..kk..'], c: { k: INK, y: hex('#ffc43d') } },
  fullness: { rows: ['..kkk..', '.kgggk.', 'kgggggk', 'kwwwwwk', '.kwwwk.', '..kkk..'], c: { k: INK, g: hex('#5fbf6a'), w: hex('#f5f0e6') } },
  treat: { rows: ['.kkkk.', 'kcdcck', 'kcccdk', 'kdccck', '.kkkk.'], c: { k: INK, c: hex('#e9b46c'), d: hex('#6a3a1a') } },
  bond: { rows: ['.k.k.', 'kpkpk', 'kpppk', '.kpk.', '..k..'], c: { k: INK, p: hex('#ff9ac0') } },
  star: { rows: ['..k..', '.kyk.', 'kyyyk', '.kyk.', 'kyyyk', 'ky.yk'], c: { k: INK, y: GOLD } },
} as const

/** A solid strip with a light line on its inner edge, like a game's status bar. */
function band(r: Raster, y0: number, y1: number) {
  r.fillRect(0, y0, STAGE_W, y1 - y0, DARK)
  r.fillRect(0, y0 === 0 ? y1 - 1 : y0, STAGE_W, 1, hex('#4a3f78'))
}

function bar(r: Raster, x: number, y: number, w: number, value: number, colour: string) {
  r.fillRect(x, y, w + 2, 6, INK)
  r.fillRect(x + 1, y + 1, w, 4, EMPTY)
  const fill = Math.round((w * Math.max(0, Math.min(100, value))) / 100)
  r.fillRect(x + 1, y + 1, fill, 4, hex(colour))
  for (let i = 0; i < fill; i++) { r.blend(x + 1 + i, y + 1, WHITE, 0.45); r.blend(x + 1 + i, y + 4, INK, 0.2) }   // shine and shade
}

const width = (s: string) => Math.max(0, s.length * 6 - 1)

/** Splits text into lines of at most `max` characters, at spaces. */
export function wrap(s: string, max: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of s.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (next.length > max && line) { lines.push(line); line = word } else line = next
  }
  if (line) lines.push(line)
  return lines
}

export function drawHud(r: Raster, h: Hud) {
  // Top: name and status on the left, treats and bond on the right, then the three bars.
  band(r, 0, 24)
  const name = h.name.toUpperCase().slice(0, 9)
  let nx = 4
  if (h.level) { const lv = `LV${h.level}`; r.fillRect(3, 2, width(lv) + 4, 9, hex('#5fbf6a')); text(r, lv, 5, 3, INK); nx += width(lv) + 7 }
  text(r, name, nx, 3, WHITE)
  text(r, h.status.toUpperCase(), nx + width(name) + 6, 3, GOLD)
  let x = STAGE_W - 4
  for (const [icon, label, value] of [['bond', 'DAY', String(h.bond)], ['star', 'STARS', String(h.stars)], ['treat', 'TREATS', String(h.treats)]] as const) {
    const t = `${label} ${value}`
    x -= width(t)
    text(r, label, x, 3, SOFT)
    text(r, value, x + (label.length + 1) * 6, 3, WHITE)
    x -= 8
    r.grid(ICONS[icon].rows, ICONS[icon].c, x, 4)
    x -= 5
  }
  // Each bar says what it is: mood (pink), energy (yellow), food (green, how full its tummy is).
  const bars: [keyof typeof ICONS, string, number, string][] = [['mood', 'MOOD', h.mood, '#ff6f9c'], ['energy', 'ENERGY', h.energy, '#ffc43d'], ['fullness', 'FOOD', h.fullness, '#5fbf6a']]
  bars.forEach(([, label, value, colour], i) => {
    const bx = 4 + i * 106
    text(r, label, bx, 14, SOFT)
    const lw = 38
    bar(r, bx + lw, 14, 100 - lw - 8, value, colour)
  })
  if (h.panel) {   // the album
    const lines = h.panel.lines.flatMap((l) => wrap(l.toUpperCase(), 44)).slice(0, 11)
    const top = 30, height = 14 + lines.length * 9 + 4
    r.fillRect(14, top, STAGE_W - 28, height, DARK)
    r.fillRect(14, top, STAGE_W - 28, 1, hex('#4a3f78')); r.fillRect(14, top + height - 1, STAGE_W - 28, 1, hex('#4a3f78'))
    r.fillRect(14, top, 1, height, hex('#4a3f78')); r.fillRect(STAGE_W - 15, top, 1, height, hex('#4a3f78'))
    text(r, h.panel.title.toUpperCase(), 20, top + 4, GOLD)
    lines.forEach((l, i) => text(r, l, 20, top + 15 + i * 9, i % 2 ? SOFT : WHITE))
  }
  // Bottom: the line of text, up to two rows.
  const lines = wrap(h.line.toUpperCase(), 52).slice(0, 2)
  if (!lines.length) return
  const top = STAGE_H - 4 - lines.length * 10
  band(r, top - 3, STAGE_H)
  lines.forEach((l, i) => text(r, l, Math.round((STAGE_W - width(l)) / 2), top + i * 10, h.alert ? RED : i ? SOFT : WHITE))
}
