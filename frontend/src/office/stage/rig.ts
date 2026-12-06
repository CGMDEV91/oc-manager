/**
 * The pets of the care window in chunky pixel art: drawn small (one art pixel = 3 stage pixels), seen from the front,
 * with a big head, a dark brown outline, flat colours with one shade, round black eyes with a shine. The robot stays a
 * robot. Original designs. A pose made of numbers moves the parts, so every species gets every action.
 */
import type { PetKind } from '../petArt'
import type { Eyes, Mouth } from './face'
import { capsule, ellipse, hex, poly, Raster, rect, tint, type Ramp, type Shape } from './raster'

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
}

export const POSE: Pose = { x: 160, lift: 0, squash: 0, lean: 0, tilt: 0, look: 0, ears: 0, tail: 0, paws: 0, step: null, lie: 0, eyes: 'open', mouth: 'smile', blush: false }

/** Stage pixels per art pixel. */
export const PX = 3

const OUT = hex('#3e2418')
/** A flat colour with one shade and the shared dark outline. */
const tone = (base: string, shade?: string): Ramp => {
  const b = hex(base)
  return { hi: b, base: b, lo: shade ? hex(shade) : tint(b, -0.16), line: OUT }
}

type Look = { coat: Ramp; stripe: number; white: Ramp; inner: Ramp; nose: number; cheek: number; extra: Ramp; mouth: Mouth }

export const LOOKS: Record<PetKind, Look> = {
  cat: { coat: tone('#f7c98e', '#e9a86a'), stripe: hex('#e08a4a'), white: tone('#fff8f0', '#f0dcd0'), inner: tone('#f7a8b4'), nose: hex('#f58fa0'), cheek: hex('#ffa8b8'), extra: tone('#e08a4a'), mouth: 'cat' },
  dog: { coat: tone('#e3b27a', '#cc9258'), stripe: hex('#a8683a'), white: tone('#fff6ea', '#eedcc8'), inner: tone('#9c6238', '#86502a'), nose: hex('#3e2418'), cheek: hex('#ffa0a0'), extra: tone('#e5484d', '#c23a40'), mouth: 'smile' },
  critter: { coat: tone('#f5a860', '#e08a44'), stripe: hex('#d8783a'), white: tone('#fff2db', '#f0d8b8'), inner: tone('#ffc6a4'), nose: hex('#c0603a'), cheek: hex('#ff9a9a'), extra: tone('#6cc46a', '#4ea250'), mouth: 'smile' },
  robot: { coat: tone('#cdd6e4', '#a8b4c8'), stripe: hex('#8a96ac'), white: tone('#e8eef6', '#cdd6e4'), inner: tone('#5fe0d4', '#3cb8b0'), nose: hex('#6ff5e8'), cheek: hex('#ff8fb8'), extra: tone('#ffcf4a', '#e0a830'), mouth: 'smile' },
}

const SCREEN = tone('#1c2340', '#141a30')
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const rounded = (cx: number, cy: number, rx: number, ry: number): Shape => ({
  cx, cy, rx, ry,
  box: { x0: Math.floor(cx - rx - 1), y0: Math.floor(cy - ry - 1), x1: Math.ceil(cx + rx + 1), y1: Math.ceil(cy + ry + 1) },
  inside: (x, y) => { const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry; return u ** 4 + v ** 4 <= 1 },
})

// Faces, one character per art pixel: k ink, h shine, p pink.
const EYES: Record<Eyes, string[]> = {
  open: ['.kk.', 'khkk', 'kkkk', '.kk.'],
  sparkle: ['.kk.', 'khkk', 'kkhk', '.kk.'],
  closed: ['....', '....', 'k..k', '.kk.'],
  happy: ['....', '.kk.', 'k..k', '....'],
  droopy: ['....', 'kkkk', 'khkk', '.kk.'],
  wince: ['k...', '.kk.', '.kk.', 'k...'],
}
const MOUTHS: Record<Mouth, string[]> = {
  smile: ['k...k', '.kkk.'],
  cat: ['k.k.k', '.k.k.'],
  open: ['kkkkk', 'kpppk', '.kkk.'],
  o: ['.k.', 'kpk', '.k.'],
  yawn: ['.kkk.', 'kpppk', 'kpppk', '.kkk.'],
  chewA: ['.kkk.'],
  chewB: ['k.k.k', '.kpk.'],
  tongue: ['k...k', '.kkk.', '.kpk.', '..k..'],
  flat: ['.kkk.'],
  pout: ['.kkk.', 'k...k'],
}

/** The art layer the pet is drawn on before it is enlarged onto the stage. */
const art = new Raster(Math.ceil(320 / PX), Math.ceil(200 / PX))

/** Where the head is on the stage, for the hand, hearts and the like. */
export function headAt(p: Pose, floor: number) {
  const ky = 1 - p.squash * 0.35
  const hy = lerp(22, 13, p.lie) + p.paws * (1 - p.lie)
  const y = floor - p.lift - hy * ky * PX
  return { x: p.x + Math.round(p.look) * PX, y, top: y - 13 * PX * ky }
}

