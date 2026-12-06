/** What the stage shows at a moment: the pet's pose and the props, for each action and each mood. */
import type { PetKind } from '../petArt'
import type { PetAnimation, PetStatus } from '../petCare'
import { itemLabel, type Slot } from '../petShop'
import type { Mouth } from './face'
import type { Prop } from './props'
import { headAt, POSE, type Pose } from './rig'
import { FLOOR, STAGE_W } from './scene'

export const DURATION: Record<PetAnimation, number> = {
  pet: 2000, pet_sleep: 2000, treat: 2800, refuse: 1600, play: 2400, play_tired: 2800, exhausted: 3200, sleep: 1800, wake: 2000,
  tuck: 2400, milk: 3000, trick: 2600, outing: 6000, grow: 3200, tickle: 1800, belly: 2600, cheer: 1600, dance: 2400,
}

export type View = {
  kind: PetKind; status: PetStatus | null; asleep: boolean; hour: number; pet: Pose | null; props: Prop[]; t: number
  /** A room theme (garden, beach, space) or the place of a walk (park, beach, rooftop). */
  theme?: string
  /** Hide the pet below this line, for when it is inside a box. */
  petClip?: number
}
/** What an animation needs to know besides its name. */
export type Detail = {
  trick?: string; place?: string; found?: { stars?: number; item?: string }; stage?: string
  spot?: 'head' | 'cheek' | 'body'; loved?: boolean; woke?: boolean
}
export type StageOpts = {
  kind: PetKind; status: PetStatus | null; asleep: boolean; anim: PetAnimation | null; elapsed: number; t: number; reduced: boolean; hour?: number
  /** Where the mouse is on the stage: the hand is drawn there. */
  pointer?: { x: number; y: number } | null
  detail?: Detail
  /** Asleep under a blanket, and the team's music (a finished turn) while it sleeps. */
  tucked?: boolean; lullaby?: boolean
  /** Tricks it knows: it shows them off now and then. */
  tricks?: string[]
}

/** How it looks now: which pet, how grown up, its second look and what it wears. Set by the care window. */
export type PetStyle = { kind: PetKind; grow: number; alt: boolean; wear: Partial<Record<Slot, string>> }
let style: PetStyle = { kind: 'cat', grow: 1, alt: false, wear: {} }
export const GROWTH = { baby: 0.82, young: 0.92, adult: 1 }
export const setPetStyle = (next: Partial<PetStyle>) => { style = { ...style, ...next } }
export const getPetStyle = (): PetStyle => style
export const petTheme = () => style.wear.room

export const CX = 160
const lerp = (a: number, b: number, k: number) => a + (b - a) * Math.max(0, Math.min(1, k))
const ease = (k: number) => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k) }

/** Where the top of the head is, for the hand and hearts. */
export const headTop = (p: Pose) => headAt(p, FLOOR).top
export const headX = (p: Pose) => headAt(p, FLOOR).x
export const pose = (over: Partial<Pose>): Pose => ({ ...POSE, x: CX, kind: style.kind, grow: style.grow, alt: style.alt, wear: style.wear, ...over })

const hearts = (x: number, top: number, e: number, still: boolean): Prop[] =>
  [0, 1, 2].flatMap((i) => {
    const k = still ? 10 + i * 6 : (e / 28 + i * 13) % 40
    return k < 34 ? [{ k: 'heart' as const, x: x - 18 + i * 18 + Math.round(Math.sin((e + i * 300) / 200) * 2), y: top - 8 - k }] : []
  })
const zs = (x: number, y: number, t: number, still: boolean): Prop[] => {
  const k = still ? 6 : (t / 60) % 30
  return [{ k: 'z', x: x, y: y - k * 0.6, big: true }, ...(still || k > 12 ? [{ k: 'z' as const, x: x + 14, y: y - 14 - (still ? 4 : (k - 12) * 0.5) }] : [])]
}

const notes = (x: number, y: number, t: number, still: boolean): Prop[] =>
  [0, 1].map((i) => ({ k: 'note' as const, x: x + i * 18 + (still ? 0 : Math.round(Math.sin((t + i * 500) / 300) * 4)), y: y - (still ? 8 + i * 14 : (t / 45 + i * 22) % 48) }))

