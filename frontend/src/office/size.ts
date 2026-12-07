/** How big the room is drawn on the page. */
import { SCREEN_H, SCREEN_W } from './types'

/** With a mouse the room is never wider than the pet's care window (600 px). */
const DESKTOP_SCALE = 600 / SCREEN_W
/** Phones and tablets give it the whole width, up to this. */
const TOUCH_SCALE = 4

export const maxScale = () =>
  (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? TOUCH_SCALE : DESKTOP_SCALE)

/** The largest scale that fits the width of the box and most of the window's height. */
export const fitScale = (boxWidth: number, windowHeight: number, cap: number) =>
  Math.max(0.5, Math.min(boxWidth / SCREEN_W, (windowHeight * 0.68) / SCREEN_H, cap))
