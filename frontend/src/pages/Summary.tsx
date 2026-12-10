import { SourceChip, type Source } from '../components/apps'
import { PlanMeters, usePlanLimits, type PlanApp, type PlanLimits } from '../components/claudePlan'
import { Sparkline } from '../components/charts'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Card, ErrorBox, fmtAgo, fmtCompact, fmtNum, Page, StatTile, Status } from '../components/ui'
import { AutoSwitch } from '../components/AutoSwitch'
import { Avatar, CompactMeter, headline } from '../components/quota'
import { useLoad } from '../hooks/useLoad'
import { errorsHref } from './Errors'
import { outsideTotals } from './Usage'
import type { Alias, Live, LiveAccount, Stats } from '../services/api'

const providerName = (p: string) => ({ gemini: 'Gemini', anthropic: 'Claude', openai: 'OpenAI', openrouter: 'OpenRouter' } as Record<string, string>)[p] ?? p

/** One account, in one line on a wide screen and in two on a phone. The whole row opens the account's usage. */
function AccountRow({ a, resetsAt, models }: { a: LiveAccount; resetsAt: string; models: number }) {
  const w = headline(a)
  const today = a.totals.quota_day
  const trouble = !a.enabled || a.status !== 'available'
  return (
    <li>
      <a href={`#usage/${a.id}`} aria-label={`${a.display_name}: usage and limits`}
        className="grid items-center gap-x-5 gap-y-2.5 rounded-xl px-2 py-3 hover:bg-[var(--surface-2)] sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,0.8fr)]">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={a.display_name} size={34} />
          <div className="min-w-0">
            <div className="truncate font-semibold leading-snug">{a.display_name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="chip">{providerName(a.provider)} · {a.tier}</span>
              {trouble && <Status value={a.enabled ? a.status : 'disabled'} />}
              {models === 0 && <span className="chip" style={{ color: 'var(--warn)' }} title="Add models from Accounts, then restart OpenCode">No model yet</span>}
            </div>
          </div>
        </div>
        <div className="min-w-0">{w ? <CompactMeter a={a} w={w} resetsAt={resetsAt} /> : <span className="muted text-xs">No quota data yet</span>}</div>
        <div className="muted text-xs sm:text-right">
          <div><b className="num text-[var(--ink)]">{fmtNum(today.requests)}</b> requests · <b className="num text-[var(--ink)]">{fmtCompact(today.input_tokens + today.output_tokens)}</b> tokens today</div>
          <div>{a.last_used_at ? `Used ${fmtAgo(a.last_used_at)}` : 'Never used'}</div>
        </div>
      </a>
    </li>
  )
}

/** Your own Claude Code or Codex on their plan: the two limit windows and what was used today, by model. */
function PlanSection({ app, title, source, limits, stats, command }: {
  app: PlanApp; title: string; source: Source; limits: PlanLimits | null; stats: Stats | null; command: string
}) {
  const today = outsideTotals(stats, 'quota_day', app)
  return (
    <Card title={title} subtitle="Your own plan, outside OpenCode Harbor" action={<SourceChip source={source} />}>
      {limits ? <PlanMeters limits={limits} app={app} wide named /> : (
        <p className="muted text-sm">Plan limits not reported yet. Run <code>{command}</code> to see them here.</p>
      )}
      {today.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="muted text-xs">Today:</span>
          {today.map((m) => (
            <span key={`${m.provider}|${m.model}`} className="chip mono" title={`${fmtNum(m.turns)} turns, ${fmtNum(m.input + m.output)} tokens today`}>
              {m.model} <span className="muted num">{fmtCompact(m.input + m.output)}</span>
            </span>
          ))}
        </div>
      )}
      <div className="mt-3 text-xs"><a className="link" href="#usage">Usage by period</a></div>
    </Card>
  )
}

/** When something happened last, in ms (0: never), to put what was used last first. */
const when = (iso?: string | null) => (iso ? Date.parse(iso) || 0 : 0)

