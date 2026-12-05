import type { ReactNode } from 'react'
import { CATEGORIES, TRUST, type Category, type Trust } from '../services/store'

/** A stable colour per name, so an item looks the same every time. */
const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
const initials = (title: string) => title.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

/** An item as a collectible-sized card (63 x 88). The emblem is drawn here: nothing is loaded from publishers. */
export function StoreCard({ id, title, publisher, description, trust, category, corner, foot, tags, onOpen }: {
  id: string; title: string; publisher: string; description: string; trust: Trust; category: Category
  corner: string; foot: string; tags: ReactNode; onOpen: () => void
}) {
  const h = hue(id)
  return (
    <li className={`store-card trust-${trust}`}>
      <button type="button" onClick={onOpen} className="store-card-face" aria-label={`Review ${title} by ${publisher}`}>
        <span className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider">
          <span className="store-card-trust">{TRUST[trust]}</span>
          <span className="muted">{corner}</span>
        </span>
        <span className="store-card-title">{title}</span>
        <span className="muted block truncate text-[11px]">{publisher}</span>
        <span aria-hidden="true" className="store-card-art" style={{ background: `radial-gradient(circle at 30% 25%, hsl(${h} 85% 68%), hsl(${(h + 50) % 360} 70% 38%) 55%, hsl(${(h + 100) % 360} 60% 18%))` }}>
          <span>{initials(title)}</span>
        </span>
        <span className="store-card-text">{description}</span>
        <span className="mt-auto flex flex-wrap items-center gap-1">{tags}</span>
        <span className="muted flex justify-between gap-2 text-[10px]"><span className="truncate">{CATEGORIES[category]}</span><span className="mono truncate">{foot}</span></span>
      </button>
    </li>
  )
}
