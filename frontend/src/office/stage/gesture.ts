/** Recognises the gesture that teaches a trick from the points of a drag on the stage. Pure, so it is tested without a
 *  canvas. Swipes down, up and sideways, a circle and a zigzag. */
export type Point = [number, number]

export function recognise(pts: Point[]): 'sit' | 'high_five' | 'spin' | 'roll_over' | 'bow' | null {
  if (pts.length < 6) return null
  let length = 0, changes = 0, lastSign = 0
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i]
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    if (i === 0) continue
    const dx = x - pts[i - 1][0], dy = y - pts[i - 1][1]
    length += Math.hypot(dx, dy)
    if (Math.abs(dx) >= 2) {   // a turn of direction in x, ignoring jitter
      const sign = Math.sign(dx)
      if (lastSign && sign !== lastSign) changes++
      lastSign = sign
    }
  }
  const w = x1 - x0, h = y1 - y0
  if (length < 36) return null
  const first = pts[0], last = pts[pts.length - 1]
  const gap = Math.hypot(last[0] - first[0], last[1] - first[1])
  if (changes >= 3 && w > 36) return 'roll_over'
  if (gap < 0.35 * length && w > 22 && h > 22) return 'spin'
  if (gap < 0.6 * length) return null   // wandering: not a clear swipe
  const dx = last[0] - first[0], dy = last[1] - first[1]
  if (Math.abs(dy) > Math.abs(dx)) return dy > 0 ? 'sit' : 'high_five'
  return 'bow'
}
