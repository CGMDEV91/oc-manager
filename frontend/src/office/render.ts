/**
 * Canvas renderer, 240x160. Everything is drawn here with flat colours and 1-px dark outlines (original art).
 * The static room is painted once into an offscreen layer; characters, screens, steam, bubbles and the dialog box
 * are drawn every frame.
 */
import { ADVANCE, drawText, textWidth, wrap } from './art/font'
import { refine, refinedPalette } from './art/refine'
import { defaultLook, FRAME_H, FRAME_W, frameCanvas, shade, type Look } from './art/sprites'
import { drawGlow, drawShafts, drawSky } from './ambient'
import type { Antics } from './antics'
import { drawChatter, drawDeskAntics, drawHeadAntics } from './anticsArt'
import { PET_ART, type PetKind } from './petArt'
import type { Light } from './daylight'
import { UNKNOWN, type Energy } from './energy'
import type { Pet } from './pet'
import { characterAt, placeBox, type Label } from './labels'
import { DETAIL, SCREEN_H, SCREEN_W, TILE, type Furniture, type Scene } from './types'
import { activityOf, type Character, type World } from './world'

type Ctx = CanvasRenderingContext2D
const OUT = '#1d1628'

export type Dialog = { text: string; shown: number; visible: boolean }
export type RenderOpts = { energy?: Map<string, Energy>; selected?: string | null; pointer?: { x: number; y: number } | null; debug?: boolean; looks?: Record<string, Look>; dialog?: Dialog; wipe?: number; reducedMotion?: boolean; light?: Light; activity?: boolean; pet?: Pet | null; antics?: Antics; petKind?: PetKind; petName?: string
  /** Level of each agent name and of the pet, with how far it is to the next one (0..1). */
  levels?: Map<string, Level>; petLevel?: Level | null }
export type Level = { level: number; frac: number }

function rect(ctx: Ctx, x: number, y: number, w: number, h: number, fill: string, outline: string | null = OUT) {
  if (!outline) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); return }
  // A fine outline, lit along the top and left, shaded along the bottom.
  ctx.fillStyle = outline; ctx.fillRect(x, y, w, h)
  ctx.fillStyle = fill; ctx.fillRect(x + 0.5, y + 0.5, w - 1, h - 1)
  if (w < 3 || h < 3) return
  ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fillRect(x + 0.5, y + 0.5, w - 1, 0.5); ctx.fillRect(x + 0.5, y + 1, 0.5, h - 2)
  ctx.fillStyle = 'rgba(20,12,30,0.22)'; ctx.fillRect(x + 0.5, y + h - 1.5, w - 1, 1); ctx.fillRect(x + w - 1, y + 1, 0.5, h - 2.5)
}
/** A mark finer than a room pixel. */
const fine = (ctx: Ctx, c: string, x: number, y: number, w = 0.5, h = 0.5) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h) }
const px = (ctx: Ctx, x: number, y: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1) }

// ------------------------------------------------------------------ static room
function paintFloor(ctx: Ctx, s: Scene) {
  const p = s.palette
  s.tiles.forEach((row, ty) => [...row].forEach((ch, tx) => {
    const x = tx * TILE, y = ty * TILE
    if (ch === '#') return
    if (p.floorStyle === 'sand' || p.floorStyle === 'grass') {
      ctx.fillStyle = p.floorA; ctx.fillRect(x, y, TILE, TILE)
      // Fixed speckles: grains of sand or tufts of grass, different from tile to tile.
      for (let i = 0; i < 14; i++) fine(ctx, i % 3 ? p.floorB : p.floorLine, x + ((tx * 5 + ty * 13 + i * 11) % 31) / 2, y + ((tx * 17 + ty * 7 + i * 5) % 31) / 2, 0.5, p.floorStyle === 'grass' ? 1 : 0.5)
      for (let i = 0; i < 7; i++) {
        const sx = (tx * 7 + ty * 3 + i * 5) % 15, sy = (tx * 3 + ty * 11 + i * 7) % 14
        ctx.fillStyle = i % 2 ? p.floorLine : p.floorB
        ctx.fillRect(x + sx, y + sy, p.floorStyle === 'grass' ? 1 : 2, p.floorStyle === 'grass' ? 2 : 1)
      }
      return
    }
    if (p.floorStyle === 'tiles') {
      ctx.fillStyle = (tx + ty) % 2 ? p.floorB : p.floorA
      ctx.fillRect(x, y, TILE, TILE)
      fine(ctx, 'rgba(255,255,255,0.16)', x, y, TILE - 0.5, 0.5); fine(ctx, 'rgba(255,255,255,0.12)', x, y, 0.5, TILE - 0.5)
      for (let i = 0; i < 4; i++) fine(ctx, 'rgba(20,12,30,0.10)', x + 1 + ((tx * 11 + i * 7) % 27) / 2, y + 1 + ((ty * 13 + i * 9) % 27) / 2)
      ctx.fillStyle = p.floorLine
      ctx.fillRect(x, y + TILE - 0.5, TILE, 0.5); ctx.fillRect(x + TILE - 0.5, y, 0.5, TILE)
      return
    }
    for (let r = 0; r < 4; r++) {
      const plank = ty * 4 + r
      ctx.fillStyle = plank % 2 ? p.floorB : p.floorA
      ctx.fillRect(x, y + r * 4, TILE, 4)
      fine(ctx, 'rgba(255,255,255,0.12)', x, y + r * 4, TILE, 0.5)
      // Grain: a few short strokes, different on every plank.
      for (let i = 0; i < 3; i++) fine(ctx, 'rgba(60,30,10,0.16)', x + ((plank * 13 + tx * 29 + i * 11) % 26) / 2, y + r * 4 + 1 + (i % 3) / 2, 1.5 + (i % 2), 0.5)
      ctx.fillStyle = p.floorLine
      ctx.fillRect(x, y + r * 4 + 3.5, TILE, 0.5)
      const seam = (plank * 7 + tx * 16) % 32
      if (seam < 16) ctx.fillRect(x + seam, y + r * 4, 0.5, 3.5)
    }
  }))
}

