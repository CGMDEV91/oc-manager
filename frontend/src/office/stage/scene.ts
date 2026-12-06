/** The little room of the care window: wallpaper, a window with the sky of the hour, a wooden floor and a rug. */
import type { PetStatus } from '../petCare'
import { checker, ellipse, hex, ramp, rect, Raster, tint } from './raster'

export const STAGE_W = 320
export const STAGE_H = 200
export const FLOOR = 180
const WALL_END = 122

type Theme = { wall: string; stripe: string; floor: string; rug: string; curtain: string }
const THEMES: Record<string, Theme> = {
  content: { wall: '#f4e4c8', stripe: '#ecd6b2', floor: '#c98e5a', rug: '#7fb6e0', curtain: '#f59ab4' },
  happy: { wall: '#fde2d2', stripe: '#f8cfbd', floor: '#d29660', rug: '#ffa2bc', curtain: '#ffb36b' },
  bored: { wall: '#dcd8d3', stripe: '#cfcac4', floor: '#a88d76', rug: '#a6adbb', curtain: '#b4b0c4' },
  night: { wall: '#5c5a7c', stripe: '#545274', floor: '#6c5a52', rug: '#566a9a', curtain: '#8a6aa8' },
}

type Sky = 'day' | 'dusk' | 'night'
export const skyAt = (hour: number): Sky => (hour >= 8 && hour < 18 ? 'day' : hour >= 6 && hour < 20 ? 'dusk' : 'night')

const cache = new Map<string, Raster>()

/** The room for a mood and an hour. Drawn once and kept. */
export function room(status: PetStatus | null, asleep: boolean, hour: number): Raster {
  const themeKey = asleep || status === 'sleeping' || status === 'tired' ? 'night' : status === 'happy' ? 'happy' : status === 'bored' ? 'bored' : 'content'
  const sky = skyAt(hour)
  const key = `${themeKey}|${sky}`
  let r = cache.get(key)
  if (!r) { r = paint(THEMES[themeKey], sky, themeKey === 'night'); cache.set(key, r) }
  return r
}

function paint(th: Theme, sky: Sky, lightsOff: boolean): Raster {
  const r = new Raster(STAGE_W, STAGE_H)
  const wall = hex(th.wall), stripe = hex(th.stripe)
  // Wallpaper: soft stripes with little dots, darker under the ceiling.
  for (let y = 0; y < WALL_END; y++) for (let x = 0; x < STAGE_W; x++) {
    let c = (x % 20) < 9 ? stripe : wall
    if ((x % 20) === 14 && (y % 10) === 5) c = stripe
    if (y < 6 || (y < 12 && checker(x, y))) c = tint(c, -0.12)
    r.set(x, y, c)
  }
  // Skirting board.
  const board = ramp(lightsOff ? '#8a7f98' : '#fff7ea')
  r.fillRect(0, WALL_END - 8, STAGE_W, 8, board.base)
  r.fillRect(0, WALL_END - 8, STAGE_W, 1, board.hi)
  r.fillRect(0, WALL_END - 1, STAGE_W, 1, board.line)
  // Wooden floor in perspective.
  const wood = ramp(th.floor)
  const rows = [WALL_END, 127, 133, 141, 151, 163, 177, 193, 220]
  for (let i = 0; i < rows.length - 1; i++) {
    const y0 = rows[i], y1 = Math.min(rows[i + 1], STAGE_H), plank = 26 + i * 9
    for (let y = y0; y < y1; y++) for (let x = 0; x < STAGE_W; x++) {
      let c = i % 2 ? wood.base : tint(wood.base, 0.06)
      if (y === y0) c = wood.lo
      else if ((x + i * 17) % plank === 0) c = wood.lo
      else if (y === y0 + 1 && checker(x, y)) c = wood.hi
      if (y < WALL_END + 4 && checker(x, y)) c = tint(c, -0.2)   // shadow along the wall
      r.set(x, y, c)
    }
  }
  windowAndSky(r, th, sky)
  picture(r)
  // Sunlight from the window on the floor.
  if (!lightsOff && sky !== 'night') {
    for (let y = WALL_END + 2; y < 160; y++) {
      const k = (y - WALL_END) / 40
      const x0 = 206 - k * 46, x1 = 270 - k * 34
      for (let x = Math.round(x0); x < x1; x++) if (checker(x, y) || y < WALL_END + 12) r.blend(x, y, hex(sky === 'dusk' ? '#ffd09a' : '#fff8dc'), 0.22)
    }
  }
  // Rug.
  const rug = ramp(th.rug)
  r.shape(ellipse(160, FLOOR + 1, 118, 15), rug, { flat: true })
  const inner = ellipse(160, FLOOR + 1, 102, 10)
  for (let y = inner.box.y0; y <= inner.box.y1; y++) for (let x = inner.box.x0; x <= inner.box.x1; x++) {
    if (inner.inside(x, y) && !inner.inside(x, y - 1)) r.set(x, y, rug.hi)
    else if (inner.inside(x, y) && (x + y * 3) % 8 === 0) r.set(x, y, rug.hi)
  }
  return r
}

