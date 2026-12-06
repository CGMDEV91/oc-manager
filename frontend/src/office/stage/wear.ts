/**
 * What the pet wears: hats, a bow or scarf, glasses. One small picture each, one character per pixel, drawn on top of
 * the pet at the same pixel size as the pet itself. Looks only. Original art.
 */
import type { Slot } from '../petShop'
import { hex, Raster } from './raster'

type Art = { rows: string[]; colours: Record<string, number> }
const K = hex('#3e2418')

const ART: Record<string, Art> = {
  hat_cap: {
    rows: ['....kkkkkkk....', '..kkrrrrrrrkk..', '.krrrhhrrrrrrk.', 'krrrhhrrrrrrrrk', 'krrrrrrrrrrrrrk', 'kkkkkkkkkkkkkkk', '.kdddddddddddk.', '..kkkkkkkkkkk..'],
    colours: { k: K, r: hex('#e5484d'), h: hex('#ff9a9a'), d: hex('#a82a34') },
  },
  hat_party: {
    rows: ['.....y.....', '....kyk....', '....kpk....', '...kpppk...', '...kpbpk...', '..kpppppk..', '..kpbpbpk..', '.kpppppppk.', '.kpbpbpbpk.', 'kpppppppppk', 'kbbbbbbbbbk', 'kkkkkkkkkkk'],
    colours: { k: K, p: hex('#ff7fb0'), b: hex('#6ab0ff'), y: hex('#ffe46a') },
  },
  hat_crown: {
    rows: ['.k.....k.....k.', '.kg...kgk...gk.', '.kgk.kgggk.kgk.', '.kgkkgggggkkgk.', '.kgggggggggggk.', '.kgrgggbgggrgk.', '.kgggggggggggk.', '..kkkkkkkkkkk..'],
    colours: { k: K, g: hex('#ffcf4a'), r: hex('#e5484d'), b: hex('#6ab0ff') },
  },
  neck_bow: {
    rows: ['.kkk...kkk.', 'krrrk.krrrk', 'krrrrdrrrrk', 'krrrk.krrrk', '.kkk...kkk.'],
    colours: { k: K, r: hex('#e5484d'), d: hex('#a82a34') },
  },
  neck_scarf: {
    rows: ['.kkkkkkkkkkkkkkkkk.', 'kbwbwbwbwbwbwbwbwbk', '.kkkkkkkkkkkkkbwbk.', '..............kbwbk', '..............kkkkk'],
    colours: { k: K, b: hex('#5a9ae8'), w: hex('#ffffff') },
  },
}
ART.hat_wizard = {
  rows: ['......k......', '.....kpk.....', '....kpppk....', '....kpypk....', '...kpppppk...', '...kppppppk..', '..kpppppppk..', '.kkkkkkkkkkk.', 'kpppppppppppk', 'kkkkkkkkkkkkk'],
  colours: { k: K, p: hex('#7a4fd6'), y: hex('#ffe46a') },
}
ART.hat_chef = {
  rows: ['...kkkkkkk...', '..kwwwwwwwk..', '.kwwwwwwwwwk.', '.kwwwhwwwwwk.', '.kwwwwwwwwwk.', '..kkkkkkkkk..', '..kwwwwwwwk..', '..kkkkkkkkk..'],
  colours: { k: K, w: hex('#fdfdfd'), h: hex('#d6dcea') },
}
ART.hat_halo = { rows: ['..kkkkkkkkk..', '.kyyyyyyyyyk.', '..kkkkkkkkk..'], colours: { k: hex('#b8860b'), y: hex('#ffe46a') } }
ART.hat_flower = {
  rows: ['.p...y...p.', 'pwp.yoy.pwp', '.p.ggggg.p.', 'ggggggggggg'],
  colours: { k: K, p: hex('#ff8fb8'), w: hex('#ffffff'), y: hex('#ffe46a'), o: hex('#ff9a3a'), g: hex('#4caf50') },
}
ART.neck_bell = {
  rows: ['kkkkkkkkkkk', 'krrrrrrrrrk', 'kkkkkgkkkkk', '....kgggk..', '....kkkkk..'],
  colours: { k: K, r: hex('#e5484d'), g: hex('#ffcf4a') },
}
ART.neck_tie = {
  rows: ['kkkkkkkkk', 'kbbbbbbbk', '.kkbbbkk.', '..kbbbk..', '..kbdbk..', '...kbk...'],
  colours: { k: K, b: hex('#3f6fd6'), d: hex('#9ab8ff') },
}
const FACES: Record<string, { rows: string[]; colours: Record<string, number>; bridge: number }> = {
  face_heart: { rows: ['.ff.ff.', 'fffffff', 'fffffff', '.fffff.', '..fff..', '...f...'], colours: { f: hex('#ff5c8a') }, bridge: hex('#ff5c8a') },
  face_star: { rows: ['...f...', '...f...', 'fffffff', '.fffff.', '..fff..', '.ff.ff.', '.f...f.'], colours: { f: hex('#ffd23f') }, bridge: hex('#ffd23f') },
}
const ROUND = ['..fffff..', '.f.....f.', 'f.......f', 'f.......f', 'f.......f', 'f.......f', 'f.......f', '.f.....f.', '..fffff..']
const SHADES = ['kkkkkkkkk', 'kdhhddddk', 'kdhddddhk', 'kddddddhk', '.kkkkkkk.']

