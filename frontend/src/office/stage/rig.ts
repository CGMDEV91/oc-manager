/**
 * The pets of the care window: puppy-like animals seen in three quarters, with a muzzle, four legs and a tail, built
 * from shaded parts and moved by a pose made of numbers, so every species gets every action. Original designs.
 *
 * Rig space: x towards where it faces, y up from the floor. Three body layouts (sitting, standing to walk and lying
 * down) are blended by the pose, so it can sit, run and lie down smoothly.
 */
import type { PetKind } from '../petArt'
import { blush, eye, mouth, type EyeStyle, type Eyes, type Mouth } from './face'
import { capsule, ellipse, hex, poly, ramp, Raster, tint, type Ramp, type Shape } from './raster'

export type Pose = {
  /** Where it stands on the stage and how high it is off the floor. */
  x: number; lift: number
  /** Squashed down (> 0) or stretched up (< 0). */
  squash: number
  /** Whole body tilt and extra head tilt, radians. */
  lean: number; tilt: number
  /** Where it looks: below 0 it faces left, otherwise right. */
  look: number
  /** Ears: -1 perked, 0 normal, 1 flat (being petted). */
  ears: number
  /** Tail angle, radians from its rest position. */
  tail: number
  /** Front paws: 0 down, 1 raised (begging, cheering). */
  paws: number
  /** Walking phase in radians, or null when it is not walking. */
  step: number | null
  /** 0 sitting, 1 lying down asleep. */
  lie: number
  eyes: Eyes; mouth: Mouth | null; blush: boolean
}

export const POSE: Pose = { x: 160, lift: 0, squash: 0, lean: 0, tilt: 0, look: 0, ears: 0, tail: 0, paws: 0, step: null, lie: 0, eyes: 'open', mouth: 'smile', blush: false }

type Look = {
  coat: Ramp; far: Ramp; belly: Ramp; detail: Ramp; extra: Ramp
  eyes: EyeStyle; ink: number; cheek: number; mouth: Mouth
}

const glossy = (top: string, mid: string, low: string, lid: Ramp): EyeStyle =>
  ({ kind: 'anime', top: hex(top), mid: hex(mid), low: hex(low), lash: hex('#1e1018'), lid: lid.base, lidLine: lid.line })
const farOf = (r: Ramp): Ramp => ({ hi: r.base, base: r.lo, lo: tint(r.lo, -0.15), line: r.line })

const critterCoat = ramp('#f2a65f', '#6a3420'), catCoat = ramp('#aaa5c4', '#3e3858'), dogCoat = ramp('#dba066', '#5e361c'), botShell = ramp('#c8d2e2', '#3e4a64')

export const LOOKS: Record<PetKind, Look> = {
  critter: { coat: critterCoat, far: farOf(critterCoat), belly: ramp('#fff2db', '#8a6040'), detail: ramp('#62c46c', '#24603a'), extra: ramp('#8bdc78', '#24603a'),
    eyes: glossy('#2a140a', '#7a3e1a', '#d08a3e', critterCoat), ink: hex('#5a2a1c'), cheek: hex('#ff7f8e'), mouth: 'smile' },
  cat: { coat: catCoat, far: farOf(catCoat), belly: ramp('#f7f4fb', '#5a5478'), detail: ramp('#f5a3be', '#8a4466'), extra: ramp('#8a84a8', '#3e3858'),
    eyes: glossy('#0e3a24', '#2a8a50', '#9adc6c', catCoat), ink: hex('#3a3050'), cheek: hex('#ff8fb0'), mouth: 'cat' },
  dog: { coat: dogCoat, far: farOf(dogCoat), belly: ramp('#fbf0dc', '#8a5a34'), detail: ramp('#8c5634', '#3e2010'), extra: ramp('#e5484d', '#6a1420'),
    eyes: glossy('#140a06', '#3a2010', '#8a5428', dogCoat), ink: hex('#3e2010'), cheek: hex('#ff8a8a'), mouth: 'smile' },
  robot: { coat: botShell, far: farOf(botShell), belly: ramp('#e6ecf5', '#4a5670'), detail: ramp('#5fe0d4', '#1e6a72'), extra: ramp('#ffcf4a', '#8a5a10'),
    eyes: { kind: 'led', led: hex('#6ff5e8'), dim: hex('#2fb0b8') }, ink: hex('#6ff5e8'), cheek: hex('#ff7fb0'), mouth: 'smile' },
}