function paintWalls(ctx: Ctx, s: Scene) {
  const p = s.palette
  s.tiles.forEach((row, ty) => [...row].forEach((ch, tx) => {
    if (ch !== '#') return
    const x = tx * TILE, y = ty * TILE
    const below = s.tiles[ty + 1]?.[tx]
    ctx.fillStyle = below === '#' ? p.wallTop : p.wallFace
    ctx.fillRect(x, y, TILE, TILE)
    if (p.wallStyle === 'sea') {
      if (below === '#') {  // sky with a sun and a few clouds
        if (tx === 12) { rect(ctx, x + 3, y + 3, 10, 10, '#ffd23f', '#f2a93b') }
        if (tx % 6 === 2) { ctx.fillStyle = '#ffffff'; ctx.fillRect(x + 1, y + 7, 14, 3); ctx.fillRect(x + 4, y + 5, 7, 2) }
        ctx.fillStyle = '#1f84b8'; ctx.fillRect(x, y + 13, TILE, 3)
      } else {  // sea, waves and the foam on the shore
        ctx.fillStyle = '#1f84b8'; ctx.fillRect(x, y, TILE, 4)
        ctx.fillStyle = p.wallLine
        ctx.fillRect(x + (tx * 5) % 9, y + 4, 6, 1); ctx.fillRect(x + (tx * 11 + 4) % 10, y + 9, 5, 1)
        ctx.fillStyle = p.trim; ctx.fillRect(x, y + 13, TILE, 3); ctx.fillRect(x + (tx % 2) * 8 + 1, y + 12, 6, 1)
      }
      return
    }
    if (p.wallStyle === 'space') {
      for (let i = 0; i < 4; i++) px(ctx, x + (tx * 7 + ty * 5 + i * 11) % 16, y + (tx * 13 + i * 5) % 13, i % 2 ? '#ffe9a8' : '#ffffff')
      if (below === '#' && tx === 3) { rect(ctx, x + 2, y + 5, 22, 20, '#d97a4f', null); ctx.fillStyle = '#f0a070'; ctx.fillRect(x + 4, y + 8, 18, 4); ctx.fillStyle = '#9aa3c4'; ctx.fillRect(x - 3, y + 16, 32, 2) }
      if (below !== '#') { ctx.fillStyle = p.trim; ctx.fillRect(x, y + 11, TILE, 5); ctx.fillStyle = p.wallLine; ctx.fillRect(x, y + 13, TILE, 1); ctx.fillStyle = OUT; ctx.fillRect(x, y + 10, TILE, 1); ctx.fillRect(x + 7, y, 2, 10) }
      return
    }
    if (p.wallStyle === 'forest') {
      // A line of firs against the dusk.
      const top = below === '#' ? 6 + (tx % 3) * 2 : 0
      if (below === '#') { ctx.fillStyle = '#8fc7ee'; ctx.fillRect(x, y, TILE, TILE) }
      ctx.fillStyle = p.wallTop
      for (let r = top; r < TILE; r++) { const half = below === '#' ? Math.min(8, 1 + (r - top)) : 8; ctx.fillRect(x + 8 - half, y + r, half * 2, 1) }
      if (below !== '#') {
        for (let r = 0; r < 13; r++) { ctx.fillStyle = p.wallFace; const half = 1 + Math.floor((r % 7) * 0.9); ctx.fillRect(x + 8 - half, y + r, half * 2, 1) }
        ctx.fillStyle = p.trim; ctx.fillRect(x + 7, y + 12, 3, 4)
      }
      return
    }
    if (p.wallStyle === 'sky') {
      // Open air: clouds above and a brick parapet along the edge.
      if (below === '#') { if (tx % 5 === 1 || tx % 5 === 2) {
        ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y + 7, TILE, 4); ctx.fillRect(x + (tx % 5 === 1 ? 7 : 0), y + 4, 9, 3)
        fine(ctx, '#ffffff', x + (tx % 5 === 1 ? 9 : 1), y + 3, 5, 1); fine(ctx, '#d4ebfa', x, y + 10, TILE, 1)
      } }
      else {
        ctx.fillStyle = p.trim; ctx.fillRect(x, y + 6, TILE, 10)
        ctx.fillStyle = '#a9735a'; ctx.fillRect(x, y + 6, TILE, 2)
        ctx.fillStyle = OUT; ctx.fillRect(x, y + 5, TILE, 1); ctx.fillRect(x + ((tx % 2) * 8), y + 8, 1, 4); ctx.fillRect(x + 4, y + 12, 1, 4); ctx.fillRect(x, y + 12, TILE, 1)
      }
      return
    }
    if (below !== '#') {
      ctx.fillStyle = p.wallLine
      for (let i = 0; i < TILE; i += 8) { ctx.fillRect(x + i, y, 0.5, TILE - 3); fine(ctx, 'rgba(255,255,255,0.14)', x + i + 0.5, y, 0.5, TILE - 3) }
      for (let i = 2; i < TILE - 4; i += 4) for (let j = 0; j < 2; j++) fine(ctx, p.wallLine, x + 4 + j * 8 - (i % 8 === 2 ? 1.5 : -1.5), y + i)
      ctx.fillStyle = p.trim
      ctx.fillRect(x, y + TILE - 3, TILE, 3)
      fine(ctx, 'rgba(255,255,255,0.25)', x, y + TILE - 3, TILE, 0.5); fine(ctx, 'rgba(20,12,30,0.35)', x, y + TILE - 0.5, TILE, 0.5)
    } else {
      ctx.fillStyle = p.trim
      ctx.fillRect(x, y + TILE - 6, TILE, 1)
    }
  }))
}

/** Things the user places, one tile each. */
function paintDecor(ctx: Ctx, item: string, x: number, y: number) {
  const fill = (c: string, dx: number, dy: number, w: number, h: number) => { ctx.fillStyle = c; ctx.fillRect(x + dx, y + dy, w, h) }
  const stand = () => rect(ctx, x + 3, y + 11, 10, 5, '#7a5236')
  switch (item) {
    case 'plant':
      rect(ctx, x + 4, y + 9, 8, 7, '#c8643c')
      fill('#4caf68', 7, 3, 2, 6); fill('#4caf68', 4, 6, 3, 2); fill('#4caf68', 9, 5, 3, 2)
      rect(ctx, x + 5, y, 6, 5, '#e07aa8'); fill('#ffd23f', 7, 2, 2, 1)
      break
    case 'lamp':
      rect(ctx, x + 3, y - 4, 10, 8, '#ffe08a')
      fill(OUT, 7, 4, 2, 10); fill(OUT, 4, 14, 8, 2)
      break
    case 'crates':
      rect(ctx, x + 1, y + 7, 14, 9, '#a9753f'); fill('#7a5236', 2, 11, 12, 1)
      rect(ctx, x + 4, y, 9, 8, '#c79a62'); fill('#7a5236', 5, 3, 7, 1)
      break
    case 'cup':
      stand()
      rect(ctx, x + 4, y, 8, 7, '#f2c14e'); fill('#f2c14e', 7, 7, 2, 4); fill(OUT, 2, 1, 2, 3); fill(OUT, 12, 1, 2, 3); fill('#fff3c4', 6, 1, 1, 4)
      break
    case 'star':
      stand()
      rect(ctx, x + 6, y, 4, 11, '#d5dbe8'); rect(ctx, x + 2, y + 3, 12, 4, '#d5dbe8'); fill('#d5dbe8', 6, 4, 4, 2); fill('#ffffff', 7, 2, 1, 3)
      break
    case 'shield':
      stand()
      rect(ctx, x + 3, y, 10, 8, '#d9524f'); rect(ctx, x + 5, y + 7, 6, 4, '#d9524f'); fill('#f4f1e8', 7, 2, 2, 7); fill('#f4f1e8', 5, 4, 6, 2)
      break
    case 'cactus':
      rect(ctx, x + 4, y + 10, 8, 6, '#c0643f')
      rect(ctx, x + 6, y - 2, 4, 13, '#4caf68', '#2d7a3d'); rect(ctx, x + 2, y + 2, 3, 5, '#4caf68', '#2d7a3d'); rect(ctx, x + 11, y, 3, 5, '#4caf68', '#2d7a3d')
      fill('#e07aa8', 7, -3, 2, 2)
      break
    case 'beanbag':
      rect(ctx, x + 1, y + 6, 14, 10, '#9b64c8'); rect(ctx, x + 3, y + 3, 10, 6, '#b583de'); fill('#7d4aa8', 3, 13, 10, 1)
      break
    case 'aquarium':
      rect(ctx, x + 1, y + 11, 14, 5, '#5c6372')
      rect(ctx, x + 1, y - 1, 14, 13, '#3d8fd8', '#bfe6ff'); fill('#6fb8f0', 2, 0, 12, 2)
      fill('#ffd23f', 4, 4, 3, 2); fill('#e8743b', 7, 4, 1, 2); fill('#e5484d', 10, 7, 3, 2); fill('#4caf68', 3, 8, 1, 3); fill('#4caf68', 12, 6, 1, 5)
      break
    case 'arcade':
      rect(ctx, x + 2, y - 8, 12, 24, '#4d3a8c'); rect(ctx, x + 4, y - 5, 8, 7, '#12303a')
      fill('#ff4fc3', 5, -4, 2, 2); fill('#3de0e8', 8, -2, 3, 1)
      rect(ctx, x + 3, y + 3, 10, 3, '#2f2560'); fill('#e5484d', 5, 4, 2, 1); fill('#ffd23f', 9, 4, 2, 1)
      break
    case 'globe':
      rect(ctx, x + 3, y + 1, 10, 10, '#4d7fd8'); fill('#4caf68', 5, 3, 3, 3); fill('#4caf68', 9, 6, 3, 3)
      fill(OUT, 7, 11, 2, 3); rect(ctx, x + 4, y + 13, 8, 3, '#a9753f')
      break
    case 'snowman':
      rect(ctx, x + 3, y + 6, 10, 10, '#f4f8ff'); rect(ctx, x + 4, y - 2, 8, 8, '#f4f8ff')
      fill(OUT, 6, 1, 1, 1); fill(OUT, 9, 1, 1, 1); fill('#e8743b', 8, 3, 3, 1); fill('#e5484d', 4, 5, 8, 2); fill(OUT, 8, 9, 1, 1); fill(OUT, 8, 12, 1, 1)
      rect(ctx, x + 5, y - 6, 6, 5, '#2c2333')
      break
    case 'statue':
      stand()
      rect(ctx, x + 5, y - 4, 6, 6, '#b8c0b4'); rect(ctx, x + 4, y + 2, 8, 6, '#b8c0b4'); fill(OUT, 5, 8, 2, 3); fill(OUT, 9, 8, 2, 3); fill('#b8c0b4', 2, 1, 2, 4); fill('#b8c0b4', 12, -2, 2, 4)
      break
  }
}

