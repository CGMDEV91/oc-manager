/** Editor of one agent's character. Changes apply at once; the parent saves them. */
import { useEffect, useRef, useState } from 'react'
import { Select } from '../components/select'
import { Card } from '../components/ui'
import { ACCESSORIES, defaultLook, frameCanvas, FRAME_H, FRAME_W, HAIR_STYLES, LOOK_OPTIONS, type Look } from './art/sprites'

const COLOURS: [keyof typeof LOOK_OPTIONS, string][] = [
  ['skin', 'Skin'], ['hair', 'Hair'], ['top', 'Top'], ['pants', 'Trousers'], ['shoes', 'Shoes'], ['accent', 'Accessory colour'],
]
const AGENT = /^[a-z0-9][a-z0-9_-]{0,31}$/
const title = (s: string) => s[0].toUpperCase() + s.slice(1)

function Preview({ look }: { look: Look }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, FRAME_W * 3, FRAME_H)
    ;['stand-down', 'stand-left', 'stand-up'].forEach((frame, i) => {
      const img = frameCanvas(frame, look)
      if (img) ctx.drawImage(img as CanvasImageSource, i * FRAME_W, 0)
    })
  }, [look])
  return <canvas ref={canvas} width={FRAME_W * 3} height={FRAME_H} role="img" aria-label="Character preview: front, side and back"
    className="rounded-xl" style={{ width: FRAME_W * 3 * 5, height: FRAME_H * 5, imageRendering: 'pixelated', background: '#bfa072' }} />
}

export default function LookEditor({ agents, looks, onChange }: {
  agents: string[]; looks: Record<string, Look>; onChange: (looks: Record<string, Look>) => void
}) {
  const [chosen, setChosen] = useState('')
  const [typed, setTyped] = useState('')
  const [added, setAdded] = useState<string[]>([])
  const names = [...new Set([...agents, ...Object.keys(looks), ...added])]
  const agent = chosen || names[0]
  const look = looks[agent] ?? defaultLook(agent)
  const set = (change: Partial<Look>) => onChange({ ...looks, [agent]: { ...look, ...change } })
  const add = () => {
    const name = typed.trim().toLowerCase()
    if (!AGENT.test(name)) return
    setAdded((a) => [...a, name]); setChosen(name); setTyped('')
  }

  return (
    <Card title="Characters" subtitle="One look per agent name. It is saved on this server.">
      <div className="flex flex-wrap items-start gap-5">
        <Preview look={look} />
        <div className="min-w-64 flex-1 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Agent"><Select label="Agent" value={agent} onChange={setChosen} options={names.map((n) => ({ value: n, label: n }))} /></Field>
            <Field label="Hair style"><Select label="Hair style" value={look.hairStyle} onChange={(v) => set({ hairStyle: v as Look['hairStyle'] })}
              options={HAIR_STYLES.map((v) => ({ value: v, label: title(v) }))} /></Field>
            <Field label="Accessory"><Select label="Accessory" value={look.accessory} onChange={(v) => set({ accessory: v as Look['accessory'] })}
              options={ACCESSORIES.map((v) => ({ value: v, label: title(v) }))} /></Field>
          </div>
          {COLOURS.map(([part, label]) => (
            <div key={part} role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-2">
              <span className="w-32 text-xs font-semibold text-[var(--ink-2)]">{label}</span>
              {LOOK_OPTIONS[part].map((colour, i) => (
                <button key={colour} type="button" role="radio" aria-checked={look[part] === colour} aria-label={`${label} ${i + 1}`}
                  onClick={() => set({ [part]: colour })} className="h-6 w-6 rounded-md border border-[var(--border-strong)]"
                  style={{ background: colour, outline: look[part] === colour ? '2px solid var(--accent)' : 'none', outlineOffset: 2 }} />
              ))}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="button" className="btn btn-sm" disabled={!looks[agent]}
              onClick={() => { const rest = { ...looks }; delete rest[agent]; onChange(rest) }}>Reset to default</button>
            <input className="input ml-auto w-44" aria-label="Other agent name" placeholder="Another agent name" value={typed}
              onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
            <button type="button" className="btn btn-sm" onClick={add} disabled={!AGENT.test(typed.trim().toLowerCase())}>Add</button>
          </div>
        </div>
      </div>
    </Card>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-40"><span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{label}</span>{children}</div>
}