const PINK = ramp('#ff7fb0'), INNER_EAR = ramp('#ffc1a0'), SCREEN = ramp('#1c2340', '#0c1020'), NOSE = ramp('#2a1610', '#120806'), GOLD = ramp('#ffd25a', '#8a5a10')
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** A body layout in rig space. Points are [x, y]; ellipses are [x, y, rx, ry, angle]. */
type Layout = {
  hip: number[]; torso: number[]; chest: number[]; head: number[]
  frontNear: number[]; frontFar: number[]   // [topX, topY, endX, endY]
  backNear: number[]; backFar: number[]
  tail: number[]                            // [x, y, angle]
}
const SIT: Layout = {
  hip: [-13, 15, 18, 15, 0], torso: [-4, 24, 16, 17, -0.35], chest: [4, 32, 14, 19, -0.3], head: [10, 64],
  frontNear: [9, 30, 13, 4], frontFar: [1, 30, 4, 4], backNear: [-6, 8, 4, 4], backFar: [-18, 8, -12, 4], tail: [-27, 12, 2.6],
}
const STAND: Layout = {
  hip: [-20, 30, 14, 13, 0], torso: [-4, 30, 26, 13, 0], chest: [12, 31, 15, 14, 0], head: [28, 52],
  frontNear: [16, 26, 18, 3], frontFar: [9, 26, 10, 4], backNear: [-18, 26, -20, 3], backFar: [-25, 26, -27, 4], tail: [-30, 36, 2.2],
}
const LIE: Layout = {
  hip: [-16, 12, 18, 11, 0], torso: [-2, 12, 26, 11, 0], chest: [8, 13, 17, 11, 0], head: [24, 26],
  frontNear: [16, 7, 40, 4], frontFar: [11, 8, 34, 5], backNear: [-12, 7, 2, 4], backFar: [-20, 7, -6, 5], tail: [-30, 8, 3.4],
}
const blend = (a: Layout, b: Layout, k: number): Layout => Object.fromEntries(
  (Object.keys(a) as (keyof Layout)[]).map((key) => [key, a[key].map((v, i) => lerp(v, b[key][i], k))]),
) as Layout

/** A rounded rectangle, for the robot. */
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

export const facing = (p: Pose) => (p.look < -0.05 ? -1 : 1)

/** The layout for a pose: sitting, walking or lying, with the front paws raised as asked. */
function layoutOf(p: Pose): Layout {
  const walking = p.step !== null ? 1 : 0
  const l = blend(blend(SIT, STAND, walking), LIE, p.lie)
  const up = p.paws * (1 - p.lie)
  if (up > 0) {   // front paws raised forward, the body leaning back a little
    l.frontNear = [l.frontNear[0], l.frontNear[1] + 4 * up, lerp(l.frontNear[2], l.frontNear[0] + 14, up), lerp(l.frontNear[3], l.frontNear[1] + 16, up)]
    l.frontFar = [l.frontFar[0], l.frontFar[1] + 4 * up, lerp(l.frontFar[2], l.frontFar[0] + 12, up), lerp(l.frontFar[3], l.frontFar[1] + 20, up)]
    l.chest = [l.chest[0] - 2 * up, l.chest[1] + 6 * up, l.chest[2], l.chest[3] + 2 * up, l.chest[4] + 0.25 * up]
    l.torso = [l.torso[0], l.torso[1] + 3 * up, l.torso[2], l.torso[3], l.torso[4] + 0.2 * up]
    l.head = [l.head[0] - 3 * up, l.head[1] + 8 * up]
  }
  return l
}