/** One thing of a room, drawn at its place: also used for previews and thumbnails. */
export function paintThing(ctx: Ctx, f: Furniture, pal: Scene['palette']) { paintFurniture(ctx, f, pal) }

function paintFurniture(ctx: Ctx, f: Furniture, pal: Scene['palette']) {
  const x = f.x * TILE, y = f.y * TILE, w = f.w * TILE, h = f.h * TILE
  switch (f.kind) {
    case 'window': {
      rect(ctx, x + 2, y + 7, w - 4, 20, pal.sky ?? '#a8d8f2')
      ctx.fillStyle = pal.skyLight ?? '#d8f0fc'; ctx.fillRect(x + 3, y + 8, w - 6, 5)
      if (pal.snow) [[5, 10], [9, 20], [13, 13], [20, 23], [24, 11], [27, 18], [7, 25]].forEach(([sx, sy]) => px(ctx, x + sx, y + sy, '#ffffff'))
      if (pal.stars) [[5, 10], [11, 14], [20, 9], [25, 21], [8, 22]].forEach(([sx, sy]) => px(ctx, x + sx, y + sy, '#ffe9a8'))
      for (const [cx, cy] of [[w - 14, 11], [7, 14]]) { fine(ctx, 'rgba(255,255,255,0.8)', x + cx, y + cy, 6, 1.5); fine(ctx, 'rgba(255,255,255,0.8)', x + cx + 1.5, y + cy - 1, 3, 1) }
      ctx.fillStyle = OUT; ctx.fillRect(x + w / 2, y + 7, 1, 20); ctx.fillRect(x + 2, y + 17, w - 4, 1)
      for (let i = 0; i < 5; i++) px(ctx, x + 6 + i, y + 22 - i, '#ffffff')
      ctx.fillStyle = '#e9e2d4'; ctx.fillRect(x + 1, y + 27, w - 2, 2)
      break
    }
    case 'clock':
      rect(ctx, x + 3, y + 9, 10, 10, '#f4f1e8')
      for (const [dx, dy] of [[7.75, 10], [7.75, 17.5], [4, 13.75], [11.5, 13.75]]) fine(ctx, '#8d96a8', x + dx, y + dy)
      ctx.fillStyle = OUT; ctx.fillRect(x + 8, y + 11, 1, 4); ctx.fillRect(x + 8, y + 14, 3, 1)
      break
    case 'board': {
      rect(ctx, x + 2, y + 6, w - 4, 20, '#eef1f6', '#8d96a8')
      const marks = ['#4d7fd8', '#d9524f', '#4caf68']
      marks.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(x + 6 + i * 12, y + 10 + (i % 2) * 6, 9, 1); ctx.fillRect(x + 6 + i * 12, y + 13 + (i % 2) * 6, 6, 1) })
      ctx.fillStyle = '#8d96a8'; ctx.fillRect(x + 8, y + 26, w - 16, 2)
      break
    }
    case 'rug': {
      rect(ctx, x + 1, y + 1, w - 2, h - 2, '#b4566c', '#7c3448')
      ctx.fillStyle = '#d77d8f'; ctx.fillRect(x + 4, y + 4, w - 8, h - 8)
      ctx.fillStyle = '#b4566c'; for (let i = x + 6; i < x + w - 6; i += 4) ctx.fillRect(i, y + h / 2 - 1, 2, 2)
      for (let i = x + 2.5; i < x + w - 2; i += 1.5) { fine(ctx, '#e9b4bf', i, y + 2.5); fine(ctx, '#e9b4bf', i, y + h - 3) }
      for (let j = y + 2; j < y + h - 1; j += 1.5) { fine(ctx, '#f4e0d0', x, j, 1, 0.5); fine(ctx, '#f4e0d0', x + w - 1, j, 1, 0.5) }
      break
    }
    case 'door':
      rect(ctx, x + 1, y + 4, 14, 11, '#5e4b3b', '#3a2c22')
      ctx.fillStyle = '#7a6450'; for (let i = 0; i < 3; i++) ctx.fillRect(x + 3, y + 7 + i * 3, 10, 1)
      break
    case 'desk': {
      const [top = '#a86f45', light = '#c58a5b', front = '#7a4c2e'] = pal.desk ?? []
      rect(ctx, x, y, w, h, top)
      ctx.fillStyle = light; ctx.fillRect(x + 1, y + 1, w - 2, 2)
      ctx.fillStyle = front; ctx.fillRect(x + 1, y + 11, w - 2, 4)
      ctx.fillStyle = OUT; ctx.fillRect(x + 1, y + 10, w - 2, 1)
      // monitor (screen drawn per frame) and keyboard, papers, mug
      rect(ctx, x + 2, y + 1, 12, 9, '#2e3446')
      ctx.fillStyle = '#2e3446'; ctx.fillRect(x + 7, y + 9, 2, 1)
      rect(ctx, x + 16, y + 6, 10, 4, '#d9dbe3')
      for (let row = 0; row < 2; row++) for (let i = 0; i < 7; i++) fine(ctx, '#8d96a8', x + 17 + i * 1.2, y + 7 + row * 1.2, 0.5, 0.5)
      rect(ctx, x + 27, y + 3, 4, 5, '#f4f1e8')
      fine(ctx, OUT, x + 31, y + 4, 1, 0.5); fine(ctx, OUT, x + 31.5, y + 4.5, 0.5, 1.5); fine(ctx, OUT, x + 31, y + 6, 1, 0.5)
      fine(ctx, '#7a4c2e', x + 27.5, y + 3.5, 3, 1)
      fine(ctx, OUT, x + 5, y + 10, 6, 1); fine(ctx, '#5fd0c4', x + 12, y + 8)   // monitor foot and power light
      for (let i = 0; i < 6; i++) fine(ctx, 'rgba(60,30,10,0.25)', x + 3 + ((i * 11) % (w - 8)), y + 3.5 + (i % 3) * 2, 2.5, 0.5)
      fine(ctx, '#e9d9a0', x + w - 10, y + 12.5, 3, 0.5)   // drawer handle
      break
    }
    case 'chair':
      rect(ctx, x + 3, y + 5, 10, 7, '#56607a')
      for (let i = 0; i < 3; i++) fine(ctx, '#46506a', x + 5.5 + i * 2.5, y + 6.5, 0.5, 4)
      rect(ctx, x + 2, y + 11, 12, 5, '#3d4660')
      break
    case 'cabinet':
      rect(ctx, x + 1, y + 0, 14, 16, '#7f938d')
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = OUT; ctx.fillRect(x + 2, y + 5 + i * 5, 12, 1)
        ctx.fillStyle = '#c9d4d0'; ctx.fillRect(x + 6, y + 2 + i * 5, 4, 1)
        fine(ctx, '#5c6f6a', x + 6, y + 3 + i * 5, 4, 0.5); fine(ctx, '#f4f1e8', x + 3, y + 1.5 + i * 5, 2, 1.5)
      }
      break
    case 'shelf': {
      rect(ctx, x + 1, y, 14, 16, '#7a5236')
      const books = ['#d9524f', '#4d7fd8', '#e2a63a', '#4caf68', '#9b64c8']
      for (let row = 0; row < 2; row++) {
        ctx.fillStyle = OUT; ctx.fillRect(x + 2, y + 7 + row * 7, 12, 1)
        books.forEach((c, i) => {
          const bx = x + 3 + i * 2, by = y + 2 + row * 7 + ((i + row) % 2)
          ctx.fillStyle = c; ctx.fillRect(bx, by, 2, y + 7 + row * 7 - by)
          fine(ctx, 'rgba(255,255,255,0.4)', bx, by, 0.5, y + 7 + row * 7 - by); fine(ctx, '#f4f1e8', bx + 0.5, by + 1, 1, 0.5); fine(ctx, 'rgba(20,12,30,0.4)', bx + 1.5, by, 0.5, y + 7 + row * 7 - by)
        })
      }
      break
    }
    case 'counter':
      rect(ctx, x, y, w, h, '#8b7d6b')
      ctx.fillStyle = '#d8d2c4'; ctx.fillRect(x + 1, y + 1, w - 2, 5)
      ctx.fillStyle = OUT; ctx.fillRect(x + 1, y + 6, w - 2, 1)
      ctx.fillStyle = '#6f6455'; ctx.fillRect(x + w / 2, y + 7, 1, 8)
      for (let i = 0; i < w - 4; i += 3) fine(ctx, '#b7af9e', x + 2.5 + i, y + 2 + (i % 2) * 1.5)
      fine(ctx, '#e9d9a0', x + w / 2 - 3, y + 9, 2, 0.5); fine(ctx, '#e9d9a0', x + w / 2 + 2, y + 9, 2, 0.5)
      break
    case 'coffee':
      rect(ctx, x + 3, y - 2, 10, 12, '#3b3b46')
      ctx.fillStyle = '#e5484d'; ctx.fillRect(x + 10, y, 1, 1)
      fine(ctx, '#5fbf6a', x + 10, y + 1.5, 1, 0.5); fine(ctx, '#8d96a8', x + 4.5, y - 0.5, 4, 2); fine(ctx, '#5fd0c4', x + 5, y, 2, 0.5)
      rect(ctx, x + 5, y + 4, 6, 5, '#22222a')
      rect(ctx, x + 6, y + 6, 4, 3, '#f4f1e8')
      fine(ctx, '#7a4c2e', x + 7.5, y + 4.5, 1, 1.5)
      break
    case 'table':
      rect(ctx, x + 1, y + 2, 14, 9, '#c79a62')
      ctx.fillStyle = '#e0b47c'; ctx.fillRect(x + 2, y + 3, 12, 2)
      ctx.fillStyle = OUT; ctx.fillRect(x + 7, y + 11, 2, 4); ctx.fillRect(x + 4, y + 14, 8, 1)
      fine(ctx, '#7a5236', x + 7.5, y + 11, 0.5, 3)
      for (let i = 0; i < 3; i++) fine(ctx, 'rgba(60,30,10,0.25)', x + 2.5 + i * 3, y + 7.5 + (i % 2), 3, 0.5)
      fine(ctx, '#f4f1e8', x + 3, y + 4, 4, 3); fine(ctx, '#4d7fd8', x + 3, y + 4, 4, 0.5); fine(ctx, '#8d96a8', x + 3.5, y + 5.5, 3, 0.5)
      fine(ctx, '#d9524f', x + 10, y + 3.5, 2.5, 3); fine(ctx, '#7a4c2e', x + 10.5, y + 3.5, 1.5, 0.5)
      break
    case 'plant': {
      const kind = f.style ?? pal.plants
      if (kind === 'palm') {
        ctx.fillStyle = OUT; ctx.fillRect(x + 6, y, 4, 15)
        ctx.fillStyle = '#a9753f'; ctx.fillRect(x + 7, y, 2, 14)
        for (const [bx, by, bw] of [[-2, -3, 10], [8, -3, 10], [-1, 1, 7], [10, 1, 7], [4, -7, 8]]) rect(ctx, x + bx, y + by, bw, 4, '#3f9a4f', '#2d7a3d')
        rect(ctx, x + 6, y - 1, 4, 4, '#8a5a2c')
        break
      }
      if (kind === 'pine') {
        rect(ctx, x + 6, y + 11, 4, 5, '#6a442a')
        for (const [bx, by, bw] of [[5, -5, 6], [3, 0, 10], [1, 5, 14]]) { rect(ctx, x + bx, y + by, bw, 7, '#2f6b4a', '#1f4a38'); ctx.fillStyle = '#f4f8ff'; ctx.fillRect(x + bx + 1, y + by + 1, bw - 2, 1)
          for (let i = 1; i < bw - 1; i += 2) { fine(ctx, '#f4f8ff', x + bx + i, y + by + 2, 0.5, 0.5 + (i % 3) / 2); fine(ctx, '#1f4a38', x + bx + i + 0.5, y + by + 4.5, 0.5, 1.5) }
        }
        break
      }
      if (kind === 'dome') {
        rect(ctx, x + 2, y + 10, 12, 6, '#9aa3c4')
        rect(ctx, x + 3, y, 10, 11, '#2a4a60', '#bfe6ff')
        rect(ctx, x + 5, y + 4, 6, 6, '#5bb36a', '#2d7a3d')
        px(ctx, x + 5, y + 2, '#ffffff')
        break
      }
      const leaf = f.variant ? '#5bb36a' : '#3f9a4f', dark = f.variant ? '#3d8a4a' : '#2d7a3d'
      rect(ctx, x + 4, y + 9, 8, 7, '#c0643f')
      ctx.fillStyle = '#e08a5e'; ctx.fillRect(x + 5, y + 10, 6, 1)
      const blob = f.variant
        ? [[7, -4, 2, 13], [4, -1, 3, 9], [9, 0, 3, 9], [2, 3, 3, 6], [11, 3, 3, 6]]
        : [[3, 1, 10, 8], [5, -1, 6, 3], [2, 3, 2, 4], [12, 3, 2, 4]]
      for (const [bx, by, bw, bh] of blob) {
        rect(ctx, x + bx, y + by, bw, bh, leaf, dark)
        for (let i = 1; i < bw - 1; i += 2) for (let j = 1.5; j < bh - 1.5; j += 3) fine(ctx, i % 4 === 1 ? '#8fd68a' : dark, x + bx + i, y + by + j + (i % 3) / 2, 0.5, 1)
      }
      break
    }
    case 'decor':
      paintDecor(ctx, f.item ?? '', x, y)
      break
    case 'parasol': {
      // The pole is behind the right end of its desk.
      const stripe = f.variant ? '#4d7fd8' : '#e5484d'
      ctx.fillStyle = OUT; ctx.fillRect(x + 14, y - 3, 3, 9)
      ctx.fillStyle = '#e9e2d4'; ctx.fillRect(x + 15, y - 3, 1, 9)
      ;;[8, 16, 22, 24].forEach((width, i) => rect(ctx, x + 15 - width / 2, y - 11 + i * 3, width, 4, stripe))
      ctx.fillStyle = '#f7f3e4'
      for (const dx of [6, 13, 20]) ctx.fillRect(x + dx, y - 4, 4, 5)
      ctx.fillRect(x + 13, y - 10, 4, 6)
      break
    }
    case 'ball':
      rect(ctx, x + 4, y + 6, 8, 8, '#f4f1e8')
      ctx.fillStyle = '#e5484d'; ctx.fillRect(x + 5, y + 7, 3, 3); ctx.fillStyle = '#4d7fd8'; ctx.fillRect(x + 8, y + 10, 3, 3)
      break
    case 'starfish':
      ctx.fillStyle = '#e8743b'
      ctx.fillRect(x + 7, y + 5, 2, 8); ctx.fillRect(x + 4, y + 8, 8, 2); ctx.fillRect(x + 5, y + 11, 2, 2); ctx.fillRect(x + 9, y + 11, 2, 2)
      break
    case 'surfboard':
      rect(ctx, x + 5, y - 10, 6, 26, '#ffd23f')
      rect(ctx, x + 6, y - 12, 4, 3, '#ffd23f')
      ctx.fillStyle = '#e5484d'; ctx.fillRect(x + 7, y - 9, 2, 23)
      break
    case 'console':
      rect(ctx, x + 1, y - 4, w - 2, 19, '#6a73a0')
      rect(ctx, x + 4, y - 1, w - 8, 8, '#12303a')
      ctx.fillStyle = '#5fd0c4'; for (let i = 0; i < 3; i++) ctx.fillRect(x + 6, y + 1 + i * 2, 8 + i * 5, 1)
      ;['#e5484d', '#ffd23f', '#4caf68', '#4d7fd8'].forEach((c, i) => rect(ctx, x + 5 + i * 6, y + 9, 4, 4, c))
      break
    case 'fireplace':
      rect(ctx, x, y - 10, w, 26, '#8d8a8a')
      rect(ctx, x - 1, y - 11, w + 2, 4, '#6a442a')
      rect(ctx, x + 7, y, w - 14, 15, '#241a20')
      rect(ctx, x + 11, y + 5, 10, 9, '#e8743b', null); rect(ctx, x + 13, y + 8, 6, 6, '#ffd23f', null)
      for (let r = 0; r < 6; r++) for (let i = r % 2 ? 1 : 3; i < w - 2; i += 6) if (i < 5 || i > w - 10 || r === 0) fine(ctx, '#6f6c6c', x + i, y - 6 + r * 3.5, 3.5, 0.5)
      for (const [dx, top] of [[11.5, 2.5], [15.5, 1], [19, 3.5]]) { fine(ctx, '#e8743b', x + dx, y + top, 1, 3); fine(ctx, '#ffd23f', x + dx + 0.5, y + top + 2.5, 0.5, 3) }
      fine(ctx, '#fff3c4', x + 15, y + 10, 2, 2)
      ctx.fillStyle = '#6a442a'; ctx.fillRect(x + 9, y + 12, 14, 3)
      break
    case 'tent': {
      for (let r = 0; r < 22; r++) { ctx.fillStyle = r % 21 === 0 ? OUT : '#e2a63a'; const half = 2 + Math.floor(r * 0.65); ctx.fillRect(x + w / 2 - half, y - 7 + r, half * 2, 1); px(ctx, x + w / 2 - half, y - 7 + r, OUT); px(ctx, x + w / 2 + half - 1, y - 7 + r, OUT) }
      for (let r = 8; r < 21; r++) { ctx.fillStyle = '#5a3a26'; const half = Math.floor((r - 8) * 0.55); ctx.fillRect(x + w / 2 - half, y - 7 + r, half * 2 + 1, 1) }
      break
    }
    case 'campfire':
      ctx.fillStyle = 'rgba(255,170,60,0.25)'; ctx.fillRect(x - 2, y + 2, 20, 15)
      rect(ctx, x + 2, y + 11, 12, 4, '#6a442a')
      rect(ctx, x + 5, y + 4, 6, 8, '#e8743b', '#b4462a'); rect(ctx, x + 6, y + 7, 4, 5, '#ffd23f', null)
      for (const dx of [1, 6, 11]) rect(ctx, x + dx, y + 13, 4, 3, '#8d8a8a')
      break
    case 'sofa':
      rect(ctx, x, y + 1, w, 7, '#2f7c78')
      rect(ctx, x + 1, y + 6, w - 2, 7, '#4fb0aa')
      ctx.fillStyle = '#3d9690'; ctx.fillRect(x + w / 2, y + 7, 1, 5)
      for (let i = x + 6; i < x + w - 5; i += 3) fine(ctx, '#66c4be', i, y + 8 + ((i % 2) * 1.5), 1, 0.5)
      rect(ctx, x, y + 3, 4, 11, '#2f7c78'); rect(ctx, x + w - 4, y + 3, 4, 11, '#2f7c78')
      ctx.fillStyle = '#245f5c'; ctx.fillRect(x + 1, y + 13, w - 2, 2)
      break
  }
}

