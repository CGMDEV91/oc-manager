/**
 * The pets of the care window: chibi bodies built from shaded parts and moved by a pose made of numbers, so every
 * species gets every action. About 100 px tall on a 320x200 stage. Original designs.
 */
import type { PetKind } from '../petArt'
import { blush, eye, mouth, type EyeStyle, type Eyes, type Mouth } from './face'
import { capsule, ellipse, hex, poly, ramp, Raster, type Ramp, type Shape } from './raster'

export type Pose = {
  /** Feet position on the stage and how high it is off the floor. */
  x: number; lift: number
  /** Squashed down (> 0) or stretched up (< 0). */
  squash: number
  /** Whole body tilt and extra head tilt, radians. */
  lean: number; tilt: number
  /** Where the face looks, -1 (left) to 1 (right). */
  look: number
  /** Ears: -1 perked, 0 normal, 1 flat (being petted). */
  ears: number
  /** Tail angle, radians from its rest position. */
  tail: number
  /** Front paws: 0 down, 1 raised. */
  paws: number
  /** Walking phase in radians, or null when standing. */
  step: number | null
  /** 0 sitting, 1 lying down asleep. */
  lie: number
  eyes: Eyes; mouth: Mouth | null; blush: boolean
}

export const POSE: Pose = { x: 160, lift: 0, squash: 0, lean: 0, tilt: 0, look: 0, ears: 0, tail: 0, paws: 0, step: null, lie: 0, eyes: 'open', mouth: 'smile', blush: false }

type Look = {
  coat: Ramp; belly: Ramp; detail: Ramp; extra: Ramp
  eyes: EyeStyle; ink: number; cheek: number; mouth: Mouth
}

const anime = (top: string, mid: string, low: string, lid: Ramp): EyeStyle =>
  ({ kind: 'anime', top: hex(top), mid: hex(mid), low: hex(low), lash: hex('#2a1626'), lid: lid.base, lidLine: lid.line })

const critterCoat = ramp('#f2a65f', '#7a3d22'), catCoat = ramp('#aaa5c4', '#4a4466'), dogCoat = ramp('#d79d5e', '#6b3f22'), botShell = ramp('#c8d2e2', '#4a5670')

export const LOOKS: Record<PetKind, Look> = {
  critter: { coat: critterCoat, belly: ramp('#fff2db', '#a0704a'), detail: ramp('#62c46c', '#24603a'), extra: ramp('#8bdc78', '#24603a'),
    eyes: anime('#4a2414', '#b0642a', '#f0b456', critterCoat), ink: hex('#5a2a1c'), cheek: hex('#ff7f8e'), mouth: 'smile' },
  cat: { coat: catCoat, belly: ramp('#f7f4fb', '#6a6488'), detail: ramp('#f5a3be', '#8a4466'), extra: ramp('#8a84a8', '#4a4466'),
    eyes: anime('#12442c', '#2f9c5c', '#a6e878', catCoat), ink: hex('#3a3050'), cheek: hex('#ff8fb0'), mouth: 'cat' },
  dog: { coat: dogCoat, belly: ramp('#fbf0dc', '#9a6a40'), detail: ramp('#8c5634', '#4a2814'), extra: ramp('#e5484d', '#7a1a26'),
    eyes: anime('#2a160c', '#7a4a26', '#d89a56', dogCoat), ink: hex('#4a2814'), cheek: hex('#ff8a8a'), mouth: 'smile' },
  robot: { coat: botShell, belly: ramp('#e6ecf5', '#5a6680'), detail: ramp('#5fe0d4', '#1e6a72'), extra: ramp('#ffcf4a', '#8a5a10'),
    eyes: { kind: 'led', led: hex('#6ff5e8'), dim: hex('#2fb0b8') }, ink: hex('#6ff5e8'), cheek: hex('#ff7fb0'), mouth: 'smile' },
}

