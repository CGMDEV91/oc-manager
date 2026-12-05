/** Side panel of one character. Everything shown is a state, a name or a number: never text of the conversation. */
import { useEffect, useRef } from 'react'
import { energyOf } from './energy'
import { stateOf, type ModelInfo, type SessionInfo, type Window } from './info'

const DIMENSION: Record<Window['dimension'], string> = {
  rpm: 'Requests per minute', tpm: 'Input tokens per minute', rpd: 'Requests per day', tpd: 'Input tokens per day', monthly: 'Monthly',
}
const number = (n: number) => n.toLocaleString('en-US')
const NO_DATA = 'No data'

export const quotaText = (w: Window) => (w.blocked_until
  ? `Blocked until ${new Date(w.blocked_until).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`
  : w.limit ? `${number(Math.max(0, w.limit - w.used))} of ${number(w.limit)} left` : `Limit unknown (${number(w.used)} used)`)

export default function Details({ info, title, parentTitle, model, onClose }: {
  info: SessionInfo; title: string; parentTitle?: string; model?: ModelInfo; onClose: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => { close.current?.focus() }, [info.session])

  const data = model?.known ? model : null
  const energy = energyOf(model)
  const t = info.tokens
  const rows: [string, React.ReactNode][] = [
    ['Agent', info.agent],
    ...(parentTitle ? [['Subagent of', parentTitle] as [string, React.ReactNode]] : []),
    // OpenCode always knows the model; the account and quota only exist for the models this app serves.
    ['Account', data?.account ?? (model && !model.known ? 'Not managed by this app' : NO_DATA)],
    ['Provider', info.provider ?? NO_DATA],
    ['Model', data?.upstream_model ?? info.model ?? NO_DATA],
    ['State', energy.asleep ? 'Asleep: out of quota' : stateOf(info)],
    ['Using', info.skill ? `Skill ${info.skill}` : info.tool ? `Tool ${info.tool}` : 'Nothing'],
    ['Session tokens', t ? `${number(t.input)} in, ${number(t.output + t.reasoning)} out, ${number(t.cached)} cached` : NO_DATA],
    ['Quota left', data ? <ul>{data.windows.map((w) => <li key={w.dimension}><span className="muted">{DIMENSION[w.dimension]}:</span> {quotaText(w)}
      {energy.window === w.dimension && <b> (tightest, shown as energy)</b>}</li>)}</ul> : NO_DATA],
    ['Last error code', info.lastCode ?? 'None'],
  ]

  return (
    <aside aria-label={`Details of ${title}`} className="w-full shrink-0 rounded-xl border border-[var(--border-strong)] p-3 text-sm lg:w-72">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="card-title break-words">{title}</h2>
        <button ref={close} type="button" className="btn btn-sm" onClick={onClose}>Close</button>
      </div>
      <dl className="space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-semibold text-[var(--ink-2)]">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {data && <p className="muted mt-2 text-xs">Consumption is a local estimate of what went through this server.</p>}
    </aside>
  )
}
