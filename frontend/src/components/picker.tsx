import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './icons'

export type PickItem = { value: string; label: string; hint?: string }
export type PickGroup = { label: string; items: PickItem[] }

/** A steady colour per group name, so the same provider always looks the same. */
function hue(text: string) {
  let h = 0
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360
  return h
}

/** "OCH - Gemini" -> the source ("OCH") as a small tag and the provider ("Gemini") as the title. */
function splitGroup(label: string) {
  const m = label.match(/^(.{1,24}?)\s+[-–·]\s+(.+)$/)
  return m ? { tag: m[1], title: m[2] } : { tag: '', title: label }
}

/** A compact chip that opens a list in groups, with a search box when the list is long (like OpenCode's model picker).
 *  On a wide screen the list floats over the chip; on a phone it is a sheet at the bottom, as wide as the screen. */
export function Picker({ label, icon, value, groups, onChange, display, danger = false, search, footer }: {
  label: string; icon: IconName; value: string; groups: PickGroup[]; onChange: (v: string) => void
  /** Text on the chip; the chosen item's label when left out. */
  display?: string
  danger?: boolean
  /** Show the search box (default: when there are more than 8 items). */
  search?: boolean
  /** One action under the list, e.g. to choose what the list shows. */
  footer?: { label: string; onClick: () => void }
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [at, setAt] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number; sheet: boolean } | null>(null)
  const chip = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const find = useRef<HTMLInputElement>(null)
  const all = groups.flatMap((g) => g.items)
  const current = all.find((i) => i.value === value)
  const searching = search ?? all.length > 8

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups.filter((g) => g.items.length)
    return groups.map((g) => ({ ...g, items: g.items.filter((i) => `${g.label} ${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q)) }))
      .filter((g) => g.items.length)
  }, [groups, query])
  const flat = shown.flatMap((g) => g.items)

  function place() {
    const r = chip.current!.getBoundingClientRect()
    const sheet = innerWidth < 640
    if (sheet) {   // a bottom sheet, kept above the phone's keyboard (the visual viewport shrinks while it is up)
      const v = window.visualViewport
      const seen = v?.height ?? innerHeight
      const below = Math.max(0, innerHeight - seen - (v?.offsetTop ?? 0))
      return setAt({ left: 0, width: innerWidth, bottom: below, maxHeight: Math.round(seen * (below ? 0.9 : 0.72)), sheet })
    }
    const width = Math.min(Math.max(r.width, searching ? 380 : 240), innerWidth - 16)
    const left = Math.min(Math.max(8, r.left), innerWidth - width - 8)
    const up = r.top > innerHeight - r.bottom
    setAt(up ? { left, width, bottom: innerHeight - r.top + 6, maxHeight: Math.min(440, r.top - 12), sheet }
      : { left, width, top: r.bottom + 6, maxHeight: Math.min(440, innerHeight - r.bottom - 12), sheet })
  }
  function show() {
    place()
    setQuery('')
    setActive(Math.max(0, all.findIndex((i) => i.value === value)))
    setOpen(true)
  }
  function choose(v: string) {
    setOpen(false)
    chip.current?.focus()
    if (v !== value) onChange(v)
  }

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => { const t = e.target as Node; if (!chip.current?.contains(t) && !panel.current?.contains(t)) setOpen(false) }
    // The phone's keyboard resizes the page: the list moves above it instead of closing.
    const resize = () => place()
    const v = window.visualViewport
    document.addEventListener('mousedown', outside)
    addEventListener('resize', resize)
    v?.addEventListener('resize', resize)
    // On a phone the keyboard would cover half the list: the search box waits for a tap.
    ;(searching && !at?.sheet ? find.current : panel.current)?.focus({ preventScroll: true })
    return () => { document.removeEventListener('mousedown', outside); removeEventListener('resize', resize); v?.removeEventListener('resize', resize) }
  }, [open, searching])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setActive(0) }, [query])
  useEffect(() => { if (open) panel.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [open, active])

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); chip.current?.focus(); return }
    if (e.key === 'Tab') return setOpen(false)
    if (!flat.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((active + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length)
    } else if (e.key === 'Enter') { e.preventDefault(); choose(flat[active].value) }
  }

  let index = -1
  const list: ReactNode = (
    <div role="listbox" aria-label={label} className="pick-list">
      {shown.map((g) => (
        <div key={g.label} role="group" aria-label={g.label} className={g.label ? 'pick-section' : undefined}
          style={g.label ? { ['--pick-hue' as string]: hue(splitGroup(g.label).title) } : undefined}>
          {g.label && (() => {
            const { tag, title } = splitGroup(g.label)
            return (
              <div className="pick-group" aria-hidden>
                <span className="pick-mark">{title.trim().charAt(0).toUpperCase()}</span>
                <span className="min-w-0 flex-1 truncate"><b>{title}</b>{tag && <span className="pick-tag">{tag}</span>}</span>
                <span className="pick-count">{g.items.length}</span>
              </div>
            )
          })()}
          {g.items.map((i) => {
            index += 1
            const n = index
            return (
              <button key={i.value} type="button" role="option" aria-selected={i.value === value} data-active={n === active}
                className="pick-item" onMouseEnter={() => setActive(n)} onClick={() => choose(i.value)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{i.label}</span>
                  {i.hint && <span className="pick-hint block truncate">{i.hint}</span>}
                </span>
                {i.value === value && <Icon name="check" size={14} style={{ color: 'var(--accent-2)', flex: 'none' }} />}
              </button>
            )
          })}
        </div>
      ))}
      {!flat.length && <p className="muted px-3 py-4 text-sm">Nothing matches “{query}”.</p>}
      {footer && <button type="button" className="pick-footer" onClick={() => { setOpen(false); footer.onClick() }}>{footer.label}</button>}
    </div>
  )

  return (
    <>
      <button ref={chip} type="button" className={`pick-chip ${danger ? 'pick-danger' : ''}`} aria-label={label} aria-haspopup="listbox"
        aria-expanded={open} title={current ? `${label}: ${current.label}` : label} onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show() } }}>
        <Icon name={icon} size={13} style={{ flex: 'none', opacity: 0.75 }} />
        <span className="truncate">{display ?? current?.label ?? label}</span>
        <Icon name="down" size={12} style={{ flex: 'none', opacity: 0.6 }} />
      </button>
      {open && at && createPortal(
        <>
          {at.sheet && <div className="pick-back" onMouseDown={() => setOpen(false)} />}
          <div ref={panel} tabIndex={-1} onKeyDown={onKey} className={`pick-panel ${at.sheet ? 'pick-sheet' : ''}`}
            style={{ left: at.left, width: at.width, top: at.top, bottom: at.bottom, maxHeight: at.maxHeight }}>
            {at.sheet && <div className="pick-title">{label}</div>}
            {searching && (
              <label className="pick-search">
                <Icon name="search" size={16} style={{ opacity: 0.6 }} />
                <input ref={find} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${label.toLowerCase()}s`}
                  aria-label={`Search ${label.toLowerCase()}s`} />
              </label>
            )}
            {list}
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
