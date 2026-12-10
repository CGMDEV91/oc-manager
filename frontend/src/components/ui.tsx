import { useAccordion } from './accordion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from './icons'

// ------------------------------------------------------------------ formatting
/** The backend stores UTC; SQLite drops the offset, so add it back when missing. */
export const toDate = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`)
export const fmtTime = (iso: string | null) =>
  iso ? toDate(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : '-'
export const fmtClock = (iso: string) => toDate(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
export const fmtNum = (n: number) => n.toLocaleString('en-US')
export const fmtCompact = (n: number) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export function fmtDuration(ms: number) {
  if (ms <= 0) return 'now'
  const m = Math.round(ms / 60000)
  if (m < 1) return `${Math.ceil(ms / 1000)} s`
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`
}
export function fmtAgo(iso: string | null) {
  if (!iso) return 'never'
  const ms = Date.now() - toDate(iso).getTime()
  return ms < 45_000 ? 'just now' : `${fmtDuration(ms)} ago`
}

/** Re-renders every `ms` so countdowns stay current. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Animates a number towards its new value. */
export function useCountUp(value: number, duration = 700) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value
    if (a === b || typeof requestAnimationFrame === 'undefined') { setShown(b); return }
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setShown(Math.round(a + (b - a) * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = b
    }
    raf = requestAnimationFrame(tick)
    // Background tabs may never paint a frame: always land on the real value.
    const done = setTimeout(() => { from.current = b; setShown(b) }, duration + 150)
    return () => { cancelAnimationFrame(raf); clearTimeout(done) }
  }, [value, duration])
  return shown
}

// ------------------------------------------------------------------ layout
/** Collapsible "how does this work?" panel. Closed by default so it never gets in the way. */
export function Help({ title = 'How does this work?', children }: { title?: string; children: ReactNode }) {
  const [open, setOpen] = useAccordion()
  return (
    <details className="help" open={open}>
      <summary onClick={(e) => { e.preventDefault(); setOpen(!open) }}><Icon name="info" size={14} /> {title}</summary>
      <div className="help-body">{children}</div>
    </details>
  )
}

export function Page({ title, subtitle, actions, help, badge, children }: {
  title: string; badge?: string; subtitle?: ReactNode; actions?: ReactNode; help?: ReactNode; children: ReactNode
}) {
  return (
    <div className="space-y-5">
      <div className="anim-in flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight sm:text-[26px]" style={{ color: 'var(--ink)' }}>{title}</h1>
            {badge && <span className="pill-experimental">{badge}</span>}
          </div>
          {subtitle && <p className="muted mt-1 text-[13px]">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {help && <div className="anim-in"><Help title="What is this page and what can I do here?">{help}</Help></div>}
      <div className="stagger space-y-5">{children}</div>
    </div>
  )
}

export function Card({ title, subtitle, action, help, children, className = '' }: {
  title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; help?: ReactNode; children: ReactNode; className?: string
}) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="card-title break-words">{title}</h2>}
            {subtitle && <p className="muted mt-0.5 text-xs">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {help && <div className="mb-3"><Help>{help}</Help></div>}
      {/* Wide tables scroll sideways; never up and down (a rounding pixel drew a scrollbar). */}
      <div className="overflow-x-auto overflow-y-hidden">{children}</div>
    </section>
  )
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? (
    <div role="alert" className="card flex items-center gap-2 break-words" style={{ borderColor: 'color-mix(in srgb, var(--bad) 50%, transparent)', color: 'var(--bad)' }}>
      <Icon name="alert" size={16} /> {error}
    </div>
  ) : null
}

/** Transient message banner; the text decides the tone (✕ = error). */
export function Banner({ message, onClose }: { message: string | null; onClose?: () => void }) {
  if (!message) return null
  const bad = message.startsWith('✕')
  return (
    <div role="status" className="card anim-in flex items-center justify-between gap-3 py-3"
      style={{ borderColor: `color-mix(in srgb, var(${bad ? '--bad' : '--accent'}) 40%, transparent)` }}>
      <span className="flex min-w-0 items-center gap-2 break-words">
        <Icon name={bad ? 'alert' : 'info'} size={16} style={{ flex: 'none', color: `var(${bad ? '--bad' : '--accent'})` }} />
        {message.replace(/^✕ /, '')}
      </span>
      {onClose && <button className="icon-btn h-7 w-7 shrink-0" aria-label="Dismiss" onClick={onClose}><Icon name="x" size={14} /></button>}
    </div>
  )
}

