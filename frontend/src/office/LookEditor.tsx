/** Collapsed "Customize" panel: one look per agent. Changes stay in a draft until Apply is pressed. */
import { useAccordion } from '../components/accordion'
import { useEffect, useRef, useState } from 'react'
import { Select } from '../components/select'
import ColourPicker from './ColourPicker'
import { isUnlocked, REWARDS } from './unlocks'
import { ACCESSORY_GROUPS, BEARDS, COSTUMES, defaultLook, fits, frameCanvas, FRAME_H, FRAME_W, HAIR_STYLES, LOOK_OPTIONS, normalLook, toggle, type Accessory, type Costume, type FullLook, type Look } from './art/sprites'
import { DETAIL } from './types'

const COLOURS: [keyof typeof LOOK_OPTIONS, string][] = [
  ['skin', 'Skin'], ['eyes', 'Eyes'], ['hair', 'Hair and beard'], ['top', 'Top'], ['pants', 'Trousers'], ['shoes', 'Shoes'], ['accent', 'Accessory colour'],
]
const PLACES: Record<keyof typeof ACCESSORY_GROUPS, string> = { head: 'Head', eyes: 'Eyes', ears: 'Ears', neck: 'Neck' }
const BEARD_LABEL: Record<string, string> = { none: 'None', stubble: 'Stubble', moustache: 'Moustache', goatee: 'Goatee', full: 'Full beard', longbeard: 'Long beard' }
const NAME: Record<string, string> = { sidepart: 'Side part', bowtie: 'Bow tie', party: 'Party hat', wizard: 'Wizard hat', headphones: 'Headphones' }
const AGENT = /^[a-z0-9][a-z0-9_-]{0,31}$/
const title = (s: string) => s[0].toUpperCase() + s.slice(1)
/** Same looks, whatever the order of their keys. */
const same = (a: unknown, b: unknown) => stable(a) === stable(b)
const stable = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x))

function Preview({ look }: { look: Look }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, FRAME_W * 3 * DETAIL, FRAME_H * DETAIL)
    ;['stand-down', 'stand-left', 'stand-up'].forEach((frame, i) => {
      const img = frameCanvas(frame, look)
      if (img) ctx.drawImage(img as CanvasImageSource, i * FRAME_W * DETAIL, 0)
    })
  }, [look])
  return <canvas ref={canvas} width={FRAME_W * 3 * DETAIL} height={FRAME_H * DETAIL} role="img" aria-label="Character preview: front, side and back"
    className="rounded-xl" style={{ width: FRAME_W * 3 * 5, height: FRAME_H * 5, imageRendering: 'pixelated', background: '#bfa072' }} />
}