/** A trick as a pose and props, for the lesson and for showing off. `e` is the time since it started. */
function trickMoment(id: string, e: number, still: boolean): { over: Partial<Pose>; props: Prop[] } {
  switch (id) {
    case 'sit': {
      const down = still || e > 450
      return { over: { lift: down ? 0 : Math.sin((e / 450) * Math.PI) * 12, squash: down ? 0.1 : -0.1, eyes: 'happy', mouth: 'open', blush: true, tail: Math.sin(e / 90) * 0.5 },
        props: down ? [{ k: 'sparkle', x: CX - 40, y: 100, big: true }, { k: 'sparkle', x: CX + 44, y: 92 }] : [] }
    }
    case 'spin': {
      const w = still ? 0 : Math.sin(e / 95)
      return { over: { x: CX + w * 12, look: w, lean: w * 0.22, lift: still ? 0 : Math.abs(Math.sin(e / 190)) * 8, eyes: 'sparkle', mouth: 'open', tail: Math.sin(e / 50) * 0.7 }, props: [] }
    }
    case 'high_five': {
      const reach = still ? 1 : Math.min(1, e / 500), handX = CX + 82 - reach * 52, contact = reach >= 1
      return { over: { paws: 1, squash: -0.05, eyes: contact ? 'sparkle' : 'happy', mouth: 'open', blush: contact },
        props: [{ k: 'hand', x: handX, y: 104 }, ...(contact ? [{ k: 'sparkle' as const, x: handX - 10, y: 100, big: true }] : [])] }
    }
    case 'roll_over': {
      const r = Math.min(1, e / 1300), lie = still ? 0.8 : Math.max(0, Math.sin(r * Math.PI))
      return { over: { lie, x: CX + (still ? 0 : Math.sin(r * Math.PI * 2) * 30), tilt: lie * 0.2, eyes: lie > 0.3 ? 'closed' : 'happy', mouth: 'open', blush: true }, props: [] }
    }
    default: {   // bow
      const d = still ? 1 : Math.sin(Math.min(1, e / 1400) * Math.PI)
      return { over: { squash: 0.14 * d, tilt: -0.2 * d, eyes: d > 0.4 ? 'closed' : 'happy', mouth: 'smile', ears: d * 0.5 }, props: d < 0.2 && e > 800 ? [{ k: 'heart', x: CX, y: 80 }] : [] }
    }
  }
}