export function Empty({ icon = 'info', children }: { icon?: IconName; children: ReactNode }) {
  return (
    <div className="muted flex flex-col items-center gap-2 py-8 text-center">
      <span className="icon-btn h-10 w-10"><Icon name={icon} /></span>
      <div>{children}</div>
    </div>
  )
}

export function Skeleton({ h = 16, w = '100%' }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />
}

// ------------------------------------------------------------------ status
const STATUS: Record<string, [IconName, string, string]> = {
  available: ['check', 'var(--good)', 'available'], limited: ['clock', 'var(--warn)', 'limited'],
  auth_failed: ['key', 'var(--bad)', 'auth failed'], error: ['x', 'var(--bad)', 'error'],
  disabled: ['power', 'var(--muted)', 'disabled'], info: ['info', 'var(--muted)', 'info'], warning: ['alert', 'var(--warn)', 'warning'],
}
/** Status is always icon + text, never colour alone. */
export function Status({ value }: { value: string }) {
  const [icon, color, label] = STATUS[value] ?? ['info', 'var(--muted)', value.replace('_', ' ')]
  return (
    <span className="pill" style={{ color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
      <Icon name={icon} size={12} strokeWidth={2.4} /><span className="truncate">{label}</span>
    </span>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{label}</span>
      {children}
      {hint && <span className="muted mt-1 block text-xs">{hint}</span>}
    </label>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ metrics
/** KPI tile with an animated number and an optional sparkline. */
export function StatTile({ label, value, icon, hint, spark, href }: {
  label: string; value: number; icon: IconName; hint?: ReactNode; spark?: ReactNode; href?: string
}) {
  const shown = useCountUp(value)
  const tile = (
    <div className="card card-hover h-full overflow-hidden">
      <div className="flex items-start justify-between gap-2">
        <span className="eyebrow min-w-0 break-words">{label}</span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ color: 'var(--accent)', background: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}>
          <Icon name={icon} size={16} />
        </span>
      </div>
      <div className="num mt-2 truncate text-[22px] font-semibold tracking-tight sm:text-[28px]" title={fmtNum(value)}>
        {value >= 100_000 ? fmtCompact(shown) : fmtNum(shown)}
      </div>
      {hint && <div className="muted mt-0.5 text-xs">{hint}</div>}
      {spark && <div className="-mx-1 mt-2">{spark}</div>}
    </div>
  )
  return href ? <a href={href} className="block" aria-label={`See ${label.toLowerCase()}`}>{tile}</a> : tile
}

/** Claude-Code-style usage bar. Without a known limit there is no fill and no percentage (rule 5). */
export function Meter({ label, used, limit, percent, blocked, note, unit = '' }: {
  label: string; used: number; limit: number | null; percent: number | null; blocked?: boolean; note?: ReactNode; unit?: string
}) {
  const p = percent === null ? null : Math.min(100, percent)
  const color = blocked || (p ?? 0) >= 95 ? 'var(--bad)' : (p ?? 0) >= 80 ? 'var(--warn)' : 'linear-gradient(90deg, var(--accent), var(--accent-2))'
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
        <span className="font-medium">{label}</span>
        <span className="num muted ml-auto text-right text-xs">
          {blocked ? <b style={{ color: 'var(--bad)' }}>blocked, </b> : null}
          {p !== null ? <><b className="text-[var(--ink)]">{p.toFixed(p < 10 && p > 0 ? 1 : 0)}%</b> used ({fmtNum(used)} / {fmtNum(limit!)}{unit})</>
            : <>{fmtNum(used)}{unit}, <span title="The provider has not reported a limit">limit unknown</span></>}
        </span>
      </div>
      {(p !== null || blocked) && (  // no known limit, no bar: an empty one looks broken
        <div className={`meter ${blocked ? 'meter-blocked' : ''}`}
          role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? undefined}>
          <span style={{ width: `${blocked ? 100 : Math.max(p!, used > 0 ? 1.5 : 0)}%`, background: color }} />
        </div>
      )}
      {note && <div className="muted mt-1 text-[11.5px]">{note}</div>}
    </div>
  )
}