export type Anchors = { hat: [number, number]; eyeL: [number, number]; eyeR: [number, number]; neck: [number, number] }

/** A picture with each of its pixels k by k. (x, y) is the top left. */
function put(r: Raster, rows: readonly string[], colours: Record<string, number>, x: number, y: number, k: number) {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      const c = colours[row[dx]]
      if (row[dx] !== '.' && c !== undefined) r.fillRect(x + dx * k, y + dy * k, k, k, c)
    }
  })
}

/** Draws what the pet wears. `k` is the size of a pixel in `r`: 1 on the pets' art layer, 2 on the stage. */
export function drawWear(r: Raster, wear: Partial<Record<Slot, string>>, a: Anchors, k: number) {
  const neck = wear.neck && ART[wear.neck]
  if (neck) put(r, neck.rows, neck.colours, Math.round(a.neck[0] - (neck.rows[0].length * k) / 2), Math.round(a.neck[1] - (neck.rows.length * k) / 2), k)
  const custom = wear.face && FACES[wear.face]
  if (custom) {
    const w = custom.rows[0].length, h = custom.rows.length
    for (const [x, y] of [a.eyeL, a.eyeR]) put(r, custom.rows, custom.colours, Math.round(x - (w * k) / 2), Math.round(y - (h * k) / 2), k)
    const from = a.eyeL[0] + (w * k) / 2, to = a.eyeR[0] - (w * k) / 2
    if (to > from) r.fillRect(Math.round(from), Math.round(a.eyeL[1] - k), Math.round(to - from), k, custom.bridge)
  } else if (wear.face) {
    const frame = wear.face === 'face_shades' ? SHADES : ROUND
    const colours = { k: K, f: hex('#e0a23a'), d: hex('#2a2a38'), h: hex('#8a8aa8') }
    const w = frame[0].length, h = frame.length
    for (const [x, y] of [a.eyeL, a.eyeR]) put(r, frame, colours, Math.round(x - (w * k) / 2), Math.round(y - (h * k) / 2), k)
    const from = a.eyeL[0] + (w * k) / 2, to = a.eyeR[0] - (w * k) / 2
    if (to > from) r.fillRect(Math.round(from), Math.round(a.eyeL[1] - k), Math.round(to - from), k, wear.face === 'face_shades' ? colours.d : colours.f)
  }
  const hat = wear.hat && ART[wear.hat]
  if (hat) put(r, hat.rows, hat.colours, Math.round(a.hat[0] - (hat.rows[0].length * k) / 2), Math.round(a.hat[1] - (hat.rows.length - 1) * k), k)
}