// What it does by itself now and then while awake and content: a few seconds every 15, chosen from what suits it, the hour
// of the day and the tricks it knows. The same choice at the same time, so it can be tested.
const LIFE_PERIOD = 15000, LIFE_START = 9000, LIFE_LEN = 3400
const OWN_LIFE: Record<PetKind, string[]> = { cat: ['knead', 'groom'], dog: ['bark', 'sniff'], robot: ['beep', 'polish'], critter: ['bloom', 'roll'] }
export function lifeAt(kind: PetKind, hour: number, t: number, tricks: string[]): { name: string; over: Partial<Pose>; props: Prop[] } | null {
  const n = Math.floor(t / LIFE_PERIOD), ph = t % LIFE_PERIOD
  if (ph < LIFE_START || ph >= LIFE_START + LIFE_LEN) return null
  const e = ph - LIFE_START, k = Math.sin((e / LIFE_LEN) * Math.PI), beat = Math.floor(e / 300) % 2
  const night = hour >= 21 || hour < 7
  const options = ['window', 'stretch', 'tail', night ? 'yawn' : 'hop', ...OWN_LIFE[kind], ...tricks.map((id) => `trick:${id}`)]
  const name = options[(Math.imul(n + 1, 2654435761) >>> 0) % options.length]
  const w = Math.sin(e / 150)
  const make = (over: Partial<Pose>, props: Prop[] = []) => ({ name, over, props })
  switch (name) {
    case 'window': return make({ look: 0.9, tilt: 0.05, ears: -0.4, eyes: 'open', mouth: 'smile' })
    case 'stretch': return make({ squash: -0.14 * k, paws: 0.6 * k, eyes: 'closed', mouth: k > 0.5 ? 'yawn' : 'smile', tilt: -0.05 * k })
    case 'tail': return make({ look: w, lean: w * 0.12, tail: Math.sin(e / 45) * 0.8, eyes: 'sparkle', mouth: 'open' })
    case 'yawn': return make({ eyes: 'closed', mouth: 'yawn', squash: -0.06 * k })
    case 'hop': return make({ lift: Math.abs(Math.sin(e / 260)) * 14, paws: 1, eyes: 'happy', mouth: 'open' })
    case 'knead': return make({ paws: Math.floor(e / 140) % 2 ? 0.2 : 0.8, eyes: 'happy', mouth: 'smile', blush: true, squash: 0.06 })
    case 'groom': return make({ paws: 1, tilt: 0.12, eyes: 'closed', mouth: beat ? 'chewA' : 'smile' })
    case 'bark': return make({ lift: beat * 4, mouth: beat ? 'open' : 'smile', eyes: 'sparkle', tail: Math.sin(e / 60) * 0.7 }, beat ? [{ k: 'balloon', x: CX + 40, y: 78, text: 'WOOF' }] : [])
    case 'sniff': return make({ look: Math.sin(e / 300), tilt: 0.1, squash: 0.08, mouth: 'o', eyes: 'open' })
    case 'beep': return make({ eyes: 'sparkle', mouth: 'o', tilt: Math.sin(e / 120) * 0.05 }, beat ? [{ k: 'balloon', x: CX + 40, y: 78, text: 'BEEP' }] : [])
    case 'polish': return make({ paws: 1, eyes: 'happy', mouth: 'smile', lean: Math.sin(e / 90) * 0.04 }, beat ? [{ k: 'sparkle', x: CX - 20, y: 96, big: true }] : [])
    case 'bloom': return make({ tail: Math.sin(e / 70) * 0.9, eyes: 'happy', mouth: 'open', blush: true }, beat ? [{ k: 'sparkle', x: CX + 4, y: 80, big: true }] : [])
    case 'roll': return make({ lean: Math.sin(e / 200) * 0.18, lift: Math.abs(Math.sin(e / 200)) * 4, eyes: 'happy', mouth: 'open' })
    default: { const m = trickMoment(name.slice(6), e, false); return make(m.over, m.props) }
  }
}

/** One moment. Without motion every action shows its most telling moment and nothing moves. */
export function viewAt(o: StageOpts): View {
  style = { ...style, kind: o.kind }
  const v = momentOf(o)
  const idle = !o.anim || o.elapsed >= DURATION[o.anim]
  if (o.pointer) {   // the mouse hand replaces the automatic one while petting
    // Hovering shows an open hand; it turns into the pointing glove while it touches the pet.
    v.props = [...v.props.filter((p) => p.k !== 'hand'), { k: 'hand', ...o.pointer, open: idle }]
    // Awake and idle, its eyes follow the hand.
    if (idle && !o.reduced && !o.asleep && v.pet && !v.pet.lie) {
      const dx = o.pointer.x - v.pet.x
      if (Math.abs(dx) > 24) v.pet = { ...v.pet, look: Math.max(-1, Math.min(1, dx / 80)) * 0.9 }
    }
  }
  return v
}

