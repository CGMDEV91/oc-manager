/**
 * The stage of the care window, 320x200 pixels shown scaled up: the room, the pet and the props. The Office room keeps
 * its small sprites; this bigger stage has its own art (docs/pet-care-plan.md, "Art and games").
 */
import { drawHud, type Hud } from './hud'
import { BEHIND, drawProp } from './props'
import { Raster } from './raster'
import { drawPet, headAt } from './rig'
import { FLOOR, room, shadow, STAGE_H, STAGE_W } from './scene'
import { viewAt, type StageOpts, type View } from './timeline'

export { DURATION, GROWTH, setPetStyle, type Detail, type StageOpts, type View } from './timeline'
export { FLOOR, sceneTheme, STAGE_H, STAGE_W } from './scene'
export type { Hud } from './hud'

const frame = new Raster(STAGE_W, STAGE_H)
const petLayer = new Raster(STAGE_W, STAGE_H)

/** Paints a view into a raster. Pure: no canvas needed. */
export function renderView(v: View, out: Raster = frame): Raster {
  out.copyFrom(room(v.status, v.asleep, v.hour, v.theme))
  for (const p of v.props) if (BEHIND.has(p.k)) drawProp(out, p)
  if (v.pet) {
    if (v.pet.lift >= 0) shadow(out, v.pet.x, v.pet.lie > 0.5 ? 80 : 60, v.pet.lift)
    petLayer.clear()
    drawPet(petLayer, v.kind, v.pet, FLOOR, v.t)
    if (v.petClip !== undefined) petLayer.data.fill(0, Math.max(0, Math.round(v.petClip)) * STAGE_W)
    out.blit(petLayer, 0, 0)
  }
  for (const p of v.props) if (!BEHIND.has(p.k)) drawProp(out, p)
  return out
}

export function paint(ctx: CanvasRenderingContext2D, r: Raster) {
  const img = ctx.createImageData(r.w, r.h)
  img.data.set(new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.byteLength))
  ctx.putImageData(img, 0, 0)
}

export function drawView(ctx: CanvasRenderingContext2D, v: View, hud?: Hud) {
  const r = renderView(v)
  if (hud) drawHud(r, hud)
  paint(ctx, r)
}
export const drawStage = (ctx: CanvasRenderingContext2D, o: StageOpts) => drawView(ctx, viewAt(o))

/** Where on the pet a stage point is: its head, its cheek (the sides of the head) or its body; null when it is not on it. */
export function spotAt(v: View, x: number, y: number): 'head' | 'cheek' | 'body' | null {
  if (!v.pet) return null
  const head = headAt(v.pet, FLOOR), reach = (v.pet.kind === 'robot' ? 36 : 40) * v.pet.grow
  if (Math.abs(x - v.pet.x) >= reach || y <= head.top - 4 || y >= FLOOR - v.pet.lift) return null
  const bottom = head.y + (head.y - head.top) * 0.9   // a little under the middle of the head
  if (y > bottom) return 'body'
  return Math.abs(x - head.x) > reach * 0.55 ? 'cheek' : 'head'
}
/** True when a stage point is on the pet (its head or body), for stroking it with the mouse. */
export const onPet = (v: View, x: number, y: number) => spotAt(v, x, y) !== null
