/** What the stage shows at a moment: the pet's pose and the props, for each action and each mood. */
import type { PetKind } from '../petArt'
import type { PetAnimation, PetStatus } from '../petCare'
import type { Mouth } from './face'
import type { Prop } from './props'
import { headAt, POSE, type Pose } from './rig'
import { FLOOR } from './scene'

export const DURATION: Record<PetAnimation, number> = {
  pet: 2000, pet_sleep: 2000, treat: 2300, refuse: 1600, play: 2400, play_tired: 2800, exhausted: 3200, sleep: 1800, wake: 2000,
}

export type View = {
  kind: PetKind; status: PetStatus | null; asleep: boolean; hour: number; pet: Pose | null; props: Prop[]; t: number
  /** Hide the pet below this line, for when it is inside a box. */
  petClip?: number
}
export type StageOpts = {
  kind: PetKind; status: PetStatus | null; asleep: boolean; anim: PetAnimation | null; elapsed: number; t: number; reduced: boolean; hour?: number
  /** Where the mouse is on the stage: the hand is drawn there. */
  pointer?: { x: number; y: number } | null
}

export const CX = 160
export const BAG_X = 44
const lerp = (a: number, b: number, k: number) => a + (b - a) * Math.max(0, Math.min(1, k))
const ease = (k: number) => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k) }

/** Where the top of the head is, for the hand and hearts. */
export const headTop = (p: Pose) => headAt(p, FLOOR).top
export const headX = (p: Pose) => headAt(p, FLOOR).x
export const pose = (over: Partial<Pose>): Pose => ({ ...POSE, x: CX, ...over })

const hearts = (x: number, top: number, e: number, still: boolean): Prop[] =>
  [0, 1, 2].flatMap((i) => {
    const k = still ? 10 + i * 6 : (e / 28 + i * 13) % 40
    return k < 34 ? [{ k: 'heart' as const, x: x - 18 + i * 18 + Math.round(Math.sin((e + i * 300) / 200) * 2), y: top - 8 - k }] : []
  })
const zs = (x: number, y: number, t: number, still: boolean): Prop[] => {
  const k = still ? 6 : (t / 60) % 30
  return [{ k: 'z', x: x, y: y - k * 0.6, big: true }, ...(still || k > 12 ? [{ k: 'z' as const, x: x + 14, y: y - 14 - (still ? 4 : (k - 12) * 0.5) }] : [])]
}

/** One moment. Without motion every action shows its most telling moment and nothing moves. */
export function viewAt(o: StageOpts): View {
  const v = momentOf(o)
  if (o.pointer) {   // the mouse hand replaces the automatic one while petting
    v.props = [...v.props.filter((p) => p.k !== 'hand'), { k: 'hand', ...o.pointer }]
  }
  return v
}

function momentOf(o: StageOpts): View {
  const still = o.reduced
  const t = still ? 0 : o.t
  const anim = o.anim && o.elapsed < DURATION[o.anim] ? o.anim : null
  const e = still && anim ? DURATION[anim] * 0.6 : o.elapsed
  const base = { kind: o.kind, status: o.status, asleep: o.asleep, hour: o.hour ?? new Date().getHours(), t }
  const props: Prop[] = [{ k: 'bag', x: BAG_X, y: FLOOR }]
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
      return done(p, [{ k: 'hand', x: headX(p) - 4 + stroke, y: top + 4, tilt: (p.look < -0.05 ? -1 : 1) * 1.05 + stroke / 50 }, ...hearts(headX(p), top, e, still), ...(asleep ? zs(headX(p) + 28, top + 6, o.t, still) : [])])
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
      const p = pose({ eyes: 'happy', blush: true, mouth: 'open', paws: 0.6, tail: Math.sin(e / 90) * 0.4 })
      const top = headTop(p)
      return done(p, [{ k: 'sparkle', x: CX - 46, y: top + 20, big: true }, { k: 'sparkle', x: CX + 48, y: top + 12 }, { k: 'sparkle', x: CX + 6, y: top - 12, big: true }, ...hearts(headX(p), top, e - 1900, still)])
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
      return done(p, zs(headX(p) + 28, headTop(p) + 6, o.t, still))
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
  }

  // Idle, depending on how it feels.
  switch (o.asleep ? 'sleeping' : o.status) {
    case 'sleeping': {
      props.push({ k: 'cushion', x: CX })
      const p = pose({ lie: 1, eyes: 'closed', mouth: 'smile', squash: breathe * 2, tail: wag * 0.3 })
      return done(p, zs(headX(p) + 28, headTop(p) + 6, o.t, still))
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