const PINK = ramp('#ff7fb0'), INNER_EAR = ramp('#ffc1a0'), SCREEN = ramp('#1c2340', '#0c1020'), NOSE = ramp('#3a2018', '#1a0c08'), GOLD = ramp('#ffd25a', '#8a5a10')
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** A rounded rectangle, for the robot's screen and shell. */
function rounded(cx: number, cy: number, rx: number, ry: number, angle = 0): Shape {
  const c = Math.cos(angle), s = Math.sin(angle), r = Math.max(rx, ry)
  return {
    cx, cy, rx, ry,
    box: { x0: Math.floor(cx - r - 1), y0: Math.floor(cy - r - 1), x1: Math.ceil(cx + r + 1), y1: Math.ceil(cy + r + 1) },
    inside: (x, y) => {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy
      const u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry
      return u ** 4 + v ** 4 <= 1
    },
  }
}

/**
 * Draws the pet with its feet at (pose.x, floor - lift). Returns where its head is, for props such as the hand.
 */
export function drawPet(r: Raster, kind: PetKind, p: Pose, floor: number, t = 0) {
  const L = LOOKS[kind]
  const ky = 1 - p.squash * 0.35, kx = 1 + p.squash * 0.25
  const bob = p.step === null ? 0 : Math.abs(Math.sin(p.step)) * 2
  const ax = p.x, ay = floor - p.lift - bob
  const cl = Math.cos(p.lean), sl = Math.sin(p.lean)
  /** Rig point (x right, y up from the feet) to the stage. */
  const at = (x: number, y: number): [number, number] => {
    const sx = x * kx, sy = -y * ky
    return [ax + sx * cl - sy * sl, ay + sx * sl + sy * cl]
  }
  const lie = p.lie
  const body = { x: 0, y: lerp(24, 15, lie), rx: lerp(25, 34, lie), ry: lerp(22, 15, lie) }
  const head = { x: lerp(0, -4, lie), y: lerp(64, 38, lie), rx: 36, ry: 31 }
  const tilt = p.tilt + p.lean + lie * 0.12
  const [hx, hy] = at(head.x, head.y)
  /** Head point: offset from the head centre, turned with the head. */
  const onHead = (x: number, y: number): [number, number] => {
    const c = Math.cos(tilt), s = Math.sin(tilt), dx = x * kx, dy = -y * ky
    return [hx + dx * c - dy * s, hy + dx * s + dy * c]
  }
  const E = (cx: number, cy: number, rx: number, ry: number, a = 0) => ellipse(cx, cy, rx * kx, ry * ky, a)

  // Behind the body: tail, back feet, ears that sit behind the head.
  tail(r, kind, L, at, p, lie, t)
  const lift = (side: number) => (p.step === null ? 0 : Math.max(0, Math.sin(p.step) * side) * 5)
  if (lie < 0.6) for (const side of [-1, 1]) {
    const [fx, fy] = at(side * 14, 5 + lift(side))
    r.shape(E(fx, fy, 10, 6.5), kind === 'robot' ? L.extra : L.coat)
  }
  const [bx, by] = at(body.x, body.y)
  r.shape(kind === 'robot' ? rounded(bx, by, body.rx * kx, body.ry * ky, p.lean) : E(bx, by, body.rx, body.ry, p.lean), L.coat)
  const [px, py] = at(0, body.y - 3)
  if (kind === 'robot') {
    r.shape(rounded(px, py, 14 * kx, 10 * ky, p.lean), L.belly)
    for (const [dx, c] of [[-6, L.detail], [0, L.extra], [6, PINK]] as const) {
      const [qx, qy] = at(dx, body.y - 4)
      r.shape(ellipse(qx, qy, 2.4, 2.4), c)
    }
  } else {
    r.shape(E(px, py, lerp(16, 22, lie), lerp(15, 9, lie), p.lean), L.belly, { clip: true })
  }
  if (kind === 'dog') {   // collar with a tag
    const [cx, cy] = at(0, lerp(40, 28, lie))
    r.shape(E(cx, cy, 20, 4, p.lean), L.extra)
    r.shape(ellipse(cx + 1, cy + 5, 3, 3), GOLD)
  }

  backEars(r, kind, L, onHead, p, tilt, kx, ky)
  // Head.
  r.shape(kind === 'robot' ? rounded(hx, hy, head.rx * kx, head.ry * ky * 0.95, tilt) : E(hx, hy, head.rx, head.ry, tilt), L.coat, { shadow: 0.35 })
  frontOfHead(r, kind, L, onHead, p, tilt, kx, ky, t)

  // Face.
  const lx = p.look * 4
  const eyeY = kind === 'robot' ? 2 : 1
  const eyeX = kind === 'robot' ? 12 : 14
  for (const side of [-1, 1] as const) {
    const [ex, ey] = onHead(side * eyeX + lx, eyeY)
    eye(r, ex, ey, p.eyes, L.eyes, side, Math.round(p.look * 1.5))
    if (p.blush || kind === 'critter') {
      const [cx, cy] = onHead(side * 21 + lx, -9)
      blush(r, cx, cy, L.cheek)
    }
  }
  if (kind === 'cat') {   // nose and whiskers
    const [nx, ny] = onHead(lx, -7)
    r.grid(['kkk', '.k.'], { k: hex('#e5708f') }, nx - 1, ny)
    for (const side of [-1, 1]) for (const dy of [-1, 2]) {
      const [a1, a2] = onHead(side * 29 + lx * 0.5, -8 - dy), [b1, b2] = onHead(side * 41, -6 - dy * 2.2)
      r.line(a1, a2, b1, b2, L.coat.line)
    }
  }
  if (kind === 'dog') {   // muzzle and nose
    const [mx, my] = onHead(lx * 0.8, -12)
    r.shape(ellipse(mx, my, 12 * kx, 8 * ky, tilt), L.belly, { shadow: 0.2 })
    const [nx, ny] = onHead(lx, -8)
    r.shape(ellipse(nx, ny, 4, 2.6), NOSE)
    r.set(nx - 1, ny - 1, hex('#ffffff'))
  }
  if (p.mouth) {
    const m = p.mouth === 'smile' ? L.mouth : p.mouth
    const [mx, my] = onHead(lx, kind === 'dog' ? -12 : kind === 'robot' ? -8 : -10)
    mouth(r, mx, my, m, L.ink)
  }

  // Front paws, in front of everything.
  for (const side of [-1, 1]) {
    const x = lerp(lerp(13, 29, lie), 30, p.paws), y = lerp(lerp(13, 6, lie), 50, p.paws)
    const [fx, fy] = at(side * x, y)
    r.shape(E(fx, fy, 7.5, 6.5), kind === 'robot' ? L.extra : L.coat)
  }
  const top = onHead(0, head.ry + 2)
  return { headX: hx, headY: hy, topX: top[0], topY: top[1], w: (head.rx + 6) * 2 * kx }
}

