/** Collapsed "Decorate" panel: the room without agents, with its grid. Pick a thing and click where it goes; click a
 *  thing to take it away. Locked things are what agents use. Nothing changes in the office until Apply. */
import { useAccordion } from '../components/accordion'
import { useEffect, useRef, useState } from 'react'
import { Select } from '../components/select'
import {
  available, canPlace, decorate, DECOR_ITEMS, ghostOf, GROUPS, isFixed, itemOf, MAX_DECOR, nameOf, removedKey, spotsFor, thingAt,
  type Decor, type DecorItem, type Group,
} from './decor'
import { paintRoom, paintThing } from './render'
import { DETAIL, SCREEN_H, SCREEN_W, TILE, type Furniture, type Pt, type Scene } from './types'

export type Decoration = { list: Decor[]; removed: string[] }

const OK = '#4ade80', NO = '#f87171'
const at = (p: Pt) => `column ${p.x + 1}, row ${p.y + 1}`

/** A little picture of a thing, drawn with the art of the rooms. */
function Thumb({ it, palette }: { it: DecorItem; palette: Scene['palette'] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const w = it.w * TILE + 8, h = it.h * TILE + 16
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(DETAIL, 0, 0, DETAIL, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    ctx.translate(4, 14)  // things reach above their tile (trees, the fireplace)
    paintThing(ctx, ghostOf(it, { x: 0, y: 0 }), palette)
    ctx.restore()
  }, [it, palette, w, h])
  return <canvas ref={ref} aria-hidden width={w * DETAIL} height={h * DETAIL} className="h-10 w-auto" style={{ imageRendering: 'pixelated' }} />
}

/** Draws the plan: the room, its grid, what is locked, where the thing fits and what the pointer is on. */
function paintPlan(ctx: CanvasRenderingContext2D, room: Scene, it: DecorItem | undefined, spots: Pt[], hover: Pt | null, full: boolean) {
  ctx.imageSmoothingEnabled = false
  paintRoom(ctx, room)
  ctx.fillStyle = 'rgba(255,255,255,0.14)'
  for (let x = TILE; x < SCREEN_W; x += TILE) ctx.fillRect(x, 0, 1, SCREEN_H)
  for (let y = TILE; y < SCREEN_H; y += TILE) ctx.fillRect(0, y, SCREEN_W, 1)
  for (const f of room.furniture.filter(isFixed)) {
    ctx.fillStyle = 'rgba(12,8,24,0.45)'
    ctx.fillRect(f.x * TILE, f.y * TILE, f.w * TILE, f.h * TILE)
    lock(ctx, f.x * TILE + (f.w * TILE) / 2 - 3, f.y * TILE + (f.h * TILE) / 2 - 3)
  }
  if (it && !full) for (const p of spots) {
    ctx.fillStyle = OK
    ctx.fillRect(p.x * TILE + 6, p.y * TILE + 7, 4, 2)
    ctx.fillRect(p.x * TILE + 7, p.y * TILE + 6, 2, 4)
  }
  if (!hover) return
  const thing = thingAt(room, hover)
  if (thing && !isFixed(thing)) return outline(ctx, thing, NO)
  if (!it || thing) return
  const anchor = anchorFor(it, hover)
  const fits = !full && spots.some((p) => p.x === anchor.x && p.y === anchor.y)
  if (fits) { ctx.globalAlpha = 0.8; paintThing(ctx, ghostOf(it, anchor), room.palette); ctx.globalAlpha = 1 }
  outline(ctx, { x: anchor.x, y: anchor.y, w: it.w, h: it.h }, fits ? OK : NO)
}

function outline(ctx: CanvasRenderingContext2D, f: { x: number; y: number; w: number; h: number }, colour: string) {
  ctx.strokeStyle = colour
  ctx.lineWidth = 1
  ctx.strokeRect(f.x * TILE + 0.5, f.y * TILE + 0.5, f.w * TILE - 1, f.h * TILE - 1)
}

/** 6x6 padlock. */
function lock(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#e9e4ff'
  ctx.fillRect(x + 1, y, 4, 1); ctx.fillRect(x + 1, y, 1, 3); ctx.fillRect(x + 4, y, 1, 3); ctx.fillRect(x, y + 2, 6, 4)
  ctx.fillStyle = '#1d1628'; ctx.fillRect(x + 2, y + 3, 2, 2)
}