/** Paint order: floor, rugs and mats, walls and wall decor, then furniture from back to front. */
export function paintRoom(ctx: Ctx, scene: Scene) {
  ctx.setTransform(DETAIL, 0, 0, DETAIL, 0, 0)
  ctx.clearRect(0, 0, SCREEN_W, SCREEN_H)
  paintFloor(ctx, scene)
  const flat = scene.furniture.filter((f) => f.kind === 'rug' || f.kind === 'door' || f.kind === 'starfish')
  const wall = scene.furniture.filter((f) => f.kind === 'window' || f.kind === 'clock' || f.kind === 'board')
  flat.forEach((f) => paintFurniture(ctx, f, scene.palette))
  paintWalls(ctx, scene)
  wall.forEach((f) => paintFurniture(ctx, f, scene.palette))
  // a parasol goes over its desk
  scene.furniture.filter((f) => !flat.includes(f) && !wall.includes(f)).sort((a, b) => a.y - b.y || Number(a.kind === 'parasol') - Number(b.kind === 'parasol')).forEach((f) => {
    if (f.kind !== 'parasol') shadow(ctx, f)
    paintFurniture(ctx, f, scene.palette)
  })
}

/** A soft shadow where a thing meets the floor. */
function shadow(ctx: Ctx, f: Furniture) {
  const x = f.x * TILE, y = (f.y + f.h) * TILE
  ctx.fillStyle = 'rgba(20,12,30,0.14)'; ctx.fillRect(x + 1, y - 1, f.w * TILE - 1, 2.5)
  ctx.fillStyle = 'rgba(20,12,30,0.08)'; ctx.fillRect(x + 2.5, y + 1.5, f.w * TILE - 4, 1)
}