type At = (x: number, y: number) => [number, number]

function tail(r: Raster, kind: PetKind, L: Look, at: At, p: Pose, lie: number, t: number) {
  const a = p.tail
  if (kind === 'robot') {   // a little spring with a light
    const [x0, y0] = at(22, 12), [x1, y1] = at(30 + Math.sin(a) * 6, 24 + Math.cos(a) * 3)
    r.shape(capsule(x0, y0, x1, y1, 2), L.coat)
    r.shape(ellipse(x1, y1, 3.2, 3.2), (Math.floor(t / 600) % 2 ? L.detail : L.extra))
    return
  }
  if (kind === 'cat') {   // long and curled
    let [x, y] = at(20, 8)
    const pts: [number, number][] = [[x, y]]
    for (let i = 1; i <= 5; i++) {
      const ang = -0.2 - i * 0.32 + a * (i / 5)
      ;[x, y] = [x + Math.cos(ang) * 8, y + Math.sin(ang) * 8]
      pts.push([x, y])
    }
    for (let i = 1; i < pts.length; i++) r.shape(capsule(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], 4), i === pts.length - 1 ? L.extra : L.coat, { noLine: true })
    return
  }
  if (kind === 'dog') {
    const [x0, y0] = at(20, 14), ang = -1.0 + a
    r.shape(capsule(x0, y0, x0 + Math.cos(ang) * 14, y0 + Math.sin(ang) * 14, 4.5), L.coat)
    return
  }
  // Leaf critter: a stalk and a big leaf.
  const [x0, y0] = at(lerp(20, 26, lie), 12), ang = -0.7 + a
  const [x1, y1] = [x0 + Math.cos(ang) * 12, y0 + Math.sin(ang) * 12]
  r.shape(capsule(x0, y0, x1, y1, 3), L.coat)
  const leaf = ellipse(x1 + Math.cos(ang) * 9, y1 + Math.sin(ang) * 9, 11, 6.5, ang)
  r.shape(leaf, L.detail)
  r.line(x1, y1, x1 + Math.cos(ang) * 16, y1 + Math.sin(ang) * 16, L.detail.line)
}

