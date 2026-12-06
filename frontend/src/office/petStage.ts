/**
 * The pet's little stage in the care window. Every species gets every action from its own four frames (sit, walk,
 * sleep, cheer): eyes are closed or smiling by changing the eye pixels, and the rest is movement and props drawn here.
 * Original art. One canvas pixel = one pixel of the refined sprite; the canvas is shown scaled up.
 */
import { drawText } from './art/font'
import { refine, refinedPalette } from './art/refine'
import { shade } from './art/sprites'
import { PET_ART, type PetKind } from './petArt'
import type { PetAnimation, PetStatus } from './petCare'
import type { PetMood } from './pet'

export const STAGE_W = 96
export const STAGE_H = 50
export const FLOOR = 42
const OUT = '#1d1628'

export const DURATION: Record<PetAnimation, number> = {
  pet: 1600, pet_sleep: 1600, treat: 2000, refuse: 1400, play: 2200, play_tired: 2600, exhausted: 2800, sleep: 1400, wake: 1800,
}

type Eyes = 'open' | 'closed' | 'happy'
type Ctx = CanvasRenderingContext2D
const box = (ctx: Ctx, color: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(Math.round(x), Math.round(y), w, h) }

const sprites = new Map<string, { rows: string[]; colours: Record<string, string>; eyes: { x: number; y: number }[] }>()
/** The frame with its eyes painted over when they are closed or smiling, and where each eye is. */
function sprite(kind: PetKind, frame: PetMood, eyes: Eyes) {
  const id = `${kind}|${frame}|${eyes}`
  let s = sprites.get(id)
  if (!s) {
    const art = PET_ART[kind]
    const grid = art.frames[frame]
    const found: { x: number; y: number }[] = []
    grid.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === 'e') found.push({ x: x * 2, y: y * 2 }) }))
    const rows = refine(eyes === 'open' ? grid : grid.map((r) => r.replaceAll('e', 'c')))
    s = { rows, colours: refinedPalette(art.colours, shade), eyes: found }
    sprites.set(id, s)
  }
  return s
}

/** The pet with its feet on (x, floor - lift). Faces left unless `right`. `squash` hides one middle row. */
function pet(ctx: Ctx, kind: PetKind, frame: PetMood, eyes: Eyes, x: number, lift: number, right = false, squash = false) {
  const { rows, colours } = sprite(kind, frame, eyes)
  const shown = squash ? rows.filter((_, i) => i !== 9) : rows
  const w = rows[0].length, top = FLOOR - shown.length - Math.round(lift)
  box(ctx, 'rgba(29,22,40,0.18)', x - w / 2 + 3, FLOOR, w - 6, 2)   // shadow
  const at = (dx: number, dy: number) => ({ px: x - w / 2 + (right ? w - 1 - dx : dx), py: top + dy })
  shown.forEach((row, dy) => [...row].forEach((ch, dx) => {
    if (ch !== '.') { const { px, py } = at(dx, dy); box(ctx, colours[ch], px, py, 1, 1) }
  }))
  // Closed: a short line. Smiling: a little arch, like ^.
  const marks = eyes === 'closed' ? [[-1, 1], [0, 1], [1, 1], [2, 1]] : eyes === 'happy' ? [[-1, 1], [0, 0], [1, 0], [2, 1]] : []
  for (const e of sprite(kind, frame, eyes).eyes) {
    const dy0 = squash && e.y >= 9 ? e.y - 1 : e.y
    for (const [mx, my] of marks) { const { px, py } = at(e.x + mx, dy0 + my); box(ctx, OUT, px, py, 1, 1) }
  }
  return { top, left: x - w / 2, w }
}

const HEART = ['.o.o.', 'ooooo', 'ooooo', '.ooo.', '..o..']
const HAND = ['..oo....', '.osso...', 'ossssoo.', 'osssssso', 'osssssso', '.oooooo.']
const TREAT = ['.oooo.', 'obbbbo', 'obddbo', '.oooo.']
const BALL = ['.ooo.', 'orrwo', 'orwwo', 'owwro', '.ooo.']
const BAG = ['..ooooo..', '.o.....o.', 'oyyyyyyyo', 'oyyyyyyyo', 'oyyoooyyo', 'oyyobonyo', 'oyyoooyyo', 'oyyyyyyyo', '.ooooooo.']
const PROP_COLOURS: Record<string, string> = { o: OUT, s: '#f4cfa8', b: '#e7b26b', d: '#a8673a', r: '#e5484d', w: '#ffffff', y: '#d9a25a', n: '#ff8ab0' }

