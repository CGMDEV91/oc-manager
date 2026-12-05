/**
 * Character spritesheet, drawn for this project as text pixel grids (original art).
 * A frame is 16x24: head rows 0-9, torso 10-17, legs 18-23. Letters are palette slots, so one sheet serves every
 * look. Replacing the art means replacing these grids (or loading a PNG sheet with the same frame names).
 *
 * Slots: . transparent, o outline, s/S skin/shade, h/H hair/shade, t/T top/shade, p/P pants/shade, b shoes,
 * e eyes, w highlight.
 */
import { hash } from '../rng'

export const FRAME_W = 16
export const FRAME_H = 24

const HEAD_DOWN = [
  '.....oooooo.....',
  '....ohhhhhho....',
  '...ohhhhhhhho...',
  '...ohhwhhhhho...',
  '...ohssssssho...',
  '...ossessesso...',
  '...osssssssso...',
  '....ossSSsso....',
  '.....osssso.....',
  '......oSSo......',
]
const HEAD_DOWN_BLINK = HEAD_DOWN.map((r, i) => (i === 5 ? '...osssssssso...' : r))
const HEAD_UP = [
  '.....oooooo.....',
  '....ohhhhhho....',
  '...ohhhhhhhho...',
  '...ohhwhhhhho...',
  '...ohhhhhhhho...',
  '...ohhhhhhhho...',
  '...ohHhhhhHho...',
  '....ohHHHHho....',
  '......osso......',
  '......oSSo......',
]
const HEAD_LEFT = [
  '.....ooooo......',
  '....ohhhhho.....',
  '...ohhhhhhho....',
  '...ohhhhhwho....',
  '...osshhhhho....',
  '..osesshhhho....',
  '..ossssshhho....',
  '...ossSssho.....',
  '......osso......',
  '......oSSo......',
]
const TORSO_FRONT = [
  '...otttttttto...',
  '..otttttttttto..',
  '..otTttttttTto..',
  '..otTttttttTto..',
  '..otTttttttTto..',
  '..oSoTTTTTToSo..',
  '...oppppppppo...',
  '...opppPPpppo...',
]
const TORSO_LEFT = [
  '.....otttto.....',
  '....otttttto....',
  '....ottTttto....',
  '....ottTttto....',
  '....ottTttto....',
  '....ottSttto....',
  '....opppppo.....',
  '....opppPpo.....',
]
/** Seen from behind with the arms forward (typing, searching). Two frames: elbows move. */
const TORSO_TYPE_A = [
  '...otttttttto...',
  '..otttttttttto..',
  '.otTttttttttTto.',
  '.otTttttttttTto.',
  '..otttttttttto..',
  '..otttttttttto..',
  '...oppppppppo...',
  '...opppPPpppo...',
]
const TORSO_TYPE_B = TORSO_TYPE_A.map((r, i) => (i === 2 || i === 3 ? '..otTtttttttTto.' : r))
const LEGS_FRONT = [
  '...opppoopppo...',
  '...oppPooPppo...',
  '...oppPooPppo...',
  '...obbboobbbo...',
  '...oooooooooo...',
  '................',
]
const LEGS_FRONT_STEP = [
  '...opppoopppo...',
  '...oppPooPppo...',
  '...oppPoobbbo...',
  '...obbboooooo...',
  '...ooooo........',
  '................',
]
const LEGS_LEFT = [
  '....oppPppo.....',
  '....oppPppo.....',
  '....oppPppo.....',
  '...obbbbbbo.....',
  '...oooooooo.....',
  '................',
]
const LEGS_LEFT_STEP = [
  '....oppPppo.....',
  '...oppo.oppo....',
  '..oppo...oppo...',
  '.obbo.....obbo..',
  '.oooo.....oooo..',
  '................',
]
const LEGS_SIT = [
  '...oppppppppo...',
  '...obbboobbbo...',
  '...oooooooooo...',
  '................',
  '................',
  '................',
]
const EMPTY6 = Array(6).fill('................')
const mirror = (rows: string[]) => rows.map((r) => [...r].reverse().join(''))

