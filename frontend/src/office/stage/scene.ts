/** The little room of the care window: wallpaper, a window with the sky of the hour, a wooden floor and a rug. */
import type { PetStatus } from '../petCare'
import { checker, ellipse, hex, poly, ramp, rect, Raster, tint } from './raster'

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

/** The care window shows the pet in the same place as the office: outdoor scenes become a matching backdrop, indoor
 *  ones the little room painted in the colours of that scene. Returns the theme to give to `room`. */
const OUTDOOR: Record<string, string> = { beach: 'beach', forest: 'park', autumn: 'park', garden: 'rooftop', space: 'space' }
export function sceneTheme(id: string, palette: { wallFace: string; wallTop: string; floorA: string; trim: string; skyLight?: string }): string {
  if (OUTDOOR[id]) return OUTDOOR[id]
  const key = `scene_${id}`
  if (!THEMES[key]) {
    THEMES[key] = { wall: tintHex(palette.wallFace, 0.08), stripe: palette.wallFace, floor: palette.floorA, rug: palette.skyLight ?? '#7fb6e0', curtain: tintHex(palette.wallFace, 0.35) }
  }
  return key
}
const tintHex = (h: string, f: number) => {
  const c = tint(hex(h), f)
  return `#${[c & 255, (c >> 8) & 255, (c >> 16) & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

type Sky = 'day' | 'dusk' | 'night'
export const skyAt = (hour: number): Sky => (hour >= 8 && hour < 18 ? 'day' : hour >= 6 && hour < 20 ? 'dusk' : 'night')

const cache = new Map<string, Raster>()

/** The room for a mood and an hour, or a place from a theme (garden, beach, space) or a walk (park, beach, rooftop).
 *  Drawn once and kept. */
export function room(status: PetStatus | null, asleep: boolean, hour: number, theme?: string): Raster {
  const place = theme?.replace(/^room_/, '').replace('garden', 'park')
  if (place && PLACES.includes(place)) {
    const sky = skyAt(hour), key = `${place}|${sky}`
    let r = cache.get(key)
    if (!r) { r = backdrop(place, sky); cache.set(key, r) }
    return r
  }
  const dark = asleep || status === 'sleeping' || status === 'tired'
  const themeKey = theme && THEMES[theme] ? theme : dark ? 'night' : status === 'happy' ? 'happy' : status === 'bored' ? 'bored' : 'content'
  const sky = skyAt(hour)
  const key = `${themeKey}|${sky}|${dark}`
  let r = cache.get(key)
  // Lights off while it sleeps: a scene room gets darker, like the night room.
  const th = THEMES[themeKey], dim = dark && themeKey.startsWith('scene_')
    ? { wall: tintHex(th.wall, -0.45), stripe: tintHex(th.stripe, -0.45), floor: tintHex(th.floor, -0.4), rug: tintHex(th.rug, -0.4), curtain: tintHex(th.curtain, -0.4) } : th
  if (!r) { r = paint(dim, sky, dark); cache.set(key, r) }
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


// Places: the outdoor and space backdrops, for room themes and walks. Each is one picture with a horizon and a floor.
const PLACES = ['park', 'beach', 'rooftop', 'space']
const SKY: Record<Sky, [string, string]> = { day: ['#7cc8ff', '#cdeeff'], dusk: ['#ff8f7a', '#ffd79a'], night: ['#1c2052', '#3c4288'] }
const HORIZON = 124

function fillSky(r: Raster, y1: number, kind: Sky) {
  const T = hex(SKY[kind][0]), B = hex(SKY[kind][1])
  for (let y = 0; y < y1; y++) for (let x = 0; x < STAGE_W; x++) {
    const k = y / y1
    r.set(x, y, k < 0.33 ? T : k < 0.4 && checker(x, y) ? T : k < 0.66 ? mix(T, B) : k < 0.73 && checker(x, y) ? mix(T, B) : B)
  }
  if (kind === 'night') {
    for (let i = 0; i < 40; i++) r.set((i * 97 + 13) % STAGE_W, (i * 53 + 7) % (y1 - 20), hex('#ffffff'))
    r.shape(ellipse(262, 34, 9, 9), ramp('#fff2b0'), { flat: true, noLine: true })
    r.shape(ellipse(266, 31, 8, 8), ramp(SKY.night[0]), { flat: true, noLine: true })
  } else {
    r.shape(ellipse(kind === 'day' ? 262 : 60, kind === 'day' ? 34 : y1 - 24, 10, 10), ramp(kind === 'day' ? '#ffe46a' : '#ffb04a'), { flat: true, noLine: true })
    for (const [cx, cy] of [[70, 32], [170, 52], [292, 62]]) {
      r.shape(ellipse(cx, cy, 14, 5), ramp('#ffffff'), { flat: true, noLine: true })
      r.shape(ellipse(cx + 8, cy - 4, 8, 5), ramp('#ffffff'), { flat: true, noLine: true })
    }
  }
}

/** A colour for the hour: the same, darker at night. */
const shade = (h: string, kind: Sky) => {
  if (kind !== 'night') return h
  const n = parseInt(h.slice(1), 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * 0.55))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function backdrop(name: string, kind: Sky): Raster {
  const r = new Raster(STAGE_W, STAGE_H)
  const g = (h: string) => hex(shade(h, kind)), gr = (h: string, line?: string) => ramp(shade(h, kind), line && shade(line, kind))
  if (name === 'space') return space(r)
  fillSky(r, name === 'beach' ? 96 : HORIZON, name === 'rooftop' && kind === 'day' ? 'dusk' : kind)
  if (name === 'park') {
    for (const [h, base, amp, c] of [[104, 0, 5, '#9ad88a'], [112, 40, 4, '#6cc860']] as const) {
      for (let x = 0; x < STAGE_W; x++) for (let y = h - Math.round(Math.sin((x + base) / 22) * amp + Math.sin((x + base) / 9) * 1.5); y < HORIZON; y++) r.set(x, y, g(c))
    }
    for (const tx of [34, 290]) {   // two trees
      r.shape(rect(tx - 3, 84, 7, 44), gr('#a86a3a', '#4a2a14'), { flat: true })
      for (const [dx, dy, rad] of [[0, 70, 20], [-14, 82, 13], [14, 82, 13], [0, 56, 14]]) r.shape(ellipse(tx + dx, dy, rad, rad * 0.9), gr('#4cb85a', '#1e5a2e'))
    }
    for (let x = 0; x < STAGE_W; x += 9) { r.shape(rect(x, 110, 6, 16), gr('#fff4e2', '#8a6a4a'), { flat: true }); r.fillRect(x, 109, 6, 1, g('#fff4e2')) }
    r.fillRect(0, 114, STAGE_W, 2, g('#c9a37a')); r.fillRect(0, 121, STAGE_W, 2, g('#c9a37a'))
    for (let y = HORIZON; y < STAGE_H; y++) for (let x = 0; x < STAGE_W; x++) {
      const band = Math.floor((y - HORIZON) / 12) % 2
      let c = band ? g('#6cc860') : g('#7ad46a')
      if (y === HORIZON) c = g('#3e9a48')
      else if ((x * 7 + y * 13) % 41 === 0) c = g('#3e9a48')
      r.set(x, y, c)
    }
    for (const [x, y, c] of [[40, 150, '#ff7fb0'], [90, 192, '#ffe46a'], [250, 158, '#ffffff'], [296, 190, '#ff7fb0'], [132, 172, '#ffe46a'], [210, 196, '#ffffff']] as const) {
      r.fillRect(x - 1, y, 3, 1, g(c)); r.fillRect(x, y - 1, 1, 3, g(c)); r.set(x, y, g('#ff9a3a'))
    }
  } else if (name === 'beach') {
    for (let y = 96; y < 132; y++) for (let x = 0; x < STAGE_W; x++) {
      const wave = (y - 96) % 7 === 0 && (x + y * 5) % 14 < 9
      r.set(x, y, wave ? g('#8cd0f8') : y < 104 ? g('#3a9ae0') : g('#4aa8e8'))
    }
    for (let x = 0; x < STAGE_W; x++) if (checker(x, 0) || (x + 3) % 5 === 0) r.set(x, 131, g('#ffffff'))
    for (let y = 132; y < STAGE_H; y++) for (let x = 0; x < STAGE_W; x++) r.set(x, y, (x * 11 + y * 17) % 29 === 0 ? g('#d8b86a') : y < 140 && checker(x, y) ? g('#e8cc86') : g('#f2dc9a'))
    r.shape(rect(268, 96, 3, 62), gr('#fff4e2', '#8a6a4a'), { flat: true })   // umbrella
    r.shape(poly([[240, 102], [300, 102], [284, 86], [256, 86]]), gr('#ff6a6a', '#7a1a26'))
    r.shape(poly([[262, 102], [276, 102], [272, 86], [266, 86]]), gr('#ffffff', '#8a6a6a'), { flat: true, noLine: true })
    for (const [x, y] of [[60, 160], [120, 188], [220, 176]]) r.shape(ellipse(x, y, 4, 3), gr('#ffb4c0', '#7a3a4a'), { flat: true })
  } else {   // rooftop
    for (const [x, w, h] of [[0, 34, 52], [30, 28, 70], [56, 36, 44], [90, 26, 78], [114, 40, 56], [152, 30, 66], [180, 34, 48], [212, 28, 82], [238, 38, 58], [274, 46, 70]] as const) {
      r.shape(rect(x, HORIZON - 10 - h, w, h + 10), gr(kind === 'night' ? '#2a2a50' : '#6a5a8a', '#1a1a30'), { flat: true })
      for (let wy = HORIZON - 4 - h; wy < HORIZON - 16; wy += 9) for (let wx = x + 4; wx < x + w - 4; wx += 8) if ((wx * 3 + wy) % 5 < 3) r.fillRect(wx, wy, 3, 4, hex('#ffd98a'))
    }
    r.shape(rect(0, HORIZON - 10, STAGE_W, 20), gr('#b86a4a', '#5a2a1a'), { flat: true })   // the parapet
    for (let y = HORIZON - 8; y < HORIZON + 8; y += 5) for (let x = (y % 10 ? 0 : 6); x < STAGE_W; x += 12) r.fillRect(x, y, 1, 5, g('#8a4a30'))
    for (let y = HORIZON + 10; y < STAGE_H; y++) for (let x = 0; x < STAGE_W; x++) {
      const row = Math.floor((y - HORIZON) / 14), tile = 30 + row * 6
      r.set(x, y, (y - HORIZON) % 14 === 0 || (x + row * 9) % tile === 0 ? g('#7a7a8a') : (x + y) % 2 === 0 && row === 0 ? g('#9a9aaa') : g('#a8a8b8'))
    }
    for (let x = 6; x < STAGE_W; x += 24) { r.set(x, HORIZON - 26 + Math.round(Math.sin(x / 20) * 3), hex('#ffe46a')); r.set(x + 1, HORIZON - 26 + Math.round(Math.sin(x / 20) * 3), hex('#ffe46a')) }
  }
  return r
}

function space(r: Raster): Raster {
  const T = hex('#0c0a24'), B = hex('#2a1a5a')
  for (let y = 0; y < HORIZON; y++) for (let x = 0; x < STAGE_W; x++) r.set(x, y, y < 40 ? T : y < 48 && checker(x, y) ? T : y < 96 ? mix(T, B) : B)
  for (let i = 0; i < 60; i++) r.set((i * 71 + 19) % STAGE_W, (i * 37 + 5) % (HORIZON - 4), i % 7 === 0 ? hex('#ffe46a') : hex('#ffffff'))
  r.shape(ellipse(74, 58, 32, 32), ramp('#e8884a', '#5a2a3a'))
  r.shape(ellipse(74, 58, 52, 8, -0.3), ramp('#ffd2a0', '#7a4a3a'), { flat: true, noLine: true, clip: false })
  r.shape(ellipse(74, 58, 30, 30), ramp('#e8884a', '#5a2a3a'), { clip: false })
  r.shape(ellipse(250, 30, 8, 8), ramp('#cfd2e8', '#4a4a6a'))
  for (let y = HORIZON; y < STAGE_H; y++) for (let x = 0; x < STAGE_W; x++) {
    const row = Math.floor((y - HORIZON) / 13), tile = 34 + row * 8
    r.set(x, y, (y - HORIZON) % 13 === 0 || (x + row * 11) % tile === 0 ? hex('#34345a') : y === HORIZON + 1 ? hex('#7a7aa8') : checker(x, y) && row === 0 ? hex('#4a4a74') : hex('#52527e'))
  }
  for (const [x, y, c] of [[30, 150, '#6ff5e8'], [120, 140, '#ff7fb0'], [250, 168, '#6ff5e8'], [300, 146, '#ffe46a'], [190, 190, '#ff7fb0']] as const) r.fillRect(x, y, 3, 2, hex(c))
  return r
}