function momentOf(o: StageOpts): View {
  const still = o.reduced
  const t = still ? 0 : o.t
  const anim = o.anim && o.elapsed < DURATION[o.anim] ? o.anim : null
  const e = still && anim ? DURATION[anim] * 0.6 : o.elapsed
  const detail = o.detail ?? {}
  const base = { kind: o.kind, status: o.status, asleep: o.asleep, hour: o.hour ?? new Date().getHours(), t, theme: anim === 'outing' ? detail.place : style.wear.room }
  const props: Prop[] = []
  const cover: Prop[] = o.tucked ? [{ k: 'blanket', x: CX }] : []
  const toy = style.wear.toy
  if (toy && anim !== 'outing') props.push({ k: 'toy', id: toy, x: 268 })
  const wag = still ? 0 : Math.sin(t / 380) * 0.18
  const breathe = still ? 0 : Math.sin(t / 650) * 0.025
  const blink = !still && t % 3400 < 120

  const done = (p: Pose | null, extra: Prop[] = []): View => ({ ...base, pet: p, props: [...props, ...extra] })

  switch (anim) {
    case 'pet':
    case 'pet_sleep': {
      const asleep = anim === 'pet_sleep'
      if (asleep) props.push({ k: 'cushion', x: CX })
      const p = pose({
        lie: asleep ? 1 : 0, eyes: asleep ? 'closed' : 'happy', blush: true, ears: 1, mouth: asleep ? 'smile' : 'open',
        lean: still ? 0 : Math.sin(e / 170) * 0.05, tail: still ? 0 : Math.sin(e / 90) * 0.45, squash: 0.06,
      })
      const top = headTop(p)
      const stroke = still ? 0 : Math.sin(e / 150) * 11
      return done(p, [{ k: 'hand', x: headX(p) - 4 + stroke, y: top + 12, tilt: stroke / 60, down: true }, ...hearts(headX(p), top, e, still), ...(asleep ? [...cover, ...zs(headX(p) + 28, top + 6, o.t, still)] : [])])
    }
    case 'treat': {
      if (e < 700) {
        const k = still ? 1 : e / 700
        const p = pose({ eyes: 'sparkle', mouth: 'o', tilt: -0.08, paws: 0.3, tail: wag * 2 })
        return done(p, [{ k: 'treat', x: CX, y: lerp(8, headTop(p) - 10, k * k) }])
      }
      if (e < 1050) {
        const k = (e - 700) / 350
        const p = pose({ eyes: 'sparkle', mouth: 'open', paws: 1, squash: -0.15, lift: Math.sin(k * Math.PI) * 22 })
        return done(p, k < 0.5 ? [{ k: 'treat', x: CX, y: headTop(p) + 30 }] : [])
      }
      if (e < 1900) {
        const chew = still ? 'chewB' : Math.floor(e / 140) % 2 ? 'chewA' : 'chewB'
        const p = pose({ eyes: 'happy', blush: true, mouth: chew as Mouth, squash: still ? 0.04 : Math.abs(Math.sin(e / 140)) * 0.06, tail: Math.sin(e / 100) * 0.4 })
        const crumbs: Prop[] = still ? [] : [0, 1, 2].map((i) => ({ k: 'crumb', x: CX - 6 + i * 6, y: Math.min(FLOOR - 2, FLOOR - 52 + ((e - 1050 + i * 120) % 500) / 10) }))
        return done(p, crumbs)
      }
      const loved = !!detail.loved && !still
      const p = pose({ eyes: 'happy', blush: true, mouth: 'open', paws: loved ? 1 : 0.6, tail: Math.sin(e / 90) * 0.4, lift: loved ? Math.abs(Math.sin(e / 150)) * 12 : 0, lean: loved ? Math.sin(e / 150) * 0.1 : 0 })
      const top = headTop(p)
      return done(p, [...(loved ? notes(CX + 40, top + 30, e, still) : []), { k: 'sparkle', x: CX - 46, y: top + 20, big: true }, { k: 'sparkle', x: CX + 48, y: top + 12 }, { k: 'sparkle', x: CX + 6, y: top - 12, big: true }, ...hearts(headX(p), top, e - 1900, still)])
    }
    case 'refuse': {
      const k = still ? 1 : ease(e / 300)
      const p = pose({ look: lerp(0, 1, k), tilt: lerp(0, 0.14, k), eyes: 'closed', mouth: 'pout', ears: 0.4 })
      return done(p, [{ k: 'treat', x: CX - 64, y: FLOOR - 5 }, { k: 'balloon', x: headX(p) + 16, y: headTop(p) - 14, text: '...' }])
    }
    case 'play':
    case 'play_tired': {
      const tired = anim === 'play_tired'
      const k = still ? 0.4 : e / DURATION[anim]
      const ballX = CX + Math.sin(k * Math.PI * 2.5) * 96
      const ballY = FLOOR - 7 - (still ? 14 : Math.abs(Math.sin(e / (tired ? 230 : 160))) * (tired ? 14 : 30))
      const lag = tired ? 0.07 : 0.035
      const px = CX + Math.sin(Math.max(0, k - lag) * Math.PI * 2.5) * 86
      const dir = Math.sign(ballX - px) || 1
      const end = k > 0.86
      const p = pose({
        x: px, step: still ? null : e / (tired ? 110 : 70), look: dir * 0.8, lean: dir * (tired ? 0.04 : 0.1),
        eyes: tired ? 'droopy' : end ? 'happy' : 'sparkle', mouth: tired ? 'tongue' : 'open', blush: !tired,
        paws: end && !tired ? 1 : 0, lift: end && !tired ? Math.abs(Math.sin(e / 120)) * 10 : 0, tail: Math.sin(e / 80) * 0.5,
      })
      return done(p, [{ k: 'ball', x: ballX, y: ballY, spin: e / 60 }, ...(tired ? [{ k: 'sweat' as const, x: headX(p) + 22, y: headTop(p) + 14 + (Math.floor(e / 200) % 3) }] : [])])
    }
    case 'exhausted':
    case 'sleep': {
      const [wobbleEnd, yawnEnd, lieEnd] = anim === 'exhausted' ? [1000, 1800, 2500] : [0, 700, 1300]
      if (e >= yawnEnd) props.push({ k: 'cushion', x: CX })
      if (e < wobbleEnd) {
        const p = pose({ lean: still ? 0.05 : Math.sin(e / 90) * 0.08, eyes: 'droopy', mouth: 'tongue', squash: 0.06 })
        return done(p, [{ k: 'sweat', x: headX(p) + 22, y: headTop(p) + 16 }])
      }
      if (e < yawnEnd) return done(pose({ eyes: 'closed', mouth: 'yawn', paws: 0.55, squash: -0.12, tilt: -0.06 }))
      if (e < lieEnd) {
        const k = ease((e - yawnEnd) / (lieEnd - yawnEnd))
        return done(pose({ lie: k, eyes: 'closed', mouth: 'smile', squash: 0.05 }))
      }
      const p = pose({ lie: 1, eyes: 'closed', mouth: 'smile' })
      return done(p, [...cover, ...zs(headX(p) + 28, headTop(p) + 6, o.t, still)])
    }
    case 'wake': {
      if (e < 500) {
        props.push({ k: 'cushion', x: CX })
        const p = pose({ lie: 1, eyes: 'closed', mouth: 'smile' })
        return done(p, zs(headX(p) + 28, headTop(p) + 6, o.t, still))
      }
      if (e < 1200) {
        const k = ease((e - 500) / 700)
        return done(pose({ lie: 1 - k, paws: k, squash: -0.15 * k, eyes: 'closed', mouth: 'yawn' }))
      }
      const shake = still || e > 1600 ? 0 : (Math.floor(e / 60) % 2 ? 3 : -3)
      const p = pose({ x: CX + shake, eyes: e > 1600 ? 'sparkle' : 'closed', mouth: 'open', ears: e > 1600 ? -1 : 0.5, tail: Math.sin(e / 80) * 0.4 })
      return done(p, e > 1600 ? [{ k: 'sparkle', x: CX - 44, y: headTop(p) + 14, big: true }, { k: 'sparkle', x: CX + 46, y: headTop(p) + 4 }] : [])
    }
    case 'tuck': {
      props.push({ k: 'cushion', x: CX })
      const drop = still ? 0 : (1 - ease(e / 700)) * 70
      const snug = e > 700
      const p = pose({ lie: 1, eyes: snug ? 'closed' : 'droopy', mouth: 'smile', blush: snug, squash: snug && !still ? Math.sin((e - 700) / 300) * 0.02 + 0.04 : 0.03 })
      return done(p, [{ k: 'blanket', x: CX, drop }, ...(snug ? [...hearts(headX(p), headTop(p), e - 700, still), ...zs(headX(p) + 28, headTop(p) + 6, o.t, still)] : [])])
    }
    case 'milk': {
      props.push({ k: 'cushion', x: CX })
      const lap = still ? 'chewB' : Math.floor(e / 160) % 2 ? 'chewA' : 'chewB'
      const wake = detail.woke && e > 2300
      const k = ease(e / 600), back = ease((e - 2300) / 600)
      const lie = wake ? 0.4 * (1 - back) : e < 2300 ? 1 - 0.6 * k : 0.4 + 0.6 * back
      const p = pose({ lie, eyes: wake ? 'sparkle' : e < 600 ? 'droopy' : 'happy', mouth: e > 600 && e < 2300 ? lap as Mouth : 'smile', blush: true, paws: wake ? back : 0 })
      const top = headTop(p)
      return done(p, [{ k: 'cup', x: CX + 52, y: FLOOR - 12 }, ...(e > 900 && e < 2300 ? hearts(headX(p), top, e - 900, still) : []), ...(wake ? [{ k: 'sparkle' as const, x: CX - 44, y: top + 14, big: true }] : [])])
    }
    case 'trick': {
      const m = trickMoment(detail.trick ?? 'sit', e, still)
      const p = pose(m.over)
      return done(p, [...m.props, ...(e > 1500 ? hearts(headX(p), headTop(p), e - 1500, still) : [])])
    }
    case 'tickle': {
      const shake = still ? 0 : Math.sin(e / 35) * 2
      const p = pose({ x: CX + shake, eyes: 'happy', mouth: 'open', blush: true, lift: still ? 0 : Math.abs(Math.sin(e / 120)) * 4, tail: Math.sin(e / 40) * 0.6, ears: 0.5, tilt: still ? 0 : Math.sin(e / 70) * 0.05 })
      const top = headTop(p)
      return done(p, [{ k: 'hand', x: headX(p) + 28, y: top + 34, tilt: 0, down: true }, { k: 'sparkle', x: CX - 46, y: top + 24, big: true }, { k: 'sparkle', x: CX + 50, y: top + 14 }])
    }
    case 'belly': {
      const p = pose({ lie: 0.55, paws: 1, eyes: 'happy', mouth: 'open', blush: true, squash: 0.08, tail: still ? 0 : Math.sin(e / 70) * 0.5 })
      const stroke = still ? 0 : Math.sin(e / 170) * 12
      return done(p, [{ k: 'hand', x: CX + stroke, y: FLOOR - 58, down: true }, ...hearts(headX(p), headTop(p), e, still)])
    }
    case 'cheer':
    case 'dance': {
      const dance = anim === 'dance'
      const sway = still ? 0 : Math.sin(e / 160)
      const p = pose({ x: CX + (dance ? sway * 14 : 0), lift: still ? 0 : Math.abs(Math.sin(e / (dance ? 160 : 220))) * (dance ? 8 : 18), lean: dance ? sway * 0.14 : 0, paws: Math.sin(e / 160) > 0 ? 1 : 0.3,
        eyes: 'happy', mouth: 'open', blush: true, tail: Math.sin(e / 70) * 0.6 })
      const top = headTop(p)
      return done(p, [...notes(CX + 44, top + 40, e, still), { k: 'sparkle', x: CX - 46, y: top + 20, big: true }, { k: 'sparkle', x: CX + 52, y: top + 8 }])
    }
    case 'outing': {
      const walk = 4200
      if (e < walk) {
        const x = lerp(50, 262, e / walk)
        const p = pose({ x, step: still ? null : e / 70, look: 0.8, lean: 0.06, eyes: 'sparkle', mouth: 'open', tail: Math.sin(e / 80) * 0.5, lift: 0 })
        return done(p, [])
      }
      const k = (e - walk) / (DURATION.outing - walk), found = detail.found ?? {}
      const open = still ? 1 : ease((e - walk - 200) / 500), x = 262
      const p = pose({ x, look: -0.8, eyes: found.stars || found.item ? 'sparkle' : 'open', mouth: found.stars || found.item ? 'open' : 'smile', paws: found.stars || found.item ? 1 : 0, lift: found.stars || found.item ? Math.abs(Math.sin(e / 140)) * 8 * Math.min(1, k * 3) : 0 })
      const label = found.stars ? `+${found.stars} STARS` : found.item ? `NEW: ${itemLabel(found.item).toUpperCase()}` : ''
      return done(p, [
        { k: 'present', x: x - 56, y: FLOOR, open },
        ...(label ? [{ k: 'text' as const, x: STAGE_W / 2, y: 40, text: label, align: 'centre' as const }, { k: 'sparkle' as const, x: x - 56, y: FLOOR - 30, big: true }, ...hearts(headX(p), headTop(p), e - walk, still)] : [{ k: 'balloon' as const, x: headX(p) + 16, y: headTop(p) - 14, text: '...' }]),
      ])
    }
    case 'grow': {
      const k = e / DURATION.grow
      const burst = e > 1200
      const p = pose({ x: CX + (still || burst ? 0 : Math.sin(e / 30) * 2), eyes: burst ? 'sparkle' : 'closed', mouth: burst ? 'open' : 'smile', blush: burst,
        squash: !burst ? 0.04 : -0.15 * Math.sin(Math.min(1, (e - 1200) / 500) * Math.PI), lift: !burst || still ? 0 : Math.sin(Math.min(1, (e - 1200) / 700) * Math.PI) * 24 })
      const top = headTop(p)
      const ring = (burst ? (e - 1200) / 20 : 0) % 60
      return done(p, [
        ...(burst ? [0, 1, 2, 3, 4, 5].map((i) => ({ k: 'sparkle' as const, x: CX + Math.cos((i / 6) * Math.PI * 2) * (20 + ring), y: top + 40 + Math.sin((i / 6) * Math.PI * 2) * (14 + ring * 0.6), big: i % 2 === 0 })) : []),
        ...(k > 0.4 ? [{ k: 'text' as const, x: STAGE_W / 2, y: 40, text: detail.stage === 'adult' ? 'ALL GROWN UP!' : 'GROWING UP!', align: 'centre' as const }] : []),
        ...(e > 1800 ? hearts(headX(p), top, e - 1800, still) : []),
      ])
    }
  }

  if (!still && !o.asleep && (o.status === 'content' || o.status === 'happy')) {
    const life = lifeAt(o.kind, base.hour, o.t, o.tricks ?? [])
    if (life) return done(pose({ squash: breathe, tail: wag, ...life.over }), life.props)
  }

  // Idle, depending on how it feels.
  switch (o.asleep ? 'sleeping' : o.status) {
    case 'sleeping': {
      props.push({ k: 'cushion', x: CX })
      const p = pose({ lie: 1, eyes: 'closed', mouth: 'smile', squash: breathe * 2, tail: wag * 0.3 })
      return done(p, [...cover, ...zs(headX(p) + 28, headTop(p) + 6, o.t, still), ...(o.lullaby ? notes(headX(p) - 30, headTop(p) + 10, o.t, still) : [])])
    }
    case 'tired': {
      const p = pose({ eyes: t % 3000 < 1100 ? 'closed' : 'droopy', mouth: 'flat', squash: 0.08 + breathe, ears: 0.5, tail: wag * 0.3 })
      return done(p, still || t % 4000 < 2200 ? [{ k: 'sweat', x: headX(p) + 22, y: headTop(p) + 16 + (still ? 0 : Math.floor(t / 300) % 4) }] : [])
    }
    case 'hungry': {
      const p = pose({ x: CX + 30, look: -1, tilt: -0.05, eyes: blink ? 'closed' : 'sparkle', mouth: 'o', squash: breathe, tail: wag })
      return done(p, still || t % 3000 < 1500 ? [{ k: 'rumble', x: CX + 62, y: FLOOR - 36 }] : [])
    }
    case 'bored': {
      const sigh = !still && t % 6000 < 1600
      const p = pose({ eyes: sigh || blink ? 'closed' : 'droopy', mouth: 'pout', tilt: 0.08, ears: 0.6, squash: 0.06 + breathe, look: -0.3 })
      return done(p, still || sigh ? [{ k: 'balloon', x: headX(p) + 16, y: headTop(p) - 14, text: '...' }] : [])
    }
    case 'happy': {
      const ph = t % 2600
      const hop = !still && ph < 560
      const p = pose({
        lift: hop ? Math.sin((ph / 560) * Math.PI) * 14 : 0, paws: hop ? 1 : 0, squash: hop ? -0.1 : breathe,
        eyes: hop ? 'happy' : blink ? 'closed' : 'sparkle', mouth: 'open', blush: true, tail: Math.sin(t / 150) * 0.4,
      })
      const top = headTop(p)
      return done(p, still || ph < 1000 ? [{ k: 'sparkle', x: CX - 48, y: top + 16, big: true }, { k: 'sparkle', x: CX + 50, y: top + 8 }] : [])
    }
    default: {
      const around = still ? 0 : Math.sin(t / 2600)
      const look = around > 0.75 ? 0.8 : around < -0.75 ? -0.8 : 0
      return done(pose({ eyes: blink ? 'closed' : 'open', mouth: 'smile', look, squash: breathe, tail: wag }))
    }
  }
}