/** Frame name -> 24 rows. "left" frames are mirrored at draw time for "right". */
export const FRAMES: Record<string, string[]> = {
  'stand-down': [...HEAD_DOWN, ...TORSO_FRONT, ...LEGS_FRONT],
  'blink-down': [...HEAD_DOWN_BLINK, ...TORSO_FRONT, ...LEGS_FRONT],
  'walk-down-0': [...HEAD_DOWN, ...TORSO_FRONT, ...LEGS_FRONT_STEP],
  'walk-down-1': [...HEAD_DOWN, ...TORSO_FRONT, ...mirror(LEGS_FRONT_STEP)],
  'stand-up': [...HEAD_UP, ...TORSO_FRONT, ...LEGS_FRONT],
  'walk-up-0': [...HEAD_UP, ...TORSO_FRONT, ...LEGS_FRONT_STEP],
  'walk-up-1': [...HEAD_UP, ...TORSO_FRONT, ...mirror(LEGS_FRONT_STEP)],
  'stand-left': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT],
  'walk-left-0': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT_STEP],
  'walk-left-1': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT],
  'type-a': [...HEAD_UP, ...TORSO_TYPE_A, ...EMPTY6],
  'type-b': [...HEAD_UP, ...TORSO_TYPE_B, ...EMPTY6],
  'sit-front': [...HEAD_DOWN, ...TORSO_FRONT, ...LEGS_SIT],
  'sit-front-blink': [...HEAD_DOWN_BLINK, ...TORSO_FRONT, ...LEGS_SIT],
}

export type Look = {
  skin: string; hair: string; top: string; pants: string; shoes: string
}

const OUTLINE = '#1d1628'
export const LOOK_OPTIONS = {
  skin: ['#f4cfa8', '#e3b084', '#c98d60', '#94603f', '#f7dcc6'],
  hair: ['#2c2333', '#6e4128', '#c98431', '#ead57e', '#9b3d52', '#3d5c8c', '#e4e4ec'],
  top: ['#d9524f', '#4d7fd8', '#4caf68', '#e2a63a', '#9b64c8', '#3db3b0', '#e07aa8', '#5c6372'],
  pants: ['#3b405e', '#5b4737', '#2f4b3b', '#4b4b54'],
  shoes: ['#3a2a2a', '#22222c', '#6b4a32'],
}

/** Deterministic default look for an agent name. */
export function defaultLook(agent: string): Look {
  const h = hash(agent)
  const pick = <T,>(list: T[], shift: number) => list[(h >>> shift) % list.length]
  return { skin: pick(LOOK_OPTIONS.skin, 0), hair: pick(LOOK_OPTIONS.hair, 5), top: pick(LOOK_OPTIONS.top, 10), pants: pick(LOOK_OPTIONS.pants, 15), shoes: pick(LOOK_OPTIONS.shoes, 20) }
}

export function shade(hex: string, f = 0.72) {
  const n = parseInt(hex.slice(1), 16)
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, '0')
  return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`
}

export function paletteOf(look: Look): Record<string, string> {
  return {
    o: OUTLINE, e: OUTLINE, w: '#ffffff',
    s: look.skin, S: shade(look.skin, 0.82), h: look.hair, H: shade(look.hair), t: look.top, T: shade(look.top),
    p: look.pants, P: shade(look.pants), b: look.shoes,
  }
}

/** Every frame must be exactly 16x24 and use only known slots (checked by a test). */
export function validateFrames() {
  const slots = new Set(['.', ...Object.keys(paletteOf(defaultLook('x')))])
  const errors: string[] = []
  for (const [name, rows] of Object.entries(FRAMES)) {
    if (rows.length !== FRAME_H) errors.push(`${name}: ${rows.length} rows`)
    rows.forEach((r, i) => {
      if (r.length !== FRAME_W) errors.push(`${name} row ${i}: ${r.length} wide`)
      for (const ch of r) if (!slots.has(ch)) errors.push(`${name} row ${i}: slot "${ch}"`)
    })
  }
  return errors
}

type Canvas = HTMLCanvasElement | OffscreenCanvas
const cache = new Map<string, Canvas>()

function makeCanvas(w: number, h: number): Canvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** A frame painted with a look, cached. Returns null where canvas is unavailable (tests). */
export function frameCanvas(frame: string, look: Look): Canvas | null {
  const k = `${frame}|${look.skin}|${look.hair}|${look.top}|${look.pants}|${look.shoes}`
  const hit = cache.get(k)
  if (hit) return hit
  const cv = makeCanvas(FRAME_W, FRAME_H)
  const ctx = cv?.getContext('2d') as CanvasRenderingContext2D | null
  if (!cv || !ctx) return null
  const pal = paletteOf(look)
  FRAMES[frame].forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return
    ctx.fillStyle = pal[ch]
    ctx.fillRect(x, y, 1, 1)
  }))
  cache.set(k, cv)
  return cv
}
