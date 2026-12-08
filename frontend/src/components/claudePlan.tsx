/** The usage limits of the user's Claude plan, as Claude Code's status line reported them last: the share used of the
 *  current 5-hour session and of the week, and when each resets. Shown like Claude's own usage screen. */
import { useLoad } from '../hooks/useLoad'
import { Card, fmtDuration, toDate, useNow } from './ui'

export type PlanWindow = { used_percentage: number; resets_at?: number }
export type PlanLimits = { five_hour?: PlanWindow; seven_day?: PlanWindow; at: string }

const ROWS = [['five_hour', 'Current session'], ['seven_day', 'This week']] as const

/** "Resets at 2:50 PM" today, "Resets Sunday 5:00 PM" later on. Past it: the share shown is from before the reset. */
export function resetText(at: number | undefined, now: number) {
  if (!at) return 'Reset time unknown'
  const when = new Date(at * 1000)
  if (when.getTime() <= now) return 'Has reset since: read it again in Claude Code'
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const sameDay = new Date(now).toDateString() === when.toDateString()
  return sameDay ? `Resets at ${time}` : `Resets ${when.toLocaleDateString('en-US', { weekday: 'long' })} ${time}`
}

const ageText = (ms: number) => (ms < 60_000 ? 'just now' : `${fmtDuration(ms)} ago`)

export function PlanMeters({ limits }: { limits: PlanLimits }) {
  const now = useNow(30000)
  const rows = ROWS.filter(([k]) => limits[k])
  return (
    <div className="space-y-3.5">
      {rows.map(([k, label]) => {
        const w = limits[k]!, p = Math.min(100, Math.max(0, w.used_percentage))
        const color = p >= 95 ? 'var(--bad)' : p >= 80 ? 'var(--warn)' : 'linear-gradient(90deg, var(--accent), var(--accent-2))'
        return (
          <div key={k}>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
              <span className="font-medium">{label}</span>
              <span className="num muted text-xs"><b className="text-[var(--ink)]">{Math.round(p)}%</b> used</span>
            </div>
            <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
              <span style={{ width: `${Math.max(p, p > 0 ? 1.5 : 0)}%`, background: color }} />
            </div>
            <div className="muted mt-1 text-[11.5px]">{resetText(w.resets_at, now)}</div>
          </div>
        )
      })}
      <p className="muted text-[11.5px]">Read {ageText(now - toDate(limits.at).getTime())} from the status line of your Claude Code.</p>
    </div>
  )
}

/** On the Usage page, once the status line has sent something. */
export function ClaudePlanCard() {
  const { data } = useLoad<PlanLimits | null>('/office/claude-limits', 30000)
  if (!data || (!data.five_hour && !data.seven_day)) return null
  return (
    <Card title="Your Claude plan" subtitle="Usage limits of your Claude subscription, as Claude Code reports them">
      <PlanMeters limits={data} />
    </Card>
  )
}
