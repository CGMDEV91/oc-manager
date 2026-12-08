/** Collapsed "Customize agents" panel, laid out like a game's character creator: the roster on top, the character on
 *  a stage (turn it, make it walk), and the parts by category with a picture of each. Earned parts show their level.
 *  Changes stay in a draft until Apply is pressed. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useAccordion } from '../components/accordion'
import { Icon } from '../components/icons'
import ColourPicker from './ColourPicker'
import { isUnlocked, REWARDS } from './unlocks'
import {
  ACCESSORY_GROUPS, BEARDS, COSTUMES, defaultLook, fits, frameCanvas, FRAME_H, FRAME_W, groupOf, HAIR_STYLES, LOOK_OPTIONS, normalLook, toggle,
  type Accessory, type Costume, type FullLook, type Look,
} from './art/sprites'
import { DETAIL } from './types'

type Part = keyof typeof LOOK_OPTIONS
type Place = keyof typeof ACCESSORY_GROUPS
type Tab = 'body' | 'hair' | 'outfit' | 'accessories'

const TABS: [Tab, string][] = [['body', 'Body'], ['hair', 'Hair'], ['outfit', 'Outfit'], ['accessories', 'Accessories']]
const COLOUR: Record<Part, string> = {
  skin: 'Skin', eyes: 'Eyes', hair: 'Hair and beard', top: 'Top', pants: 'Trousers', shoes: 'Shoes', accent: 'Accessory colour',
}
const PLACES: Record<Place, string> = { head: 'Head', eyes: 'Eyes', ears: 'Ears', neck: 'Neck' }
const BEARD_LABEL: Record<string, string> = { none: 'None', stubble: 'Stubble', moustache: 'Moustache', goatee: 'Goatee', full: 'Full beard', longbeard: 'Long beard' }
const NAME: Record<string, string> = { sidepart: 'Side part', bowtie: 'Bow tie', party: 'Party hat', wizard: 'Wizard hat', headphones: 'Headphones' }
const DIRECTIONS = ['down', 'left', 'up', 'right'] as const
const FACING: Record<(typeof DIRECTIONS)[number], string> = { down: 'front', left: 'left side', up: 'back', right: 'right side' }
/** Rows of a frame that show the head, hats included. */
const HEAD_ROWS = 14
const AGENT = /^[a-z0-9][a-z0-9_-]{0,31}$/
const title = (s: string) => s[0].toUpperCase() + s.slice(1)
const label = (v: string) => NAME[v] ?? title(v)
/** Same looks, whatever the order of their keys. */
const same = (a: unknown, b: unknown) => stable(a) === stable(b)
const stable = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x))
/** The level that earns a part, or 0 when it is free. */
const earnedAt = (kind: 'hairStyle' | 'accessory', value: string) => REWARDS.find((r) => r.kind === kind && r.value === value)?.level ?? 0
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** A look made of random parts, only the ones this level may wear. */
export function randomLook(base: FullLook, level: number, rnd: () => number = Math.random): FullLook {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]
  const colours = Object.fromEntries((Object.keys(LOOK_OPTIONS) as Part[]).map((p) => [p, pick(LOOK_OPTIONS[p])]))
  const costume: Costume = rnd() < 0.8 ? 'none' : pick(Object.keys(COSTUMES) as Costume[])
  const accessories: Accessory[] = []
  for (const place of Object.keys(ACCESSORY_GROUPS) as Place[]) {
    if (rnd() > 0.4) continue
    const a = pick(ACCESSORY_GROUPS[place].filter((x) => isUnlocked('accessory', x, level)))
    if (a && fits(a, accessories, costume)) accessories.push(a)
  }
  return normalLook({
    ...base, ...colours, costume, accessories,
    hairStyle: pick(HAIR_STYLES.filter((h) => isUnlocked('hairStyle', h, level))),
    beard: rnd() < 0.6 ? 'none' : pick(BEARDS),
  } as Look)
}

/** One frame of the character, whole or only its head, drawn crisp at any size. */
function Sprite({ look, frame = 'stand-down', head = false, scale, flip = false, alt }: {
  look: Look; frame?: string; head?: boolean; scale: number; flip?: boolean; alt?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const rows = head ? HEAD_ROWS : FRAME_H
  const key = stable(look)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, FRAME_W * DETAIL, rows * DETAIL)
    const img = frameCanvas(frame, look)
    if (img) ctx.drawImage(img as CanvasImageSource, 0, 0, FRAME_W * DETAIL, rows * DETAIL, 0, 0, FRAME_W * DETAIL, rows * DETAIL)
  }, [key, frame, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <canvas ref={canvas} width={FRAME_W * DETAIL} height={rows * DETAIL} {...(alt ? { role: 'img', 'aria-label': alt } : { 'aria-hidden': true })}
      style={{ width: FRAME_W * scale, height: rows * scale, imageRendering: 'pixelated', transform: flip ? 'scaleX(-1)' : undefined }} />
  )
}