// ------------------------------------------------------------------ dynamic parts
function drawProps(ctx: Ctx, w: World, t: number, still: boolean) {
  for (const p of w.scene.points) {
    const holder = w.holderOf(p.id)
    const user = holder ? w.chars.get(holder) : [...w.chars.values()].find((c) => c.desk === p.id)
    const using = !!user && user.job?.point === p.id && user.job.stage === 'act'
    if (p.kind === 'pc') {
      const sx = p.at.x * TILE + 3, sy = (p.at.y - 1) * TILE + 2
      const lit = screenLight(w, p.id, user)
      if (lit) drawCode(ctx, sx, sy, lit, t, still)
      else {
        ctx.fillStyle = user && !user.act.ended ? '#3a4a6a' : '#262c3e'
        ctx.fillRect(sx, sy, 10, 7)
      }
    }
    if (!using) continue
    if (p.kind === 'drawer') {
      rect(ctx, p.at.x * TILE + 2, (p.at.y - 1) * TILE + 10, 12, 4, '#9fb2ac')
      ctx.fillStyle = '#f4f1e8'; ctx.fillRect(p.at.x * TILE + 4 + (Math.floor(t / 200) % 3), (p.at.y - 1) * TILE + 9, 3, 2)
    }
    if (p.kind === 'coffee' && user!.job!.pose === 'coffee-prep') {
      const sx = p.at.x * TILE + 7, sy = (p.at.y - 1) * TILE - 4
      ctx.fillStyle = 'rgba(255,255,255,0.75)'
      for (let i = 0; i < 3; i++) ctx.fillRect(sx + ((i + Math.floor(t / 250)) % 2), sy - i * 3 - (Math.floor(t / 125) % 3), 1, 2)
    }
  }
}

/** Typing as people do: the body still, a hand pressing a key now and then in an uneven rhythm, and a short pause
 *  every couple of seconds (reading what was written). */
const KEYS = ['type-b', 'type-a', 'type-c', 'type-b', 'type-a', 'type-a', 'type-c', 'type-a', 'type-b', 'type-c', 'type-a', 'type-c']
function typing(c: Character, ms: number) {
  const beat = Math.floor(c.animT / ms) + c.id.length * 7
  if (beat % 30 >= 24) return 'type-a'
  return KEYS[beat % KEYS.length]
}

