/**
 * A tiny pixel renderer for the care window: whole pixels only, no smoothing, no dependencies. Shapes are filled with
 * three-tone cel shading and a line in a darker tone of their own colour (selective outline), the handheld look.
 * Pure TypeScript on a Uint32Array, so it runs and is tested without a canvas.
 */

export type RGB = [number, number, number]
/** light, base, shade and line tones of one colour. */
export type Ramp = { hi: number; base: number; lo: number; line: number }

export const CLEAR = 0

export function hex(h: string): number {
  const n = parseInt(h.slice(1), 16)
  return pack([(n >> 16) & 255, (n >> 8) & 255, n & 255])
}
export const pack = ([r, g, b]: RGB, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
export const unpack = (c: number): RGB => [c & 255, (c >> 8) & 255, (c >> 16) & 255]

/** The colour moved towards black (f < 0) or white (f > 0), with a slight hue shift like hand-picked ramps. */
export function tint(c: number, f: number): number {
  const [r, g, b] = unpack(c)
  if (f < 0) {
    const k = 1 + f
    return pack([Math.round(r * k * 0.92), Math.round(g * k * 0.9), Math.round(b * k + 18 * -f)])
  }
  return pack([Math.round(r + (255 - r) * f), Math.round(g + (255 - g) * f), Math.round(b + (255 - b) * f * 0.85)])
}

/** A ramp from one base colour. */
export function ramp(base: string, line?: string): Ramp {
  const b = hex(base)
  return { hi: tint(b, 0.42), base: b, lo: tint(b, -0.22), line: line ? hex(line) : tint(b, -0.62) }
}

/** Ordered dither: true on half of the pixels in a checker pattern. */
export const checker = (x: number, y: number) => ((x + y) & 1) === 0

export type Inside = (x: number, y: number) => boolean
export type Box = { x0: number; y0: number; x1: number; y1: number }
export type Shape = { inside: Inside; box: Box; cx: number; cy: number; rx: number; ry: number }

export function ellipse(cx: number, cy: number, rx: number, ry: number, angle = 0): Shape {
  const c = Math.cos(angle), s = Math.sin(angle), r = Math.max(rx, ry)
  return {
    cx, cy, rx, ry,
    box: { x0: Math.floor(cx - r - 1), y0: Math.floor(cy - r - 1), x1: Math.ceil(cx + r + 1), y1: Math.ceil(cy + r + 1) },
    inside: (x, y) => {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy
      const u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry
      return u * u + v * v <= 1
    },
  }
}

export function poly(points: [number, number][]): Shape {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  const x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs)), y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys))
  return {
    cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: Math.max(1, (x1 - x0) / 2), ry: Math.max(1, (y1 - y0) / 2),
    box: { x0: x0 - 1, y0: y0 - 1, x1: x1 + 1, y1: y1 + 1 },
    inside: (x, y) => {
      const px = x + 0.5, py = y + 0.5
      let hit = false
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i], [xj, yj] = points[j]
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit
      }
      return hit
    },
  }
}

/** A thick line with round ends, from a to b. */
export function capsule(ax: number, ay: number, bx: number, by: number, r: number): Shape {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1
  return {
    cx: (ax + bx) / 2, cy: (ay + by) / 2, rx: Math.abs(dx) / 2 + r, ry: Math.abs(dy) / 2 + r,
    box: { x0: Math.floor(Math.min(ax, bx) - r - 1), y0: Math.floor(Math.min(ay, by) - r - 1), x1: Math.ceil(Math.max(ax, bx) + r + 1), y1: Math.ceil(Math.max(ay, by) + r + 1) },
    inside: (x, y) => {
      const px = x + 0.5 - ax, py = y + 0.5 - ay
      const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2))
      const ex = px - t * dx, ey = py - t * dy
      return ex * ex + ey * ey <= r * r
    },
  }
}

export const rect = (x: number, y: number, w: number, h: number): Shape => ({
  cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2,
  box: { x0: Math.floor(x) - 1, y0: Math.floor(y) - 1, x1: Math.ceil(x + w) + 1, y1: Math.ceil(y + h) + 1 },
  inside: (px, py) => px >= x && px < x + w && py >= y && py < y + h,
})

export type Fill = {
  /** No shading: one flat tone. */
  flat?: boolean
  /** Skip the line around the shape. */
  noLine?: boolean
  /** Only draw where something is already drawn (markings that stay on the body). */
  clip?: boolean
  /** How much of the shape is in shadow, 0 to 1. Default 0.5. */
  shadow?: number
  /** Chunky pixel art: one flat tone with a single shade along the lower edge, no highlight, no dither. */
  rim?: boolean
}

export class Raster {
  readonly data: Uint32Array
  constructor(readonly w: number, readonly h: number, data?: Uint32Array) { this.data = data ?? new Uint32Array(w * h) }