export default function Summary() {
  const live = useLoad<Live>('/usage/live', 10000)
  const stats = useLoad<Stats>('/stats?days=14', 30000)
  const aliases = useLoad<Alias[]>('/aliases', 15000)
  const claude = usePlanLimits('claude-code')
  const codex = usePlanLimits('codex')
  const days = stats.data?.days ?? []
  const perDay = (k: 'requests' | 'input_tokens' | 'output_tokens' | 'errors' | 'tokens') =>
    days.map((d) => (stats.data?.rows ?? []).filter((r) => r.day === d)
      .reduce((a, r) => a + (k === 'tokens' ? r.input_tokens + r.output_tokens : r[k]), 0))
  // Everything used today, whatever the app: what went through OpenCode Harbor, plus Claude Code and Codex on their own plans.
  const own = outsideTotals(stats.data, 'quota_day', 'all', false)
  const t = live.data?.totals.quota_day
  const requests = (t?.requests ?? 0) + own.reduce((s, m) => s + m.turns, 0)
  const tokens = (t?.input_tokens ?? 0) + (t?.output_tokens ?? 0) + own.reduce((s, m) => s + m.input + m.output, 0)
  // The account used last comes first; never used ones last, in the order they were added.
  const accs = [...(live.data?.accounts ?? [])].sort((x, y) => when(y.last_used_at) - when(x.last_used_at))
  const available = accs.filter((a) => a.enabled && a.status === 'available').length
  const trouble = accs.filter((a) => a.enabled && a.status !== 'available')
  const ownProviders = outsideTotals(stats.data, 'quota_day', 'opencode')

  // Each origin is a block; the one with the latest activity goes first.
  const blocks = [
    { id: 'claude-code', at: when(claude?.at) || (outsideTotals(stats.data, 'quota_day', 'claude-code', false).length ? 1 : 0) },
    { id: 'codex', at: when(codex?.at) || (outsideTotals(stats.data, 'quota_day', 'codex', false).length ? 1 : 0) },
    { id: 'opencode', at: Math.max(0, ...accs.map((a) => when(a.last_used_at))) },
  ].sort((x, y) => y.at - x.at)

  const sections: Record<string, JSX.Element> = {
    'claude-code': <PlanSection key="claude-code" app="claude-code" title="Claude Code" source="claude-app" limits={claude} stats={stats.data} command="och claude limits install" />,
    codex: <PlanSection key="codex" app="codex" title="Codex" source="codex-app" limits={codex} stats={stats.data} command="och codex office install" />,
    opencode: (
      <Card key="opencode" title="OpenCode" subtitle={live.data ? `${available} of ${accs.length} accounts available. Last used first.` : 'Loading...'}
        action={<><SourceChip source="och" /><a className="link text-xs" href="#accounts">Manage</a></>}>
        {live.data && accs.length === 0 ? (
          <div>
            <p className="muted mb-3 text-sm">Get a free API key from Google AI Studio (Gemini) or OpenRouter in a few minutes, add it here and its models appear in OpenCode.</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-primary" href="#guides">How to get a free key</a>
              <a className="btn" href="#accounts">I have a key: add an account</a>
            </div>
          </div>
        ) : (<>
          <ul className="-mx-2 divide-y divide-[var(--border)]">
            {accs.map((a) => <AccountRow key={a.id} a={a} resetsAt={live.data!.quota_day.resets_at} models={aliases.data?.filter((m) => m.account_id === a.id && m.enabled).length ?? 0} />)}
          </ul>
          <div className="mt-3 border-t border-[var(--border)] pt-3"><AutoSwitch compact /></div>
        </>)}
        {ownProviders.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-3">
            <SourceChip source="opencode-provider" /><span className="muted text-xs">OpenCode's own models today:</span>
            {ownProviders.map((m) => <span key={`${m.provider}|${m.model}`} className="chip mono">{m.model} <span className="muted num">{fmtCompact(m.input + m.output)}</span></span>)}
          </div>
        )}
      </Card>
    ),
  }

  return (
    <Page title="Overview" help={HELP.overview} subtitle={live.data ? 'Everything used today, by app. Open one for its history in Usage.' : 'Loading...'}
      actions={<><a href="#guides" className="btn"><Icon name="info" size={14} /> Guides</a><a href="#usage" className="btn">Detailed usage <Icon name="expand" size={14} /></a></>}>
      <ErrorBox error={live.error ?? stats.error} />
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
        <StatTile label="Requests" value={requests} icon="bolt" hint="today, all apps" spark={<Sparkline id="req" values={perDay('requests')} />} />
        <StatTile label="Tokens" value={tokens} icon="usage" hint="today, all apps" spark={<Sparkline id="tok" values={perDay('tokens')} color="var(--accent-2)" />} />
        <StatTile href={errorsHref()} label="Errors" value={t?.errors ?? 0} icon="alert" hint="today, OpenCode Harbor" spark={<Sparkline id="err" values={perDay('errors')} color="var(--series-2)" />} />
      </div>
      {trouble.length > 0 && (
        <div className="card flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm" role="status" style={{ borderColor: 'color-mix(in srgb, var(--warn) 50%, transparent)' }}>
          <b style={{ color: 'var(--warn)' }}>Needs attention</b>
          {trouble.map((a) => <a key={a.id} className="link" href={`#usage/${a.id}`}>{a.display_name}: {a.status.replaceAll('_', ' ')}</a>)}
        </div>
      )}
      <div className="space-y-4">{blocks.map((b) => sections[b.id])}</div>
    </Page>
  )
}