/** Where the head is on the stage, for the hand and the hearts. */
export function headAt(p: Pose, floor: number) {
  const l = layoutOf(p), f = facing(p), ky = (1 - p.squash * 0.35) * SCALE, kx = (1 + p.squash * 0.25) * SCALE
  const x = p.x + l.head[0] * f * kx, y = floor - p.lift - l.head[1] * ky
  return { x, y, top: y - 24 * ky }
}

const HEAD_RX = 22, HEAD_RY = 19
/** Rig units to stage pixels: about 95 px tall sitting. */
export const SCALE = 1.45

/** Draws the pet. Returns where its head is. */
export function drawPet(r: Raster, kind: PetKind, p: Pose, floor: number, t = 0) {
  const L = LOOKS[kind]
  const f = facing(p)
  const ky = (1 - p.squash * 0.35) * SCALE, kx = (1 + p.squash * 0.25) * SCALE
  const bob = p.step === null ? 0 : Math.abs(Math.sin(p.step)) * 2
  const ax = p.x, ay = floor - p.lift - bob
  const cl = Math.cos(p.lean * f), sl = Math.sin(p.lean * f)
  /** Rig point to the stage. */
  const at = (x: number, y: number): [number, number] => {
    const sx = x * f * kx, sy = -y * ky
    return [ax + sx * cl - sy * sl, ay + sx * sl + sy * cl]
  }
  /** An ellipse in rig space, [x, y, rx, ry, angle counter clockwise from forward]. */
  const E = (e: number[], ramp_: Ramp, o = {}) => {
    const [x, y] = at(e[0], e[1]), a = e[4] ?? 0
    r.shape(ellipse(x, y, e[2] * kx, e[3] * ky, (f > 0 ? -a : a) + p.lean * f), ramp_, o)
  }
  const robot = kind === 'robot'
  const l = layoutOf(p)
  const swing = (side: number) => (p.step === null ? 0 : Math.sin(p.step + side) * 7)
  const lift = (side: number) => (p.step === null ? 0 : Math.max(0, Math.cos(p.step + side)) * 3)
  const leg = (seg: number[], ramp_: Ramp, side: number, width: number, paw: boolean) => {
    const [tx, ty] = at(seg[0], seg[1]), [ex, ey] = at(seg[2] + swing(side), seg[3] + lift(side))
    r.shape(capsule(tx, ty, ex, ey, width * kx), ramp_, { shadow: 0.35 })
    if (paw) r.shape(ellipse(ex + f * 2, ey, 6.5 * kx, 4 * ky), robot ? L.extra : ramp_, { shadow: 0.3 })
  }

  // Far side first: tail, far legs, far ear.
  tail(r, kind, L, at, l.tail, p, t)
  leg(l.backFar, L.far, Math.PI, 5, true)
  leg(l.frontFar, L.far, 0, 4.6, true)

  // Body.
  E(l.hip, L.coat)
  if (robot) {
    const [x, y] = at(l.torso[0], l.torso[1])
    r.shape(rounded(x, y, l.torso[2] * kx, l.torso[3] * ky, p.lean * f), L.coat)
  } else E(l.torso, L.coat, { noLine: true })
  E(l.chest, L.coat, { noLine: true })
  const belly = [l.chest[0] + 4, l.chest[1] - 3, l.chest[2] * 0.6, l.chest[3] * 0.75, l.chest[4]]
  E(belly, L.belly, { clip: true, noLine: true })
  if (kind === 'dog') {   // collar with a tag, where the neck meets the chest
    const nx = lerp(l.chest[0], l.head[0], 0.45), ny = lerp(l.chest[1] + l.chest[3] * 0.7, l.head[1] - HEAD_RY, 0.4)
    E([nx, ny, 11, 3.5, 1.3], L.extra)
    const [tx, ty] = at(nx + 3, ny - 5)
    r.shape(ellipse(tx, ty, 3, 3), GOLD)
  }
  leg(l.backNear, L.coat, 0, 5.5, true)
  leg(l.frontNear, L.coat, Math.PI, 5, true)

  // Head, turned with the tilt.
  const [hx, hy] = at(l.head[0], l.head[1])
  const tilt = p.tilt * f + p.lean * f
  const onHead = (x: number, y: number): [number, number] => {
    const c = Math.cos(tilt), s = Math.sin(tilt), dx = x * f * kx, dy = -y * ky
    return [hx + dx * c - dy * s, hy + dx * s + dy * c]
  }
  ears(r, kind, L, onHead, p, f, kx, ky, tilt, false, t)
  r.shape(robot ? rounded(hx, hy, HEAD_RX * kx, HEAD_RY * ky, tilt) : ellipse(hx, hy, HEAD_RX * kx, HEAD_RY * ky, tilt), L.coat, { shadow: 0.35 })

  // Face, turned three quarters towards where it faces.
  const lk = 1.5
  if (robot) {
    const [sx, sy] = onHead(6, -1)
    r.shape(rounded(sx, sy, 17 * kx, 12 * ky, tilt), SCREEN, { flat: true })
    for (let x = -12; x <= 18; x += 4) { const [a, b] = onHead(x, 8); r.set(a, b, hex('#28345a')) }
  } else {
    // Muzzle: the coat lighter around the nose, longer for the dog.
    const long = kind === 'dog' ? 1.25 : kind === 'cat' ? 0.8 : 0.9
    const [mx, my] = onHead(13 * long, -8)
    r.shape(ellipse(mx, my, 10 * long * kx, 7 * ky, tilt), L.belly, { shadow: 0.25 })
    const [nx, ny] = onHead(13 * long + 7 * long, -5)
    r.shape(ellipse(nx, ny, kind === 'cat' ? 2.2 : 3.6, kind === 'cat' ? 1.6 : 2.6), kind === 'cat' ? PINK : NOSE, { flat: kind === 'cat' })
    r.set(nx - 1, ny - 1, hex('#ffffff'))
  }
  const eyeAt = robot ? [[-1, 2], [13, 2]] : [[-5, 4], [11, 4]]
  eyeAt.forEach(([x, y], i) => {
    const [ex, ey] = onHead(x, y)
    eye(r, ex, ey, p.eyes, L.eyes, (i === 0 ? -1 : 1) * f as -1 | 1, Math.round(lk * f))
  })
  if (p.blush || kind === 'critter') {
    const [cx, cy] = onHead(robot ? 16 : 4, robot ? -6 : -6)
    blush(r, cx, cy, L.cheek)
  }
  if (kind === 'cat') {   // whiskers from the muzzle
    for (const dy of [-1, 2]) {
      const [a1, a2] = onHead(18, -8 - dy), [b1, b2] = onHead(32, -6 - dy * 2.2)
      r.line(a1, a2, b1, b2, L.coat.line)
    }
  }
  if (p.mouth) {
    const m = p.mouth === 'smile' ? L.mouth : p.mouth
    const [mx, my] = robot ? onHead(6, -7) : onHead(kind === 'dog' ? 16 : 13, -12)
    mouth(r, mx, my, m, L.ink)
  }
  ears(r, kind, L, onHead, p, f, kx, ky, tilt, true, t)
  return { headX: hx, headY: hy }
}

