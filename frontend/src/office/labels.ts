/** Name tag of the character under the pointer. Pure geometry; render.ts paints it. */
import { textWidth } from './art/font'
import { SCREEN_H, SCREEN_W, TILE, type Pt } from './types'

export const LABEL_H = 9
export const BADGE_W = 6

/** `pos`: the top-left of the tile of the character, in room pixels. */
export type Figure = { id: string; pos: Pt }
export type Label = { x: number; y: number; w: number; h: number }

/** The character under a point of the room (16x24 sprite, 8 px above its tile). Of two, the one drawn in front. */
export function characterAt(figures: Figure[], at: Pt): string | null {
  const hit = figures
    .filter(({ pos }) => at.x >= pos.x && at.x < pos.x + TILE && at.y >= pos.y - 8 && at.y < pos.y + TILE)
    .sort((a, b) => b.pos.y - a.pos.y)[0]
  return hit?.id ?? null
}

/** Centred under the feet; over the head on the bottom row, and always inside the screen. */
export function placeLabel(pos: Pt, text: string, sub: boolean): Label {
  return placeBox(pos, textWidth(text) + 4 + (sub ? BADGE_W : 0), LABEL_H)
}

/** A box of any size, placed like a name tag. */
export function placeBox(pos: Pt, w: number, h: number): Label {
  const below = Math.round(pos.y) + TILE + 5  // under the energy bar
  return {
    x: Math.max(0, Math.min(SCREEN_W - w, Math.round(pos.x) + TILE / 2 - Math.floor(w / 2))),
    y: below + h <= SCREEN_H - TILE ? below : Math.max(0, Math.round(pos.y) - 8 - h),
    w, h,
  }
}
