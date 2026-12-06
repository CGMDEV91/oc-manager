/**
 * The pets of the care window in pixel art: drawn on an art layer (one art pixel = 2 stage pixels), seen from the
 * front, with a big head, a dark brown outline, cel shading (light, base, shade), round eyes with a shine. The robot is
 * drawn by robot.ts. Original designs. A pose made of numbers moves the parts, so every species gets every action.
 */
import type { PetKind } from '../petArt'
import type { Eyes, Mouth } from './face'
import { capsule, ellipse, hex, poly, Raster, tint, type Ramp, type Shape } from './raster'
import type { Slot } from '../petShop'
import { drawChibi } from './robot'
import { drawWear } from './wear'

export type Pose = {
  /** Where it stands on the stage (stage pixels) and how high it is off the floor. */
  x: number; lift: number
  /** Squashed down (> 0) or stretched up (< 0). */
  squash: number
  /** Whole body tilt and extra head tilt, radians (small values turn into a pixel or two). */
  lean: number; tilt: number
  /** Where it looks, -1 left to 1 right: the face moves a pixel that way. */
  look: number
  /** Ears: -1 perked, 0 normal, 1 flat (being petted). */
  ears: number
  /** Tail angle, radians from its rest position. */
  tail: number
  /** Front paws: 0 down, 1 raised. */
  paws: number
  /** Walking phase in radians, or null when it is not walking. */
  step: number | null
  /** 0 sitting, 1 lying down asleep. */
  lie: number
  eyes: Eyes; mouth: Mouth | null; blush: boolean
  /** Which pet this is, how grown up it is (babies are smaller), its second look and what it wears. Set by the stage. */
  kind: PetKind; grow: number; alt: boolean; wear: Partial<Record<Slot, string>>
}

export const POSE: Pose = { x: 160, lift: 0, squash: 0, lean: 0, tilt: 0, look: 0, ears: 0, tail: 0, paws: 0, step: null, lie: 0, eyes: 'open', mouth: 'smile', blush: false, kind: 'cat', grow: 1, alt: false, wear: {} }

/** Stage pixels per art pixel. */
export const PX = 2
/** Art pixels per design unit at full size: the shapes below are measured in units of 3 stage pixels. */
const BASE = 1.5
/** The same for the pet being drawn now: a baby is smaller, with the same eyes, so it looks even cuter. */
let S = BASE

const OUT = hex('#3e2418')
/** A flat colour with one shade and the shared dark outline. */
const tone = (base: string, shade?: string): Ramp => {
  const b = hex(base)
  return { hi: tint(b, 0.3), base: b, lo: shade ? hex(shade) : tint(b, -0.16), line: OUT }
}

type Look = { coat: Ramp; stripe: number; white: Ramp; inner: Ramp; nose: number; cheek: number; extra: Ramp; mouth: Mouth }

type Species = Exclude<PetKind, 'robot'>
const LOOKS: Record<Species, Look> = {
  cat: { coat: tone('#f7c98e', '#e9a86a'), stripe: hex('#e08a4a'), white: tone('#fff8f0', '#f0dcd0'), inner: tone('#f7a8b4'), nose: hex('#f58fa0'), cheek: hex('#ffa8b8'), extra: tone('#e08a4a'), mouth: 'cat' },
  dog: { coat: tone('#e8b27a', '#d49a60'), stripe: hex('#c88a52'), white: tone('#e8b27a', '#d49a60'), inner: tone('#a8643a', '#8c4e2a'), nose: hex('#3e2418'), cheek: hex('#ffa0a0'), extra: tone('#e5484d', '#c23a40'), mouth: 'smile' },
  critter: { coat: tone('#f5a860', '#e08a44'), stripe: hex('#d8783a'), white: tone('#fff2db', '#f0d8b8'), inner: tone('#ffc6a4'), nose: hex('#c0603a'), cheek: hex('#ff9a9a'), extra: tone('#6cc46a', '#4ea250'), mouth: 'smile' },
}

