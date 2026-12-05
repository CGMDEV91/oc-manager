import { RISK, TARGETS, type StoreItem, type Target, type Variable } from '../services/store'

const RISK_COLOUR = { low: 'var(--ok, #3fa45b)', review: 'var(--warn, #d9a11e)', high: 'var(--danger, #e5484d)' }

export function Tag({ children, dot }: { children: React.ReactNode; dot?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px]">
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />}{children}
    </span>
  )
}

export const RiskTag = ({ risk }: { risk: StoreItem['risk'] }) => <Tag dot={RISK_COLOUR[risk]}>{RISK[risk]}</Tag>

export function TargetBoxes({ value, onChange, name }: { value: Target[]; onChange: (v: Target[]) => void; name: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      {TARGETS.map((t) => (
        <label key={t.value} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" aria-label={`${t.label} for ${name}`} checked={value.includes(t.value)} disabled={value.length === 1 && value[0] === t.value}
            onChange={(e) => onChange(e.target.checked ? [...value, t.value] : value.filter((v) => v !== t.value))} /> {t.label}
        </label>
      ))}
    </span>
  )
}

/** Keys are never stored: the user sets these where OpenCode or Claude Code are started. */
export function Variables({ items }: { items: Variable[] }) {
  if (!items.length) return null
  return (
    <div className="text-xs">
      <div className="muted">Set these environment variables in the terminal where you start the app. Keys are never stored here.</div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {items.map((v) => <code key={v.name} className="mono break-all rounded border border-[var(--border)] px-1.5 py-0.5">{v.name}{v.required ? '' : ' (optional)'}</code>)}
      </div>
    </div>
  )
}
