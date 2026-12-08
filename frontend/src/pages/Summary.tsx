import { modelsUsed, sumTokens } from '../components/apps'
import { Sparkline } from '../components/charts'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, Empty, ErrorBox, fmtAgo, fmtCompact, fmtNum, fmtTime, Page, StatTile, Status } from '../components/ui'
import { Avatar, HeadlineMeter, headline } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { errorsHref } from './Errors'
import type { Alias, Live, LiveAccount, Notice, Stats } from '../services/api'

function AccountTile({ a, resetsAt, models }: { a: LiveAccount; resetsAt: string; models: Alias[] }) {
  const w = headline(a)
  const today = a.totals.quota_day
  const used = modelsUsed(a, 'quota_day')
  return (
    <div className="card card-hover flex min-w-0 flex-col gap-4">
      <div className="flex items-start gap-3">
        <Avatar name={a.display_name} />
        <div className="min-w-0 flex-1">
          <div className="break-words font-semibold leading-snug">{a.display_name}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="chip uppercase">{a.tier}</span>
            <Status value={a.enabled ? a.status : 'disabled'} />
          </div>
          <div className="mono muted mt-1 [overflow-wrap:anywhere] text-xs">{a.quota_scope}{w ? `, ${w.model}` : ''}</div>
        </div>
      </div>
      {models.length > 0 && (
        <div>
          <div className="eyebrow mb-1.5">Models in OpenCode ({models.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {models.map((m) => (
              <span key={m.id} className="chip" title={`${m.display_name} (${m.qualified_id})`}>
                {m.display_name.startsWith(`${a.display_name} - `) ? m.display_name.slice(a.display_name.length + 3) : m.display_name}
              </span>
            ))}
          </div>
        </div>
      )}
      {models.length === 0 && (
        <div className="rounded-lg px-3 py-2 text-xs" style={{ color: 'var(--warn)', background: 'color-mix(in srgb, var(--warn) 9%, transparent)' }}>
          Not in OpenCode yet: this account has no model. <a className="link" href="#accounts">Add models</a> from Accounts, then restart OpenCode.
        </div>
      )}
      {used.length > 0 && (
        <div>
          <div className="eyebrow mb-1.5">Used today</div>
          <div className="flex flex-wrap gap-1.5">
            {used.map((m) => (
              <span key={m.model} className="chip mono" title={`${fmtNum(m.totals.requests)} requests, ${fmtNum(sumTokens(m.totals))} tokens today`}>
                {m.model} <span className="muted num">{fmtCompact(sumTokens(m.totals))}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {w && <HeadlineMeter a={a} w={w} resetsAt={resetsAt} />}
      {/* Pinned to the bottom, so it lines up across cards of different height. */}
      <div className="mt-auto">
        <div className="eyebrow mb-1.5">Today</div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          {([['Requests', today.requests], ['Tokens', today.input_tokens + today.output_tokens], ['Errors', today.errors]] as const).map(([k, v]) => k === 'Errors' ? (
            <a key={k} href={errorsHref(a.id)} aria-label={`See the errors of ${a.display_name}`} title="Errors today" className="block min-w-0 rounded-lg bg-[var(--surface-2)] px-2 py-2 hover:outline hover:outline-1 hover:outline-[var(--accent)] sm:px-2.5">
              <div className="muted truncate">{k}</div><div className="num mt-0.5 truncate text-[14px] font-semibold underline decoration-dotted sm:text-[15px]" title={v.toLocaleString('en-US')}>{v >= 100_000 ? fmtCompact(v) : v.toLocaleString('en-US')}</div>
            </a>
          ) : (
            <div key={k} className="min-w-0 rounded-lg bg-[var(--surface-2)] px-2 py-2 sm:px-2.5">
              <div className="muted truncate">{k}</div><div className="num mt-0.5 truncate text-[14px] font-semibold sm:text-[15px]" title={v.toLocaleString('en-US')}>{v >= 100_000 ? fmtCompact(v) : v.toLocaleString('en-US')}</div>
            </div>
          ))}
        </div>
        <div className="muted mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>Last used {fmtAgo(a.last_used_at)}. <a className="link" href={`#usage/${a.id}`}>View usage</a></span>
        </div>
      </div>
    </div>
  )
}

export default function Summary() {
  const live = useLoad<Live>('/usage/live', 10000)
  const stats = useLoad<Stats>('/stats?days=14', 30000)
  const notices = useLoad<Notice[]>('/notifications?unread=true&limit=6', 15000)
  const aliases = useLoad<Alias[]>('/aliases', 15000)
  const days = stats.data?.days ?? []
  const perDay = (k: 'requests' | 'input_tokens' | 'output_tokens' | 'errors' | 'tokens') =>
    days.map((d) => (stats.data?.rows ?? []).filter((r) => r.day === d)
      .reduce((a, r) => a + (k === 'tokens' ? r.input_tokens + r.output_tokens : r[k]), 0))
  const t = live.data?.totals.quota_day
  // The account used last comes first; never used ones last, in the order they were added.
  const accs = [...(live.data?.accounts ?? [])].sort((x, y) => (y.last_used_at ?? '').localeCompare(x.last_used_at ?? ''))
  const available = accs.filter((a) => a.enabled && a.status === 'available').length

  return (
    <Page title="Overview" help={HELP.overview} subtitle={live.data ? 'How things are today: each account, last used first. Usage has the history by period, app and model.' : 'Loading...'}
      actions={<><a href="#guides" className="btn">Start for free</a><a href="#usage" className="btn">Detailed usage <Icon name="expand" size={14} /></a></>}>
      <ErrorBox error={live.error ?? stats.error} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile label="Requests today" value={t?.requests ?? 0} icon="bolt" hint="this quota day" spark={<Sparkline id="req" values={perDay('requests')} />} />
        <StatTile label="Tokens today" value={(t?.input_tokens ?? 0) + (t?.output_tokens ?? 0)} icon="usage" hint="input + output" spark={<Sparkline id="tok" values={perDay('tokens')} color="var(--accent-2)" />} />
        <StatTile href={errorsHref()} label="Errors today" value={t?.errors ?? 0} icon="alert" hint="limits, auth and provider" spark={<Sparkline id="err" values={perDay('errors')} color="var(--series-2)" />} />
        <StatTile label="Accounts available" value={available} icon="accounts" hint={`of ${accs.length} configured`} />
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-4 xl:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="eyebrow">Accounts</h2>
            <a className="link text-xs" href="#accounts">Manage</a>
          </div>
          {live.data && accs.length === 0 && (
            <Card title="Start using models for free">
              <p className="muted mb-3 text-sm">Get a free API key from Google AI Studio (Gemini) or OpenRouter in a few minutes, add it here and its models appear in OpenCode.</p>
              <div className="flex flex-wrap gap-2">
                <a className="btn btn-primary" href="#guides">How to get a free key</a>
                <a className="btn" href="#accounts">I have a key: add an account</a>
              </div>
            </Card>
          )}
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))]">{accs.map((a) => <AccountTile key={a.id} a={a} resetsAt={live.data!.quota_day.resets_at} models={aliases.data?.filter((m) => m.account_id === a.id && m.enabled) ?? []} />)}</div>
        </div>
        <div className="min-w-0 space-y-4">
          <h2 className="eyebrow">Unread notifications</h2>
          <Card>
            {notices.data?.length ? (
              <ul className="space-y-3">
                {notices.data.map((n) => (
                  <li key={n.id} className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 shrink-0"><Status value={n.severity} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 break-words font-medium" title={n.title}>{n.title}</div>
                      <div className="muted text-xs">{fmtTime(n.ts)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <Empty icon="check">Nothing new.</Empty>}
          </Card>
        </div>
      </div>
    </Page>
  )
}
