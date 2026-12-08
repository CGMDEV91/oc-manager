import { useEffect, useState } from 'react'
import { APP_FILTERS, AppBar, AppDot, APPS, AppTable, modelsUsed, pick, split, sumTokens as tokens, type AppFilter } from '../components/apps'
import { Sparkline, StackedBars, seriesColor } from '../components/charts'
import { ClaudePlanCard } from '../components/claudePlan'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, Empty, ErrorBox, fmtClock, fmtCompact, fmtDuration, fmtNum, fmtTime, Meter, Page, Segmented, StatTile, Status, toDate, useNow } from '../components/ui'
import { Avatar, DIM_LABEL, HeadlineMeter, headline } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { errorsHref } from './Errors'
import type { Account, Live, LiveAccount, Notice, Period, Stats } from '../services/api'

const PERIODS: [Period, string][] = [['quota_day', 'Quota day'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']]
const HISTORY_DAYS: Record<Period, number> = { quota_day: 7, '7d': 7, '30d': 30, all: 90 }
const periodLabel = (p: Period) => PERIODS.find(([k]) => k === p)![1].toLowerCase()
/** Days of the history outside this app shown for each period (it is kept by calendar day). */
const OUTSIDE_DAYS: Record<Period, number> = { quota_day: 1, '7d': 7, '30d': 30, all: 90 }
const OUTSIDE_SOURCE: Record<string, string> = { 'claude-subscription': 'Claude subscription' }

/** Models that do not go through this app: your own Claude Code on its plan, and OpenCode's own providers. The Office
 *  plugins report their tokens; they are not part of the totals above. */
type OutsideTotal = { client: string; provider: string; model: string; turns: number; input: number; output: number; cached: number }
/** What was used outside this app in the period, added up by app and provider, and by model too when asked. */
export function outsideTotals(stats: Stats | null, period: Period, app: AppFilter, byModel = true): OutsideTotal[] {
  const days = new Set((stats?.days ?? []).slice(-OUTSIDE_DAYS[period]))
  const sums = new Map<string, OutsideTotal>()
  for (const r of (stats?.external ?? []).filter((x) => (app === 'all' || x.client === app) && days.has(x.day))) {
    const key = `${r.client}|${r.provider}|${byModel ? r.model : ''}`
    const m = sums.get(key) ?? { client: r.client, provider: r.provider, model: byModel ? r.model : '', turns: 0, input: 0, output: 0, cached: 0 }
    m.turns += r.turns; m.input += r.input_tokens; m.output += r.output_tokens; m.cached += r.cached_tokens
    sums.set(key, m)
  }
  return [...sums.values()].sort((x, y) => y.input + y.output - (x.input + x.output))
}
export const outsideSource = (provider: string) => OUTSIDE_SOURCE[provider] ?? provider

export function OutsideCard({ stats, period, app }: { stats: Stats | null; period: Period; app: AppFilter }) {
  const all = (stats?.external ?? []).filter((r) => app === 'all' || r.client === app)
  if (!all.length) return null
  const list = outsideTotals(stats, period, app)
  const label = period === 'quota_day' ? 'today' : period === 'all' ? 'last 90 days' : periodLabel(period)
  const appName = (c: string) => APPS.find((a) => a.key === c)?.label ?? c
  return (
    <Card title="Outside this app" subtitle={`Your Claude subscription and OpenCode's own models, ${label}. Not part of the totals above.`}>
      {list.length === 0 ? <Empty icon="models">Nothing in this period.</Empty> : (
        <table className="tbl">
          <thead><tr><th>Model</th><th>Where</th><th className="text-right">Turns</th><th className="text-right">Input</th><th className="text-right">Output</th><th className="text-right">Read from cache</th></tr></thead>
          <tbody>{list.map((m) => (
            <tr key={`${m.client}|${m.provider}|${m.model}`}>
              <td className="mono whitespace-nowrap">{m.model}</td>
              <td className="whitespace-nowrap">{appName(m.client)} <span className="muted">· {OUTSIDE_SOURCE[m.provider] ?? m.provider}</span></td>
              <td className="num text-right">{fmtNum(m.turns)}</td>
              <td className="num text-right">{fmtNum(m.input)}</td>
              <td className="num text-right">{fmtNum(m.output)}</td>
              <td className="num text-right">{fmtNum(m.cached)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  )
}

function useHash() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash
}


/** Live windows of one account, Claude Code "/usage" style. */
export function LimitsCard({ account, resetsAt }: { account: LiveAccount; resetsAt: string }) {
  const now = useNow(15000)
  const until = (iso: string) => `${fmtDuration(toDate(iso).getTime() - now)} (${fmtClock(iso)})`
  return (
    <Card title="Limits right now" subtitle="Bars fill only against a known limit" help={HELP.limits}>
      {account.models.length === 0 && <p style={{ color: 'var(--warn)' }}>No model on this account, so OpenCode does not list it. <a className="link" href="#accounts">Add a model</a>, then restart OpenCode.</p>}
      <div className="space-y-5">
        {account.models.map((m) => {
          const win = (w: 'minute' | 'quota_day') => m.windows.filter((x) => x.window === w)
          return (
            <div key={m.model} className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Icon name="models" size={14} className="muted" />
                <span className="mono min-w-0 [overflow-wrap:anywhere]">{m.model}</span>
                {m.aliases.map((a) => <span key={a} className="chip mono">{a}</span>)}
              </div>
              {([['minute', 'Current minute', 'rolling 60 s'], ['quota_day', 'Quota day', `resets in ${until(resetsAt)}`]] as const).map(([w, title, hint]) => (
                <div key={w} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="eyebrow">{title}</span>
                    <span className="muted flex items-center gap-1"><Icon name="clock" size={12} /> {hint}</span>
                  </div>
                  <div className="space-y-3.5">
                    {win(w).map((x) => (
                      <Meter key={x.dimension} label={DIM_LABEL[x.dimension]} used={x.used} limit={x.limit} percent={x.percent}
                        blocked={Boolean(x.blocked_until)}
                        note={x.blocked_until ? `Provider limit hit, recovers in ${until(x.blocked_until)}`
                          : x.limit ? `Limit ${x.limit_source === 'configured' ? 'configured by you' : 'reported by the provider'}` : undefined} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/** One account on one row: who it is, how close it is to a limit, what it used, and a link to the details. */
/** One row per account for the period and app chosen: what it spent and on which models. The live state of each
 *  account (quota, status) is on the Overview; the whole story of one is in its detail. */
function AccountTable({ accounts, period, app, daily }: { accounts: LiveAccount[]; period: Period; app: AppFilter; daily: (id: number) => number[] }) {
  const rows = accounts.map((a) => ({ a, t: pick(a, period, app), used: modelsUsed(a, period, app) }))
    .sort((x, y) => tokens(y.t) - tokens(x.t) || x.a.display_name.localeCompare(y.a.display_name))
  return (
    <table className="tbl">
      <thead><tr><th>Account</th><th>Models used</th><th className="text-right">Requests</th><th className="text-right">Tokens</th><th className="text-right">Errors</th><th className="w-24">Per day</th><th /></tr></thead>
      <tbody>{rows.map(({ a, t, used }) => (
        <tr key={a.id}>
          <td>
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 break-words font-semibold">{a.display_name}</span>
              <Status value={a.enabled ? a.status : 'disabled'} />
            </div>
          </td>
          <td>
            {used.length === 0 ? <span className="muted">none</span> : (
              <div className="flex flex-wrap gap-1.5">{used.map((m) => (
                <span key={m.model} className="chip mono" title={`${fmtNum(m.totals.requests)} requests, ${fmtNum(tokens(m.totals))} tokens`}>
                  {m.model} <span className="muted num">{fmtCompact(tokens(m.totals))}</span>
                </span>
              ))}</div>
            )}
          </td>
          <td className="num text-right">{fmtNum(t.requests)}</td>
          <td className="num text-right" title={fmtNum(tokens(t))}>{fmtCompact(tokens(t))}</td>
          <td className="num text-right">{t.errors && app === 'all' ? <a className="link" href={errorsHref(a.id)}>{fmtNum(t.errors)}</a> : fmtNum(t.errors)}</td>
          <td title="Tokens per day"><Sparkline id={`acc-${a.id}`} values={daily(a.id)} /></td>
          <td className="text-right"><a className="link whitespace-nowrap text-xs" href={`#usage/${a.id}`} aria-label={`View usage of ${a.display_name}`}>Details</a></td>
        </tr>
      ))}</tbody>
    </table>
  )
}

function Overview({ live, stats, period, app }: { live: Live; stats: Stats | null; period: Period; app: AppFilter }) {
  const t = pick(live, period, app)
  const label = periodLabel(period)
  const daily = (id: number) => (stats?.days ?? []).map((d) => (stats?.rows ?? [])
    .filter((r) => r.day === d && r.account_id === id && (app === 'all' || r.client === app)).reduce((s, r) => s + r.input_tokens + r.output_tokens, 0))
  const name = (id: number) => live.accounts.find((a) => a.id === id)?.display_name
  const models = live.models.filter((m) => app === 'all' ? m.accounts.length || m.totals[period].requests : pick(m, period, app).requests)
  const maxTokens = Math.max(1, ...models.map((m) => tokens(pick(m, period, app))))
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile label="Requests" value={t.requests} icon="bolt" hint={label} />
        <StatTile label="Input tokens" value={t.input_tokens} icon="usage" hint={label} />
        <StatTile label="Output tokens" value={t.output_tokens} icon="models" hint={label} />
        <StatTile href={app === 'all' ? errorsHref() : undefined} label="Errors" value={t.errors} icon="alert" hint={label} />
      </div>
      <Card title="By app" subtitle={`Who spent the tokens, ${label}`} help={HELP.byApp}>
        <AppTable item={live} period={period} app={app} outside={outsideTotals(stats, period, app, false).map((o) => ({
          client: o.client, label: outsideSource(o.provider), turns: o.turns, input: o.input, output: o.output }))} />
      </Card>
      <OutsideCard stats={stats} period={period} app={app} />
      {(app === 'all' || app === 'claude-code') && <ClaudePlanCard />}
      <Card title="By account" subtitle={`What each account spent, ${label}, and on which models. Quotas and status are on the Overview.`}>
        {live.accounts.length === 0 ? <Empty icon="accounts">No accounts yet. <a className="link" href="#accounts">Add one</a>.</Empty>
          : <AccountTable accounts={live.accounts} period={period} app={app} daily={daily} />}
      </Card>
      <Card title="By model" subtitle={`All accounts together, ${label}`} help={HELP.byModel}>
        {models.length === 0 ? <Empty icon="models">No models yet.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Model</th><th>Accounts</th><th className="text-right">Requests</th><th className="text-right">Tokens</th><th className="text-right">Errors</th><th className="w-[28%]">Share of tokens</th></tr></thead>
            <tbody>{models.map((m) => {
              const mt = pick(m, period, app)
              return (
                <tr key={m.model}>
                  <td className="mono whitespace-nowrap">{m.model}</td>
                  <td>{m.accounts.length ? m.accounts.map((id) => <span key={id} className="chip mr-1">{name(id)}</span>) : <span className="muted">none now</span>}</td>
                  <td className="num text-right">{fmtNum(mt.requests)}</td>
                  <td className="num text-right">{fmtNum(tokens(mt))}</td>
                  <td className="num text-right">{mt.errors && app === 'all' ? <a className="link" href={errorsHref('all', m.model)}>{fmtNum(mt.errors)}</a> : fmtNum(mt.errors)}</td>
                  <td>
                    <AppBar item={m} period={period} app={app} max={maxTokens} />
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        )}
      </Card>
    </>
  )
}

function AccountDetail({ a, live, stats, period, app }: { a: LiveAccount; live: Live; stats: Stats | null; period: Period; app: AppFilter }) {
  const notices = useLoad<Notice[]>(`/notifications?account_id=${a.id}&limit=15`, 15000)
  const accounts = useLoad<Account[]>('/accounts')
  const full = accounts.data?.find((x) => x.id === a.id)
  const t = pick(a, period, app)
  const label = periodLabel(period)
  const rows = (stats?.rows ?? []).filter((r) => r.account_id === a.id && (app === 'all' || r.client === app))
  const apps = APPS.filter((s) => rows.some((r) => (r.client ?? 'unrecorded') === s.key))
  const aliases = [...new Set(rows.map((r) => r.alias_id))]
  const series = aliases.map((k, i) => ({ key: k, label: k, color: seriesColor(i + 3) }))  // 0-2 belong to the apps
  const daily = (metric: (r: (typeof rows)[number]) => number) => (day: string, key: string) =>
    rows.filter((r) => r.day === day && r.alias_id === key).reduce((s, r) => s + metric(r), 0)
  const history = (stats?.limit_history ?? []).filter((h) => h.account_id === a.id)
  return (
    <>
      {full?.last_error && (
        <div className="card flex gap-2 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--bad) 45%, transparent)' }}>
          <Icon name="alert" size={16} style={{ color: 'var(--bad)', flex: 'none', marginTop: 2 }} />
          <div><b>Last error</b> <span className="chip">{full.last_error_class}</span><div className="muted mt-1">{full.last_error}</div></div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile label="Requests" value={t.requests} icon="bolt" hint={label} />
        <StatTile label="Input tokens" value={t.input_tokens} icon="usage" hint={label} />
        <StatTile label="Output tokens" value={t.output_tokens} icon="models" hint={label} />
        <StatTile href={app === 'all' ? errorsHref(a.id) : undefined} label="Errors" value={t.errors} icon="alert" hint={label} />
      </div>
      <Card title="By app" subtitle={`Who spent this account's tokens, ${label}`} help={HELP.byApp}>
        <AppTable item={a} period={period} app={app} />
      </Card>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <LimitsCard account={a} resetsAt={live.quota_day.resets_at} />
        <Card title="Latest messages" subtitle="Limits, errors and recoveries for this account" help={HELP.messages}>
          {notices.data?.length ? (
            <ul className="space-y-3.5">
              {notices.data.map((n) => (
                <li key={n.id} className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 shrink-0"><Status value={n.severity} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-medium">{n.title}</div>
                    {n.message && <div className="muted break-words text-xs">{n.message}</div>}
                    <div className="muted mt-0.5 text-[11px]">{fmtTime(n.ts)}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty icon="check">No messages for this account.</Empty>}
        </Card>
      </div>
      {stats && (
        <>
          <StackedBars title="Tokens per day by app" subtitle="Input + output" days={stats.days} series={apps.map((s) => ({ key: s.key, label: s.label, color: s.color }))}
            value={(day, key) => rows.filter((r) => r.day === day && (r.client ?? 'unrecorded') === key).reduce((n, r) => n + r.input_tokens + r.output_tokens, 0)} />
          <div className="grid gap-4 lg:grid-cols-2">
            <StackedBars title="Requests per day" subtitle={`Last ${stats.days.length} days in ${stats.timezone}`} days={stats.days} series={series} value={daily((r) => r.requests)} />
            <StackedBars title="Tokens per day" subtitle="Input + output" days={stats.days} series={series} value={daily((r) => r.input_tokens + r.output_tokens)} />
          </div>
          <Card title="Limit history" subtitle={`Last ${stats.days.length} days`} help={HELP.limitHistory}>
            {history.length === 0 ? <Empty icon="check">No limit errors in this period.</Empty> : (
              <table className="tbl">
                <thead><tr><th>When</th><th>Model</th><th>Class</th></tr></thead>
                <tbody>{history.map((h, i) => (
                  <tr key={i}><td className="num">{fmtTime(h.ts)}</td><td className="mono">{h.alias_id}</td><td><span className="chip">{h.error_class}</span></td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </>
  )
}

export default function Usage() {
  const hash = useHash()
  const id = Number(hash.split('/')[1]) || null
  const [period, setPeriod] = useState<Period>('quota_day')
  const [app, setApp] = useState<AppFilter>('all')
  const live = useLoad<Live>('/usage/live', 10000)
  const stats = useLoad<Stats>(`/stats?days=${HISTORY_DAYS[period]}`, 30000)
  const account = id ? live.data?.accounts.find((a) => a.id === id) : undefined
  const resets = live.data ? <>Quota day resets at {fmtClock(live.data.quota_day.resets_at)} (midnight Pacific)</> : null
  const toggle = <><Segmented label="App" value={app} options={APP_FILTERS} onChange={setApp} /><Segmented label="Period" value={period} options={PERIODS} onChange={setPeriod} /></>

  if (id) {
    return (
      <Page title={account?.display_name ?? 'Account usage'} help={HELP.limits}
        subtitle={account ? <>{account.quota_scope}, {account.tier}. {resets}</> : live.data ? 'This account no longer exists.' : 'Loading...'}
        actions={<><a className="btn" href="#usage"><Icon name="back" size={14} />All accounts</a>{toggle}</>}>
        <ErrorBox error={live.error ?? stats.error} />
        {account && live.data && <AccountDetail key={account.id} a={account} live={live.data} stats={stats.data} period={period} app={app} />}
      </Page>
    )
  }
  return (
    <Page title="Usage" help={HELP.usage} subtitle={live.data ? <>Local estimate of traffic through this app. {resets}</> : 'Loading...'} actions={toggle}>
      <ErrorBox error={live.error ?? stats.error} />
      {live.data && <Overview live={live.data} stats={stats.data} period={period} app={app} />}
    </Page>
  )
}