function prop(ctx: Ctx, rows: string[], x: number, y: number, colours: Record<string, string> = PROP_COLOURS) {
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => { if (ch !== '.') box(ctx, colours[ch] ?? colours.o, x + dx, y + dy, 1, 1) }))
}
const heart = (ctx: Ctx, x: number, y: number) => prop(ctx, HEART, x, y, { o: '#ff5c8a' })
const sparkle = (ctx: Ctx, x: number, y: number) => { box(ctx, '#ffd23f', x, y - 1, 1, 3); box(ctx, '#ffd23f', x - 1, y, 3, 1) }
const sweat = (ctx: Ctx, x: number, y: number) => { box(ctx, '#7fd0ff', x, y, 2, 3); box(ctx, '#d8f4ff', x, y, 1, 1) }
const zzz = (ctx: Ctx, x: number, y: number, t: number, still: boolean) => {
  const rise = still ? 0 : Math.floor(t / 500) % 6
  drawText(ctx, 'Z', x, y - rise, '#ffffff')
  if (still || rise > 2) drawText(ctx, 'z', x + 7, y - 7 - (still ? 0 : rise - 3), '#ffffff')
}
function balloon(ctx: Ctx, text: string, x: number, y: number) {
  const w = text.length * 6 + 3
  box(ctx, OUT, x, y + 1, w, 9); box(ctx, OUT, x + 1, y, w - 2, 11)
  box(ctx, '#ffffff', x + 1, y + 1, w - 2, 9)
  box(ctx, OUT, x + 3, y + 11, 2, 2)
  drawText(ctx, text, x + 2, y + 2, OUT)
}

function room(ctx: Ctx, status: PetStatus | null, asleep: boolean) {
  box(ctx, '#efe3cc', 0, 0, STAGE_W, FLOOR)
  box(ctx, '#e2d2b4', 0, FLOOR - 14, STAGE_W, 1)
  box(ctx, '#d8c4a2', 0, FLOOR, STAGE_W, STAGE_H - FLOOR)
  for (let x = 0; x < STAGE_W; x += 16) box(ctx, '#ccb692', x, FLOOR + 3 + ((x / 16) % 2) * 3, 9, 1)
  box(ctx, '#f7f0e2', 68, 6, 20, 14); box(ctx, '#bfe6ff', 70, 8, 16, 10); box(ctx, '#f7f0e2', 77, 8, 2, 10)   // window
  if (status === 'hungry' || !asleep) prop(ctx, BAG, 6, FLOOR - 9)
  if (asleep) { box(ctx, '#8a6cc8', 32, FLOOR - 2, 32, 4); box(ctx, '#a68ae0', 34, FLOOR - 3, 28, 2) }   // cushion
}

export type StageOpts = { kind: PetKind; status: PetStatus | null; asleep: boolean; anim: PetAnimation | null; elapsed: number; t: number; reduced: boolean }

