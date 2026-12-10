/** The usage limits of the user's Claude or ChatGPT plan, as Claude Code's status line (or the Codex hook) reported
 *  them last: the share used of the short window (the 5-hour session) and of the long one (the week), and when each
 *  resets. Shown like Claude's own usage screen. */
import type { ReactNode } from 'react'
import { useLoad } from '../hooks/useLoad'
import { Card, fmtDuration, toDate, useNow } from './ui'

export type PlanWindow = { used_percentage: number; resets_at?: number; window_minutes?: number }
export type PlanApp = 'claude-code' | 'codex'
export type PlanProblem = 'no-login' | 'expired' | 'refused'
export type PlanSide = 'wsl' | 'windows' | 'linux' | 'mac'
export type PlanLimits = { five_hour?: PlanWindow; seven_day?: PlanWindow; at: string; account?: string; problem?: PlanProblem; side?: PlanSide | null }
export const SIDE_NAMES: Record<PlanSide, string> = { wsl: 'WSL', windows: 'Windows', linux: 'Linux', mac: 'macOS' }
const where = (side?: PlanSide | null) => (side ? ` in ${SIDE_NAMES[side]}` : ' on this computer')

/** Why the figures are not fresh: the runner reads the login of Claude Code in a terminal, not the desktop app's. */
export function problemText(problem: PlanProblem, account?: string, side?: PlanSide | null) {
  const who = account ? ` (${account})` : '', at = where(side)
  const lead = problem === 'no-login' ? `Claude Code is not logged in${at}`
    : problem === 'expired' ? `The login of Claude Code${at} has expired${who}`
      : `Anthropic refused the login of Claude Code${at}${who}`
  return `${lead}: run claude in a terminal there to renew it, or /login to switch account (the desktop app keeps its own login).`
}

const ROWS = [['five_hour', 'Current session'], ['seven_day', 'This week']] as const
/** Where the figures shown were read: Claude Code's login (or its status line) and Codex's session files, on which side. */
export function sourceText(app: PlanApp, side?: PlanSide | null) {
  return app === 'codex' ? `the session files of your Codex${side ? ` in ${SIDE_NAMES[side]}` : ''}`
    : `the login of Claude Code${where(side)}`
}

/** What a window is called: by its length when the app says it (Codex), else the usual names. */
export function windowLabel(key: 'five_hour' | 'seven_day', w: PlanWindow) {
  const m = w.window_minutes
  if (!m) return ROWS.find(([k]) => k === key)![1]
  if (m % 1440 === 0) return m === 10080 ? 'This week' : `${m / 1440}-day window`
  return m % 60 === 0 ? `${m / 60}-hour session` : `${m}-minute window`
}

/** "Resets at 2:50 PM" today, "Resets Sunday 5:00 PM" later on. Past it: the share shown is from before the reset. */
export function resetText(at: number | undefined, now: number) {
  if (!at) return 'Reset time unknown'
  const when = new Date(at * 1000)
  if (when.getTime() <= now) return 'Has reset since: the new figure comes within a few minutes'
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const sameDay = new Date(now).toDateString() === when.toDateString()
  return sameDay ? `Resets at ${time}` : `Resets ${when.toLocaleDateString('en-US', { weekday: 'long' })} ${time}`
}

const ageText = (ms: number) => (ms < 60_000 ? 'just now' : `${fmtDuration(ms)} ago`)