function windowAndSky(r: Raster, th: Theme, sky: Sky) {
  const frame = ramp('#fff4e2', '#8a6a4a')
  r.shape(rect(214, 18, 76, 72), frame, { flat: true })
  const [top, low] = sky === 'day' ? ['#7cc8ff', '#cdeeff'] : sky === 'dusk' ? ['#ff8f7a', '#ffd79a'] : ['#1c2052', '#3c4288']
  const T = hex(top), B = hex(low)
  for (let y = 23; y < 85; y++) for (let x = 219; x < 285; x++) {
    const k = (y - 23) / 62
    r.set(x, y, k < 0.33 ? T : k < 0.4 && checker(x, y) ? T : k < 0.66 ? mix(T, B) : k < 0.73 && checker(x, y) ? mix(T, B) : B)
  }
  if (sky === 'night') {
    for (const [x, y] of [[226, 30], [240, 44], [262, 28], [276, 52], [232, 66], [270, 74], [250, 60]]) r.set(x, y, hex('#ffffff'))
    r.shape(ellipse(268, 38, 7, 7), ramp('#fff2b0'), { flat: true, noLine: true })
    r.shape(ellipse(272, 35, 6, 6), ramp(top), { flat: true, noLine: true })
  } else {
    r.shape(ellipse(sky === 'day' ? 270 : 236, sky === 'day' ? 36 : 72, 7, 7), ramp(sky === 'day' ? '#ffe46a' : '#ffb04a'), { flat: true, noLine: true })
    for (const [cx, cy] of [[236, 46], [262, 64]]) {
      r.shape(ellipse(cx, cy, 10, 4), ramp('#ffffff'), { flat: true, noLine: true })
      r.shape(ellipse(cx + 6, cy - 3, 6, 4), ramp('#ffffff'), { flat: true, noLine: true })
    }
    // Distant hills.
    for (let x = 219; x < 285; x++) {
      const h = 78 - Math.round(Math.sin(x / 9) * 3 + Math.sin(x / 4) * 1.5)
      for (let y = h; y < 85; y++) r.set(x, y, hex(sky === 'day' ? '#7ccf7a' : '#c08a6a'))
    }
  }
  // Window bars.
  r.fillRect(251, 23, 2, 62, frame.base)
  r.fillRect(219, 53, 66, 2, frame.base)
  r.fillRect(214, 90, 76, 3, frame.lo)
  // Curtains with folds, and the rod.
  const cur = ramp(th.curtain)
  for (const [x0, x1] of [[204, 222], [282, 300]]) {
    for (let y = 12; y < 100; y++) for (let x = x0; x < x1; x++) {
      const fold = (x - x0) % 6
      const sway = y > 80 ? Math.round((y - 80) / 5) * (x0 < 250 ? -1 : 1) : 0
      const c = fold === 0 ? cur.lo : fold === 1 && checker(x, y) ? cur.lo : fold === 4 ? cur.hi : cur.base
      r.set(x + sway, y, c)
    }
  }
  r.fillRect(198, 9, 108, 3, hex('#8a6a4a'))
  r.fillRect(196, 8, 4, 5, hex('#5a4028')); r.fillRect(304, 8, 4, 5, hex('#5a4028'))
}

function picture(r: Raster) {   // a small framed picture of hills and the sun
  r.shape(rect(34, 28, 46, 36), ramp('#b07a4a', '#5a3a20'), { flat: true })
  r.fillRect(38, 32, 38, 28, hex('#cdeeff'))
  for (let x = 38; x < 76; x++) {
    const h = 50 - Math.round(Math.sin((x - 30) / 6) * 4)
    for (let y = h; y < 60; y++) r.set(x, y, hex(y > h + 1 ? '#5fbf6a' : '#8bdc78'))
  }
  r.shape(ellipse(66, 40, 4, 4), ramp('#ffd23f'), { flat: true, noLine: true })
}

const mix = (a: number, b: number) => (((a & 0xfefefefe) >>> 1) + ((b & 0xfefefefe) >>> 1)) >>> 0 | 0xff000000

/** A dithered shadow on the floor, smaller when the thing above it is higher. */
export function shadow(r: Raster, x: number, w: number, lift: number) {
  const k = Math.max(0.35, 1 - lift / 60)
  const e = ellipse(x, FLOOR + 1, (w / 2) * k, 4.5 * k)
  for (let y = e.box.y0; y <= e.box.y1; y++) for (let xx = e.box.x0; xx <= e.box.x1; xx++) {
    if (e.inside(xx, y) && (checker(xx, y) || k > 0.8)) r.blend(xx, y, hex('#3a2840'), 0.35)
  }
}
