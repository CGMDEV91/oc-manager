/**
 * Minigames behind Play. Each one is a small state machine: `step` moves it on by `dt` milliseconds with the player's
 * input, `view` says what the stage shows. Only a finished game counts as a play round (the server is told once, at
 * the end), so stopping half way costs nothing.
 */
import type { PetKind } from '../petArt'
import type { PetStatus } from '../petCare'
import type { Prop } from './props'
import type { Pose } from './rig'
import { FLOOR } from './scene'
import { BAG_X, CX, headTop, headX, pose, type View } from './timeline'

export type GameId = 'fetch' | 'hide' | 'bubbles'
export const GAMES: { id: GameId; title: string; blurb: string; icon: string }[] = [
  { id: 'fetch', title: 'Fetch', blurb: 'Throw the ball and it brings it back. 3 throws.', icon: '🎾' },
  { id: 'hide', title: 'Hide and seek', blurb: 'It hides in a box and the boxes shuffle. Find it. 3 rounds.', icon: '📦' },
  { id: 'bubbles', title: 'Bubbles', blurb: 'Blow bubbles and watch it jump to catch them. 15 seconds.', icon: '🫧' },
]

/** A click on the stage (in stage pixels) or a key: left, right, or act (Enter or Space). */
export type Input = { click?: { x: number; y: number }; key?: 'left' | 'right' | 'act' }
type Base = { kind: PetKind; status: PetStatus | null; hour: number; t: number }

export type Game = FetchState | HideState | BubbleState
type Common = { tired: boolean; fast: boolean; time: number; done: boolean; rand: () => number }

/** A small seeded random generator, so games can be replayed in tests. */
export function random(seed: number) {
  let s = seed >>> 0 || 1
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32 }
}

export function startGame(id: GameId, o: { seed: number; tired: boolean; reduced: boolean }): Game {
  const common: Common = { tired: o.tired, fast: o.reduced, time: 0, done: false, rand: random(o.seed) }
  if (id === 'fetch') return { id, ...common, phase: 'aim', phaseT: 0, throws: 0, aim: 240, petX: CX, from: CX, target: CX, ball: { x: CX, y: FLOOR - 7 } }
  if (id === 'hide') {
    const st: HideState = { id, ...common, phase: 'show', phaseT: 0, round: 0, found: 0, slots: [0, 1, 2], petBox: 1, swaps: [], choice: 1, picked: null }
    st.petBox = Math.floor(st.rand() * 3)
    return st
  }
  return { id, ...common, left: BUBBLE_TIME, bubbles: [], caught: 0, petX: CX, jumpT: -1, auto: 1200, aim: CX }
}

export function stepGame(g: Game, dt: number, input: Input = {}): Game {
  if (g.done) return g
  g.time += dt
  if (g.id === 'fetch') stepFetch(g, dt, input)
  else if (g.id === 'hide') stepHide(g, dt, input)
  else stepBubbles(g, dt, input)
  return g
}

export function gameView(g: Game, base: Base): View & { hint: string } {
  const v = g.id === 'fetch' ? fetchView(g, base.t) : g.id === 'hide' ? hideView(g, base.t) : bubblesView(g, base.t)
  return { ...base, asleep: false, ...v, props: g.id === 'hide' ? v.props : [{ k: 'bag', x: BAG_X, y: FLOOR }, ...v.props] }
}

/** What the player did, for the message at the end. */
export function gameResult(g: Game): string {
  if (g.id === 'fetch') return 'Three good throws. It loved it.'
  if (g.id === 'hide') return `You found it ${g.found} of 3 times.`
  return g.caught === 1 ? 'It caught 1 bubble.' : `It caught ${g.caught} bubbles.`
}

const speedOf = (g: Common) => (g.tired ? 0.09 : 0.17) * (g.fast ? 6 : 1)   // px per ms
const tiredProps = (g: Common, p: Pose): Prop[] => (g.tired ? [{ k: 'sweat', x: headX(p) + 22, y: headTop(p) + 16 }] : [])
const clampX = (x: number) => Math.max(36, Math.min(288, x))
const runPose = (g: Common, x: number, dir: number, t: number, over: Partial<Pose> = {}) => pose({
  x, step: g.fast ? null : t / (g.tired ? 110 : 70), look: dir * 0.8, lean: dir * (g.tired ? 0.04 : 0.09),
  eyes: g.tired ? 'droopy' : 'sparkle', mouth: g.tired ? 'tongue' : 'open', tail: Math.sin(t / 80) * 0.5, ...over,
})

