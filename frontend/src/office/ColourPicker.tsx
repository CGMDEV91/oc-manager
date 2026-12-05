/** The usual colour picker: drag on the square (saturation, brightness) and on the hue bar, or type a hex value. */
import { useState } from 'react'

type Hsv = { h: number; s: number; v: number }
const clamp = (x: number) => Math.min(1, Math.max(0, x))

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s: max ? d / max : 0, v: max }
}

export function hsvToHex({ h, s, v }: Hsv) {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0')
  }
  return `#${channel(5)}${channel(3)}${channel(1)}`
}

export default function ColourPicker({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  // Kept here because greys and black have no hue of their own: the bar must not jump back to red.
  const [hsv, setHsv] = useState(() => hexToHsv(value))
  const [typed, setTyped] = useState<string | null>(null)
  const current = hsvToHex(hsv) === value ? hsv : hexToHsv(value)
  const pick = (change: Partial<Hsv>) => {
    const next = { ...current, ...change }
    setHsv(next); setTyped(null); onChange(hsvToHex(next))
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width || !box.height) return
    pick({ s: clamp((e.clientX - box.left) / box.width), v: 1 - clamp((e.clientY - box.top) / box.height) })
  }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }

  return (
    <div className="w-60 space-y-2 rounded-xl border border-[var(--border-strong)] p-3">
      <div role="slider" tabIndex={0} aria-label={`${label} saturation and brightness`} aria-valuenow={Math.round(current.s * 100)}
        aria-valuetext={`Saturation ${Math.round(current.s * 100)}%, brightness ${Math.round(current.v * 100)}%`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); drag(e) }}
        onPointerMove={(e) => { if (e.buttons & 1) drag(e) }}
        onKeyDown={(e) => {
          const step = arrows[e.key]
          if (!step) return
          e.preventDefault()
          pick({ s: clamp(current.s + step[0]), v: clamp(current.v + step[1]) })
        }}
        className="relative h-36 cursor-crosshair touch-none rounded-lg"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(${current.h} 100% 50%)` }}>
        <span aria-hidden className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
          style={{ left: `${current.s * 100}%`, top: `${(1 - current.v) * 100}%`, background: value, boxShadow: '0 0 0 1px #000' }} />
      </div>
      <input type="range" min={0} max={359} value={Math.round(current.h)} aria-label={`${label} hue`}
        onChange={(e) => pick({ h: Number(e.target.value) })} className="hue-range w-full" />
      <input className="input w-full" aria-label={`${label} hex value`} value={typed ?? value} spellCheck={false} maxLength={7}
        onBlur={() => setTyped(null)}
        onChange={(e) => {
          const text = e.target.value
          setTyped(text)
          const hex = `#${text.replace(/^#/, '').toLowerCase()}`
          if (/^#[0-9a-f]{6}$/.test(hex)) { setHsv(hexToHsv(hex)); onChange(hex) }
        }} />
    </div>
  )
}
