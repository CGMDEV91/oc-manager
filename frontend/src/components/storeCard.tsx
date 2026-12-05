import { TRUST, type StoreItem } from '../services/store'
import { RiskTag, Tag } from './store'

/** A stable colour per name, so a server looks the same every time. */
const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
const initials = (title: string) => title.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

/** A server as a collectible-sized card (63 x 88). The emblem is drawn here: nothing is loaded from publishers. */
export function StoreCard({ item, onOpen }: { item: StoreItem; onOpen: () => void }) {
  const h = hue(item.name)
  return (
    <li className={`store-card trust-${item.trust}`}>
      <button type="button" onClick={onOpen} className="store-card-face" aria-label={`Review ${item.title} by ${item.publisher}`}>
        <span className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider">
          <span className="store-card-trust">{TRUST[item.trust]}</span>
          <span className="muted">{item.runs === 'local' ? 'Local' : item.runs === 'remote' ? 'Remote' : 'Manual'}</span>
        </span>
        <span className="store-card-title">{item.title}</span>
        <span className="muted block truncate text-[11px]">{item.publisher}</span>
        <span aria-hidden="true" className="store-card-art" style={{ background: `radial-gradient(circle at 30% 25%, hsl(${h} 85% 68%), hsl(${(h + 50) % 360} 70% 38%) 55%, hsl(${(h + 100) % 360} 60% 18%))` }}>
          <span>{initials(item.title)}</span>
        </span>
        <span className="store-card-text">{item.description}</span>
        <span className="mt-auto flex flex-wrap items-center gap-1">
          <RiskTag risk={item.risk} />
          {item.installed ? <Tag>Installed</Tag> : item.needs_key ? <Tag>Needs a key</Tag> : item.needs_input ? <Tag>Needs input</Tag> : null}
        </span>
        <span className="muted mono block truncate text-[10px]">v{item.version}</span>
      </button>
    </li>
  )
}
