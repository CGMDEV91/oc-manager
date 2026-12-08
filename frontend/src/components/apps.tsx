/** Which coding app spent what. Each app keeps its colour everywhere, whatever the filter shows. */
import { fmtNum } from './ui'
import type { ClientSplit, Period, Totals } from '../services/api'

export const APPS = [
  { key: 'opencode', label: 'OpenCode', color: 'var(--series-1)' },
  { key: 'claude-code', label: 'Claude Code', color: 'var(--series-2)' },
  { key: 'other', label: 'Other', color: 'var(--series-3)' },
  { key: 'unrecorded', label: 'Not recorded', color: 'var(--series-other)' },
] as const

export type AppFilter = 'all' | 'opencode' | 'claude-code'
export const APP_FILTERS: [AppFilter, string][] = [['all', 'All apps'], ['opencode', 'OpenCode'], ['claude-code', 'Claude Code']]

const NONE: Totals = { requests: 0, input_tokens: 0, output_tokens: 0, errors: 0 }
export const sumTokens = (t: Totals) => t.input_tokens + t.output_tokens

type Counted = { totals: Record<Period, Totals>; clients?: ClientSplit }

/** The totals of an account, a model or everything, as the filter asks for them. */
export const pick = (item: Counted, period: Period, app: AppFilter): Totals =>
  app === 'all' ? item.totals[period] : item.clients?.[period]?.[app] ?? NONE

/** The models an account used in the period (for the app chosen), most tokens first. */
export const modelsUsed = (a: { models: (Counted & { model: string })[] }, period: Period, app: AppFilter = 'all') =>
  a.models.map((m) => ({ model: m.model, totals: pick(m, period, app) }))
    .filter((m) => m.totals.requests > 0)
    .sort((x, y) => sumTokens(y.totals) - sumTokens(x.totals) || x.model.localeCompare(y.model))

/** The apps that have something in this period, with their totals. */
export const split = (item: Counted, period: Period, app: AppFilter = 'all') => APPS
  .filter((a) => app === 'all' || a.key === app)
  .map((a) => ({ ...a, totals: item.clients?.[period]?.[a.key] ?? NONE }))
  .filter((a) => a.totals.requests > 0)

/** One bar cut by app; `max` scales it against its neighbours. */
export function AppBar({ item, period, app, max }: { item: Counted; period: Period; app: AppFilter; max?: number }) {
  const parts = split(item, period, app).filter((p) => sumTokens(p.totals) > 0)
  const total = parts.reduce((s, p) => s + sumTokens(p.totals), 0)
  const label = parts.map((p) => `${p.label}: ${fmtNum(sumTokens(p.totals))} tokens`).join(', ') || 'No tokens'
  return (
    <div className="h-2 rounded-full bg-[var(--surface-2)]" role="img" aria-label={label} title={label}>
      <div className="flex h-2 gap-[2px] overflow-hidden rounded-full" style={{ width: `${(total / Math.max(1, max ?? total)) * 100}%`, minWidth: total ? 3 : 0 }}>
        {parts.map((p) => <div key={p.key} style={{ flexGrow: sumTokens(p.totals), flexBasis: 0, minWidth: 2, background: p.color }} />)}
      </div>
    </div>
  )
}

export function AppDot({ color }: { color: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
}

/** A table of the apps: what each one asked for and its share of the tokens. */
/** Tokens an app spent without this app in between (your own Claude plan, OpenCode's own providers). */
export type OutsideRow = { client: string; label: string; turns: number; input: number; output: number }

export function AppTable({ item, period, app, outside = [] }: { item: Counted; period: Period; app: AppFilter; outside?: OutsideRow[] }) {
  const rows = split(item, period, app)
  const total = split(item, period).reduce((s, p) => s + sumTokens(p.totals), 0)
  const extra = outside.filter((o) => o.turns || o.input || o.output)
  if (!rows.length && !extra.length) return <p className="muted py-4 text-center">No requests from {app === 'all' ? 'any app' : APP_FILTERS.find(([k]) => k === app)![1]} in this period.</p>
  return (
    <>
      {rows.length > 0 && <div className="mb-3"><AppBar item={item} period={period} app={app} /></div>}
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>App</th><th className="text-right">Requests</th><th className="text-right">Input</th><th className="text-right">Output</th><th className="text-right">Errors</th><th className="text-right">Share of tokens</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key}>
              <td className="whitespace-nowrap"><span className="flex items-center gap-2"><AppDot color={r.color} />{r.label}</span></td>
              <td className="num text-right">{fmtNum(r.totals.requests)}</td>
              <td className="num text-right">{fmtNum(r.totals.input_tokens)}</td>
              <td className="num text-right">{fmtNum(r.totals.output_tokens)}</td>
              <td className="num text-right">{fmtNum(r.totals.errors)}</td>
              <td className="num text-right">{total ? `${Math.round((sumTokens(r.totals) / total) * 100)}%` : '0%'}</td>
            </tr>
          ))}
          {extra.map((o) => {
            const a = APPS.find((x) => x.key === o.client)
            return (
              <tr key={`outside|${o.client}|${o.label}`}>
                <td className="whitespace-nowrap"><span className="flex items-center gap-2"><AppDot color={a?.color ?? 'var(--ink-3)'} />{a?.label ?? o.client}
                  <span className="muted text-xs" title="Not through this app: reported by the Office plugin, not part of the totals above">· {o.label}, outside this app</span></span></td>
                <td className="num text-right" title="Turns">{fmtNum(o.turns)}</td>
                <td className="num text-right">{fmtNum(o.input)}</td>
                <td className="num text-right">{fmtNum(o.output)}</td>
                <td className="num text-right muted">-</td>
                <td className="num text-right muted">-</td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
    </>
  )
}