type At = (x: number, y: number) => [number, number]

function tail(r: Raster, kind: PetKind, L: Look, at: At, base: number[], p: Pose, t: number) {
  const a = base[2] + p.tail
  const [bx, by] = [base[0], base[1]]
  const along = (d: number, extra = 0): [number, number] => [bx + Math.cos(a + extra) * d, by + Math.sin(a + extra) * d]
  if (kind === 'robot') {   // a little spring with a light
    const [x0, y0] = at(bx, by), [x1, y1] = at(...along(12))
    r.shape(capsule(x0, y0, x1, y1, 2), L.coat)
    r.shape(ellipse(x1, y1, 3.2, 3.2), Math.floor(t / 600) % 2 ? L.detail : L.extra)
    return
  }
  if (kind === 'cat') {   // long, curling at the tip
    let pt: [number, number] = [bx, by]
    for (let i = 1; i <= 6; i++) {
      const next: [number, number] = [pt[0] + Math.cos(a - 0.85 + i * 0.32) * 7, pt[1] + Math.sin(a - 0.85 + i * 0.32) * 7]
      const [x0, y0] = at(...pt), [x1, y1] = at(...next)
      r.shape(capsule(x0, y0, x1, y1, 3.6), i === 6 ? L.extra : L.coat, { noLine: true })
      pt = next
    }
    return
  }
  if (kind === 'dog') {
    const [x0, y0] = at(bx, by), [x1, y1] = at(...along(15))
    r.shape(capsule(x0, y0, x1, y1, 4.2), L.coat)
    return
  }
  // Leaf critter: a stalk and a big leaf.
  const [x0, y0] = at(bx, by), [x1, y1] = at(...along(10)), [x2, y2] = at(...along(20))
  r.shape(capsule(x0, y0, x1, y1, 3), L.coat)
  r.shape(ellipse((x1 + x2) / 2, (y1 + y2) / 2, 10, 6, Math.atan2(y2 - y1, x2 - x1)), L.detail)
  r.line(x1, y1, x2, y2, L.detail.line)
}