// Fetch ---------------------------------------------------------------------------------------------------------------

type FetchState = Common & {
  id: 'fetch'; phase: 'aim' | 'throw' | 'run' | 'back' | 'cheer'; phaseT: number; throws: number; aim: number
  petX: number; from: number; target: number; ball: { x: number; y: number }
}
const THROW_MS = 700, CHEER_MS = 800

function stepFetch(g: FetchState, dt: number, input: Input) {
  g.phaseT += dt
  const move = (to: number) => {
    const d = to - g.petX, step = speedOf(g) * dt
    g.petX = Math.abs(d) <= step ? to : g.petX + Math.sign(d) * step
    return g.petX === to
  }
  switch (g.phase) {
    case 'aim': {
      if (input.key === 'left') g.aim = clampX(g.aim - 24)
      if (input.key === 'right') g.aim = clampX(g.aim + 24)
      const at = input.click && input.click.y > 110 ? clampX(input.click.x) : input.key === 'act' ? g.aim : null
      if (at !== null) { g.target = at; g.from = g.petX; g.phase = 'throw'; g.phaseT = 0 }
      return
    }
    case 'throw': {
      const k = Math.min(1, g.phaseT / (g.fast ? 120 : THROW_MS))
      g.ball = { x: g.from + (g.target - g.from) * k, y: FLOOR - 70 + k * 63 - Math.sin(k * Math.PI) * 60 }
      if (k >= 1) { g.phase = 'run'; g.phaseT = 0 }
      return
    }
    case 'run':
      if (move(g.target)) { g.phase = 'back'; g.phaseT = 0 }
      return
    case 'back':
      if (move(CX)) { g.phase = 'cheer'; g.phaseT = 0; g.throws++ }
      return
    case 'cheer':
      if (g.phaseT >= (g.fast ? 200 : CHEER_MS)) {
        if (g.throws >= 3) g.done = true
        else { g.phase = 'aim'; g.phaseT = 0 }
      }
  }
}

function fetchView(g: FetchState, t: number) {
  const left = 3 - g.throws
  if (g.phase === 'aim') {
    const p = pose({ x: g.petX, eyes: 'sparkle', mouth: 'open', paws: 0.4, tail: Math.sin(t / 90) * 0.5, look: Math.sign(g.aim - g.petX) * 0.5 })
    return { pet: p, props: [{ k: 'marker' as const, x: g.aim, y: FLOOR + 2 }, { k: 'ball' as const, x: g.petX + 26, y: FLOOR - 30, spin: 0 }, ...tiredProps(g, p)],
      hint: `Click on the floor to throw the ball, or use the arrows and Enter. ${left} ${left === 1 ? 'throw' : 'throws'} left.` }
  }
  if (g.phase === 'throw') {
    const p = pose({ x: g.petX, eyes: 'sparkle', mouth: 'o', look: Math.sign(g.target - g.petX) * 0.8, tilt: -0.06 })
    return { pet: p, props: [{ k: 'ball' as const, x: g.ball.x, y: g.ball.y, spin: g.phaseT / 50 }], hint: 'There it goes!' }
  }
  if (g.phase === 'run') {
    const dir = Math.sign(g.target - g.petX) || 1
    const p = runPose(g, g.petX, dir, t)
    return { pet: p, props: [{ k: 'ball' as const, x: g.target, y: FLOOR - 7, spin: 0 }, ...tiredProps(g, p)], hint: 'Go get it!' }
  }
  if (g.phase === 'back') {
    const dir = Math.sign(CX - g.petX) || 1
    const p = runPose(g, g.petX, dir, t, { mouth: 'chewB' })
    return { pet: p, props: [{ k: 'ball' as const, x: g.petX + dir * 6, y: headTop(p) + 52, spin: 0 }, ...tiredProps(g, p)], hint: 'Bringing it back...' }
  }
  const k = g.phaseT / CHEER_MS
  const p = pose({ x: g.petX, eyes: 'happy', mouth: 'open', blush: true, paws: 1, lift: g.fast ? 0 : Math.sin(Math.min(1, k * 2) * Math.PI) * 14, tail: Math.sin(t / 70) * 0.5 })
  return { pet: p, props: [{ k: 'ball' as const, x: g.petX + 30, y: FLOOR - 7, spin: 0 }, { k: 'heart' as const, x: g.petX - 10, y: headTop(p) - 8 - k * 20 }, { k: 'heart' as const, x: g.petX + 14, y: headTop(p) - 14 - k * 16 }], hint: 'Good catch!' }
}

