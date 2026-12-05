/**
 * Character spritesheet, drawn for this project as text pixel grids (original art).
 * A frame is 16x24: head rows 0-9, torso 10-17, legs 18-23. Letters are palette slots, so one sheet serves every
 * look. A sheet is plain data (see `Sheet`): another one with the same frame and layer names replaces the art
 * without code changes.
 *
 * Slots: . transparent, o outline, s/S skin/shade, h/H hair/shade, t/T top/shade, p/P pants/shade, b shoes,
 * e eyes, w highlight, a/A accessory/shade, g glass.
 */
import { flatten, refine, refinedPalette } from './refine'
import { DETAIL } from '../types'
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
/** Seen from the front while seated: the lap comes out wider than the body and only the feet hang below it. */
const LEGS_SIT = [
  '..oppppppppppo..',
  '..oPPPPooPPPPo..',
  '...obbo..obbo...',
  '...oooo..oooo...',
  '................',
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
  'sit-front': [...HEAD_DOWN, ...TORSO_FRONT.slice(0, 6), ...LEGS_SIT],
  'sit-front-blink': [...HEAD_DOWN_BLINK, ...TORSO_FRONT.slice(0, 6), ...LEGS_SIT],
}

/** Overlays on the head, drawn above a frame: `<hair style or accessory>-<down|up|left>`. Rows start at the top. */
const E = '................'
/** Only the hair of a head, repainted as skin. */
const shaved = (head: string[]) => head.map((r) => [...r].map((c) => (c === 'h' || c === 'w' ? 's' : c === 'H' ? 'S' : '.')).join(''))