/** A choice with its picture, like an item slot. Parts still to earn show the level that brings them. */
function Tile({ name, spoken, on, earn = 0, blocked, onClick, children }: {
  name: string; spoken?: string; on: boolean; earn?: number; blocked?: string; onClick: () => void; children: ReactNode
}) {
  return (
    <button type="button" aria-pressed={on} disabled={!!earn || !!blocked} title={earn ? `Reach level ${earn} to unlock` : blocked}
      aria-label={earn ? `${name}, unlocks at level ${earn}` : spoken ?? name} onClick={onClick} className={`look-tile ${on ? 'is-on' : ''} ${earn ? 'is-locked' : ''}`}>
      <span className="look-tile-art">{children}</span>
      <span className="look-tile-name">{name}</span>
      {earn > 0 && <span className="look-tile-lock"><Icon name="lock" size={10} strokeWidth={2.6} />Lv {earn}</span>}
      {on && <span className="look-tile-check" aria-hidden><Icon name="check" size={10} strokeWidth={3} /></span>}
    </button>
  )
}

function Group({ title: heading, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="eyebrow">{heading}</h3>
        {note && <span className="muted text-xs">{note}</span>}
      </div>
      {children}
    </section>
  )
}

/** Floats over the page next to its button: opening it never moves anything else. */
function Popover({ anchor, name, onClose, children }: { anchor: RefObject<HTMLElement>; name: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      const w = box.current?.offsetWidth || 264, h = box.current?.offsetHeight || 280
      const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), Math.max(8, innerWidth - w - 8))
      setAt({ left, top: r.bottom + 8 + h <= innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8) })
    }
    place()
    addEventListener('resize', place)
    addEventListener('scroll', place, true)
    return () => { removeEventListener('resize', place); removeEventListener('scroll', place, true) }
  }, [anchor])
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) close.current()
    }
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { close.current(); anchor.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [anchor])
  return createPortal(
    <div ref={box} role="dialog" aria-label={name} className="look-popover"
      style={{ left: at?.left ?? -9999, top: at?.top ?? -9999, visibility: at ? 'visible' : 'hidden' }}>
      {children}
    </div>, document.body)
}

function Colours({ part, value, onChange }: { part: Part; value: string; onChange: (hex: string) => void }) {
  const name = COLOUR[part]
  const [open, setOpen] = useState(false)
  const custom = useRef<HTMLButtonElement>(null)
  const own = !LOOK_OPTIONS[part].includes(value)
  return (
    <div className="look-colours">
      <span className="look-colours-name">{name}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-1.5">
          {LOOK_OPTIONS[part].map((colour, i) => (
            <button key={colour} type="button" role="radio" aria-checked={value === colour} aria-label={`${name} ${i + 1}`} title={colour}
              onClick={() => onChange(colour)} className={`look-swatch ${value === colour ? 'is-on' : ''}`} style={{ background: colour }} />
          ))}
        </div>
        <button ref={custom} type="button" aria-label={`${name}: custom colour`} aria-expanded={open} aria-haspopup="dialog" title="Any colour"
          onClick={() => setOpen(!open)} className={`look-swatch look-swatch-any ${own ? 'is-on' : ''}`}
          style={{ background: own ? value : undefined }}>{!own && <Icon name="plus" size={12} strokeWidth={3} />}</button>
      </div>
      {open && (
        <Popover anchor={custom} name={`${name}: custom colour`} onClose={() => setOpen(false)}>
          <ColourPicker label={name} value={value} onChange={onChange} />
        </Popover>
      )}
    </div>
  )
}