type At = (x: number, y: number) => [number, number]

/** Draws the pet onto the stage layer `r`, feet at (pose.x, floor - lift). */
export function drawPet(r: Raster, kind: PetKind, p: Pose, floor: number, t = 0) {
  art.clear()
  const L = LOOKS[kind]
  const robot = kind === 'robot'
  const ky = 1 - p.squash * 0.35, kx = 1 + p.squash * 0.2
  const bob = p.step === null ? 0 : Math.abs(Math.sin(p.step))
  // Art coordinates: feet centre, y up.
  const ax = Math.round(p.x / PX), ay = Math.round((floor - p.lift) / PX - bob)
  const lean = p.lean * 12
  const at: At = (x, y) => [ax + x * kx + (lean * y) / 30, ay - y * ky]
  const lie = p.lie, up = p.paws * (1 - lie)
  const look = Math.round(Math.max(-1, Math.min(1, p.look * 1.5)))
  const E = (x: number, y: number, rx: number, ry: number, ramp: Ramp, o = {}) => {
    const [cx, cy] = at(x, y)
    art.shape(ellipse(cx, cy, rx * kx, ry * ky), ramp, { rim: true, ...o })
  }

  tail(kind, L, at, p, t)
  // Body.
  const bodyY = lerp(8, 6, lie), bodyRx = lerp(9.5, 13, lie), bodyRy = lerp(8, 6, lie)
  if (robot) {
    const [cx, cy] = at(0, bodyY)
    art.shape(rounded(cx, cy, bodyRx * kx, bodyRy * ky), L.coat, { rim: true })
    art.shape(rounded(cx, cy, 5 * kx, 4 * ky), L.white, { flat: true })
    const lights = [[-2, L.inner.base], [0, L.extra.base], [2, L.cheek]] as const
    for (const [dx, c] of lights) { const [bx, by] = at(dx, bodyY); art.set(bx, by, c) }
  } else {
    E(0, bodyY, bodyRx, bodyRy, L.coat)
    E(0, bodyY - 1, lerp(5.5, 8, lie), lerp(6, 4, lie), L.white, { clip: true, noLine: true, flat: true })
  }
  // Paws.
  const paw = robot ? L.extra : L.white
  const walk = (side: number) => (p.step === null ? 0 : Math.max(0, Math.sin(p.step) * side) * 2)
  if (lie < 0.5) for (const side of [-1, 1]) E(side * 7.5, 2 + walk(side), 3.4, 2.6, robot ? L.extra : L.coat)
  for (const side of [-1, 1]) {
    const x = lerp(lerp(3.2, 9, lie), 8.5, up), y = lerp(lerp(2.4, 2, lie), 12, up) + walk(-side)
    E(side * x, y, 2.4, 2.6, paw)
  }

  // Head.
  const hx = look, hy = lerp(22, 13, lie) + up
  backOfHead(kind, L, at, hx, hy, p)
  if (robot) { const [cx, cy] = at(hx, hy); art.shape(rounded(cx, cy, 12.5 * kx, 9.5 * ky), L.coat, { rim: true }) }
  else E(hx, hy, 12.5, 10, L.coat)
  frontOfHead(kind, L, at, hx, hy, p)

  // Face.
  const fx = hx + look
  if (robot) {
    const [cx, cy] = at(fx, hy - 0.5)
    art.shape(rounded(cx, cy, 9 * kx, 6 * ky), SCREEN, { flat: true })
    face(kind, L, at, fx, hy, p, hex('#6ff5e8'))
  } else {
    E(fx, hy - 4, 6.5, 4, L.white, { clip: true, noLine: true, flat: true })   // muzzle
    face(kind, L, at, fx, hy, p, OUT)
  }

  // Enlarge onto the stage.
  for (let y = 0; y < art.h; y++) for (let x = 0; x < art.w; x++) {
    const c = art.data[y * art.w + x]
    if (c) r.fillRect(x * PX, y * PX, PX, PX, c)
  }
}

function face(kind: PetKind, L: Look, at: At, fx: number, hy: number, p: Pose, ink: number) {
  const led = kind === 'robot'
  const colours = { k: ink, h: hex('#ffffff'), p: hex('#f27a92'), n: L.nose }
  for (const side of [-1, 1]) {
    const [ex, ey] = at(fx + side * 5 - 2, hy + 2)
    art.grid(EYES[p.eyes], colours, Math.round(ex), Math.round(ey))
    if (p.blush || kind === 'critter') {
      const [bx, by] = at(fx + side * 8 - 1, hy - 3)
      art.set(Math.round(bx), Math.round(by), L.cheek); art.set(Math.round(bx) + 1, Math.round(by), L.cheek)
    }
  }
  if (!led) {
    const [nx, ny] = at(fx - 1, hy - 1.5)
    art.grid(['nnn', '.n.'], colours, Math.round(nx), Math.round(ny))
  }
  if (p.mouth) {
    const m = MOUTHS[p.mouth === 'smile' ? L.mouth : p.mouth]
    const [mx, my] = at(fx - (m[0].length - 1) / 2, led ? hy - 2.5 : hy - 3.5)
    art.grid(m, colours, Math.round(mx), Math.round(my))
  }
}

