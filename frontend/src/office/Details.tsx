/** Side panel of one character. Everything shown is a state, a name or a number: never text of the conversation. */
import { useEffect, useRef, useState } from 'react'
import { stateOf, type ModelInfo, type SessionInfo, type Window } from './info'

const REFRESH_MS = 5000
const DIMENSION: Record<Window['dimension'], string> = {
  rpm: 'Requests per minute', tpm: 'Input tokens per minute', rpd: 'Requests per day', tpd: 'Input tokens per day', monthly: 'Monthly',
}
const number = (n: number) => n.toLocaleString('en-US')
const NO_DATA = 'No data'

export const quotaText = (w: Window) => (w.blocked_until
  ? `Blocked until ${new Date(w.blocked_until).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`
  : w.limit ? `${number(Math.max(0, w.limit - w.used))} of ${number(w.limit)} left` : `Limit unknown (${number(w.used)} used)`)

export default function Details({ info, title, parentTitle, load, onClose }: {
  info: SessionInfo; title: string; parentTitle?: string
  load: (provider: string, model: string) => Promise<ModelInfo>; onClose: () => void
}) {
  const [model, setModel] = useState<{ key: string; data: ModelInfo } | null>(null)
  const close = useRef<HTMLButtonElement>(null)
  const key = info.provider && info.model ? `${info.provider}/${info.model}` : ''
  const changes = `${info.tokens?.output}|${info.lastCode}|${info.busy}`

  useEffect(() => { close.current?.focus() }, [info.session])
  // Quota moves with every request: ask again when the session changes, and now and then.
  useEffect(() => {
    if (!key) return
    let live = true
    const ask = () => { load(info.provider!, info.model!).then((data) => { if (live) setModel({ key, data }) }, () => undefined) }
    ask()
    const timer = setInterval(ask, REFRESH_MS)
    return () => { live = false; clearInterval(timer) }
  }, [key, changes, load])

  const data = model?.key === key && model.data.known ? model.data : null
  const t = info.tokens
  const rows: [string, React.ReactNode][] = [
    ['Agent', info.agent],
    ...(parentTitle ? [['Subagent of', parentTitle] as [string, React.ReactNode]] : []),
    ['Account', data?.account ?? NO_DATA],
    ['Model', data ? data.upstream_model : key || NO_DATA],
    ['State', stateOf(info)],
    ['Using', info.skill ? `Skill ${info.skill}` : info.tool ? `Tool ${info.tool}` : 'Nothing'],
    ['Session tokens', t ? `${number(t.input)} in, ${number(t.output + t.reasoning)} out, ${number(t.cached)} cached` : NO_DATA],
    ['Quota left', data ? <ul>{data.windows.map((w) => <li key={w.dimension}><span className="muted">{DIMENSION[w.dimension]}:</span> {quotaText(w)}</li>)}</ul> : NO_DATA],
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
