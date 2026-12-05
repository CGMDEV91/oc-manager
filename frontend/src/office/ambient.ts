/** What changes with the hour, drawn over the static room: windows, sun and moon, sun shafts, lamps and the clock. */
import type { Light } from './daylight'
import { SCREEN_W, TILE, type Scene } from './types'

type Ctx = CanvasRenderingContext2D
const OUT = '#1d1628'

const fill = (ctx: Ctx, color: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h) }

function body(ctx: Ctx, x: number, y: number, night: boolean) {
  const core = night ? '#f2f0d8' : '#ffe27a'
  fill(ctx, core, x - 1, y - 2, 3, 5); fill(ctx, core, x - 2, y - 1, 5, 3)
  if (night) fill(ctx, '#c9c6b0', x + 1, y - 1, 1, 2)
}

/** Skies seen through windows and above open-air rooms, and the hands of wall clocks. Under the characters. */
export function drawSky(ctx: Ctx, scene: Scene, light: Light) {
  const pal = scene.palette
  const windows = scene.furniture.filter((f) => f.kind === 'window')
  // Rooms painted with stars (the night office, space) are meant to be dark all day.
  if (!pal.stars) windows.forEach((f, i) => {
    const x = f.x * TILE, y = f.y * TILE, w = f.w * TILE
    fill(ctx, light.sky, x + 3, y + 8, w - 6, 18)
    fill(ctx, light.skyLight, x + 3, y + 8, w - 6, 4)
    // One sun for the whole wall: it crosses from the first window to the last.
    const part = light.arc * windows.length - i
    if (part >= 0 && part < 1) body(ctx, x + 6 + Math.round(part * (w - 13)), y + 21 - Math.round(Math.sin(light.arc * Math.PI) * 9), light.night)
    if (light.night) [[6, 11], [11, 15], [22, 10], [26, 18]].forEach(([sx, sy]) => fill(ctx, '#ffe9a8', x + (sx % (w - 4)), y + sy, 1, 1))
    if (pal.snow) [[5, 10], [9, 20], [13, 13], [20, 23], [24, 11], [27, 18], [7, 25]].forEach(([sx, sy]) => fill(ctx, '#ffffff', x + sx, y + sy, 1, 1))
    fill(ctx, OUT, x + w / 2, y + 7, 1, 20); fill(ctx, OUT, x + 2, y + 17, w - 4, 1)
  })
  if (!windows.length && (pal.wallStyle === 'sky' || pal.wallStyle === 'sea' || pal.wallStyle === 'forest')) {
    body(ctx, 12 + Math.round(light.arc * (SCREEN_W - 24)), 11 - Math.round(Math.sin(light.arc * Math.PI) * 7), light.night)
    if (light.night) for (let i = 0; i < 18; i++) fill(ctx, '#ffe9a8', (i * 37 + 9) % SCREEN_W, 2 + (i * 5) % 11, 1, 1)
  }
  for (const f of scene.furniture.filter((c) => c.kind === 'clock')) {
    const cx = f.x * TILE + 8, cy = f.y * TILE + 14
    fill(ctx, '#f4f1e8', cx - 4, cy - 4, 8, 8)
    const hand = (turn: number, length: number) => {
      for (let i = 0; i <= length; i++) fill(ctx, OUT, cx + Math.round(Math.sin(turn * 2 * Math.PI) * i), cy - Math.round(Math.cos(turn * 2 * Math.PI) * i), 1, 1)
    }
    hand((light.hour % 12) / 12, 2)
    hand(light.hour % 1, 4)
  }
}

/** Light falling in through the windows, slanting with the sun. Under the characters. */
export function drawShafts(ctx: Ctx, scene: Scene, light: Light) {
  if (light.night || scene.palette.stars) return
  const slant = (0.5 - light.arc) * 2           // morning light leans one way, evening light the other
  const strength = 0.1 + 0.08 * Math.sin(light.arc * Math.PI)
  const color = light.glow > 0.2 ? `rgba(255,170,90,${strength.toFixed(3)})` : `rgba(255,244,200,${strength.toFixed(3)})`
  for (const f of scene.furniture.filter((c) => c.kind === 'window')) {
    const x = f.x * TILE + 3, w = f.w * TILE - 6, top = (f.y + 2) * TILE
    for (let row = 0; row < 44; row += 2) fill(ctx, color, x + Math.round(slant * row * 0.8), top + row, w, 2)
  }
}

/** Warm light around lamps, fires and lit screens when it gets dark. Over the tint of the room. */
export function drawGlow(ctx: Ctx, scene: Scene, light: Light, screens: { x: number; y: number }[], t: number) {
  if (light.glow <= 0.05) return
  const glow = (x: number, y: number, r: number, color: string) => {
    for (let ring = 3; ring >= 1; ring--) {
      const size = Math.round((r * ring) / 3)
      for (let dy = -size; dy <= size; dy += 2) {
        const half = Math.round(Math.sqrt(size * size - dy * dy))
        fill(ctx, `rgba(${color},${(0.07 * light.glow).toFixed(3)})`, x - half, y + dy, half * 2, 2)
      }
    }
  }
  for (const f of scene.furniture) {
    const x = f.x * TILE + (f.w * TILE) / 2, y = f.y * TILE + 4
    if (f.item === 'lamp') glow(x, y, 26, '255,214,130')
    else if (f.kind === 'fireplace' || f.kind === 'campfire') glow(x, y + 6, 28 + (Math.floor(t / 220) % 2) * 2, '255,140,60')
  }
  for (const s of screens) glow(s.x, s.y, 14, '110,230,220')
}
