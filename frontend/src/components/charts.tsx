import { useState } from 'react'
import { fmtCompact, fmtNum } from './ui'

export type Series = { key: string; label: string; color: string }

// Colour follows the entity: accounts get a fixed slot by id order; the 9th and later fold into grey.
export const seriesColor = (index: number) => (index < 8 ? `var(--series-${index + 1})` : 'var(--series-other)')

/** Stacked daily bars with a legend, per-day tooltip and a table view. One axis only. */
export function StackedBars({ title, subtitle, days, series, value }: {
  title: string; subtitle?: string; days: string[]; series: Series[]; value: (day: string, key: string) => number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const totals = days.map((d) => series.reduce((sum, s) => sum + value(d, s.key), 0))
  const max = Math.max(1, ...totals)
  const W = 760, H = 220, left = 44, bottom = 24, top = 10
  const step = (W - left) / Math.max(1, days.length)
  const barW = Math.min(30, step * 0.62)
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max)

  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">{title}</h2>
          {subtitle && <p className="muted mt-0.5 text-xs">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-3">
          {series.length >= 2 && !table && (
            <div className="flex flex-wrap gap-3 text-xs">
              {series.map((s) => (
                <span key={s.key} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />{s.label}</span>
              ))}
            </div>
          )}
          <button className="btn btn-sm" onClick={() => setTable(!table)}>{table ? 'Chart' : 'Table'}</button>
        </div>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Day</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}<th>Total</th></tr></thead>
            <tbody>{days.map((d, i) => (
              <tr key={d}><td>{d}</td>{series.map((s) => <td key={s.key} className="num">{fmtNum(value(d, s.key))}</td>)}<td className="num">{fmtNum(totals[i])}</td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="relative" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title}>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={left} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="var(--border)" strokeDasharray={f ? '3 4' : undefined} />
                <text x={left - 8} y={y(max * f) + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">{fmtCompact(max * f)}</text>
              </g>
            ))}
            {hover !== null && <rect x={left + hover * step} y={top} width={step} height={H - top - bottom} rx={6} fill="var(--surface-2)" />}
            {days.map((d, i) => {
              const x = left + i * step + (step - barW) / 2
              let acc = 0
              const parts = series.map((s) => ({ s, v: value(d, s.key) })).filter((p) => p.v > 0)
              return (
                <g key={d}>
                  {parts.map((p, j) => {
                    const y0 = y(acc), y1 = y((acc += p.v))
                    const gap = j > 0 ? 2 : 0
                    const h = Math.max(1, y0 - y1 - gap)
                    const r = j === parts.length - 1 ? Math.min(4, h) : 0
                    const yTop = y0 - gap - h
                    return <path key={p.s.key} fill={p.s.color}
                      d={`M${x},${yTop + h}V${yTop + r}q0,${-r} ${r},${-r}h${barW - 2 * r}q${r},0 ${r},${r}V${yTop + h}Z`} />
                  })}
                  {(i % Math.ceil(days.length / 8) === 0 || i === days.length - 1) && (
                    <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="10.5" fill="var(--muted)">{d.slice(5)}</text>
                  )}
                  <rect x={left + i * step} y={0} width={step} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              )
            })}
          </svg>
          {hover !== null && (
            <div className="card pointer-events-none absolute top-0 z-10 min-w-40 px-3 py-2 text-xs"
              style={{ left: `${Math.min(72, ((left + hover * step) / W) * 100 + 3)}%`, background: 'var(--surface-solid)' }}>
              <div className="mb-1 font-semibold">{days[hover]}: <span className="num">{fmtNum(totals[hover])}</span></div>
              {series.filter((s) => value(days[hover], s.key) > 0).map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
                  <span className="num">{fmtNum(value(days[hover], s.key))}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** Horizontal bars with direct labels (one series: no legend). */
export function HBars({ title, rows, color = 'var(--series-1)' }: { title: string; rows: { label: string; value: number }[]; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <section className="card">
      <h2 className="card-title mb-3">{title}</h2>
      {rows.length === 0 && <p className="muted py-4 text-center">No data in this period.</p>}
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.label} title={`${r.label}: ${fmtNum(r.value)}`}>
            <div className="mb-1 flex justify-between gap-2 text-xs"><span className="mono min-w-0 truncate">{r.label}</span><span className="num shrink-0">{fmtNum(r.value)}</span></div>
            <div className="h-2 rounded-full bg-[var(--surface-2)]">
              <div className="h-2 rounded-full transition-[width] duration-700" style={{ width: `${(r.value / max) * 100}%`, minWidth: 3, background: color }} />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Single-series area sparkline (a KPI's last N days). Decorative: the number beside it carries the value. */
export function Sparkline({ values, color = 'var(--accent)', id }: { values: number[]; color?: string; id: string }) {
  if (values.length < 2) return null
  const W = 200, H = 40, max = Math.max(1, ...values)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 3 - (v / max) * (H - 8)])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-10 w-full" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".35" /><stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#spark-${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}