/** Things on the wall hang from the top; others start at the tile pointed at. */
const anchorFor = (it: DecorItem, p: Pt): Pt => (it.place === 'wall' ? { x: p.x, y: 0 } : p)

/** The things that can be put in a room, one category at a time, like an inventory. */
function Inventory({ group, onGroup, chosen, onChoose, unlocked, palette }: {
  group: Group; onGroup: (g: Group) => void; chosen: string; onChoose: (id: string) => void; unlocked: Set<string>; palette: Scene['palette']
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const move = (ev: React.KeyboardEvent, i: number) => {
    const step = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    ev.preventDefault()
    const next = (i + step + GROUPS.length) % GROUPS.length
    onGroup(GROUPS[next])
    tabs.current[next]?.focus()
  }
  const free = available(unlocked)
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
      <div role="tablist" aria-label="Categories" className="tabs flex flex-wrap gap-1">
        {GROUPS.map((g, i) => (
          <button key={g} ref={(el) => { tabs.current[i] = el }} type="button" role="tab" id={`decor-tab-${g}`} aria-selected={group === g}
            aria-controls="decor-items" tabIndex={group === g ? 0 : -1} onClick={() => onGroup(g)} onKeyDown={(ev) => move(ev, i)}>{g}</button>
        ))}
      </div>
      <div id="decor-items" role="tabpanel" aria-labelledby={`decor-tab-${group}`} className="mt-2.5">
        <div role="group" aria-label={group} className="grid max-h-[380px] grid-cols-3 gap-1.5 overflow-y-auto">
          {DECOR_ITEMS.filter((i) => i.group === group).map((i) => {
            const locked = !free.includes(i)
            return (
              <button key={i.id} type="button" aria-pressed={chosen === i.id} disabled={locked}
                title={locked ? 'Earned with an achievement' : chosen === i.id ? `${i.label}: click again or press Escape to put it away` : i.label}
                onClick={() => onChoose(chosen === i.id ? '' : i.id)}
                className={`slot ${chosen === i.id ? 'slot-on' : ''}`}>
                <Thumb it={i} palette={palette} />
                <span className="text-[11px] leading-tight">{i.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default function Decorate({ scene, saved, unlocked, onApply }: {
  scene: Scene; saved: Decoration; unlocked: Set<string>; onApply: (d: Decoration) => void
}) {
  const [open, setOpen] = useAccordion()
  const [draft, setDraft] = useState<(Decoration & { scene: string }) | null>(null)
  const [chosen, setChosen] = useState('')
  const [group, setGroup] = useState<Group>('Plants')
  const [hover, setHover] = useState<Pt | null>(null)
  const [where, setWhere] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const now = draft?.scene === scene.id ? draft : saved
  const changed = draft?.scene === scene.id
  const room = decorate(scene, now.list, unlocked, now.removed)
  const added = room.furniture.filter((f) => f.tag?.startsWith('added:'))
  const it = itemOf(chosen)
  const usable = it && (!it.needs || unlocked.has(it.needs)) ? it : undefined
  // A trophy is one of a kind: placing it again moves it, so its places are those of the room without it.
  const others = usable?.needs ? now.list.filter((d) => d.item !== usable.id) : now.list
  const base = others === now.list ? room : decorate(scene, others, unlocked, now.removed)
  const full = base.furniture.filter((f) => f.tag?.startsWith('added:')).length >= MAX_DECOR
  const spots = usable && !full ? spotsFor(base, usable) : []
  const edit = (next: Decoration) => setDraft({ ...next, scene: scene.id })

  // Escape puts the chosen thing away, so a click on the plan only takes things away.
  useEffect(() => {
    if (!open || !chosen) return
    const away = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setChosen('') }
    window.addEventListener('keydown', away)
    return () => window.removeEventListener('keydown', away)
  }, [open, chosen])

  useEffect(() => {
    const ctx = open ? canvas.current?.getContext('2d') : null
    if (ctx) paintPlan(ctx, room, usable, spots, hover, full)
  })

  const remove = (f: Furniture) => {
    if (f.tag?.startsWith('added:')) {
      const i = Number(f.tag.slice(6))
      return edit({ ...now, list: now.list.filter((_, k) => k !== i) })
    }
    edit({ ...now, removed: [...now.removed, removedKey(f)] })
  }
  const place = (p: Pt) => {
    if (!usable || full || !canPlace(base, usable, p)) return
    edit({ ...now, list: [...others, { item: usable.id, x: p.x, y: p.y }] })
  }
  const tileOf = (ev: React.PointerEvent<HTMLCanvasElement>): Pt | null => {
    const r = ev.currentTarget.getBoundingClientRect()
    if (!r.width || !r.height) return null
    const x = Math.floor(((ev.clientX - r.left) * SCREEN_W) / r.width / TILE), y = Math.floor(((ev.clientY - r.top) * SCREEN_H) / r.height / TILE)
    return x >= 0 && y >= 0 && x < scene.tiles[0].length && y < scene.tiles.length ? { x, y } : null
  }
  const click = (p: Pt | null) => {
    if (!p) return
    const thing = thingAt(room, p)
    if (thing && !isFixed(thing)) return remove(thing)
    if (!thing && usable) place(anchorFor(usable, p))  // the tile of a trophy being moved is taken: click elsewhere
  }
  const removable = room.furniture.filter((f) => !isFixed(f))
  const choices = spots.map((p) => ({ value: `${p.x},${p.y}`, label: at(p) }))
  const target = choices.some((c) => c.value === where) ? where : choices[0]?.value ?? ''

  return (
    <section className="card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls="office-decorate" className="card-title flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
          <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
          Decorate room
          {changed && <span className="muted ml-auto text-xs font-normal">Unsaved changes</span>}
        </button>
      </h2>
      {open && <div id="office-decorate" className="mt-3 space-y-3">
        <p className="muted text-xs">
          <b>{scene.name}</b> without agents. Pick a thing from the categories and click a green <b>+</b> to put it there; click anything that is not locked to take it away,
          what the room came with too. Locked things are the ones agents use. Only places that block nobody are offered. Up to {MAX_DECOR} added things per room.
        </p>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-3">
            <canvas ref={canvas} width={SCREEN_W * DETAIL} height={SCREEN_H * DETAIL} role="img" aria-label={`Plan of ${scene.name}: ${removable.length} things that can be taken away, ${spots.length} places for the chosen thing`}
              className="block w-full max-w-[600px] rounded-xl" style={{ imageRendering: 'pixelated', cursor: 'pointer', background: '#0b0814' }}
              onPointerMove={(ev) => setHover(tileOf(ev))} onPointerLeave={() => setHover(null)} onClick={(ev) => click(tileOf(ev as unknown as React.PointerEvent<HTMLCanvasElement>))} />
            <p className="muted text-xs">{added.length} of {MAX_DECOR} added. {full ? 'Take something away to add more.' : usable ? `${spots.length} places for ${usable.label.toLowerCase()}. Click it again or press Escape to put it away.` : 'Nothing chosen: a click on the plan only takes things away.'}</p>
          </div>
          <Inventory group={group} onGroup={setGroup} chosen={chosen} onChoose={setChosen} unlocked={unlocked} palette={scene.palette} />
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48">
            <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">Place at</span>
            <Select label="Place at" value={target} onChange={setWhere} options={choices.length ? choices : [{ value: '', label: 'No free place' }]} />
          </div>
          <button type="button" className="btn btn-sm" disabled={!target} onClick={() => { const [x, y] = target.split(',').map(Number); place({ x, y }) }}>Place</button>
        </div>
        <ul aria-label="Things in this room" className="flex flex-wrap gap-1.5">
          {removable.map((f) => (
            <li key={`${f.kind}:${f.x}:${f.y}:${f.tag ?? ''}`} className="chip flex items-center gap-1">
              {nameOf(f, scene.palette.plants)}
              <button type="button" aria-label={`Remove ${nameOf(f, scene.palette.plants)} at ${at(f)}`} className="px-1 font-bold" onClick={() => remove(f)}>×</button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm btn-primary" disabled={!changed} onClick={() => { onApply({ list: now.list, removed: now.removed }); setDraft(null) }}>Apply</button>
          <button type="button" className="btn btn-sm" disabled={!changed} onClick={() => setDraft(null)}>Discard</button>
          <button type="button" className="btn btn-sm" disabled={!now.list.length && !now.removed.length} onClick={() => edit({ list: [], removed: [] })}>Restore room</button>
        </div>
      </div>}
    </section>
  )
}