type OnHead = (x: number, y: number) => [number, number]

function ears(r: Raster, kind: PetKind, L: Look, h: OnHead, p: Pose, f: number, kx: number, ky: number, tilt: number, near: boolean, t: number) {
  const flat = p.ears
  // The near ear is on the back of the head (towards the viewer's side of the skull), the far one on the front.
  const side = near ? -1 : 1
  if (kind === 'dog') {   // soft floppy ears hanging down
    const [x, y] = h(side > 0 ? 6 : -12 - flat * 3, 6 - flat * 4)
    const a = tilt + f * (side > 0 ? -0.15 : 0.35 + flat * 0.4)
    r.shape(ellipse(x, y, 7.5 * kx, 14 * ky, a), near ? L.detail : farOf(L.detail))
  } else if (kind === 'cat') {
    const baseX = side > 0 ? 6 : -10, tip = h(baseX + (side > 0 ? 3 : -2) - flat * 6, 27 - flat * 9)
    const a = h(baseX - 7, 13), b = h(baseX + 7, 15)
    r.shape(poly([a, tip, b]), near ? L.coat : L.far)
    if (near || flat < 0.5) {
      const ia = h(baseX - 4, 15), itp = h(baseX + (side > 0 ? 3 : -2) - flat * 6, 23 - flat * 8), ib = h(baseX + 4, 16)
      r.shape(poly([ia, itp, ib]), L.detail, { flat: true, noLine: true })
    }
  } else if (kind === 'critter') {
    const [x, y] = h(side > 0 ? 8 : -12 - flat * 4, 17 - flat * 5)
    r.shape(ellipse(x, y, 7 * kx, 9 * ky, tilt + f * (side > 0 ? -0.3 : 0.4 + flat * 0.6)), near ? L.coat : L.far)
    if (near) {
      r.shape(ellipse(x, y + 1, 3.5 * kx, 5.5 * ky, tilt + f * (0.4 + flat * 0.6)), INNER_EAR, { flat: true, noLine: true })
      const [sx, sy] = h(0, 19), sway = Math.sin(p.tail * 2) * 0.3   // sprout
      const [tx, ty] = [sx + Math.sin(sway) * 7, sy - Math.cos(sway) * 9]
      r.line(sx, sy, tx, ty, L.detail.line)
      r.shape(ellipse(tx - 5, ty, 6, 3.2, -0.4 + sway), L.extra)
      r.shape(ellipse(tx + 4, ty - 2, 5, 2.8, 0.5 + sway), L.detail)
    }
  } else if (kind === 'robot') {
    if (!near) {
      const [sx, sy] = h(0, 18), [tx, ty] = h(Math.sin(p.tail) * 3, 29 - flat * 5)
      r.shape(capsule(sx, sy, tx, ty, 1.6), L.coat)
      r.shape(ellipse(tx, ty, 3.4, 3.4), Math.floor(t / 700) % 2 ? L.extra : PINK)
    } else {
      const [bx, by] = h(-19, 2)
      r.shape(ellipse(bx, by, 4.5, 6, tilt), L.detail)
    }
  }
}
