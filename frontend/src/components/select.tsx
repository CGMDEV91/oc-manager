import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'

export type Option = { value: string; label: string }

/** Themed dropdown replacing <select>, whose open list cannot be styled. The list is rendered in <body> for the
 *  same reason as the Operations menu. */
export function Select({ value, options, onChange, label }: {
  value: string; options: Option[]; onChange: (v: string) => void; label: string
}) {
  const [at, setAt] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null)
  const [active, setActive] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!at) return
    const close = () => setAt(null)
    const outside = (e: MouseEvent) => { const t = e.target as Node; if (!button.current?.contains(t) && !list.current?.contains(t)) close() }
    const scrolled = (e: Event) => { if (!list.current?.contains(e.target as Node)) close() }
    document.addEventListener('mousedown', outside)
    addEventListener('scroll', scrolled, true)
    addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', outside)
      removeEventListener('scroll', scrolled, true)
      removeEventListener('resize', close)
    }
  }, [at])
  useEffect(() => { if (at) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' }) }, [at, active])

  function open() {
    const r = button.current!.getBoundingClientRect()
    const up = innerHeight - r.bottom < Math.min(options.length * 36 + 20, 280)
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setAt({ left: r.left, width: r.width, ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
  }
  function choose(v: string) {
    setAt(null)
    if (v !== value) onChange(v)
  }
  function onKey(e: KeyboardEvent) {
    if (!at) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open() }
      return
    }
    if (e.key === 'Tab') return setAt(null)
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(e.key)) return
    e.preventDefault()
    if (e.key === 'Escape') setAt(null)
    else if (e.key === 'Enter' || e.key === ' ') choose(options[active].value)
    else if (e.key === 'Home') setActive(0)
    else if (e.key === 'End') setActive(options.length - 1)
    else setActive((active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
  }

  return (
    <>
      <button ref={button} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={!!at}
        className="input select-btn" onClick={() => (at ? setAt(null) : open())} onKeyDown={onKey}>
        <span className="truncate">{current?.label ?? value}</span>
        <Icon name="down" size={14} />
      </button>
      {at && createPortal(
        <div ref={list} role="listbox" aria-label={label} className="select-list" style={at}>
          {options.map((o, i) => (
            <button key={o.value} type="button" role="option" tabIndex={-1} aria-selected={o.value === value}
              className={`ops-item justify-between ${i === active ? 'select-active' : ''}`}
              onMouseEnter={() => setActive(i)} onClick={() => choose(o.value)}>
              <span className="truncate">{o.label}</span>
              {o.value === value && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>, document.body,
      )}
    </>
  )
}