/** The second look, chosen when it grows up. */
const ALT: Record<Species, Partial<Look>> = {
  cat: { coat: tone('#b4b8c8', '#969ab0'), stripe: hex('#6e7288'), extra: tone('#6e7288') },
  dog: { coat: tone('#a8744a', '#8c5c38'), white: tone('#a8744a', '#8c5c38'), stripe: hex('#8c5c38'), inner: tone('#5a3420', '#44261a') },
  critter: { coat: tone('#86b8f2', '#5f9adc'), stripe: hex('#4a7ac0'), white: tone('#eaf4ff', '#cfe0f5'), inner: tone('#c8e0ff'), cheek: hex('#ffa8c0') },
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const rounded = (cx: number, cy: number, rx: number, ry: number): Shape => ({
  cx, cy, rx, ry,
  box: { x0: Math.floor(cx - rx - 1), y0: Math.floor(cy - ry - 1), x1: Math.ceil(cx + rx + 1), y1: Math.ceil(cy + ry + 1) },
  inside: (x, y) => { const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry; return u ** 4 + v ** 4 <= 1 },
})

// Faces, one character per art pixel: k ink, h shine, p pink.
const EYES: Record<Eyes, string[]> = {
  open: ['.kkkk.', 'kkhhkk', 'kkhhkk', 'kkkkkk', 'kkkkhk', '.kkkk.'],
  sparkle: ['.kkkk.', 'khhkkk', 'khhkkk', 'kkkkhk', 'kkkhhk', '.kkkk.'],
  closed: ['......', '......', '......', 'k....k', '.kkkk.', '......'],
  happy: ['......', '..kk..', '.k..k.', 'k....k', '......', '......'],
  droopy: ['......', '......', 'kkkkkk', 'kkhhkk', 'kkkkkk', '.kkkk.'],
  wince: ['k.....', '.kk...', '...kk.', '.kk...', 'k.....', '......'],
}
/** The dog has small dot eyes. */
const DOT_EYES: Record<Eyes, string[]> = {
  open: ['.kk.', 'kkkk', 'kkkk', '.kk.'], sparkle: ['.kk.', 'khkk', 'kkkk', '.kk.'], droopy: ['....', 'kkkk', 'kkkk', '.kk.'],
  closed: ['....', 'k..k', '.kk.', '....'], happy: ['.kk.', 'k..k', '....', '....'], wince: ['k...', '.kk.', '.kk.', 'k...'],
}
const MOUTHS: Record<Mouth, string[]> = {
  smile: ['k....k', '.kkkk.'],
  cat: ['k..k..k', '.kk.kk.'],
  open: ['kkkkkk', 'kppppk', '.kppk.', '..kk..'],
  o: ['.kk.', 'kppk', 'kppk', '.kk.'],
  yawn: ['.kkkk.', 'kppppk', 'kppppk', 'kppppk', '.kkkk.'],
  chewA: ['.kkkk.'],
  chewB: ['k.kk.k', '.kppk.'],
  tongue: ['k....k', '.kkkk.', '.kppk.', '..pp..'],
  flat: ['.kkkk.'],
  pout: ['.kkkk.', 'k....k'],
}

/** The art layer the pet is drawn on before it is enlarged onto the stage. */
const art = new Raster(Math.ceil(320 / PX), Math.ceil(200 / PX))

/** Where the head is on the stage, for the hand, hearts and the like. */
export function headAt(p: Pose, floor: number) {
  if (p.kind === 'robot') {   // the chibi robot in robot.ts has its own proportions, in stage pixels
    const k = (1 - p.squash * 0.35) * p.grow
    const y = floor - p.lift - lerp(64, 38, p.lie) * k
    return { x: p.x, y, top: y - 29.5 * k }
  }
  const ky = 1 - p.squash * 0.35
  const hy = lerp(22, 13, p.lie) + p.paws * (1 - p.lie)
  const U = PX * BASE * p.grow
  const y = floor - p.lift - hy * ky * U
  return { x: p.x + Math.round(p.look) * U, y, top: y - 13 * U * ky }
}

type At = (x: number, y: number) => [number, number]

/** Draws the pet onto the stage layer `r`, feet at (pose.x, floor - lift). */
export function drawPet(r: Raster, kind: PetKind, p: Pose, floor: number, t = 0) {
  if (kind === 'robot') {   // the robot keeps its smooth chibi look, with a darker line all around
    const head = drawChibi(r, kind, p, floor, t)
    r.outline(-0.75)
    const kx = (1 + p.squash * 0.25) * p.grow, ky = (1 - p.squash * 0.35) * p.grow
    const eye = (side: number): [number, number] => [head.headX + side * (12 + p.look * 4) * kx, head.headY - 2 * ky]
    drawWear(r, p.wear, { hat: [head.topX, head.topY + 6], eyeL: eye(-1), eyeR: eye(1), neck: [head.headX, head.headY + 28 * ky] }, 2)
    return
  }
  S = BASE * p.grow
  art.clear()
  const L: Look = p.alt ? { ...LOOKS[kind], ...ALT[kind] } : LOOKS[kind]
  const ky = 1 - p.squash * 0.35, kx = 1 + p.squash * 0.2
  const bob = p.step === null ? 0 : Math.abs(Math.sin(p.step))
  // Art coordinates: feet centre, y up.
  const ax = Math.round(p.x / PX), ay = Math.round((floor - p.lift) / PX - bob * S)
  const lean = p.lean * 12
  const at: At = (x, y) => [ax + (x * kx + (lean * y) / 30) * S, ay - y * ky * S]
  const lie = p.lie, up = p.paws * (1 - lie)
  const look = Math.round(Math.max(-1, Math.min(1, p.look * 1.5)))
  const E = (x: number, y: number, rx: number, ry: number, ramp: Ramp, o = {}) => {
    const [cx, cy] = at(x, y)
    art.shape(ellipse(cx, cy, rx * kx * S, ry * ky * S), ramp, { shadow: 0.4, ...o })
  }

  tail(kind, L, at, p, t)
  // Body.
  const bodyY = lerp(8, 6, lie), bodyRx = lerp(9.5, 13, lie), bodyRy = lerp(8, 6, lie)
  E(0, bodyY, kind === 'dog' ? bodyRx - 1.5 : bodyRx, bodyRy, L.coat)
  if (kind !== 'dog') E(0, bodyY - 1, lerp(5.5, 8, lie), lerp(6, 4, lie), L.white, { clip: true, noLine: true, flat: true })
  // Paws.
  const paw = L.white
  const walk = (side: number) => (p.step === null ? 0 : Math.max(0, Math.sin(p.step) * side) * 2)
  if (lie < 0.5) for (const side of [-1, 1]) E(side * 7.5, 2 + walk(side), 3.4, 2.6, L.coat)
  for (const side of [-1, 1]) {
    const x = lerp(lerp(3.2, 9, lie), 8.5, up), y = lerp(lerp(2.4, 2, lie), 12, up) + walk(-side)
    if (kind === 'dog' && up < 0.5 && lie < 0.5) {   // legs like columns, with a toe line
      E(side * x, y + 1.6, 2.2, 3.8, L.coat)
      const [tx, ty] = at(side * x, y - 1.2)
      art.set(Math.round(tx), Math.round(ty), OUT); art.set(Math.round(tx), Math.round(ty) - 1, OUT)
    } else E(side * x, y, 2.4, 2.6, kind === 'dog' ? L.coat : paw)
  }

  // Head.
  const hx = look, hy = lerp(22, 13, lie) + up
  backOfHead(kind, L, at, hx, hy, p)
  if (kind === 'dog') { const [cx, cy] = at(hx, hy); art.shape(rounded(cx, cy, 11 * kx * S, 9.5 * ky * S), L.coat, { shadow: 0.4 }) }
  else E(hx, hy, 12.5, 10, L.coat)
  frontOfHead(kind, L, at, hx, hy, p)

  // Face.
  const fx = hx + look
  if (kind !== 'dog') E(fx, hy - 4, 6.5, 4, L.white, { clip: true, noLine: true, flat: true })   // muzzle
  face(L, at, fx, hy, p, kind === 'dog' ? DOT_EYES : EYES)

  const [hatX, hatY] = at(hx, hy + 9.2), [elx, ely] = at(fx - 4.5, hy + 1), [erx] = at(fx + 4.5, hy + 1), [nx, ny] = at(hx, hy - 9)
  drawWear(art, p.wear, { hat: [hatX, hatY], eyeL: [elx, ely], eyeR: [erx, ely], neck: [nx, ny] }, 1)

  // Enlarge onto the stage.
  for (let y = 0; y < art.h; y++) for (let x = 0; x < art.w; x++) {
    const c = art.data[y * art.w + x]
    if (c) r.fillRect(x * PX, y * PX, PX, PX, c)
  }
}

/** Puts a small picture centred on (x, y) in art pixels. */
const centred = (rows: string[], colours: Record<string, number>, [x, y]: [number, number], flip = false) =>
  art.grid(rows, colours, Math.round(x - rows[0].length / 2), Math.round(y - rows.length / 2), flip)

function face(L: Look, at: At, fx: number, hy: number, p: Pose, eyes: Record<Eyes, string[]>) {
  const colours = { k: OUT, h: hex('#ffffff'), p: hex('#f27a92'), n: L.nose }
  for (const side of [-1, 1]) {
    centred(eyes[p.eyes], colours, at(fx + side * 4.5, hy + 1), side > 0)
    if (p.blush || L === LOOKS.critter) centred(['ppp'], { p: L.cheek }, at(fx + side * 8, hy - 2.5))
  }
  centred(['nnnn', '.nn.'], colours, at(fx, hy - 1.5))
  if (p.mouth) {
    const m = MOUTHS[p.mouth === 'smile' ? L.mouth : p.mouth]
    const [mx, my] = at(fx, hy - 3)
    art.grid(m, colours, Math.round(mx - m[0].length / 2), Math.round(my))
  }
}

function tail(kind: Exclude<PetKind, 'robot'>, L: Look, at: At, p: Pose, t: number) {
  const a = p.tail
  if (kind === 'critter') {   // a leaf on a short stalk
    const [x0, y0] = at(9, 4), [x1, y1] = at(14 + Math.sin(a) * 2, 9)
    art.shape(capsule(x0, y0, x1, y1, 1 * S), L.coat, { flat: true })
    art.shape(ellipse(x1 + S, y1 - 2 * S, 3.5 * S, 2.2 * S, -0.7 + a * 0.5), L.extra, { shadow: 0.4 })
    return
  }
  // Cat: long and curling up, striped. Dog: short and up.
  const n = kind === 'cat' ? 5 : 4, step = kind === 'cat' ? 2.6 : 2.2, bend = kind === 'cat' ? 0.32 : 0.25, start = kind === 'cat' ? 0.1 : 0.5
  let x = 8, y = 4
  for (let i = 1; i <= n; i++) {
    const ang = start + bend * (i - 1) + a
    const nx = x + Math.cos(ang) * step, ny = y + Math.sin(ang) * step
    const [x0, y0] = at(x, y), [x1, y1] = at(nx, ny)
    const ring = kind === 'dog' ? L.inner : kind === 'cat' && i % 2 === 0 ? { ...L.coat, base: L.stripe, lo: L.stripe } : L.coat
    art.shape(capsule(x0, y0, x1, y1, (kind === 'cat' ? 1.8 : 2) * S), ring, { flat: true })
    x = nx; y = ny
  }
}

function backOfHead(kind: Exclude<PetKind, 'robot'>, L: Look, at: At, hx: number, hy: number, p: Pose) {
  const flat = p.ears
  if (kind === 'cat') {
    for (const side of [-1, 1]) {
      const tip = at(hx + side * (10 + flat * 3), hy + 14 - flat * 5), a = at(hx + side * 12.5, hy + 4), b = at(hx + side * 3, hy + 9)
      art.shape(poly([a, tip, b]), L.coat, { flat: true })
      const it = at(hx + side * (9.5 + flat * 3), hy + 11.5 - flat * 4), ia = at(hx + side * 10.5, hy + 6), ib = at(hx + side * 5.5, hy + 8.5)
      art.shape(poly([ia, it, ib]), L.inner, { flat: true, noLine: true })
    }
  } else if (kind === 'critter') {
    for (const side of [-1, 1]) {
      const [x, y] = at(hx + side * (9 + flat * 2), hy + 9 - flat * 3)
      art.shape(ellipse(x, y, 4 * S, 4 * S), L.coat, { shadow: 0.4 })
      art.shape(ellipse(x, y, 2 * S, 2 * S), L.inner, { flat: true, noLine: true })
    }
  }
}

function frontOfHead(kind: Exclude<PetKind, 'robot'>, L: Look, at: At, hx: number, hy: number, p: Pose) {
  const flat = p.ears
  const dot = (x: number, y: number, c: number) => art.set(Math.round(x), Math.round(y), c)
  if (kind === 'cat') {   // tabby stripes on the forehead and cheeks
    for (const dx of [-2, 0, 2]) { const [x, y] = at(hx + dx, hy + 9); for (let i = 0; i < 3; i++) dot(x, y + i, L.stripe) }
    for (const side of [-1, 1]) for (const dy of [0, 2]) { const [x, y] = at(hx + side * 11.5, hy - dy); for (let i = 0; i < 3; i++) dot(x - side * i, y, L.stripe) }
  } else if (kind === 'dog') {   // floppy ears that hang down the sides of the head; petting presses them a little lower
    for (const side of [-1, 1]) {
      const [x, y] = at(hx + side * 11, hy - 1.5 - flat)
      art.shape(ellipse(x, y, 3 * S, 6.5 * S, side * 0.12), L.inner, { shadow: 0.4 })
    }
  } else if (kind === 'critter') {   // a sprout
    const [sx, sy] = at(hx, hy + 10), sway = Math.round(Math.sin(p.tail * 2))
    for (let i = 1; i <= 3; i++) dot(sx + (i > 1 ? sway : 0), sy - i, L.extra.lo)
    art.shape(ellipse(sx - 3 + sway, sy - 4.5, 3.6, 2), L.extra, { flat: true })
    art.shape(ellipse(sx + 3 + sway, sy - 5, 3.3, 1.8), L.extra, { flat: true })
  }
}