function frameFor(w: World, c: Character, t: number): { frame: string; flip: boolean; dy: number; dx: number; seated: boolean } {
  const pose = w.pose(c)
  const flip = c.dir === 'right'
  const side = c.dir === 'left' || c.dir === 'right' ? 'left' : c.dir
  const blink = (t + (c.id.length * 997)) % 3800 < 130
  const anim = (ms: number) => Math.floor(c.animT / ms) % 2
  switch (pose) {
    case 'walk': return { frame: `walk-${side}-${anim(150)}`, flip, dy: 0, dx: 0, seated: false }
    case 'sit-type': return { frame: typing(c, 130), flip: false, dy: 3, dx: 0, seated: true }
    case 'sit-run': return { frame: typing(c, 90), flip: false, dy: 3, dx: 0, seated: true }
    case 'sit-read': return { frame: 'type-a', flip: false, dy: 3 - (Math.floor(c.animT / 900) % 2), dx: 0, seated: true }
    case 'sit-idle': return { frame: 'type-a', flip: false, dy: 3, dx: 0, seated: true }
    // Slumped over the desk, breathing slowly. Without a desk it dozes on its feet.
    case 'sleep': return c.desk ? { frame: 'type-a', flip: false, dy: 5 + (Math.floor(t / 1200) % 2), dx: 0, seated: true } : { frame: 'blink-down', flip: false, dy: 0, dx: 0, seated: false }
    case 'sofa': return { frame: blink ? 'sit-front-blink' : 'sit-front', flip: false, dy: 5, dx: 0, seated: false }
    case 'search': return { frame: 'stand-up', flip: false, dy: 0, dx: anim(200) ? 1 : -1, seated: false }
    case 'coffee-prep': return { frame: 'stand-up', flip: false, dy: 0, dx: 0, seated: false }
    case 'drink': return { frame: blink ? 'blink-down' : 'stand-down', flip: false, dy: 0, dx: 0, seated: false }
    case 'water': return { frame: c.dir === 'up' ? 'stand-up' : c.dir === 'down' ? 'stand-down' : 'stand-left', flip, dy: 0, dx: 0, seated: false }
    case 'chat': return { frame: 'stand-left', flip, dy: anim(400) ? 0 : -1, dx: 0, seated: false }
    default: {
      if (side === 'down') return { frame: blink ? 'blink-down' : 'stand-down', flip: false, dy: 0, dx: 0, seated: false }
      return { frame: `stand-${side}`, flip, dy: 0, dx: 0, seated: false }
    }
  }
}

function drawCharacter(ctx: Ctx, w: World, c: Character, look: Look, t: number) {
  const p = w.pixel(c)
  const f = frameFor(w, c, t)
  // Half room pixels: a smoother walk on the finer canvas.
  const x = Math.round(p.x * DETAIL) / DETAIL + f.dx, y = Math.round(p.y * DETAIL) / DETAIL - 8 + f.dy
  const img = frameCanvas(f.frame, look)
  ctx.globalAlpha = c.alpha
  if (!f.seated && w.pose(c) !== 'sofa') { ctx.fillStyle = 'rgba(20,12,30,0.22)'; ctx.fillRect(x + 4, y + 22, 8, 2); ctx.fillRect(x + 3, y + 22.5, 10, 1) }
  if (img) {
    if (f.flip) { ctx.save(); ctx.scale(-1, 1); ctx.drawImage(img as CanvasImageSource, -x - FRAME_W, y, FRAME_W, FRAME_H); ctx.restore() }
    else ctx.drawImage(img as CanvasImageSource, x, y, FRAME_W, FRAME_H)
  }
  if (f.seated) {  // the chair back hides the legs
    rect(ctx, Math.round(p.x) + 2, Math.round(p.y) + 11, 12, 5, '#3d4660')
  }
  const pose = w.pose(c)
  if (pose === 'drink') {
    const up = Math.floor(c.animT / 1100) % 3 === 0
    rect(ctx, x + (up ? 6 : 2), y + (up ? 9 : 14), 4, 4, '#f4f1e8')
    ctx.fillStyle = '#6b3e26'; ctx.fillRect(x + (up ? 7 : 3), y + (up ? 10 : 15), 2, 1)
  }
  if (pose === 'water') {
    const front = c.dir === 'left' ? x - 4 : x + 12
    rect(ctx, front, y + 13, 7, 5, '#5c9bd1')
    if (Math.floor(c.animT / 180) % 2) { ctx.fillStyle = '#8fd0ff'; ctx.fillRect(front + (c.dir === 'left' ? -2 : 7), y + 19, 1, 2) }
  }
  if (pose === 'chat' && Math.floor((c.animT + (c.id.charCodeAt(0) % 2) * 1200) / 1200) % 2 === 0) {
    rect(ctx, x + 4, y - 9, 9, 7, '#ffffff')
    ctx.fillStyle = OUT; for (let i = 0; i < 3; i++) ctx.fillRect(x + 6 + i * 2, y - 6, 1, 1)
  }
  ctx.globalAlpha = 1
}

