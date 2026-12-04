import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './icons'

export type Operation = { label: string; icon: IconName; onSelect: () => void; danger?: boolean }

/** Drupal-style "Operations" dropdown. The menu is fixed-positioned and rendered in <body>: inside a card, its
 *  backdrop-filter would become the reference for the position (and a scrolling table would clip it). */
export function Operations({ label, items }: { label: string; items: Operation[] }) {
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!at) return
    const close = () => setAt(null)
    const outside = (e: MouseEvent) => { const t = e.target as Node; if (!root.current?.contains(t) && !menu.current?.contains(t)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); button.current?.focus() } }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', key)
    addEventListener('scroll', close, true)
    addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', key)
      removeEventListener('scroll', close, true)
      removeEventListener('resize', close)
    }
  }, [at])

  function toggle() {
    if (at) return setAt(null)
    const r = button.current!.getBoundingClientRect()
    const right = Math.max(8, innerWidth - r.right)
    const up = innerHeight - r.bottom < items.length * 36 + 24  // not enough room below: open upwards
    setAt(up ? { bottom: innerHeight - r.top + 4, right } : { top: r.bottom + 4, right })
  }

  return (
    <div ref={root} className="inline-block">
      <button ref={button} type="button" className="btn btn-sm" aria-haspopup="menu" aria-expanded={!!at} aria-label={label} onClick={toggle}>
        Operations <Icon name="down" size={13} />
      </button>
      {at && createPortal(
        <div ref={menu} role="menu" className="ops-menu" style={at}>
          {items.map((i) => (
            <button key={i.label} type="button" role="menuitem" className={`ops-item ${i.danger ? 'ops-danger' : ''}`}
              onClick={() => { setAt(null); i.onSelect() }}>
              <Icon name={i.icon} size={14} />{i.label}
            </button>
          ))}
        </div>, document.body,
      )}
    </div>
  )
}
