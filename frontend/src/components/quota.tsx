import { fmtClock, fmtDuration, fmtNum, fmtAgo, Meter, toDate, useNow } from './ui'
import type { LiveAccount, LiveWindow } from '../services/api'

export const DIM_LABEL: Record<LiveWindow['dimension'], string> = {
  rpm: 'Requests per minute', tpm: 'Input tokens per minute', rpd: 'Requests today (daily quota)', tpd: 'Input tokens today (daily quota)',
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <div className="grid flex-none place-items-center rounded-xl font-bold"
      style={{ width: size, height: size, fontSize: size * 0.33, background: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)' }}>
      {name.slice(0, 2).toUpperCase()}
    </div>
  )
}

type W = LiveWindow & { model: string }

const LIMIT_NAME: Record<string, string> = {
  rpm: 'requests per minute', tpm: 'input tokens per minute', rpd: 'requests per day', tpd: 'input tokens per day',
}

/** The window an account card shows. A block always wins. Gemini: the daily quota (per-minute limits refill on
 *  their own and OpenCode retries them). Claude/OpenAI have no daily quota: their per-minute limits, which they report. */
export function headline(a: LiveAccount): W | undefined {
  const all: W[] = a.models.flatMap((m) => m.windows.map((w) => ({ ...w, model: m.model })))
  const byPercent = (ws: W[]) => ws.filter((w) => w.percent !== null).sort((x, y) => y.percent! - x.percent!)[0]
  const blocked = all.find((w) => w.blocked_until && w.window === 'quota_day') ?? all.find((w) => w.blocked_until)
  if (blocked) return blocked
  const daily = all.filter((w) => w.window === 'quota_day')
  if (a.provider === 'gemini') {
    return byPercent(daily) ?? daily.filter((w) => w.dimension === 'rpd').sort((x, y) => y.used - x.used)[0]
  }
  return byPercent(all) ?? daily.find((w) => w.dimension === 'rpd')
}

function Figure({ value, label, title }: { value: string; label: string; title?: string }) {
  return (
    <div title={title}>
      <div className="num text-[22px] font-semibold leading-tight">{value}</div>
      <div className="muted text-[11.5px]">{label}</div>
    </div>
  )
}

/** The headline of an account card. A bar only when the limit is known: otherwise, plain figures (an empty bar
 *  looks broken). Gemini API keys cannot ask Google for the daily limit: it only arrives once it is reached. */
export function HeadlineMeter({ a, w, resetsAt }: { a: LiveAccount; w: W; resetsAt: string }) {
  const now = useNow(15000)
  const left = (iso: string) => fmtDuration(toDate(iso).getTime() - now)
  const until = (iso: string) => `${fmtClock(iso)} (in ${left(iso)})`
  const daily = w.window === 'quota_day'
  const reset = w.blocked_until ?? w.resets_at ?? resetsAt
  const blocked = Boolean(w.blocked_until || a.recovery_at)
  const hit = blocked ? null : a.last_limit
  const requests = w.dimension === 'rpd'
  return (
    <div className="space-y-1.5">
      {w.limit === null && !blocked ? (
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          <Figure value={fmtNum(w.used)} label={requests ? 'successful requests today' : DIM_LABEL[w.dimension].toLowerCase()}
            title="The provider has not reported a limit for this account, so there is no percentage to show." />
          {daily && a.provider === 'gemini' && <Figure value={left(reset)} label={`until the daily reset (${fmtClock(reset)})`} />}
        </div>
      ) : (
        <Meter label={DIM_LABEL[w.dimension]} used={w.used} limit={w.limit} percent={w.percent} blocked={Boolean(w.blocked_until)}
          note={!blocked && daily && a.provider === 'gemini' ? <>Daily quota resets at {until(reset)}</> : undefined} />
      )}
      {blocked && (
        <p className="text-[11.5px]" style={{ color: 'var(--warn)' }}>
          Usable again at {until(w.blocked_until ?? a.recovery_at!)}{a.recovery_estimated ? ' (estimate)' : ''}
        </p>
      )}
      {hit && (
        <p className="text-[11.5px]" style={{ color: 'var(--warn)' }}>
          {fmtAgo(hit.ts)}: {hit.dimension ? LIMIT_NAME[hit.dimension] ?? hit.dimension : 'provider'} limit
          {hit.limit ? ` (${fmtNum(hit.limit)})` : ''}.{hit.error_class === 'rate_limit_minute' ? ' Refilled.' : ''}
        </p>
      )}
    </div>
  )
}

const SHORT: Record<LiveWindow['dimension'], string> = { rpm: 'per minute', tpm: 'tokens per minute', rpd: 'daily requests', tpd: 'daily tokens' }

/** The headline of an account on the Overview: one thin bar with its percentage, or the plain count when the provider
 *  has not said the limit (an empty bar looks broken). A block says when the account is usable again. */
export function CompactMeter({ a, w, resetsAt }: { a: LiveAccount; w: W; resetsAt: string }) {
  const blockedUntil = w.blocked_until ?? a.recovery_at
  if (w.limit === null && !blockedUntil) {
    // The count of one model would disagree with the account's total on the same row, so only say what is missing.
    return <div className="muted text-xs" title="The provider has not reported a limit for this account, so there is no percentage to show.">Limit not reported by the provider</div>
  }
  const p = Math.min(100, Math.max(0, w.percent ?? (blockedUntil ? 100 : 0)))
  const color = blockedUntil || p >= 95 ? 'var(--bad)' : p >= 80 ? 'var(--warn)' : 'linear-gradient(90deg, var(--accent), var(--accent-2))'
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="muted truncate" title={DIM_LABEL[w.dimension]}>{SHORT[w.dimension]}</span>
        <span className="num shrink-0"><b>{Math.round(p)}%</b> <span className="muted">{w.limit ? `${fmtNum(w.used)} / ${fmtNum(w.limit)}` : ''}</span></span>
      </div>
      <div className="meter" role="meter" aria-label={`${DIM_LABEL[w.dimension]} of ${a.display_name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
        <span style={{ width: `${Math.max(p, p > 0 ? 1.5 : 0)}%`, background: color }} />
      </div>
      <div className="mt-1 truncate text-[11.5px]" style={blockedUntil ? { color: 'var(--warn)' } : undefined}>
        {blockedUntil ? `Usable again at ${fmtClock(blockedUntil)}` : <span className="muted">Resets at {fmtClock(w.resets_at ?? resetsAt)}</span>}
      </div>
    </div>
  )
}
