/**
 * Twice the detail from the same pixel grids (ADR-031): the grid is doubled with Scale2x, which rounds diagonals,
 * the outline is thinned to one fine pixel and light from the top left shades the edges. Pure text in, text out,
 * so the hand-drawn grids and saved looks stay as they were.
 */
const EMPTY = '.'
const OUTLINE = 'o'

/** Extra codes of a refined grid: `lit` and `dim` of each shaded slot. */
export const SHADED: Record<string, { lit: string; dim: string }> = {
  s: { lit: '1', dim: '2' }, h: { lit: '3', dim: '4' }, t: { lit: '5', dim: '6' }, p: { lit: '7', dim: '8' }, a: { lit: '9', dim: '0' },
  c: { lit: 'C', dim: 'D' }, b: { lit: 'B', dim: 'E' },
}

export function scale2x(rows: string[]): string[] {
  const at = (x: number, y: number) => rows[y]?.[x] ?? EMPTY
  const out: string[] = []
  rows.forEach((row, y) => {
    let top = '', bottom = ''
    for (let x = 0; x < row.length; x++) {
      const p = row[x], a = at(x, y - 1), b = at(x + 1, y), c = at(x - 1, y), d = at(x, y + 1)
      top += c === a && c !== d && a !== b ? a : p
      top += a === b && a !== c && b !== d ? b : p
      bottom += d === c && d !== b && c !== a ? c : p
      bottom += b === d && b !== a && d !== c ? d : p
    }
    out.push(top, bottom)
  })
  return out
}

const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]

/** The doubled outline keeps its outer pixel; the inner one becomes a shadow of what it surrounds. */
function thin(rows: string[]): string[] {
  const at = (x: number, y: number) => rows[y]?.[x] ?? EMPTY
  return rows.map((row, y) => [...row].map((ch, x) => {
    if (ch !== OUTLINE || AROUND.some(([dx, dy]) => at(x + dx, y + dy) === EMPTY)) return ch
    const outer = AROUND.some(([dx, dy]) => at(x + 2 * dx, y + 2 * dy) === EMPTY)
    if (!outer) return ch   // an inner line: mouth, glasses, the gap between the legs
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
      const near = SHADED[at(x + dx, y + dy)]
      if (near) return near.dim
    }
    return ch
  }).join(''))
}

/** A fine highlight where a surface meets its outline from above or the left, a shadow below and to the right. */
function light(rows: string[]): string[] {
  const at = (x: number, y: number) => rows[y]?.[x] ?? EMPTY
  const edge = (ch: string) => ch === EMPTY || ch === OUTLINE
  return rows.map((row, y) => [...row].map((ch, x) => {
    const slot = SHADED[ch]
    if (!slot) return ch
    if (edge(at(x, y + 1)) || edge(at(x + 1, y))) return slot.dim
    if (edge(at(x, y - 1)) || (edge(at(x - 1, y)) && y % 2 === 0)) return slot.lit
    return ch
  }).join(''))
}

/** A glint in each eye: the top left pixel of every `e` block. */
function glint(rows: string[]): string[] {
  return rows.map((row, y) => [...row].map((ch, x) => (ch === 'e' && row[x - 1] !== 'e' && rows[y - 1]?.[x] !== 'e' && rows[y + 1]?.[x] === 'e' ? 'w' : ch)).join(''))
}

export const refine = (rows: string[]) => glint(light(thin(scale2x(rows))))

/** Layers painted over each other as one grid, so the shading sees the finished figure. */
export function flatten(layers: string[][]): string[] {
  const [base, ...over] = layers
  return base.map((row, y) => [...row].map((ch, x) => over.reduce((under, layer) => {
    const c = layer[y]?.[x]
    return c && c !== EMPTY ? c : under
  }, ch)).join(''))
}

/** The palette with the lit and shaded tone of every slot it has. */
export function refinedPalette(pal: Record<string, string>, tone: (hex: string, f: number) => string): Record<string, string> {
  const out = { ...pal }
  for (const [slot, { lit, dim }] of Object.entries(SHADED)) {
    if (!pal[slot]) continue
    out[lit] = tone(pal[slot], 1.18)
    out[dim] = tone(pal[slot], 0.8)
  }
  return out
}