/** Draws one moment of the stage. Pure apart from the canvas. */
export function drawStage(ctx: Ctx, o: StageOpts) {
  const { kind, t } = o
  const still = o.reduced
  ctx.clearRect(0, 0, STAGE_W, STAGE_H)
  const anim = o.anim && o.elapsed < DURATION[o.anim] ? o.anim : null
  room(ctx, o.status, anim ? ['pet_sleep', 'exhausted', 'sleep'].includes(anim) : o.asleep)
  const cx = STAGE_W / 2
  const e = still ? DURATION[anim ?? 'pet'] * 0.6 : o.elapsed   // reduced motion: one telling moment of each action
  const blink = !still && t % 3200 < 140 ? 'closed' : 'open'

  switch (anim) {
    case 'pet':
    case 'pet_sleep': {
      const asleep = anim === 'pet_sleep'
      const lean = still ? 0 : Math.round(Math.sin(e / 160))
      const p = asleep ? pet(ctx, kind, 'sleep', 'happy', cx, 0) : pet(ctx, kind, 'sit', 'happy', cx + lean, 0)
      prop(ctx, HAND, p.left + 6 + (still ? 0 : Math.round(Math.sin(e / 140) * 4)), p.top - 6 + (asleep ? 2 : 0))
      for (let i = 0; i < 3; i++) {
        const k = still ? 6 : ((e / 30 + i * 9) % 26)
        if (k < 24) heart(ctx, p.left + 2 + i * 8, p.top - 10 - k)
      }
      if (asleep) zzz(ctx, p.left + p.w, p.top - 4, t, still)
      return
    }
    case 'treat': {
      if (e < 600) {
        const fall = still ? 1 : e / 600
        pet(ctx, kind, 'sit', 'open', cx, 0)
        prop(ctx, TREAT, cx - 3, 2 + fall * 16)
      } else if (e < 900) {
        pet(ctx, kind, 'cheer', 'open', cx, 6)
      } else if (e < 1700) {
        const chew = still ? false : Math.floor(e / 150) % 2 === 0
        pet(ctx, kind, 'sit', 'happy', cx, 0, false, chew)
      } else {
        const p = pet(ctx, kind, 'sit', 'happy', cx, 0)
        sparkle(ctx, p.left - 2, p.top + 2); sparkle(ctx, p.left + p.w + 2, p.top + 4); sparkle(ctx, cx, p.top - 6)
      }
      return
    }
    case 'refuse': {
      const p = pet(ctx, kind, 'sit', 'open', cx, 0, true)
      prop(ctx, TREAT, cx - 20, FLOOR - 4)
      balloon(ctx, '...', p.left + p.w - 2, p.top - 14)
      return
    }
    case 'play':
    case 'play_tired': {
      const tired = anim === 'play_tired'
      const span = DURATION[anim]
      const k = still ? 0.5 : e / span
      const ballX = 16 + Math.abs(Math.sin(k * Math.PI * 1.5)) * 62
      const bounce = still ? 6 : Math.abs(Math.sin(e / (tired ? 220 : 160))) * (tired ? 8 : 16)
      prop(ctx, BALL, ballX, FLOOR - 5 - bounce)
      const lag = tired ? 0.18 : 0.08
      const px = 18 + Math.abs(Math.sin(Math.max(0, k - lag) * Math.PI * 1.5)) * 60
      const right = ballX > px
      const end = k > 0.85
      const frame: PetMood = end && !tired ? 'cheer' : !still && Math.floor(e / (tired ? 260 : 160)) % 2 ? 'walk' : 'sit'
      const p = pet(ctx, kind, frame, tired ? 'closed' : 'open', px, end && !tired ? 4 : 0, right)
      if (tired) { sweat(ctx, p.left + p.w - 2, p.top + 1 + (still ? 0 : Math.floor(e / 200) % 3)) }
      return
    }
    case 'exhausted':
    case 'sleep': {
      const steps = anim === 'exhausted' ? [900, 1500, 2100] : [0, 500, 900]
      if (e < steps[0]) {
        const wobble = still ? 0 : Math.round(Math.sin(e / 90))
        const p = pet(ctx, kind, 'sit', 'closed', cx + wobble, 0)
        sweat(ctx, p.left + p.w - 2, p.top + 2)
      } else if (e < steps[1]) {
        const p = pet(ctx, kind, 'cheer', 'closed', cx, 0)
        balloon(ctx, 'O', p.left + p.w - 2, p.top - 14)   // a yawn
      } else if (e < steps[2]) {
        pet(ctx, kind, 'sit', 'closed', cx, 0, false, true)
      } else {
        const p = pet(ctx, kind, 'sleep', 'closed', cx, 0)
        zzz(ctx, p.left + p.w, p.top - 4, t, still)
      }
      return
    }
    case 'wake': {
      if (e < 500) {
        const p = pet(ctx, kind, 'sleep', 'closed', cx, 0)
        zzz(ctx, p.left + p.w, p.top - 4, t, still)
      } else if (e < 1100) {
        pet(ctx, kind, 'cheer', 'closed', cx, 2)   // stretch
      } else {
        const shake = still ? 0 : (Math.floor(e / 70) % 2) * 2 - 1
        const p = pet(ctx, kind, 'sit', e > 1500 ? 'open' : 'closed', cx + (e < 1500 ? shake : 0), 0)
        if (e > 1500) sparkle(ctx, p.left + p.w + 1, p.top + 1)
      }
      return
    }
  }

  // Idle, depending on how it feels.
  switch (o.asleep ? 'sleeping' : o.status) {
    case 'sleeping': {
      const breath = still ? 0 : Math.floor(t / 900) % 2
      const p = pet(ctx, kind, 'sleep', 'closed', cx, 0, false, !!breath)
      zzz(ctx, p.left + p.w, p.top - 4, t, still)
      return
    }
    case 'tired': {
      const p = pet(ctx, kind, 'sit', t % 2600 < 900 ? 'closed' : blink, cx, 0, false, true)
      if (still || t % 4000 < 2000) sweat(ctx, p.left + p.w - 2, p.top + 2 + (still ? 0 : Math.floor(t / 300) % 4))
      return
    }
    case 'hungry': {
      const p = pet(ctx, kind, 'sit', blink, cx - 14, 0)
      if (still || t % 3000 < 1500) { box(ctx, OUT, p.left + p.w + 1, p.top + 9, 3, 1); box(ctx, OUT, p.left + p.w + 2, p.top + 11, 3, 1); box(ctx, OUT, p.left + p.w + 1, p.top + 13, 3, 1) }   // rumble
      return
    }
    case 'bored': {
      const p = pet(ctx, kind, 'sit', t % 4200 < 1400 ? 'closed' : blink, cx, 0, false, true)
      if (still || t % 6000 < 1800) balloon(ctx, '...', p.left + p.w - 2, p.top - 14)
      return
    }
    case 'happy': {
      const hopping = !still && t % 2600 < 520
      const p = pet(ctx, kind, hopping ? 'cheer' : 'sit', hopping ? 'happy' : blink, cx, hopping ? Math.round(Math.sin(((t % 2600) / 520) * Math.PI) * 6) : 0)
      if (still || t % 2600 < 900) { sparkle(ctx, p.left - 3, p.top + 3); sparkle(ctx, p.left + p.w + 3, p.top + 1) }
      return
    }
    default: {
      const look = !still && t % 7000 > 5200
      pet(ctx, kind, 'sit', blink, cx, 0, look)
    }
  }
}
