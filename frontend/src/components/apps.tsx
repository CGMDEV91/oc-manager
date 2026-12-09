/** Which coding app spent what. Each app keeps its colour everywhere, whatever the filter shows. */
import type { CSSProperties } from 'react'
import { fmtNum } from './ui'
import type { ClientSplit, Period, Totals } from '../services/api'

export const APPS = [
  { key: 'opencode', label: 'OpenCode', color: 'var(--series-1)' },
  { key: 'claude-code', label: 'Claude Code', color: 'var(--series-2)' },
  { key: 'codex', label: 'Codex', color: 'var(--series-6)' },
  { key: 'other', label: 'Other', color: 'var(--series-3)' },
  { key: 'unrecorded', label: 'Not recorded', color: 'var(--series-other)' },
] as const

export type AppFilter = 'all' | 'opencode' | 'claude-code' | 'codex'
export const APP_FILTERS: [AppFilter, string][] = [['all', 'All apps'], ['opencode', 'OpenCode'], ['claude-code', 'Claude Code'], ['codex', 'Codex']]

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

/** Where a number comes from: your own Claude app on its plan, an account added to OpenCode Harbor (through its proxy), or
 *  one of OpenCode's own providers. Shown next to each block of the Usage page. */
export type Source = 'claude-app' | 'codex-app' | 'och' | 'opencode-provider'
export const SOURCES: Record<Source, { label: string; hint: string; style: CSSProperties }> = {
  'claude-app': { label: 'Claude app', hint: 'Your own Claude Code on your Claude subscription. It does not go through OpenCode Harbor.',
    style: { color: 'var(--series-2)', borderColor: 'color-mix(in srgb, var(--series-2) 45%, transparent)' } },
  'codex-app': { label: 'Codex app', hint: 'Your own Codex on your ChatGPT plan. It does not go through OpenCode Harbor.',
    style: { color: 'var(--series-6)', borderColor: 'color-mix(in srgb, var(--series-6) 45%, transparent)' } },
  och: { label: 'OpenCode Harbor', hint: 'An account you added to OpenCode Harbor, used through its proxy.',
    style: { color: 'var(--accent)', borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' } },
  'opencode-provider': { label: 'OpenCode provider', hint: "One of OpenCode's own providers (Qwen, DeepSeek...). It does not go through OpenCode Harbor.", style: {} },
}
export function SourceChip({ source }: { source: Source }) {
  const s = SOURCES[source]
  return <span className="chip" style={s.style} title={s.hint}>{s.label}</span>
}

/** A table of the apps: what each one asked for and its share of the tokens. */
export function AppTable({ item, period, app }: { item: Counted; period: Period; app: AppFilter }) {
  const rows = split(item, period, app)
  const total = split(item, period).reduce((s, p) => s + sumTokens(p.totals), 0)
  if (!rows.length) return <p className="muted py-4 text-center">No requests from {app === 'all' ? 'any app' : APP_FILTERS.find(([k]) => k === app)![1]} in this period.</p>
  return (
    <>
      <div className="mb-3"><AppBar item={item} period={period} app={app} /></div>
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
          ))}</tbody>
        </table>
      </div>
    </>
  )
}