type OnHead = (x: number, y: number) => [number, number]

function backEars(r: Raster, kind: PetKind, L: Look, h: OnHead, p: Pose, tilt: number, kx: number, ky: number) {
  const flat = p.ears
  if (kind === 'cat') {
    for (const side of [-1, 1]) {
      const spread = 1 + Math.max(0, flat) * 0.5
      const tip = h(side * (24 + flat * 8), 40 - flat * 12 + Math.min(0, flat) * -4)
      const a = h(side * 8 * spread, 22), b = h(side * 33, 12 - flat * 4)
      r.shape(poly([a, tip, b]), L.coat)
      const ia = h(side * 13 * spread, 22), itp = h(side * (24 + flat * 8) * 0.95, 34 - flat * 11), ib = h(side * 29, 16 - flat * 3)
      r.shape(poly([ia, itp, ib]), L.detail, { flat: true, noLine: true })
    }
  } else if (kind === 'critter') {
    for (const side of [-1, 1]) {
      const [x, y] = h(side * (24 + flat * 6), 26 - flat * 6)
      r.shape(ellipse(x, y, 9 * kx, 11 * ky, tilt + side * (0.35 + flat * 0.5)), L.coat)
      r.shape(ellipse(x, y + 1, 5 * kx, 7 * ky, tilt + side * (0.35 + flat * 0.5)), INNER_EAR, { flat: true, noLine: true })
    }
    // Sprout on the head.
    const [sx, sy] = h(2, 30), sway = Math.sin(p.tail * 2) * 0.3
    const [tx, ty] = [sx + Math.sin(sway) * 8, sy - Math.cos(sway) * 10]
    r.line(sx, sy, tx, ty, L.detail.line)
    r.shape(ellipse(tx - 6, ty, 7, 3.6, -0.4 + sway), L.extra)
    r.shape(ellipse(tx + 5, ty - 2, 6, 3.2, 0.5 + sway), L.detail)
  } else if (kind === 'robot') {
    const [sx, sy] = h(0, 30), [tx, ty] = h(Math.sin(p.tail) * 4, 44 - flat * 6)
    r.shape(capsule(sx, sy, tx, ty, 1.6), L.coat)
  }
}

function frontOfHead(r: Raster, kind: PetKind, L: Look, h: OnHead, p: Pose, tilt: number, kx: number, ky: number, t: number) {
  const flat = p.ears
  if (kind === 'dog') {   // floppy ears hanging at the sides, and a patch over one eye
    const [px, py] = h(15, 4)
    r.shape(ellipse(px, py, 9 * kx, 8 * ky, tilt), L.detail, { clip: true, noLine: true, flat: true })
    for (const side of [-1, 1]) {
      const [x, y] = h(side * (34 + flat * 3), -6 - flat * 3)
      r.shape(ellipse(x, y, 8 * kx, 15 * ky, tilt - side * (0.18 - flat * 0.5)), L.detail)
    }
  } else if (kind === 'cat') {   // forehead stripes
    for (const dx of [-6, 0, 6]) {
      const [a, b] = h(dx, 29), [c, d] = h(dx * 0.8, 21)
      r.line(a, b, c, d, L.extra.base)
    }
  } else if (kind === 'robot') {
    const [sx, sy] = h(0, -2)
    r.shape(rounded(sx, sy, 27 * kx, 19 * ky, tilt), SCREEN, { flat: true })
    for (let x = -22; x <= 22; x += 4) { const [a, b] = h(x, 12); r.set(a, b, hex('#28345a')) }   // screen scanline glint
    for (const side of [-1, 1]) {
      const [bx, by] = h(side * 37, 0)
      r.shape(ellipse(bx, by, 4.5, 6.5, tilt), L.detail)
    }
    const [ax, ay] = h(Math.sin(p.tail) * 4, 46 - flat * 6)
    r.shape(ellipse(ax, ay, 3.8, 3.8), Math.floor(t / 700) % 2 ? L.extra : PINK)
  }
}