// Hide and seek -------------------------------------------------------------------------------------------------------

type HideState = Common & {
  id: 'hide'; phase: 'show' | 'hide' | 'shuffle' | 'pick' | 'reveal'; phaseT: number; round: number; found: number
  /** slots[box] = which of the three places a box is in. */
  slots: number[]; petBox: number; swaps: [number, number][]; choice: number; picked: number | null
}
export const SLOT_X = [88, 160, 232]
const SHOW_MS = 900, HIDE_MS = 700, SWAP_MS = 520, REVEAL_MS = 1800

function stepHide(g: HideState, dt: number, input: Input) {
  g.phaseT += dt
  const swapMs = g.fast ? 260 : SWAP_MS
  switch (g.phase) {
    case 'show':
      if (g.phaseT >= SHOW_MS) { g.phase = 'hide'; g.phaseT = 0 }
      return
    case 'hide':
      if (g.phaseT >= HIDE_MS) {
        g.phase = 'shuffle'; g.phaseT = 0
        g.swaps = Array.from({ length: 3 + g.round * 2 }, () => {
          const a = Math.floor(g.rand() * 3), b = (a + 1 + Math.floor(g.rand() * 2)) % 3
          return [a, b] as [number, number]
        })
      }
      return
    case 'shuffle': {
      if (g.phaseT >= swapMs * g.swaps.length) {
        // Apply the swaps for good: each one exchanges the boxes in two places.
        for (const [a, b] of g.swaps) {
          const ia = g.slots.indexOf(a), ib = g.slots.indexOf(b)
          g.slots[ia] = b; g.slots[ib] = a
        }
        g.swaps = []
        g.phase = 'pick'; g.phaseT = 0; g.choice = 1
      }
      return
    }
    case 'pick': {
      if (input.key === 'left') g.choice = Math.max(0, g.choice - 1)
      if (input.key === 'right') g.choice = Math.min(2, g.choice + 1)
      let slot: number | null = input.key === 'act' ? g.choice : null
      if (input.click && input.click.y > FLOOR - 60) {
        const hit = SLOT_X.findIndex((x) => Math.abs(input.click!.x - x) < 26)
        if (hit >= 0) slot = hit
      }
      if (slot !== null) {
        g.picked = g.slots.indexOf(slot)
        if (g.picked === g.petBox) g.found++
        g.phase = 'reveal'; g.phaseT = 0
      }
      return
    }
    case 'reveal':
      if (g.phaseT >= (g.fast ? 900 : REVEAL_MS)) {
        g.round++
        if (g.round >= 3) { g.done = true; return }
        g.phase = 'show'; g.phaseT = 0; g.picked = null
        g.petBox = Math.floor(g.rand() * 3)
      }
  }
}

/** Where each box is drawn now, moving during the shuffle. */
function boxXs(g: HideState): number[] {
  const slots = [...g.slots]
  if (g.phase !== 'shuffle') return slots.map((s) => SLOT_X[s])
  const swapMs = g.fast ? 260 : SWAP_MS
  const n = Math.min(g.swaps.length - 1, Math.floor(g.phaseT / swapMs)), k = Math.min(1, (g.phaseT % swapMs) / (swapMs * 0.8))
  for (let i = 0; i < n; i++) {
    const [a, b] = g.swaps[i], ia = slots.indexOf(a), ib = slots.indexOf(b)
    slots[ia] = b; slots[ib] = a
  }
  const [a, b] = g.swaps[n]
  const ease = g.fast ? 1 : k * k * (3 - 2 * k)
  return slots.map((s) => (s === a ? SLOT_X[a] + (SLOT_X[b] - SLOT_X[a]) * ease : s === b ? SLOT_X[b] + (SLOT_X[a] - SLOT_X[b]) * ease : SLOT_X[s]))
}