export function PlanMeters({ limits, app = 'claude-code' }: { limits: PlanLimits; app?: PlanApp }) {
  const now = useNow(30000)
  const rows = ROWS.filter(([k]) => limits[k])
  return (
    <div className="space-y-3.5">
      {rows.map(([k]) => {
        const w = limits[k]!, label = windowLabel(k, w), p = Math.min(100, Math.max(0, w.used_percentage))
        const color = p >= 95 ? 'var(--bad)' : p >= 80 ? 'var(--warn)' : 'linear-gradient(90deg, var(--accent), var(--accent-2))'
        return (
          <div key={k}>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
              <span className="font-medium">{label}</span>
              <span className="num muted text-xs"><b className="text-[var(--ink)]">{Math.round(p)}%</b> used · {Math.round(100 - p)}% left</span>
            </div>
            <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
              <span style={{ width: `${Math.max(p, p > 0 ? 1.5 : 0)}%`, background: color }} />
            </div>
            <div className="muted mt-1 text-[11.5px]">{resetText(w.resets_at, now)}</div>
          </div>
        )
      })}
      {app === 'claude-code' && limits.problem && (
        <p role="status" className="text-[11.5px] text-[var(--warn)]">{problemText(limits.problem, limits.account, limits.side)}{rows.length ? ' The figures above are from before.' : ''}</p>
      )}
      {limits.at && (
        <p className="muted text-[11.5px]">Read {ageText(now - toDate(limits.at).getTime())} from {sourceText(app, limits.side)}{limits.account ? ` for ${limits.account}` : ''}.</p>
      )}
    </div>
  )
}

/** The plan's limits once the status line (or the Codex hook) has sent them; null before that (or with no plan). */
export function usePlanLimits(app: PlanApp = 'claude-code') {
  const { data } = useLoad<PlanLimits | null>(app === 'codex' ? '/office/codex-limits' : '/office/claude-limits', 30000)
  return data && (data.five_hour || data.seven_day) ? data : null
}

/** "Session 21% · week 45%", for a summary line. */
export const planShort = (l: PlanLimits) => [l.five_hour && `session ${Math.round(l.five_hour.used_percentage)}%`,
  l.seven_day && `week ${Math.round(l.seven_day.used_percentage)}%`].filter(Boolean).join(' · ')

/** How a thin row shows one window on the Overview: label, bar, % and when it resets. */
export function PlanBars({ limits, app = 'claude-code' }: { limits: PlanLimits; app?: PlanApp }) {
  const now = useNow(30000)
  return (
    <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
      {ROWS.filter(([k]) => limits[k]).map(([k]) => {
        const w = limits[k]!, label = windowLabel(k, w), p = Math.min(100, Math.max(0, w.used_percentage))
        const color = p >= 95 ? 'var(--bad)' : p >= 80 ? 'var(--warn)' : 'linear-gradient(90deg, var(--accent), var(--accent-2))'
        return (
          <div key={`${app}-${k}`} className="min-w-0">
            <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate font-medium">{label}</span>
              <span className="num shrink-0 text-xs"><b>{Math.round(p)}%</b> <span className="muted">used</span></span>
            </div>
            <div className="meter" role="meter" aria-label={`${label}, ${app === 'codex' ? 'Codex' : 'Claude'}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
              <span style={{ width: `${Math.max(p, p > 0 ? 1.5 : 0)}%`, background: color }} />
            </div>
            <div className="muted mt-1 truncate text-[11.5px]">{resetText(w.resets_at, now)}</div>
          </div>
        )
      })}
    </div>
  )
}

/** On the Usage page: the Codex limits, or how to get them. */
export function CodexPlanCard({ limits, action }: { limits: PlanLimits | null; action?: ReactNode }) {
  return (
    <Card title="Your ChatGPT plan" subtitle="Usage limits of your ChatGPT subscription, as your own Codex reports them" action={action}>
      {limits ? <PlanMeters limits={limits} app="codex" /> : (
        <p className="muted text-sm">Not reported yet. Run <code>och codex office install</code>, review the hooks once with <code>/hooks</code> in
          Codex and use it: the share used of your windows shows here.</p>
      )}
    </Card>
  )
}

/** On the Usage page: the limits, or how to get them. */
export function ClaudePlanCard({ limits, action }: { limits: PlanLimits | null; action?: ReactNode }) {
  return (
    <Card title="Your Claude plan" subtitle="Usage limits of your Claude subscription, as Claude Code itself reports them" action={action}>
      {limits ? <PlanMeters limits={limits} /> : (
        <p className="muted text-sm">Not reported yet. Run <code>och claude limits install</code>, then use Claude Code in a project
          folder you trust: the share used of your session and of your week shows here, as in Claude.</p>
      )}
    </Card>
  )
}