function tail(kind: PetKind, L: Look, at: At, p: Pose, t: number) {
  const a = p.tail
  if (kind === 'robot') {
    const [x0, y0] = at(9, 4), [x1, y1] = at(13 + Math.sin(a) * 2, 8)
    art.shape(capsule(x0, y0, x1, y1, 0.8), L.coat, { flat: true })
    art.shape(ellipse(x1, y1, 1.6, 1.6), Math.floor(t / 600) % 2 ? L.inner : L.extra, { flat: true })
    return
  }
  if (kind === 'critter') {   // a leaf on a short stalk
    const [x0, y0] = at(9, 4), [x1, y1] = at(14 + Math.sin(a) * 2, 9)
    art.shape(capsule(x0, y0, x1, y1, 1), L.coat, { flat: true })
    art.shape(ellipse(x1 + 1, y1 - 2, 3.5, 2.2, -0.7 + a * 0.5), L.extra, { rim: true })
    return
  }
  // Cat: long and curling up, striped. Dog: short and up.
  const n = kind === 'cat' ? 5 : 3, step = kind === 'cat' ? 2.6 : 2.4, bend = kind === 'cat' ? 0.32 : 0.15, start = kind === 'cat' ? 0.1 : 0.7
  let x = 8, y = 4
  for (let i = 1; i <= n; i++) {
    const ang = start + bend * (i - 1) + a
    const nx = x + Math.cos(ang) * step, ny = y + Math.sin(ang) * step
    const [x0, y0] = at(x, y), [x1, y1] = at(nx, ny)
    const ring = kind === 'cat' && i % 2 === 0 ? { ...L.coat, base: L.stripe, lo: L.stripe } : L.coat
    art.shape(capsule(x0, y0, x1, y1, kind === 'cat' ? 1.8 : 2), ring, { flat: true })
    x = nx; y = ny
  }
}

function backOfHead(kind: PetKind, L: Look, at: At, hx: number, hy: number, p: Pose) {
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
      art.shape(ellipse(x, y, 4, 4), L.coat, { rim: true })
      art.shape(ellipse(x, y, 2, 2), L.inner, { flat: true, noLine: true })
    }
  } else if (kind === 'robot') {
    const [sx, sy] = at(hx, hy + 9), [tx, ty] = at(hx + Math.sin(p.tail) * 1.5, hy + 14 - flat * 2)
    art.shape(capsule(sx, sy, tx, ty, 0.6), L.coat, { flat: true })
    art.shape(ellipse(tx, ty, 1.7, 1.7), L.extra, { flat: true })
  }
}

function frontOfHead(kind: PetKind, L: Look, at: At, hx: number, hy: number, p: Pose) {
  const flat = p.ears
  const dot = (x: number, y: number, c: number) => art.set(Math.round(x), Math.round(y), c)
  if (kind === 'cat') {   // tabby stripes on the forehead and cheeks
    for (const dx of [-2, 0, 2]) { const [x, y] = at(hx + dx, hy + 9); dot(x, y, L.stripe); dot(x, y + 1, L.stripe) }
    for (const side of [-1, 1]) for (const dy of [0, 2]) { const [x, y] = at(hx + side * 11.5, hy - dy); dot(x, y, L.stripe); dot(x - side, y, L.stripe) }
  } else if (kind === 'dog') {   // floppy ears and a collar with a tag
    for (const side of [-1, 1]) {
      const [x, y] = at(hx + side * (10.5 + flat), hy + 1 - flat * 2)
      art.shape(ellipse(x, y, 3.2, 6.5, side * (0.12 + flat * 0.3)), L.inner, { rim: true })
    }
    const [cx, cy] = at(hx, hy - 10)
    art.shape(rect(cx - 6, cy, 12, 2), L.extra, { flat: true })
    dot(cx, cy + 2, hex('#ffd25a'))
  } else if (kind === 'critter') {   // a sprout
    const [sx, sy] = at(hx, hy + 10), sway = Math.round(Math.sin(p.tail * 2))
    dot(sx, sy - 1, L.extra.lo); dot(sx + sway, sy - 2, L.extra.lo)
    art.shape(ellipse(sx - 2 + sway, sy - 3, 2.4, 1.3), L.extra, { flat: true })
    art.shape(ellipse(sx + 2 + sway, sy - 3.5, 2.2, 1.2), L.extra, { flat: true })
  } else if (kind === 'robot') {
    for (const side of [-1, 1]) { const [x, y] = at(hx + side * 13, hy); art.shape(ellipse(x, y, 1.6, 2.6), L.inner, { flat: true }) }
  }
}