export default function LookEditor({ agents, looks, onApply, onOpen, levelFor = () => 1 }: {
  agents: string[]; looks: Record<string, Look>; onApply: (looks: Record<string, Look>) => void; onOpen?: () => void
  /** Level of an agent: some hair styles and accessories are earned. */
  levelFor?: (agent: string) => number
}) {
  const [open, setOpen] = useAccordion()
  const [draft, setDraft] = useState<Record<string, Look> | null>(null)  // null: nothing to apply
  const [picking, setPicking] = useState<keyof typeof LOOK_OPTIONS | null>(null)
  const [chosen, setChosen] = useState('')
  const [typed, setTyped] = useState('')
  const [added, setAdded] = useState<string[]>([])
  const shown = draft ?? looks
  const names = [...new Set([...agents, ...Object.keys(shown), ...added])]
  const agent = chosen || names[0]
  const look: FullLook = normalLook(shown[agent] ?? defaultLook(agent))
  const edit = (next: Record<string, Look>) => setDraft(same(next, looks) ? null : next)
  // Editing pins the agent: the list can grow meanwhile and must not move the selection.
  const set = (change: Partial<FullLook>) => { setChosen(agent); edit({ ...shown, [agent]: normalLook({ ...look, ...change }) }) }
  const level = levelFor(agent)
  // What is already worn stays listed, also after the progress is reset.
  const offered = (all: readonly string[]) =>
    all.filter((v) => v === look.hairStyle || isUnlocked('hairStyle', v, level)).map((v) => ({ value: v, label: NAME[v] ?? title(v) }))
  const covered: readonly string[] = COSTUMES[look.costume].covers
  const locked = REWARDS.filter((r) => r.kind !== 'scene' && r.level > level)
  const add = () => {
    const name = typed.trim().toLowerCase()
    if (!AGENT.test(name)) return
    setAdded((a) => [...a, name]); setChosen(name); setTyped('')
  }

  return (
    <section className="card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls="office-customize" className="card-title flex w-full items-center gap-2 text-left"
          onClick={() => { if (!open) onOpen?.(); setOpen(!open) }}>
          <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
          Customize agents
          {draft && <span className="muted ml-auto text-xs font-normal">Unsaved changes</span>}
        </button>
      </h2>
      {open && <div id="office-customize" className="mt-3">
        <p className="muted mb-4 text-xs">One look per agent name. Nothing changes in the office until you press Apply.</p>
        <div className="flex flex-wrap items-start gap-5">
          <Preview look={look} />
          <div className="min-w-64 flex-1 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Agent"><Select label="Agent" value={agent} onChange={(v) => { setChosen(v); setPicking(null) }} options={names.map((n) => ({ value: n, label: n }))} /></Field>
              <Field label="Hair style"><Select label="Hair style" value={look.hairStyle} onChange={(v) => set({ hairStyle: v as Look['hairStyle'] })}
                options={offered(HAIR_STYLES)} /></Field>
              <Field label="Beard"><Select label="Beard" value={look.beard} onChange={(v) => set({ beard: v as FullLook['beard'] })}
                options={BEARDS.map((b) => ({ value: b, label: BEARD_LABEL[b] }))} /></Field>
              <Field label="Costume"><Select label="Costume" value={look.costume} onChange={(v) => set({ costume: v as Costume })}
                options={(Object.keys(COSTUMES) as Costume[]).map((c) => ({ value: c, label: COSTUMES[c].label }))} /></Field>
            </div>
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">Accessories <span className="muted font-normal">(one per place; several places at once)</span></span>
              <div className="space-y-1.5">
                {(Object.keys(ACCESSORY_GROUPS) as (keyof typeof ACCESSORY_GROUPS)[]).map((place) => (
                  <div key={place} className="flex flex-wrap items-center gap-1.5">
                    <span className="muted w-12 text-xs">{PLACES[place]}</span>
                    {covered.includes(place) ? <span className="muted text-xs">Covered by the {COSTUMES[look.costume].label.toLowerCase()} costume</span>
                      : ACCESSORY_GROUPS[place].filter((a) => look.accessories.includes(a) || isUnlocked('accessory', a, level)).map((a: Accessory) => {
                        const on = look.accessories.includes(a)
                        const blocked = !on && !fits(a, look.accessories.filter((w) => !(ACCESSORY_GROUPS[place] as readonly string[]).includes(w)), look.costume)
                        return (
                          <button key={a} type="button" aria-pressed={on} disabled={blocked} title={blocked ? 'Does not go with what is worn' : undefined}
                            className={`chip ${on ? 'seg-on' : ''}`} style={on ? { outline: '2px solid var(--accent)', outlineOffset: 1 } : undefined}
                            onClick={() => set({ accessories: toggle(look.accessories, a) })}>{NAME[a] ?? title(a)}</button>
                        )
                      })}
                  </div>
                ))}
              </div>
            </div>
            {locked.length > 0 && <p className="muted text-xs">Level {level}. Still to earn: {locked.map((r) => `${r.label} (level ${r.level})`).join(', ')}.</p>}
            {COLOURS.map(([part, label]) => {
              const custom = !LOOK_OPTIONS[part].includes(look[part])
              return (
                <div key={part}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-32 text-xs font-semibold text-[var(--ink-2)]">{label}</span>
                    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-2">
                      {LOOK_OPTIONS[part].map((colour, i) => (
                        <button key={colour} type="button" role="radio" aria-checked={look[part] === colour} aria-label={`${label} ${i + 1}`}
                          onClick={() => set({ [part]: colour })} className="h-6 w-6 rounded-md border border-[var(--border-strong)]"
                          style={{ background: colour, outline: look[part] === colour ? '2px solid var(--accent)' : 'none', outlineOffset: 2 }} />
                      ))}
                    </div>
                    <button type="button" aria-label={`${label}: custom colour`} aria-expanded={picking === part} title="Custom colour"
                      onClick={() => setPicking(picking === part ? null : part)} className="h-6 w-6 rounded-full border border-[var(--border-strong)]"
                      style={{ background: custom ? look[part] : 'conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)', outline: custom ? '2px solid var(--accent)' : 'none', outlineOffset: 2 }} />
                  </div>
                  {picking === part && <div className="mt-2 sm:ml-34">
                    <ColourPicker key={`${agent}-${part}`} label={label} value={look[part]} onChange={(hex) => set({ [part]: hex })} />
                  </div>}
                </div>
              )
            })}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" className="btn btn-sm btn-primary" disabled={!draft} onClick={() => { onApply(shown); setDraft(null) }}>Apply</button>
              <button type="button" className="btn btn-sm" disabled={!draft} onClick={() => setDraft(null)}>Discard</button>
              <button type="button" className="btn btn-sm" disabled={!shown[agent]}
                onClick={() => { const rest = { ...shown }; delete rest[agent]; edit(rest) }}>Reset to default</button>
              <input className="input ml-auto w-44" aria-label="Other agent name" placeholder="Another agent name" value={typed}
                onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
              <button type="button" className="btn btn-sm" onClick={add} disabled={!AGENT.test(typed.trim().toLowerCase())}>Add</button>
            </div>
          </div>
        </div>
      </div>}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-40"><span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{label}</span>{children}</div>
}
