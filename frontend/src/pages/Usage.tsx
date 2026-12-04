import { useEffect, useState } from 'react'
import { Sparkline, StackedBars, seriesColor } from '../components/charts'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, Empty, ErrorBox, fmtClock, fmtCompact, fmtDuration, fmtNum, fmtTime, Meter, Page, Segmented, StatTile, Status, toDate, useNow } from '../components/ui'
import { Avatar, DIM_LABEL, HeadlineMeter, headline } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { errorsHref } from './Errors'
import type { Account, Live, LiveAccount, Notice, Period, Stats, Totals } from '../services/api'

const PERIODS: [Period, string][] = [['quota_day', 'Quota day'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']]
const HISTORY_DAYS: Record<Period, number> = { quota_day: 7, '7d': 7, '30d': 30, all: 90 }
const tokens = (t: Totals) => t.input_tokens + t.output_tokens
const periodLabel = (p: Period) => PERIODS.find(([k]) => k === p)![1].toLowerCase()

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
function AccountRow({ a, period, daily, resetsAt }: { a: LiveAccount; period: Period; daily: number[]; resetsAt: string }) {
  const w = headline(a)
  const t = a.totals[period]
  return (
    <div className="card card-hover grid items-center gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={a.display_name} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span className="min-w-0 break-words">{a.display_name}</span><span className="chip uppercase">{a.tier}</span>
            <Status value={a.enabled ? a.status : 'disabled'} />
          </div>
          <div className="mono muted [overflow-wrap:anywhere] text-xs">{a.quota_scope}</div>
        </div>
      </div>
      <div className="min-w-0">
        {a.models.length === 0
          ? <p className="text-xs" style={{ color: 'var(--warn)' }}>No model yet, so it is not in OpenCode. <a className="link" href="#accounts">Add one</a>.</p>
          : w && <HeadlineMeter a={a} w={w} resetsAt={resetsAt} />}
      </div>
      <div className="grid grid-cols-[repeat(3,auto)_minmax(60px,1fr)] items-center gap-x-4 text-xs">
        {([['Requests', t.requests], ['Tokens', tokens(t)], ['Errors', t.errors]] as const).map(([k, v]) => (
          <div key={k}><div className="muted">{k}</div><div className="num text-[15px] font-semibold" title={fmtNum(v)}>
            {k === 'Errors' && v ? <a className="link" href={errorsHref(a.id)}>{fmtNum(v)}</a> : v >= 100_000 ? fmtCompact(v) : fmtNum(v)}
          </div></div>
        ))}
        <div title="Tokens per day"><Sparkline id={`acc-${a.id}`} values={daily} /></div>
      </div>
      <a className="btn justify-self-start md:justify-self-end" href={`#usage/${a.id}`} aria-label={`View usage of ${a.display_name}`}>
        View usage <Icon name="forward" size={14} />
      </a>
    </div>
  )
}

function Overview({ live, stats, period }: { live: Live; stats: Stats | null; period: Period }) {
  const t = live.totals[period]
  const label = periodLabel(period)
  const daily = (id: number) => (stats?.days ?? []).map((d) => (stats?.rows ?? [])
    .filter((r) => r.day === d && r.account_id === id).reduce((s, r) => s + r.input_tokens + r.output_tokens, 0))
  const name = (id: number) => live.accounts.find((a) => a.id === id)?.display_name
  const models = live.models.filter((m) => m.accounts.length || tokens(m.totals[period]) || m.totals[period].requests)
  const maxTokens = Math.max(1, ...models.map((m) => tokens(m.totals[period])))
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile label="Requests" value={t.requests} icon="bolt" hint={label} />
        <StatTile label="Input tokens" value={t.input_tokens} icon="usage" hint={label} />
        <StatTile label="Output tokens" value={t.output_tokens} icon="models" hint={label} />
        <StatTile href={errorsHref()} label="Errors" value={t.errors} icon="alert" hint={label} />
      </div>
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="eyebrow">Accounts</h2>
          <span className="muted text-xs">Gemini: the daily quota and when it resets. OpenRouter: its daily free requests. Claude/OpenAI: their per-minute limits.</span>
        </div>
        {live.accounts.length === 0 ? <Card><Empty icon="accounts">No accounts yet. <a className="link" href="#accounts">Add one</a>.</Empty></Card> : (
          <div className="space-y-3">{live.accounts.map((a) => <AccountRow key={a.id} a={a} period={period} daily={daily(a.id)} resetsAt={live.quota_day.resets_at} />)}</div>
        )}
      </div>
      <Card title="By model" subtitle={`All accounts together, ${label}`} help={HELP.byModel}>
        {models.length === 0 ? <Empty icon="models">No models yet.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Model</th><th>Accounts</th><th className="text-right">Requests</th><th className="text-right">Tokens</th><th className="text-right">Errors</th><th className="w-[28%]">Share of tokens</th></tr></thead>
            <tbody>{models.map((m) => {
              const mt = m.totals[period]
              return (
                <tr key={m.model}>
                  <td className="mono whitespace-nowrap">{m.model}</td>
                  <td>{m.accounts.length ? m.accounts.map((id) => <span key={id} className="chip mr-1">{name(id)}</span>) : <span className="muted">none now</span>}</td>
                  <td className="num text-right">{fmtNum(mt.requests)}</td>
                  <td className="num text-right">{fmtNum(tokens(mt))}</td>
                  <td className="num text-right">{mt.errors ? <a className="link" href={errorsHref('all', m.model)}>{fmtNum(mt.errors)}</a> : 0}</td>
                  <td>
                    <div className="h-2 rounded-full bg-[var(--surface-2)]">
                      <div className="h-2 rounded-full" style={{ width: `${(tokens(mt) / maxTokens) * 100}%`, minWidth: tokens(mt) ? 3 : 0, background: 'var(--series-1)' }} />
                    </div>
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

function AccountDetail({ a, live, stats, period }: { a: LiveAccount; live: Live; stats: Stats | null; period: Period }) {
  const notices = useLoad<Notice[]>(`/notifications?account_id=${a.id}&limit=15`, 15000)
  const accounts = useLoad<Account[]>('/accounts')
  const full = accounts.data?.find((x) => x.id === a.id)
  const t = a.totals[period]
  const label = periodLabel(period)
  const rows = (stats?.rows ?? []).filter((r) => r.account_id === a.id)
  const aliases = [...new Set(rows.map((r) => r.alias_id))]
  const series = aliases.map((k, i) => ({ key: k, label: k, color: seriesColor(i) }))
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
        <StatTile href={errorsHref(a.id)} label="Errors" value={t.errors} icon="alert" hint={label} />
      </div>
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
  const live = useLoad<Live>('/usage/live', 10000)
  const stats = useLoad<Stats>(`/stats?days=${HISTORY_DAYS[period]}`, 30000)
  const account = id ? live.data?.accounts.find((a) => a.id === id) : undefined
  const resets = live.data ? <>Quota day resets at {fmtClock(live.data.quota_day.resets_at)} (midnight Pacific)</> : null
  const toggle = <Segmented label="Period" value={period} options={PERIODS} onChange={setPeriod} />

  if (id) {
    return (
      <Page title={account?.display_name ?? 'Account usage'} help={HELP.limits}
        subtitle={account ? <>{account.quota_scope}, {account.tier}. {resets}</> : live.data ? 'This account no longer exists.' : 'Loading...'}
        actions={<><a className="btn" href="#usage"><Icon name="back" size={14} />All accounts</a>{toggle}</>}>
        <ErrorBox error={live.error ?? stats.error} />
        {account && live.data && <AccountDetail key={account.id} a={account} live={live.data} stats={stats.data} period={period} />}
      </Page>
    )
  }
  return (
    <Page title="Usage" help={HELP.usage} subtitle={live.data ? <>Local estimate of traffic through this app. {resets}</> : 'Loading...'} actions={toggle}>
      <ErrorBox error={live.error ?? stats.error} />
      {live.data && <Overview live={live.data} stats={stats.data} period={period} />}
    </Page>
  )
}