export default function LookEditor({ agents, looks, onApply, onOpen, levelFor = () => 1 }: {
  agents: string[]; looks: Record<string, Look>; onApply: (looks: Record<string, Look>) => void; onOpen?: () => void
  /** Level of an agent: some hair styles and accessories are earned. */
  levelFor?: (agent: string) => number
}) {
  const [open, setOpen] = useAccordion()
  const [draft, setDraft] = useState<Record<string, Look> | null>(null)  // null: nothing to apply
  const [chosen, setChosen] = useState('')
  const [typed, setTyped] = useState('')
  const [added, setAdded] = useState<string[]>([])
  const [tab, setTab] = useState<Tab>('body')
  const [facing, setFacing] = useState(0)
  const [walking, setWalking] = useState(false)
  const [step, setStep] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  const shown = draft ?? looks
  const names = [...new Set([...agents, ...Object.keys(shown), ...added])]
  const agent = chosen || names[0]
  const lookOf = (name: string): FullLook => normalLook(shown[name] ?? defaultLook(name))
  const look = lookOf(agent)
  const level = levelFor(agent)
  const edit = (next: Record<string, Look>) => setDraft(same(next, looks) ? null : next)
  // Editing pins the agent: the list can grow meanwhile and must not move the selection.
  const set = (change: Partial<FullLook>) => { setChosen(agent); edit({ ...shown, [agent]: normalLook({ ...look, ...change }) }) }
  const changed = (name: string) => !same(shown[name] ?? null, looks[name] ?? null)
  const costume = COSTUMES[look.costume]
  const hidden = (what: 'hair' | 'beard') => (costume.hides as readonly string[]).includes(what)

  useEffect(() => {
    if (!walking || reducedMotion()) return
    const t = setInterval(() => setStep((s) => 1 - s), 260)
    return () => clearInterval(t)
  }, [walking])

  const direction = DIRECTIONS[facing]
  const side = direction === 'right' ? 'left' : direction
  const frame = walking && !reducedMotion() ? `walk-${side}-${step}` : `stand-${side}`
  const turn = (by: number) => setFacing((f) => (f + by + DIRECTIONS.length) % DIRECTIONS.length)

  const add = () => {
    const name = typed.trim().toLowerCase()
    if (!AGENT.test(name)) return
    setAdded((a) => [...a, name]); setChosen(name); setTyped('')
  }
  const tabKeys = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    e.preventDefault()
    const next = (i + by + TABS.length) % TABS.length
    setTab(TABS[next][0]); tabs.current[next]?.focus()
  }
  // What is already worn stays offered, also after the progress is reset.
  const earn = (kind: 'hairStyle' | 'accessory', v: string, worn: boolean) => (worn || isUnlocked(kind, v, level) ? 0 : earnedAt(kind, v))

  return (
    <section className="card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls="office-customize" className="card-title flex w-full items-center gap-2 text-left"
          onClick={() => { if (!open) onOpen?.(); setOpen(!open) }}>
          <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
          Customize agents
          {draft && <span className="look-unsaved ml-auto">Unsaved changes</span>}
        </button>
      </h2>
      {open && <div id="office-customize" className="mt-4 space-y-4">
        <div role="group" aria-label="Agents" className="look-roster">
          {names.map((n) => (
            <button key={n} type="button" aria-pressed={n === agent} aria-label={n} title={n} onClick={() => setChosen(n)} className={`look-roster-item ${n === agent ? 'is-on' : ''}`}>
              <span className="look-roster-face"><Sprite look={lookOf(n)} head scale={3} /></span>
              <span className="look-roster-name">{n}</span>
              {changed(n) && <span className="look-roster-dot" aria-hidden title="Unsaved changes" />}
            </button>
          ))}
          <div className="look-roster-add">
            <input className="input" aria-label="Other agent name" placeholder="New agent name" value={typed}
              onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
            <button type="button" className="icon-btn" aria-label="Add" title="Add an agent" onClick={add} disabled={!AGENT.test(typed.trim().toLowerCase())}>
              <Icon name="plus" size={16} />
            </button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
          <div className="look-stage-wrap lg:sticky lg:top-4 lg:self-start">
            <div className="look-stage">
              <div className="look-stage-badge"><span className="look-level">Lv {level}</span><span className="truncate">{agent}</span></div>
              <div className="look-stage-figure">
                <Sprite look={look} frame={frame} scale={7} flip={direction === 'right'} alt={`${agent}, seen from the ${FACING[direction]}`} />
                <span className="look-stage-shadow" aria-hidden />
              </div>
            </div>
            <div className="look-stage-controls">
              <button type="button" className="icon-btn" aria-label="Turn left" title="Turn left" onClick={() => turn(1)}><Icon name="back" size={16} /></button>
              <button type="button" className="btn btn-sm" aria-pressed={walking} onClick={() => setWalking(!walking)}>{walking ? 'Stop' : 'Walk'}</button>
              <button type="button" className="icon-btn" aria-label="Turn right" title="Turn right" onClick={() => turn(-1)}><Icon name="forward" size={16} /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-sm justify-center" onClick={() => set(randomLook(look, level))}>🎲 Random look</button>
              <button type="button" className="btn btn-sm justify-center" disabled={!shown[agent]}
                onClick={() => { const rest = { ...shown }; delete rest[agent]; setChosen(agent); edit(rest) }}>Reset to default</button>
            </div>
          </div>

          <div className="min-w-0">
            <div role="tablist" aria-label="Parts" className="look-tabs">
              {TABS.map(([id, name], i) => (
                <button key={id} ref={(el) => { tabs.current[i] = el }} type="button" role="tab" id={`look-tab-${id}`} aria-selected={tab === id}
                  aria-controls="look-panel" tabIndex={tab === id ? 0 : -1} onKeyDown={(e) => tabKeys(e, i)} onClick={() => setTab(id)}>{name}</button>
              ))}
            </div>
            <div id="look-panel" role="tabpanel" aria-labelledby={`look-tab-${tab}`} className="look-panel space-y-5">
              {tab === 'body' && <>
                <Colours part="skin" value={look.skin} onChange={(skin) => set({ skin })} />
                <Colours part="eyes" value={look.eyes} onChange={(eyes) => set({ eyes })} />
              </>}

              {tab === 'hair' && <>
                <Group title="Hair style" note={hidden('hair') ? `Hidden under the ${costume.label.toLowerCase()} costume` : undefined}>
                  <div className="look-grid">
                    {HAIR_STYLES.map((h) => (
                      <Tile key={h} name={label(h)} on={look.hairStyle === h} earn={earn('hairStyle', h, look.hairStyle === h)} onClick={() => set({ hairStyle: h })}>
                        <Sprite look={{ ...look, hairStyle: h, costume: 'none' }} head scale={4} />
                      </Tile>
                    ))}
                  </div>
                </Group>
                <Group title="Beard" note={hidden('beard') ? `Hidden under the ${costume.label.toLowerCase()} costume` : undefined}>
                  <div className="look-grid">
                    {BEARDS.map((b) => (
                      <Tile key={b} name={BEARD_LABEL[b]} on={look.beard === b} onClick={() => set({ beard: b })}>
                        <Sprite look={{ ...look, beard: b, costume: 'none' }} head scale={4} />
                      </Tile>
                    ))}
                  </div>
                </Group>
                <Colours part="hair" value={look.hair} onChange={(hair) => set({ hair })} />
              </>}

              {tab === 'outfit' && <>
                <Group title="Costume" note="A costume brings its own hat and colours.">
                  <div className="look-grid">
                    {(Object.keys(COSTUMES) as Costume[]).map((c) => (
                      <Tile key={c} name={COSTUMES[c].label} on={look.costume === c} onClick={() => set({ costume: c })}>
                        <Sprite look={{ ...look, costume: c }} scale={2.5} />
                      </Tile>
                    ))}
                  </div>
                </Group>
                <Colours part="top" value={look.top} onChange={(top) => set({ top })} />
                <Colours part="pants" value={look.pants} onChange={(pants) => set({ pants })} />
                <Colours part="shoes" value={look.shoes} onChange={(shoes) => set({ shoes })} />
              </>}

              {tab === 'accessories' && <>
                {(Object.keys(ACCESSORY_GROUPS) as Place[]).map((place) => {
                  const covered = (costume.covers as readonly string[]).includes(place)
                  const others = look.accessories.filter((w) => groupOf(w) !== place)
                  return (
                    <Group key={place} title={PLACES[place]} note={covered ? `Covered by the ${costume.label.toLowerCase()} costume` : 'One at a time'}>
                      {!covered && <div className="look-grid">
                        <Tile name="None" spoken={`No ${PLACES[place].toLowerCase()} accessory`} on={others.length === look.accessories.length} onClick={() => set({ accessories: others })}>
                          <Sprite look={{ ...look, accessories: others }} head={place !== 'neck'} scale={place === 'neck' ? 2.5 : 4} />
                        </Tile>
                        {ACCESSORY_GROUPS[place].map((a: Accessory) => {
                          const on = look.accessories.includes(a)
                          const blocked = !on && !fits(a, others, look.costume) ? 'Does not go with what is worn' : undefined
                          return (
                            <Tile key={a} name={label(a)} on={on} earn={earn('accessory', a, on)} blocked={blocked} onClick={() => set({ accessories: toggle(look.accessories, a) })}>
                              <Sprite look={{ ...look, accessories: [...others, a] }} head={place !== 'neck'} scale={place === 'neck' ? 2.5 : 4} />
                            </Tile>
                          )
                        })}
                      </div>}
                    </Group>
                  )
                })}
                <Colours part="accent" value={look.accent} onChange={(accent) => set({ accent })} />
              </>}
            </div>
          </div>
        </div>

        <div className="look-footer">
          <span className="muted text-xs">{draft ? 'The office changes when you press Apply.' : 'One look per agent name.'}</span>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-sm" disabled={!draft} onClick={() => setDraft(null)}>Discard</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!draft} onClick={() => { onApply(shown); setDraft(null) }}>Apply</button>
          </div>
        </div>
      </div>}
    </section>
  )
}