function hideView(g: HideState, t: number) {
  const xs = boxXs(g)
  const box = (i: number, over: Partial<Extract<Prop, { k: 'box' }>> = {}): Prop => ({ k: 'box', x: xs[i], ...over })
  const petX = xs[g.petBox]
  const round = `Round ${g.round + 1} of 3.`
  if (g.phase === 'show') {
    const p = pose({ x: petX, eyes: 'happy', mouth: 'open', blush: true, paws: 1, lift: Math.abs(Math.sin(t / 160)) * 8, tail: Math.sin(t / 80) * 0.5 })
    return { pet: p, petClip: FLOOR + 2, props: [0, 1, 2].map((i) => box(i, { open: i === g.petBox ? 1 : 0 })), hint: `${round} Watch which box it jumps into!` }
  }
  if (g.phase === 'hide') {
    const k = g.phaseT / HIDE_MS
    const lift = k < 0.4 ? Math.sin((k / 0.4) * Math.PI / 2) * 26 : 26 - ((k - 0.4) / 0.6) * 100
    const p = pose({ x: petX, eyes: 'happy', mouth: 'open', paws: 1, lift, squash: -0.1 })
    return { pet: p, petClip: FLOOR - 30, props: [0, 1, 2].map((i) => box(i, { open: i === g.petBox ? 1 - Math.max(0, k - 0.7) / 0.3 : 0 })), hint: `${round} Into the box!` }
  }
  if (g.phase === 'shuffle') {
    return { pet: null, props: [0, 1, 2].map((i) => box(i, { shake: g.fast ? 0 : Math.sin(t / 40) })), hint: `${round} Shuffling...` }
  }
  if (g.phase === 'pick') {
    const chosen = g.slots.indexOf(g.choice)
    return { pet: null, props: [0, 1, 2].map((i) => box(i, { pick: i === chosen, shake: i === g.petBox && !g.fast && t % 2400 < 200 ? Math.sin(t / 30) : 0 })),
      hint: `${round} Which box is it in? Click it, or use the arrows and Enter.` }
  }
  // Reveal.
  const right = g.picked === g.petBox
  const k = Math.min(1, g.phaseT / 600)
  const p = pose({ x: petX, lift: -70 + k * (right ? 86 : 72), eyes: right ? 'happy' : 'wince', mouth: 'open', blush: true, paws: right ? 1 : 0.4, tail: Math.sin(t / 70) * 0.5 })
  const props = [0, 1, 2].map((i) => box(i, { open: i === g.picked || (i === g.petBox && g.phaseT > 500) ? 1 : 0, shake: i === g.picked && !right && !g.fast && g.phaseT < 500 ? Math.sin(t / 25) * 2 : 0 }))
  const shown = right || g.phaseT > 500
  return {
    pet: shown ? p : null, petClip: FLOOR - 32, props: shown && right ? [...props, { k: 'heart' as const, x: petX - 12, y: headTop(p) - 10 }, { k: 'heart' as const, x: petX + 14, y: headTop(p) - 16 }] : props,
    hint: right ? 'You found it!' : shown ? 'It was hiding over here, giggling.' : 'Not that one...',
  }
}

// Bubbles -------------------------------------------------------------------------------------------------------------

type Bubble = { x: number; y: number; r: number; age: number; pop: number }
type BubbleState = Common & { id: 'bubbles'; left: number; bubbles: Bubble[]; caught: number; petX: number; jumpT: number; auto: number; aim: number }
export const BUBBLE_TIME = 15000
const JUMP_MS = 560, JUMP_H = 42