type Box = { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w + 1 && b.x < a.x + a.w + 1 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1

const ENERGY_COLOUR = { unknown: '#8d8a99', ok: '#4caf68', low: '#ffd23f', critical: '#e5484d' }

/** A small bar under each character. Grey when the quota is unknown: no level is made up. */
function drawEnergy(ctx: Ctx, w: World, c: Character, energy: Energy) {
  const p = w.pixel(c)
  const x = Math.round(p.x) + 2, y = Math.round(p.y) + 16
  ctx.globalAlpha = c.alpha
  ctx.fillStyle = OUT; ctx.fillRect(x, y, 12, 4)
  const fill = energy.left === null ? 10 : energy.left === 0 ? 0 : Math.max(1, Math.round(energy.left * 10))
  ctx.fillStyle = '#4a4658'; ctx.fillRect(x + 1, y + 1, 10, 2)
  ctx.fillStyle = ENERGY_COLOUR[energy.level]; ctx.fillRect(x + 1, y + 1, fill, 2)
  ctx.globalAlpha = 1
}

/** "Zzz" rising beside the head, clear of the status bubble above it. */
function drawZzz(ctx: Ctx, w: World, c: Character, t: number, reduced: boolean) {
  const p = w.pixel(c)
  const step = reduced ? 2 : Math.floor(t / 500) % 3
  for (let i = 0; i <= step; i++) drawText(ctx, i === 2 ? 'Z' : 'z', Math.round(p.x) + 12 + i * 4, Math.round(p.y) - 4 - i * 5, '#e8e4ff')
}

/** Name tag of the character under the pointer, or of the selected one. Returns where it is, so that bubbles stay off it. */
function drawLabel(ctx: Ctx, w: World, chars: Character[], { pointer, selected, levels }: RenderOpts): Label[] {
  const id = (pointer && characterAt(chars.map((c) => ({ id: c.id, pos: w.pixel(c) })), pointer)) ?? selected
  const c = id ? w.chars.get(id) : undefined
  if (!c) return []
  return [drawTag(ctx, w.pixel(c), c.label, levels?.get(c.agent) ?? null, !!c.parent)]
}

const BAR_W = 12
const smallWidth = (text: string) => textWidth(text) / 2
/** Text at half size: one dot of the font is one pixel of the screen. */
function drawSmall(ctx: Ctx, text: string, x: number, y: number, colour: string) {
  ctx.save(); ctx.translate(x, y); ctx.scale(0.5, 0.5); drawText(ctx, text, 0, 0, colour); ctx.restore()
}

/** A small tag: the name, and under it the level with a bar to the next one. */
function drawTag(ctx: Ctx, at: { x: number; y: number }, name: string, level: Level | null, sub: boolean): Label {
  const badge = sub ? 3.5 : 0
  const lv = level ? `LV${level.level}` : ''
  const inner = Math.max(smallWidth(name) + badge, level ? smallWidth(lv) + 1.5 + BAR_W : 0)
  const l = placeBox(at, Math.ceil(inner + 3), level ? 10 : 6)
  ctx.fillStyle = 'rgba(29,22,40,0.9)'; ctx.fillRect(l.x, l.y, l.w, l.h)
  if (sub) { ctx.fillStyle = '#5fd0c4'; ctx.fillRect(l.x, l.y, 2.5, l.h) }   // subagent: a teal edge
  drawSmall(ctx, name, l.x + 1.5 + badge, l.y + 1.5, sub ? '#a8f0e8' : '#f4f1ff')
  if (level) {
    const y = l.y + 6
    drawSmall(ctx, lv, l.x + 1.5, y, '#9be3a5')
    const bx = l.x + 1.5 + smallWidth(lv) + 1.5
    ctx.fillStyle = '#4a4658'; ctx.fillRect(bx, y + 0.5, BAR_W, 2.5)
    ctx.fillStyle = '#5fbf6a'; ctx.fillRect(bx, y + 0.5, Math.round(BAR_W * 2 * Math.max(0, Math.min(1, level.frac))) / 2, 2.5)
  }
  return l
}

/** Draws a status bubble over the head; when it would cover another bubble it is lifted above it. */
function drawBubble(ctx: Ctx, w: World, c: Character, t: number, reduced: boolean, taken: Box[]) {
  const b = c.bubble
  if (!b) return
  const p = w.pixel(c)
  const seated = w.pose(c).startsWith('sit')
  const headY = Math.round(p.y) - 8 + (seated ? 3 : 0)
  const isError = b.kind === 'error'
  const tw = textWidth(b.text)
  const bw = Math.max(11, tw + 6), bh = 11
  const tx = Math.round(p.x) + 8
  const bob = reduced ? 0 : Math.floor(t / 300) % 2
  const baseY = Math.max(1, headY - bh - 3 - bob)
  const clampX = (x: number) => Math.max(1, Math.min(SCREEN_W - bw - 1, x))
  const centred = clampX(tx - Math.floor(bw / 2))
  // Try sliding sideways while the tail still fits under the bubble, then lift it above whatever it covers.
  const slides = [0, -1, 1, -2, 2, -3, 3, -4, 4, -6, 6, -8, 8].map((d) => clampX(centred + d * 2)).filter((x) => tx >= x + 2 && tx <= x + bw - 3)
  let bx = slides.find((x) => !taken.some((o) => overlaps(o, { x, y: baseY, w: bw, h: bh })))
  let by = baseY
  if (bx === undefined) {
    bx = centred
    for (let guard = 0; guard < 4; guard++) {
      const hit = taken.find((o) => overlaps(o, { x: bx!, y: by, w: bw, h: bh }))
      if (!hit) break
      by = hit.y - bh - 2
    }
    by = Math.max(1, by)
  }
  taken.push({ x: bx, y: by, w: bw, h: bh })
  const tail = by + bh + 3 <= headY + 1
  const fill = isError ? '#e5484d' : '#ffd23f'
  rect(ctx, bx, by, bw, bh, fill)
  ctx.fillStyle = OUT; ctx.fillRect(bx, by, 1, 1); ctx.fillRect(bx + bw - 1, by, 1, 1); ctx.fillRect(bx, by + bh - 1, 1, 1); ctx.fillRect(bx + bw - 1, by + bh - 1, 1, 1)
  if (tail) {
    ctx.fillStyle = OUT; ctx.fillRect(tx - 2, by + bh, 5, 1); ctx.fillRect(tx - 1, by + bh + 1, 3, 1); ctx.fillRect(tx, by + bh + 2, 1, 1)
    ctx.fillStyle = fill; ctx.fillRect(tx - 1, by + bh - 1, 3, 1); ctx.fillRect(tx, by + bh, 1, 1)
  } else {
    // Lifted bubble: a thin stem down to its own character.
    ctx.fillStyle = OUT; ctx.fillRect(tx, by + bh, 1, Math.max(0, headY - by - bh - 1))
  }
  drawText(ctx, b.text, bx + Math.floor((bw - tw) / 2), by + 2, isError ? '#ffffff' : OUT)
}

function drawDialog(ctx: Ctx, d: Dialog) {
  if (!d.visible) return
  // One line in a 14 px box over the bottom wall row; a second line only when the text needs it.
  const x = 4, w = SCREEN_W - 8
  const lines = wrap(d.text, Math.floor((w - 18) / ADVANCE)).slice(0, 2)
  const h = 5 + lines.length * 9, y = SCREEN_H - h - 2
  ctx.fillStyle = OUT; ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#2b2350'; ctx.fillRect(x + 1, y + 1, w - 2, h - 2)
  ctx.fillStyle = '#8f86c9'; ctx.fillRect(x + 2, y + 2, w - 4, 1)
  ctx.fillStyle = '#ffd23f'; ctx.fillRect(x + 4, y + 6, 2, 2)
  let left = d.shown
  lines.forEach((line, i) => {
    const part = line.slice(0, Math.max(0, left))
    left -= line.length + 1
    drawText(ctx, part, x + 10, y + 4 + i * 9, '#f4f1ff')
  })
}

/** Screen transition: columns close from the edges (0 = open, 1 = black). */
function drawWipe(ctx: Ctx, amount: number) {
  if (amount <= 0) return
  ctx.fillStyle = '#0b0814'
  const cols = SCREEN_W / TILE
  for (let i = 0; i < cols; i++) {
    const order = Math.abs(i - (cols - 1) / 2) / ((cols - 1) / 2)
    const k = Math.max(0, Math.min(1, amount * 2 - (1 - order)))
    ctx.fillRect(i * TILE, 0, TILE, Math.round(SCREEN_H * k))
  }
}

function drawDebug(ctx: Ctx, w: World) {
  for (let y = 0; y < w.grid.h; y++) for (let x = 0; x < w.grid.w; x++) {
    const p = { x, y }
    if (w.grid.isBlocked(p)) { ctx.fillStyle = 'rgba(229,72,77,0.35)'; ctx.fillRect(x * TILE, y * TILE, TILE, TILE) }
    else if (w.grid.isSeat(p)) { ctx.fillStyle = 'rgba(77,127,216,0.35)'; ctx.fillRect(x * TILE, y * TILE, TILE, TILE) }
  }
  for (const p of w.scene.points) { ctx.strokeStyle = '#ffd23f'; ctx.strokeRect(p.at.x * TILE + 0.5, p.at.y * TILE + 0.5, TILE - 1, TILE - 1) }
}

function drawPet(ctx: Ctx, pet: Pet, t: number, o: RenderOpts) {
  const still = !!o.reducedMotion
  const art = PET_ART[o.petKind ?? 'critter']
  const at = pet.pixel()
  const hop = pet.mood === 'cheer' && !still ? (Math.floor(t / 160) % 2) * 3 : 0
  const step = pet.mood === 'walk' ? Math.floor(t / 160) % 2 : 0
  const x = Math.round(at.x) + 2, y = Math.round(at.y) + 6 - hop - step
  const colours = refinedPalette(art.colours, shade)
  refine(art.frames[pet.mood]).forEach((row, dy) => [...row].forEach((ch, dx) => {
    if (ch !== '.') fine(ctx, colours[ch], x + (pet.left ? dx : row.length - 1 - dx) / DETAIL, y + dy / DETAIL)
  }))
  if (pet.mood === 'sleep') drawText(ctx, 'Z', x + 9, y - 2 - (still ? 0 : Math.floor(t / 600) % 3), '#ffffff')
  if (o.antics?.burning()) drawText(ctx, '!', x + 4, y - 9, '#ffd23f')   // fire!
  if (pet.loved) {
    const rise = still ? 2 : Math.floor(t / 120) % 6
    for (const [dx, dy] of [[0, 0], [8, 3]]) {
      const hx = x + dx, hy = y - 6 - rise + dy
      ctx.fillStyle = '#ff5c8a'; ctx.fillRect(hx, hy, 2, 2); ctx.fillRect(hx + 3, hy, 2, 2); ctx.fillRect(hx, hy + 1, 5, 2); ctx.fillRect(hx + 1, hy + 3, 3, 1); ctx.fillRect(hx + 2, hy + 4, 1, 1)
    }
  }
  const over = o.pointer && o.pointer.x >= at.x && o.pointer.x < at.x + TILE && o.pointer.y >= at.y && o.pointer.y < at.y + TILE
  if (over) {
    drawTag(ctx, at, (o.petName || 'Pet').toUpperCase(), o.petLevel ?? null, false)
  }
}

/** The coffee taken along after a break: in the hand, or on the desk while seated at the PC. */
function drawCup(ctx: Ctx, w: World, c: Character) {
  const pose = w.pose(c)
  if (c.cupUntil <= w.now || pose === 'drink' || pose === 'coffee-prep' || pose === 'sleep' || c.alpha < 1) return
  const at = w.pixel(c)
  const seated = pose.startsWith('sit-')
  const x = Math.round(at.x) + (seated ? 15 : 12), y = Math.round(at.y) + (seated ? -9 : 4)
  rect(ctx, x, y, 4, 5, '#f4f1e8')
  px(ctx, x + 4, y + 2, OUT)
}

/** The monitor of the character's own desk. */
function screenOf(w: World, c: Character) {
  const desk = w.scene.points.find((p) => p.id === c.desk && p.kind === 'pc')
  return desk ? { x: desk.at.x * TILE + 3, y: (desk.at.y - 1) * TILE + 2 } : null
}

/** A monitor someone is working at: the colour says what they do. Blue reading, green editing, amber running a
 *  command, teal thinking, red when the provider said no (a 429 or another error while still at the desk). */
type Lit = { color: string; rgb: string; kind: 'read' | 'write' | 'run' | 'think' | 'error' }
const LIGHTS: Record<Lit['kind'], [string, string]> = {
  read: ['#7fb2ff', '127,178,255'], write: ['#7be495', '123,228,149'], run: ['#ffbe5c', '255,190,92'],
  think: ['#5fd0c4', '95,208,196'], error: ['#ff6b6b', '255,107,107'],
}
function screenLight(w: World, pointId: string, user: Character | undefined): Lit | null {
  if (!user || user.act.ended || user.desk !== pointId && user.job?.point !== pointId) return null
  const pose = w.pose(user)
  if (!pose.startsWith('sit') || pose === 'sleep') return null
  const working = user.job?.point === pointId && user.job.stage === 'act' && pose !== 'sit-idle'
  const kind: Lit['kind'] | null = user.act.error ? 'error' : !working ? null
    : user.act.work === 'reading' ? 'read' : user.act.work === 'writing' ? 'write' : user.act.work === 'running' ? 'run' : 'think'
  if (!kind) return null
  const [color, rgb] = LIGHTS[kind]
  return { color, rgb, kind }
}

/** The screen itself: dark glass with lines of code in the activity colour. Writing adds a line every beat and
 *  scrolls; reading scrolls a page slowly; a terminal prints fast; an error blinks one red line. */
function drawCode(ctx: Ctx, sx: number, sy: number, lit: Lit, t: number, still: boolean) {
  ctx.fillStyle = '#10161f'; ctx.fillRect(sx, sy, 10, 7)
  ctx.fillStyle = `rgba(${lit.rgb},0.18)`; ctx.fillRect(sx, sy, 10, 7)
  const speed = { read: 900, write: 320, run: 120, think: 600, error: 0 }[lit.kind]
  const tick = still || !speed ? 0 : Math.floor(t / speed)
  ctx.fillStyle = lit.color
  if (lit.kind === 'error') {
    if (still || Math.floor(t / 500) % 2) ctx.fillRect(sx + 2, sy + 3, 6, 1)
    return
  }
  for (let row = 0; row < 3; row++) {
    const n = tick + row
    const indent = (n * 7) % 3, len = 2 + ((n * 5) % 6)
    ctx.fillRect(sx + 1 + indent, sy + 1 + row * 2, Math.min(len, 8 - indent), 1)
  }
  // The cursor blinks at the end of the last line.
  if (!still && lit.kind !== 'read' && Math.floor(t / 400) % 2) { ctx.fillStyle = '#f4f1e8'; ctx.fillRect(sx + 8, sy + 5, 1, 1) }
}

/** The light a working screen throws on the person in front of it: three stepped rings, like an old game, that
 *  breathe slowly (a 2.6 s pulse, never a flicker). An error pulses red. Still when motion is reduced; brighter at
 *  night. */
function drawScreenGlow(ctx: Ctx, w: World, t: number, still: boolean, night: number) {
  for (const p of w.scene.points) {
    if (p.kind !== 'pc') continue
    const holder = w.holderOf(p.id)
    const user = holder ? w.chars.get(holder) : [...w.chars.values()].find((c) => c.desk === p.id)
    const lit = screenLight(w, p.id, user)
    if (!lit) continue
    const period = lit.kind === 'error' ? 1400 : 2600
    // Three steps of brightness, not a smooth fade: it stays pixel art.
    const step = still ? 1 : Math.round((Math.sin((t / period) * Math.PI * 2) + 1))   // 0, 1 or 2
    const base = (lit.kind === 'error' ? 0.06 : 0.045) * (1 + night) + step * 0.012
    const cx = p.at.x * TILE + 8, cy = (p.at.y - 1) * TILE + 9
    for (let ring = 3; ring >= 1; ring--) {
      const r = 6 + ring * 5
      ctx.fillStyle = `rgba(${lit.rgb},${base.toFixed(3)})`
      for (let dy = -r; dy <= r; dy += 2) {
        if (dy < -4) continue   // the light falls forwards, onto the desk and the person, not up the wall
        const half = Math.round(Math.sqrt(r * r - dy * dy))
        ctx.fillRect(cx - half, cy + dy, half * 2, 2)
      }
    }
  }
}

/** A short word over a working character, from its state and tool name only. Left out where there is no room. */
function drawActivity(ctx: Ctx, w: World, c: Character, taken: Box[]) {
  const text = activityOf(c.act)
  if (!text || c.bubble || c.alpha < 1) return
  const p = w.pixel(c)
  // Half-size text, like the name tags: a hint, not a headline.
  const bw = Math.ceil(smallWidth(text) + 3)
  const box = { x: Math.max(1, Math.min(SCREEN_W - bw - 1, Math.round(p.x) + 8 - Math.floor(bw / 2))), y: Math.max(1, Math.round(p.y) - 14), w: bw, h: 6 }
  if (taken.some((o) => overlaps(o, box))) return
  taken.push(box)
  ctx.fillStyle = 'rgba(29,22,40,0.82)'; ctx.fillRect(box.x, box.y, box.w, box.h)
  drawSmall(ctx, text, box.x + 1.5, box.y + 1.5, '#d9fff9')
}

export function render(ctx: Ctx, room: CanvasImageSource, w: World, t: number, o: RenderOpts = {}) {
  ctx.setTransform(DETAIL, 0, 0, DETAIL, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(room, 0, 0, SCREEN_W, SCREEN_H)
  if (o.light) { drawSky(ctx, w.scene, o.light); drawShafts(ctx, w.scene, o.light) }
  drawProps(ctx, w, t, !!o.reducedMotion)
  const chars = [...w.chars.values()].sort((a, b) => w.pixel(a).y - w.pixel(b).y)
  // The pet goes behind whoever stands further down the room.
  let petDue = !!o.pet
  for (const c of chars) {
    if (petDue && o.pet!.pixel().y < w.pixel(c).y) { drawPet(ctx, o.pet!, t, o); petDue = false }
    drawCharacter(ctx, w, c, o.looks?.[c.agent] ?? defaultLook(c.agent), t)
  }
  if (petDue) drawPet(ctx, o.pet!, t, o)
  for (const c of chars) drawCup(ctx, w, c)
  // Over the room and its people, under the labels and the dialog, which must stay readable.
  if (o.light?.tint) { ctx.fillStyle = o.light.tint; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H) }
  if (o.light) drawGlow(ctx, w.scene, o.light, [], t)
  drawScreenGlow(ctx, w, t, !!o.reducedMotion, o.light?.glow ?? 0)
  if (o.antics) for (const c of chars) {
    const screen = screenOf(w, c)
    if (screen) drawDeskAntics(ctx, o.antics.of(c.id), screen, t, !!o.reducedMotion)
  }
  for (const c of chars) {
    drawEnergy(ctx, w, c, o.energy?.get(c.id) ?? UNKNOWN)
    if (w.pose(c) === 'sleep') drawZzz(ctx, w, c, t, !!o.reducedMotion)
  }
  if (o.antics) for (const c of chars) {
    const p = w.pixel(c), head = { x: Math.round(p.x), y: Math.round(p.y) - 8 }
    // A real signal is never covered by a joke.
    if (!c.bubble) {
      drawHeadAntics(ctx, o.antics.of(c.id), head, t, !!o.reducedMotion)
      if (!o.antics.calm && w.pose(c) === 'chat') drawChatter(ctx, head, t)
    } else if (o.antics.of(c.id).wave) drawHeadAntics(ctx, { ...o.antics.of(c.id), moment: undefined, scribble: false, sweat: false }, head, t, !!o.reducedMotion)
  }
  const taken: Box[] = drawLabel(ctx, w, chars, o)
  // A burning monitor stays in sight: bubbles move off it.
  for (const c of chars) {
    const screen = o.antics?.of(c.id).moment?.kind === 'fire' ? screenOf(w, c) : null
    if (screen) taken.push({ x: screen.x - 2, y: screen.y - 8, w: 16, h: 16 })
  }
  for (const c of [...chars].reverse()) drawBubble(ctx, w, c, t, !!o.reducedMotion, taken)
  if (o.activity) for (const c of chars) drawActivity(ctx, w, c, taken)
  if (o.debug) drawDebug(ctx, w)
  if (o.dialog) drawDialog(ctx, o.dialog)
  drawWipe(ctx, o.wipe ?? 0)
}