const LAYERS: Record<string, string[]> = {
  'bald-down': shaved(HEAD_DOWN),
  'bald-up': shaved(HEAD_UP),
  'bald-left': shaved(HEAD_LEFT),
  'mohawk-down': shaved(HEAD_DOWN).map((r, i) => (i < 4 ? r.slice(0, 6) + 'ohho' + r.slice(10) : r)),
  'mohawk-up': shaved(HEAD_UP).map((r, i) => (i < 7 ? r.slice(0, 6) + 'ohho' + r.slice(10) : r)),
  'mohawk-left': shaved(HEAD_LEFT).map((r, i) => [r.slice(0, 5) + 'ooooo' + r.slice(10), r.slice(0, 5) + 'hhhhho' + r.slice(11), r.slice(0, 7) + 'hhhho' + r.slice(12)][i] ?? r),
  'bob-down': [E, E, E, '..oh........ho..', '..ohh......hho..', '..ohh......hho..', '..ohh......hho..', '..ohHo....oHho..', '..oooo....oooo..'],
  'bob-up': [E, E, E, '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohHHHHHHHHho..', '..oooooooooooo..'],
  'bob-left': [E, E, E, '.......hhhhhho..', '.......hhhhhho..', '........hhhhho..', '........hhhhho..', '........hHHHho..', '........oooooo..'],
  'ponytail-down': [E, E, '............oo..', '............ohho', '............ohho', '............ohho', '.............oHo', '.............oo.'],
  'ponytail-up': [E, E, E, E, '......oaao......', '......ohho......', '.....ohhhho.....', '.....ohhhho.....', '......ohho......', '......oHHo......', '.......oo.......'],
  'ponytail-left': [E, E, '...........oo...', '..........oahho.', '...........ohhho', '............ohho', '............ohho', '............oHo.', '.............o..'],
  'bun-down': ['......ohho......', '.....ohhhho.....', '......oHHo......'],
  'bun-up': ['......ohho......', '.....ohhhho.....', '.....ohhhho.....', '......oHHo......'],
  'bun-left': ['.........ohho...', '........ohhhho..', '.........oHHo...'],
  'curly-down': ['...oo.oooo.oo...', '..ohhohhhhohho..', '.ohhhhhhhhhhhho.', '.ohHhhhHhhhhHho.', '.ohho......ohho.', '.oHho......ohHo.', '..oo........oo..'],
  'curly-up': ['...oo.oooo.oo...', '..ohhohhhhohho..', '.ohhhhhhhhhhhho.', '.ohHhhhHhhhhHho.', '.ohhhhHhhhHhhho.', '.ohHhhhhHhhhHho.', '..ohHHhHHhHHho..', '...oooooooooo...'],
  'curly-left': ['...oo.oooo.oo...', '..ohhohhhhohho..', '..ohhhhhhhhhhho.', '..ohhhHhhhHhhho.', '.......hhhhhhho.', '........hHhhHho.', '........ohHHHo..', '.........oooo...'],
  'afro-down': ['....oooooooo....', '..oohhhhhhhhoo..', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhho....ohhho.', '.ohho......ohho.', '.oHho......ohHo.', '..oo........oo..'],
  'afro-up': ['....oooooooo....', '..oohhhhhhhhoo..', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.oHhhhhhhhhhhHo.', '..oHHHHHHHHHHo..', '...oooooooooo...'],
  'afro-left': ['....oooooooo....', '..oohhhhhhhhoo..', '..ohhhhhhhhhhho.', '..ohhhhhhhhhhho.', '.......hhhhhhho.', '........hhhhhho.', '........hhhhHHo.', '.........oHHoo..'],
  'braids-down': [E, E, E, E, '..oh........ho..', '..oh........ho..', '..oH........Ho..', '..oh........ho..', '..oH........Ho..', '..oh........ho..', '..oH........Ho..', '..oa........ao..', '...o........o...'],
  'braids-up': [E, E, E, E, '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oaa......aao..', '...oo......oo...'],
  'braids-left': [E, E, E, E, '.........hho....', '.........HHo....', '.........hho....', '.........HHo....', '.........hho....', '.........HHo....', '.........hho....', '.........aao....', '..........o.....'],
  'flower-down': [E, '..........oao...', '.........oawao..', '..........oao...'],
  'flower-up': [E, '...oao..........', '..oawao.........', '...oao..........'],
  'flower-left': [E, '........oao.....', '.......oawao....', '........oao.....'],
  'wizard-down': ['.......oo.......', '......oaao......', '.....oaawao.....', '....oaaaaaao....', '..ooAAAAAAAAoo..', '..oooooooooooo..'],
  'wizard-up': ['.......oo.......', '......oaao......', '.....oaaaao.....', '....oaaaaaao....', '..ooAAAAAAAAoo..', '..oooooooooooo..'],
  'wizard-left': ['........oo......', '.......oaao.....', '.....oaawao.....', '....oaaaaaao....', '.ooAAAAAAAAAoo..', '.ooooooooooooo..'],
  'halo-down': ['....aaaaaaaa....', '...a........a...', '....AAAAAAAA....'],
  'halo-up': ['....aaaaaaaa....', '...a........a...', '....AAAAAAAA....'],
  'halo-left': ['....aaaaaaa.....', '...a.......a....', '....AAAAAAA.....'],
  'sunglasses-down': [E, E, E, E, E, '...oooooooooo...', '....ooo..ooo....'],
  'sunglasses-up': [],
  'sunglasses-left': [E, E, E, E, E, '..oooooooo......', '..oooo..........'],
  'beanie-down': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'beanie-up': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'beanie-left': ['.....ooooo......', '....oaaaaao.....', '...oaaaaaaao....', '...oaaaaaaao....', '...oAAAAAAAo....'],
  'crown-down': ['....o..oo..o....', '....aooaaooa....', '....aaaaaaaa....', '....AAAAAAAA....'],
  'crown-up': ['....o..oo..o....', '....aooaaooa....', '....aaaaaaaa....', '....AAAAAAAA....'],
  'crown-left': ['....o..o..o.....', '....aooaooa.....', '....aaaaaaa.....', '....AAAAAAA.....'],
  'bow-down': ['.........oo..oo.', '.........oaooao.', '.........oaAAao.', '.........oaooao.', '..........o..o..'],
  'bow-up': ['.oo..oo.........', '.oaooao.........', '.oaAAao.........', '.oaooao.........', '..o..o..........'],
  'bow-left': ['.......oo..oo...', '.......oaooao...', '.......oaAAao...', '.......oaooao...', '........o..o....'],
  'beard-down': [E, E, E, E, E, E, '....h......h....', '....hhhoohhh....', '.....hhhhhh.....', '......HHHH......'],
  'beard-up': [],
  'beard-left': [E, E, E, E, E, E, '.......h........', '...oohhh........', '....hhhh........', '.....HH.........'],
  'tie-down': [E, E, E, E, E, E, E, E, E, E, '......wAAw......', '.......aa.......', '.......aa.......', '......aaaa......', '.......aa.......'],
  'tie-up': [],
  'tie-left': [E, E, E, E, E, E, E, E, E, E, '.....wa.........', '.....a..........', '.....a..........', '.....a..........'],
  'scarf-down': [E, E, E, E, E, E, E, E, E, '....oaaaaaao....', '....oAAAAAAo....', '........oaao....', '........oaao....', '........oAAo....'],
  'scarf-up': [E, E, E, E, E, E, E, E, E, '....oaaaaaao....', '....oAAAAAAo....'],
  'scarf-left': [E, E, E, E, E, E, E, E, E, '.....oaaaao.....', '.....oAAAAo.....', '.....oaao.......', '.....oAAo.......'],
  'long-down': [E, E, E, E, '..oh........ho..', '..ohh......hho..', '..ohh......hho..', '..ohh......hho..', '..ohHo....oHho..', '..ohHo....oHho..', '..oooo....oooo..'],
  'long-up': [E, E, E, E, '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohHhhhhhhHho..', '..ohHHHHHHHHho..', '..oooooooooooo..'],
  'long-left': [E, E, E, E, '........hhhho...', '........hhhhho..', '........hhhhho..', '........hhhhho..', '.........hHhho..', '.........hHHho..', '.........ooooo..'],
  'spiky-down': ['....o.oh.oh.o...', '....ohhhhhhho...', '...ohhhhhhhhho..'],
  'spiky-up': ['....o.oh.oh.o...', '....ohhhhhhho...', '...ohhhhhhhhho..'],
  'spiky-left': ['....o.oh.ohho...', '....ohhhhhhhho..', '...ohhhhhhhhho..'],
  'cap-down': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oAAAAAAAAo...', '..ooAAAAAAAAoo..'],
  'cap-up': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'cap-left': ['.....ooooo......', '....oaaaaao.....', '...oaaaaaaao....', '.ooAAAAAAAAo....', '.oooooooooo.....'],
  'glasses-down': [E, E, E, E, E, '....oooooooo....', '....oegooego....'],
  'glasses-up': [],
  'glasses-left': [E, E, E, E, E, '..oooooooo......', '..ogeo..........'],
  'headphones-down': [E, '....oaaaaaao....', '...oa......ao...', '...o........o...', '..oaa......aao..', '..oaA......Aao..', '..oaA......Aao..', '..ooo......ooo..'],
  'headphones-up': [E, '....oaaaaaao....', '...oa......ao...', '...o........o...', '..oaa......aao..', '..oaA......Aao..', '..oaA......Aao..', '..ooo......ooo..'],
  'headphones-left': [E, '.....aaaa.......', '.......aa.......', '........a.......', '.......ooo......', '......oaaao.....', '......oaAao.....', '.......ooo......'],
}

export type Sheet = { id: string; frames: Record<string, string[]>; layers: Record<string, string[]> }
export const DEFAULT_SHEET: Sheet = { id: 'default', frames: FRAMES, layers: LAYERS }

export const facingOf = (frame: string): 'down' | 'up' | 'left' =>
  frame.startsWith('type') || frame.includes('-up') ? 'up' : frame.includes('-left') ? 'left' : 'down'

export const HAIR_STYLES = ['short', 'long', 'spiky', 'bob', 'ponytail', 'bun', 'curly', 'mohawk', 'bald', 'afro', 'braids'] as const
export const ACCESSORIES = ['none', 'glasses', 'cap', 'headphones', 'sunglasses', 'beanie', 'crown', 'bow', 'beard', 'tie', 'scarf', 'flower', 'wizard', 'halo'] as const

export type Look = {
  skin: string; hair: string; top: string; pants: string; shoes: string; accent: string
  hairStyle: (typeof HAIR_STYLES)[number]
  accessory: (typeof ACCESSORIES)[number]
}

const OUTLINE = '#1d1628'
export const LOOK_OPTIONS = {
  skin: ['#f4cfa8', '#e3b084', '#c98d60', '#94603f', '#f7dcc6'],
  hair: ['#2c2333', '#6e4128', '#c98431', '#ead57e', '#9b3d52', '#3d5c8c', '#e4e4ec'],
  top: ['#d9524f', '#4d7fd8', '#4caf68', '#e2a63a', '#9b64c8', '#3db3b0', '#e07aa8', '#5c6372'],
  pants: ['#3b405e', '#5b4737', '#2f4b3b', '#4b4b54'],
  shoes: ['#3a2a2a', '#22222c', '#6b4a32'],
  accent: ['#e5484d', '#ffd23f', '#3db3b0', '#4d7fd8', '#e07aa8', '#f4f1e8'],
}

/** Deterministic default look for an agent name. */
export function defaultLook(agent: string): Look {
  const h = hash(agent)
  const pick = <T,>(list: T[], shift: number) => list[(h >>> shift) % list.length]
  return { skin: pick(LOOK_OPTIONS.skin, 0), hair: pick(LOOK_OPTIONS.hair, 5), top: pick(LOOK_OPTIONS.top, 10), pants: pick(LOOK_OPTIONS.pants, 15), shoes: pick(LOOK_OPTIONS.shoes, 20),
    accent: pick(LOOK_OPTIONS.accent, 3), hairStyle: pick(HAIR_STYLES.slice(0, 3), 7), accessory: pick(ACCESSORIES.slice(0, 4), 12) }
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
    p: look.pants, P: shade(look.pants), b: look.shoes, a: look.accent, A: shade(look.accent), g: '#bfe6ff',
  }
}

/** Problems of a sheet: every frame is 16x24 with known slots, and it has the same names as the default one. */
export function validateSheet(sheet: Sheet = DEFAULT_SHEET) {
  const slots = new Set(['.', ...Object.keys(paletteOf(defaultLook('x')))])
  const errors: string[] = []
  const check = (name: string, rows: string[]) => rows.forEach((r, i) => {
    if (r.length !== FRAME_W) errors.push(`${name} row ${i}: ${r.length} wide`)
    for (const ch of r) if (!slots.has(ch)) errors.push(`${name} row ${i}: slot "${ch}"`)
  })
  for (const name of Object.keys(DEFAULT_SHEET.frames)) {
    const rows = sheet.frames[name]
    if (!rows) errors.push(`${name}: missing`)
    else if (rows.length !== FRAME_H) errors.push(`${name}: ${rows.length} rows`)
    if (rows) check(name, rows)
  }
  for (const name of Object.keys(DEFAULT_SHEET.layers)) {
    const rows = sheet.layers[name]
    if (!rows) errors.push(`${name}: missing`)
    else if (rows.length > FRAME_H) errors.push(`${name}: ${rows.length} rows`)
    if (rows) check(name, rows)
  }
  return errors
}

/** The pixel rows to paint for a frame, bottom to top: body, hair style, accessory. */
export function layersOf(frame: string, look: Look, sheet: Sheet = DEFAULT_SHEET): string[][] {
  const side = facingOf(frame)
  return [sheet.frames[frame], sheet.layers[`${look.hairStyle}-${side}`], sheet.layers[`${look.accessory}-${side}`]].filter(Boolean)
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

/** A frame painted with a look at twice the grid's size, cached. Returns null where canvas is unavailable (tests). */
export function frameCanvas(frame: string, look: Look, sheet: Sheet = DEFAULT_SHEET): Canvas | null {
  const k = `${sheet.id}|${frame}|${Object.values(paletteOf(look)).join()}|${look.hairStyle}|${look.accessory}`
  const hit = cache.get(k)
  if (hit) return hit
  const cv = makeCanvas(FRAME_W * DETAIL, FRAME_H * DETAIL)
  const ctx = cv?.getContext('2d') as CanvasRenderingContext2D | null
  if (!cv || !ctx) return null
  const pal = refinedPalette(paletteOf(look), shade)
  refine(flatten(layersOf(frame, look, sheet))).forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return
    ctx.fillStyle = pal[ch]
    ctx.fillRect(x, y, 1, 1)
  }))
  if (cache.size > 2000) cache.clear()
  cache.set(k, cv)
  return cv
}