function stepBubbles(g: BubbleState, dt: number, input: Input) {
  g.left = Math.max(0, g.left - dt)
  const blow = (x: number, y: number) => { if (g.bubbles.length < 6) g.bubbles.push({ x: clampX(x), y: Math.min(y, FLOOR - 70), r: 10 + g.rand() * 4, age: 0, pop: -1 }) }
  if (input.key === 'left') g.aim = clampX(g.aim - 24)
  if (input.key === 'right') g.aim = clampX(g.aim + 24)
  if (input.key === 'act') blow(g.aim, 110)
  if (input.click) blow(input.click.x, input.click.y)
  g.auto -= dt
  if (g.auto <= 0) { g.auto = 2600; if (g.bubbles.length < 2) blow(60 + g.rand() * 200, 120) }

  for (const b of g.bubbles) {
    b.age += dt
    if (b.pop >= 0) { b.pop += dt; continue }
    b.y -= dt * 0.014
    b.x = clampX(b.x + Math.sin(b.age / 400) * dt * 0.01)
    if (b.y < 14) b.pop = 0   // gone up out of reach
  }
  g.bubbles = g.bubbles.filter((b) => b.pop < 300)

  // Chase the lowest bubble, and jump when it is above.
  const live = g.bubbles.filter((b) => b.pop < 0)
  const target = live.reduce<Bubble | null>((best, b) => (!best || b.y > best.y ? b : best), null)
  const p = pose({ x: g.petX, lift: jumpLift(g) })
  if (g.jumpT >= 0) {
    g.jumpT += dt * (g.fast ? 3 : 1)
    const top = headTop(p)
    for (const b of live) if (Math.abs(b.x - g.petX) < 22 && Math.abs(b.y - top) < 18) { b.pop = 0; g.caught++ }
    if (g.jumpT >= JUMP_MS) g.jumpT = -1
  } else if (target) {
    const d = target.x - g.petX, step = speedOf(g) * dt
    g.petX = Math.abs(d) <= step ? target.x : g.petX + Math.sign(d) * step
    if (Math.abs(target.x - g.petX) < 8 && target.y > headTop(pose({ x: g.petX })) - JUMP_H - 10) g.jumpT = 0
  }
  if (g.left <= 0) g.done = true
}

const jumpLift = (g: BubbleState) => (g.jumpT < 0 ? 0 : Math.sin((g.jumpT / JUMP_MS) * Math.PI) * (g.tired ? JUMP_H * 0.6 : JUMP_H))

function bubblesView(g: BubbleState, t: number) {
  const live = g.bubbles.filter((b) => b.pop < 0)
  const target = live.reduce<Bubble | null>((best, b) => (!best || b.y > best.y ? b : best), null)
  const dir = target ? Math.sign(target.x - g.petX) : 0
  const jumping = g.jumpT >= 0
  const moving = !jumping && target && Math.abs(target.x - g.petX) > 2
  const p = moving ? runPose(g, g.petX, dir, t)
    : pose({ x: g.petX, lift: jumpLift(g), paws: jumping ? 1 : 0, squash: jumping ? -0.12 : 0, eyes: jumping ? 'sparkle' : g.tired ? 'droopy' : 'open', mouth: jumping ? 'open' : 'smile', look: dir * 0.4, tilt: -0.06, tail: Math.sin(t / 120) * 0.4 })
  const props: Prop[] = [
    ...g.bubbles.map((b) => ({ k: 'bubble' as const, x: b.x, y: b.y, r: b.pop >= 0 ? b.r + b.pop / 40 : b.r, pop: b.pop >= 0 })),
    ...g.bubbles.filter((b) => b.pop >= 0 && b.y > 20).map((b) => ({ k: 'sparkle' as const, x: b.x, y: b.y - 4, big: true })),
    { k: 'text', x: 8, y: 8, text: `${g.caught}` },
    { k: 'text', x: 312, y: 8, text: `${Math.ceil(g.left / 1000)}S`, align: 'right' },
    ...(g.fast || g.bubbles.length ? [] : [{ k: 'marker' as const, x: g.aim, y: 120 }]),
    ...tiredProps(g, p),
  ]
  return { pet: p, props, hint: 'Click anywhere to blow a bubble, or press Enter. It jumps to catch the low ones.' }
}