  get(x: number, y: number) { return x < 0 || y < 0 || x >= this.w || y >= this.h ? CLEAR : this.data[y * this.w + x] }
  set(x: number, y: number, c: number) {
    x = Math.round(x); y = Math.round(y)
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = c
  }
  copyFrom(other: Raster) { this.data.set(other.data) }
  fillRect(x: number, y: number, w: number, h: number, c: number) {
    for (let yy = Math.round(y); yy < Math.round(y + h); yy++) for (let xx = Math.round(x); xx < Math.round(x + w); xx++) this.set(xx, yy, c)
  }
  /** Mixes a colour over what is there, a in 0..1 (for soft light and shadows). */
  blend(x: number, y: number, c: number, a: number) {
    const under = this.get(x, y)
    if (!under) return
    const [r1, g1, b1] = unpack(under), [r2, g2, b2] = unpack(c)
    this.set(x, y, pack([Math.round(r1 + (r2 - r1) * a), Math.round(g1 + (g2 - g1) * a), Math.round(b1 + (b2 - b1) * a)]))
  }

  /** Fills a shape with cel shading (light from the top left) and its own darker line around it. */
  shape(s: Shape, ramp: Ramp, o: Fill = {}) {
    const { x0, y0, x1, y1 } = s.box
    const bw = x1 - x0 + 3, bh = y1 - y0 + 3
    const mask = new Uint8Array(bw * bh)   // with a one pixel border, so neighbours never need a bounds check
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (s.inside(x, y)) mask[(y - y0 + 1) * bw + (x - x0 + 1)] = 1
    const dark = 0.62 - (o.shadow ?? 0.5) * 0.5
    for (let y = y0 - 1; y <= y1 + 1; y++) {
      if (y < 0 || y >= this.h) continue
      for (let x = x0 - 1; x <= x1 + 1; x++) {
        if (x < 0 || x >= this.w) continue
        const i = (y - y0 + 1) * bw + (x - x0 + 1), at = y * this.w + x
        if (!mask[i]) {
          if (o.noLine) continue
          const near = (i % bw > 0 && mask[i - 1]) || (i % bw < bw - 1 && mask[i + 1]) || (i >= bw && mask[i - bw]) || (i < bw * (bh - 1) && mask[i + bw])
          if (near && (!o.clip || this.data[at])) this.data[at] = ramp.line
          continue
        }
        if (o.clip && !this.data[at]) continue
        let c = ramp.base
        if (o.rim) {
          const nx = (x + 0.5 - s.cx) / s.rx, ny = (y + 0.5 - s.cy) / s.ry
          if (ny * 0.85 + nx * 0.3 > 0.68) c = ramp.lo
        } else if (!o.flat) {
          const nx = (x + 0.5 - s.cx) / s.rx, ny = (y + 0.5 - s.cy) / s.ry
          const toShade = nx * 0.45 + ny * 0.8, toLight = -(nx * 0.55 + ny * 0.75)
          if (toShade > dark + 0.12) c = ramp.lo
          else if (toShade > dark && checker(x, y)) c = ramp.lo
          else if (toLight > 0.5 && nx * nx + ny * ny < 0.8) c = ramp.hi
        }
        this.data[at] = c
      }
    }
  }

  /** A one pixel line, Bresenham. */
  line(ax: number, ay: number, bx: number, by: number, c: number) {
    ax = Math.round(ax); ay = Math.round(ay); bx = Math.round(bx); by = Math.round(by)
    const dx = Math.abs(bx - ax), dy = -Math.abs(by - ay), sx = ax < bx ? 1 : -1, sy = ay < by ? 1 : -1
    let err = dx + dy
    for (;;) {
      this.set(ax, ay, c)
      if (ax === bx && ay === by) return
      const e2 = 2 * err
      if (e2 >= dy) { err += dy; ax += sx }
      if (e2 <= dx) { err += dx; ay += sy }
    }
  }

  /** A small hand-drawn picture: one character per pixel, '.' is empty. */
  grid(rows: readonly string[], colours: Record<string, number>, x: number, y: number, flip = false) {
    x = Math.round(x); y = Math.round(y)
    const w = rows[0]?.length ?? 0
    rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        const ch = row[dx]
        if (ch !== '.' && colours[ch] !== undefined) this.set(x + (flip ? w - 1 - dx : dx), y + dy, colours[ch])
      }
    })
  }

  /** Copies another raster's drawn pixels at (x, y). */
  blit(src: Raster, x: number, y: number) {
    x = Math.round(x); y = Math.round(y)
    for (let sy = 0; sy < src.h; sy++) for (let sx = 0; sx < src.w; sx++) {
      const c = src.data[sy * src.w + sx]
      if (c) this.set(x + sx, y + sy, c)
    }
  }

  /** A line around everything drawn, in a darker tone of the colour next to it. */
  outline(f = -0.7) {
    const { w, h, data } = this
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) if (data[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    if (x1 < 0) return
    const add: number[] = []
    const tones = new Map<number, number>()
    for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
      const i = y * w + x
      if (data[i]) continue
      const n = (y + 1 < h && data[i + w]) || (y > 0 && data[i - w]) || (x > 0 && data[i - 1]) || (x + 1 < w && data[i + 1])
      if (!n) continue
      let c = tones.get(n)
      if (c === undefined) { c = tint(n, f); tones.set(n, c) }
      add.push(i, c)
    }
    for (let k = 0; k < add.length; k += 2) data[add[k]] = add[k + 1]
  }

  clear() { this.data.fill(CLEAR) }
}
