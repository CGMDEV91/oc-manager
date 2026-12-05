/** The room follows the clock of the chosen timezone: sky, sun, moon and the colour of the light change through
 * the day, and sunrise and sunset move with the season. */
export type Phase = 'morning' | 'day' | 'evening' | 'night'

export const PHASES: { value: Phase; label: string }[] = [
  { value: 'morning', label: 'Morning' }, { value: 'day', label: 'Day' }, { value: 'evening', label: 'Evening' }, { value: 'night', label: 'Night' },
]

export const phaseOf = (hour: number): Phase => (hour >= 6 && hour < 9 ? 'morning' : hour >= 9 && hour < 18 ? 'day' : hour >= 18 && hour < 21 ? 'evening' : 'night')

/** Hour of the day (14.5 = 14:30) and day of the year. */
export type Clock = { hour: number; day: number }

/** The clock in a timezone; the computer's own one when it is not given or unknown. */
export function clockIn(timeZone: string | null | undefined, date = new Date()): Clock {
  let month = date.getMonth() + 1, dayOfMonth = date.getDate(), hour = date.getHours(), minute = date.getMinutes()
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(date)
      const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
      month = get('month'); dayOfMonth = get('day'); hour = get('hour'); minute = get('minute')
    } catch { /* unknown timezone: keep this computer's clock */ }
  }
  return { hour: hour + minute / 60, day: Math.round((month - 1) * 30.4 + dayOfMonth) }
}

/** A mid-latitude northern sun (no location is asked for): about 15 h of light in June and 9 h in December. */
export function sunTimes(day: number) {
  const length = 12 + 2.9 * Math.cos((2 * Math.PI * (day - 172)) / 365)
  return { rise: 13 - length / 2, set: 13 + length / 2 }
}

export type Light = {
  hour: number
  /** Colour laid over the room (null at full day); light enough to keep everything readable. */
  tint: string | null
  sky: string
  skyLight: string
  /** Where the sun (or at night the moon) is on its way, 0 = rising, 1 = setting. */
  arc: number
  night: boolean
  /** 0 at full day, 1 at night: how much lamps and screens glow. */
  glow: number
}

type Key = { at: number; tint: [number, number, number, number]; sky: [number, number, number]; glow: number }
const NIGHT = { tint: [20, 30, 90, 0.34] as Key['tint'], sky: [28, 36, 78] as Key['sky'], glow: 1 }
const DAWN = { tint: [255, 150, 120, 0.16] as Key['tint'], sky: [244, 168, 140] as Key['sky'], glow: 0.45 }
const MORNING = { tint: [255, 190, 120, 0.1] as Key['tint'], sky: [170, 214, 240] as Key['sky'], glow: 0.1 }
const DAY = { tint: [255, 190, 120, 0] as Key['tint'], sky: [168, 216, 242] as Key['sky'], glow: 0 }
const DUSK = { tint: [255, 120, 60, 0.2] as Key['tint'], sky: [240, 134, 96] as Key['sky'], glow: 0.55 }

const mix = (a: number, b: number, k: number) => a + (b - a) * k
const rgb = (c: number[]) => `rgb(${c.map(Math.round).join(',')})`

export function lightAt({ hour, day }: Clock): Light {
  const { rise, set } = sunTimes(day)
  const keys: Key[] = [
    { at: 0, ...NIGHT }, { at: rise - 1, ...NIGHT }, { at: rise, ...DAWN }, { at: rise + 1.5, ...MORNING }, { at: rise + 3.5, ...DAY },
    { at: set - 2.5, ...DAY }, { at: set, ...DUSK }, { at: set + 1.2, ...NIGHT }, { at: 24, ...NIGHT },
  ]
  const i = Math.max(1, keys.findIndex((k) => k.at >= hour))
  const a = keys[i - 1], b = keys[i]
  const k = b.at === a.at ? 0 : (hour - a.at) / (b.at - a.at)
  const [r, g, bl] = a.tint.slice(0, 3).map((v, n) => mix(v, b.tint[n], k))
  const alpha = mix(a.tint[3], b.tint[3], k)
  const sky = a.sky.map((v, n) => mix(v, b.sky[n], k))
  const night = hour < rise || hour >= set
  const arc = night ? (((hour - set + 24) % 24) / (24 - (set - rise))) : (hour - rise) / (set - rise)
  return {
    hour, night, arc, glow: mix(a.glow, b.glow, k),
    tint: alpha < 0.01 ? null : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(bl)},${alpha.toFixed(2)})`,
    sky: rgb(sky), skyLight: rgb(sky.map((v) => mix(v, 255, night ? 0.08 : 0.45))),
  }
}

/** A representative moment of each part of the day, for a fixed light. */
export function hourOf(phase: Phase, day: number): number {
  const { rise, set } = sunTimes(day)
  return { morning: rise + 0.7, day: 13, evening: set - 0.2, night: 23.5 }[phase]
}
