/** Collapsed "Decorate" panel: pick a thing, then a free tile on the plan of the room. Nothing changes until Apply. */
import { useState } from 'react'
import { available, canPlace, decorate, DECOR_ITEMS, MAX_DECOR, type Decor, type DecorId } from './decor'
import type { Scene } from './types'

const label = (id: string) => DECOR_ITEMS.find((i) => i.id === id)?.label ?? id
const NAMES: Record<string, string> = { desk: 'D', chair: '·', door: '⌂' }

export default function Decorate({ scene, saved, unlocked, onApply }: {
  scene: Scene; saved: Decor[]; unlocked: Set<string>; onApply: (list: Decor[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<{ scene: string; list: Decor[] } | null>(null)
  const [item, setItem] = useState<DecorId>('plant')
  const list = draft?.scene === scene.id ? draft.list : saved
  const changed = list !== saved
  const room = decorate(scene, list, unlocked)
  const placed = room.furniture.filter((f) => f.kind === 'decor')
  const edit = (next: Decor[]) => setDraft({ scene: scene.id, list: next })

  const click = (x: number, y: number) => {
    if (list.some((d) => d.x === x && d.y === y)) return edit(list.filter((d) => d.x !== x || d.y !== y))
    // A trophy is one of a kind: placing it again moves it.
    const rest = DECOR_ITEMS.find((i) => i.id === item)?.needs ? list.filter((d) => d.item !== item) : list
    edit([...rest, { item, x, y }])
  }

  return (
    <section className="card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls="office-decorate" className="card-title flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
          <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
          Decorate
          {changed && <span className="muted ml-auto text-xs font-normal">Unsaved changes</span>}
        </button>
      </h2>
      {open && <div id="office-decorate" className="mt-3">
        <p className="muted mb-3 text-xs">
          Choose a thing and click a <b>+</b> on the plan of <b>{scene.name}</b>; click it again to take it away. Up to {MAX_DECOR} per room.
          Only places that block nobody are offered. Trophies are earned with achievements.
        </p>
        <div role="radiogroup" aria-label="Thing to place" className="mb-3 flex flex-wrap gap-2">
          {available(unlocked).map((i) => (
            <button key={i.id} type="button" role="radio" aria-checked={item === i.id} className={`btn btn-sm ${item === i.id ? 'btn-primary' : ''}`} onClick={() => setItem(i.id)}>{i.label}</button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <div role="group" aria-label="Plan of the room" className="grid w-max gap-0.5" style={{ gridTemplateColumns: `repeat(${scene.tiles[0].length}, 1.75rem)` }}>
            {scene.tiles.flatMap((row, y) => [...row].map((tile, x) => {
              const here = placed.find((f) => f.x === x && f.y === y)
              const free = !here && placed.length < MAX_DECOR && canPlace(room, x, y)
              const at = `column ${x + 1}, row ${y + 1}`
              if (here || free) return (
                <button key={`${x},${y}`} type="button" className={`h-7 rounded border border-[var(--border-strong)] text-xs font-bold ${here ? 'btn-primary' : ''}`}
                  aria-label={here ? `Remove ${label(here.item!)} at ${at}` : `Place at ${at}`} title={here ? label(here.item!) : at} onClick={() => click(x, y)}>
                  {here ? label(here.item!).slice(0, 2) : '+'}
                </button>
              )
              const furniture = scene.furniture.find((f) => f.kind !== 'rug' && x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h)
              return (
                <span key={`${x},${y}`} aria-hidden className="muted grid h-7 place-items-center rounded text-[10px]"
                  style={{ background: tile === '#' || furniture ? 'var(--surface-2)' : 'transparent' }}>{furniture ? NAMES[furniture.kind] ?? '▪' : ''}</span>
              )
            }))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm btn-primary" disabled={!changed} onClick={() => { onApply(list); setDraft(null) }}>Apply</button>
          <button type="button" className="btn btn-sm" disabled={!changed} onClick={() => setDraft(null)}>Discard</button>
          <button type="button" className="btn btn-sm" disabled={!list.length} onClick={() => edit([])}>Clear room</button>
        </div>
      </div>}
    </section>
  )
}
