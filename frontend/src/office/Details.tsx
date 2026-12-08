/** Panel of one character, under the room. Everything shown is a state, a name or a number: never text of the conversation. */
import { useEffect, useRef } from 'react'
import type { AgentLevel } from './Achievements'
import { energyOf } from './energy'
import { errorReason, stateOf, type ModelInfo, type SessionInfo, type Window } from './info'
import { AppDot, APPS } from '../components/apps'
import { PlanMeters, type PlanLimits } from '../components/claudePlan'

const DIMENSION: Record<Window['dimension'], string> = {
  rpm: 'Requests per minute', tpm: 'Input tokens per minute', rpd: 'Requests per day', tpd: 'Input tokens per day', monthly: 'Monthly',
}
const number = (n: number) => n.toLocaleString('en-US')
const NO_DATA = 'No data'
/** Providers that are not accounts of this app: the user's own Claude Code, and the models OpenCode serves by itself. */
const OWN: Record<string, { provider: string; account: string }> = {
  'claude-subscription': { provider: 'Claude subscription', account: 'Your Claude plan' },
  'claude-api': { provider: 'Anthropic API', account: 'Your Anthropic API key' },
}
const ownOf = (info: SessionInfo) => (info.provider ? OWN[info.provider] : undefined)

export const quotaText = (w: Window) => (w.blocked_until
  ? `Blocked until ${new Date(w.blocked_until).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`
  : w.limit ? `${number(Math.max(0, w.limit - w.used))} of ${number(w.limit)} left` : `Limit unknown (${number(w.used)} used)`)

export default function Details({ info, title, parentTitle, level, model, plan, onClose }: {
  info: SessionInfo; title: string; parentTitle?: string; level?: AgentLevel; model?: ModelInfo
  /** The Claude plan's limits, for a session on the subscription. */
  plan?: PlanLimits | null; onClose: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  // The panel is under the room: bring it into view only as far as needed.
  useEffect(() => {
    close.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [info.session])

  const data = model?.known ? model : null
  const energy = energyOf(model)
  const t = info.tokens
  const app = APPS.find((a) => a.key === info.client)
  const groups: [string, [string, React.ReactNode][]][] = [
    ['Agent', [
      ['Name', info.agent],
      ['Launched with', app ? <span className="inline-flex items-center gap-1.5"><AppDot color={app.color} />{app.label}</span> : NO_DATA],
      ['Level', level ? `${level.level} (${level.xp} of ${level.next} XP)` : '1'],
      ...(parentTitle ? [['Subagent of', parentTitle] as [string, React.ReactNode]] : []),
      ['State', energy.asleep ? 'Asleep: out of quota' : stateOf(info)],
      ['Using', info.skill ? `Skill ${info.skill}` : info.tool ? `Tool ${info.tool}` : 'Nothing'],
      ['Last error', info.lastCode === undefined ? 'None' : `${info.lastCode} · ${errorReason(info.lastCode)}`],
    ]],
    // The app always knows the model; the account and quota only exist for the models this app serves.
    ['Model', [
      ['Account', data?.account ?? ownOf(info)?.account ?? (model && !model.known ? 'Not managed by this app' : NO_DATA)],
      ['Provider', ownOf(info)?.provider ?? info.provider ?? NO_DATA],
      ['Model', data?.upstream_model ?? info.model ?? NO_DATA],
    ]],
    ['Session tokens', t ? [['Input', number(t.input)], ['Output', number(t.output + t.reasoning)], ['Cached', number(t.cached)]] : [['Tokens', NO_DATA]]],
    ['Quota left', info.provider === 'claude-subscription' && plan ? [['Your Claude plan', <div className="w-56 max-w-full text-left font-normal"><PlanMeters limits={plan} /></div>]]
      : data ? data.windows.map((w) => [DIMENSION[w.dimension], <>{quotaText(w)}
      {energy.window === w.dimension && <b className="block text-xs">Tightest, shown as energy</b>}</>] as [string, React.ReactNode]) : [['Quota', NO_DATA]]],
  ]

  return (
    <aside ref={panel} aria-label={`Details of ${title}`} className="mt-3 rounded-xl border border-[var(--border-strong)] p-4 text-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="card-title break-words">{title}</h2>
        <button ref={close} type="button" className="btn btn-sm" onClick={onClose}>Close</button>
      </div>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {groups.map(([group, rows]) => (
          <section key={group} aria-label={group} className="min-w-0">
            <h3 className="eyebrow mb-2 border-b border-[var(--border)] pb-1">{group}</h3>
            <dl className="space-y-1.5">
              {rows.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="muted shrink-0 text-xs">{label}</dt>
                  <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {data && <p className="muted mt-3 text-xs">Consumption is a local estimate of what went through this server.</p>}
    </aside>
  )
}
