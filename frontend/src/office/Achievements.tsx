/** Collapsed "Achievements and levels" panel, plus a notice for what is earned while the page is open.
 *  The server counts the work (also with the page closed); Demo shows made-up progress. */
import { useAccordion } from '../components/accordion'
import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { REWARDS } from './unlocks'
import type { Week } from './week'
import { ask } from '../components/confirm'

export type Achievement = { id: string; title: string; description: string; goal: number; value: number; unlocked_at: string | null }
export type AgentLevel = { agent: string; xp: number; level: number; floor: number; next: number }
export type Progress = { since: string | null; achievements: Achievement[]; agents?: AgentLevel[]; week?: Week }

const REFRESH_MS = 10_000
const NOTICE_MS = 8000

/** Sample data over the real list: the early ones unlocked, the rest half way. */
const DEMO_UNLOCKED = new Set(['first_tool', 'first_skill', 'first_sub', 'finisher', 'survivor'])
const DEMO_LEVELS: AgentLevel[] = [
  { agent: 'build', xp: 320, level: 4, floor: 300, next: 500 },
  { agent: 'plan', xp: 90, level: 2, floor: 50, next: 150 },
  { agent: 'review', xp: 20, level: 1, floor: 0, next: 50 },
]
export const demoProgress = (real: Progress): Progress => ({
  since: null,
  agents: DEMO_LEVELS,
  week: {
    from: '2026-01-05', to: '2026-01-11', tools: 214, skills: 9, subagents: 12, turns: 47, active_days: 5,
    agents: [
      { agent: 'build', xp: 320, tools: 150, skills: 5, subagents: 10, turns: 30, active_days: 5 },
      { agent: 'plan', xp: 90, tools: 50, skills: 3, subagents: 2, turns: 7, active_days: 3 },
      { agent: 'review', xp: 20, tools: 14, skills: 1, subagents: 0, turns: 1, active_days: 1 },
    ], favourites: [{ tool: 'read', count: 88 }], achievements: ['First steps', 'Delegator', 'Finisher'],
  },
  achievements: real.achievements.map((a) => (DEMO_UNLOCKED.has(a.id)
    ? { ...a, value: a.goal, unlocked_at: 'demo' }
    : { ...a, value: Math.floor(a.goal / 2), unlocked_at: null })),
})

/** 8x8 pixel medal, original art. Grey while locked. */
function Medal({ on }: { on: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 8 8" width="32" height="32" shapeRendering="crispEdges" className="shrink-0" style={{ opacity: on ? 1 : 0.35 }}>
      <path d="M1 0h2v3H1zM5 0h2v3H5z" fill={on ? '#e0525f' : '#8a8fa3'} />
      <path d="M2 2h4v1h1v4H6v1H2V7H1V3h1z" fill={on ? '#f2c14e' : '#6d7287'} />
      <path d="M3 4h2v2H3z" fill={on ? '#fff3c4' : '#9aa0b5'} />
    </svg>
  )
}

export const levelOf = (progress: Progress | null, agent: string) => progress?.agents?.find((a) => a.agent === agent)
export const topLevel = (progress: Progress | null) => Math.max(1, ...(progress?.agents ?? []).map((a) => a.level))

/** The progress kept by the server, refreshed now and then, and what is new since the page opened. */
export function useProgress() {
  const [real, setReal] = useState<Progress | null>(null)
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState<string[]>([])
  const known = useRef<Set<string> | null>(null)
  const levels = useRef<Map<string, number> | null>(null)

  /** What was already unlocked when the page opened is never announced. */
  const receive = (p: Progress) => {
    if (!Array.isArray(p?.achievements)) return
    const unlocked = p.achievements.filter((a) => a.unlocked_at)
    const news = known.current ? unlocked.filter((a) => !known.current!.has(a.id)).map((a) => `Achievement unlocked: ${a.title}`) : []
    for (const a of p.agents ?? []) {
      if (levels.current && a.level > (levels.current.get(a.agent) ?? 1)) news.push(`${a.agent} reached level ${a.level}`)
    }
    known.current = new Set(unlocked.map((a) => a.id))
    levels.current = new Map((p.agents ?? []).map((a) => [a.agent, a.level]))
    if (news.length) setFresh(news)
    setReal(p)
  }
  useEffect(() => {
    const load = () => { api<Progress>('/office/progress').then(receive, () => undefined) }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!fresh.length) return
    const timer = setTimeout(() => setFresh([]), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [fresh])

  const reset = async () => {
    if (!(await ask({ title: 'Erase all progress?', message: 'All achievements, levels and counters are erased. This cannot be undone.', confirm: 'Erase', danger: true }))) return
    api<Progress>('/office/progress', 'DELETE').then((p) => { setError(''); setFresh([]); receive(p) }, () => setError('Could not reset the progress.'))
  }

  return { real, error, fresh, reset }
}

export default function Achievements({ demo, progress: { real, error, fresh, reset } }: { demo: boolean; progress: ReturnType<typeof useProgress> }) {
  const [open, setOpen] = useAccordion()
  if (!real) return null
  const shown = demo ? demoProgress(real) : real
  const done = shown.achievements.filter((a) => a.unlocked_at).length

  return (
    <>
      {fresh.length > 0 && (
        <div role="status" className="card flex items-center gap-3" style={{ borderColor: 'var(--accent)' }}>
          <Medal on />
          <span className="min-w-0 break-words text-sm font-semibold">{fresh.join(' · ')}</span>
        </div>
      )}
      <section className="card">
        <h2>
          <button type="button" aria-expanded={open} aria-controls="office-achievements" className="card-title flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
            <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
            Achievements and levels
            <span className="muted ml-auto text-xs font-normal">{done} of {shown.achievements.length}</span>
          </button>
        </h2>
        {open && <div id="office-achievements" className="mt-3">
          <p className="muted mb-3 text-xs">
            {demo ? 'Demo: example data, not your progress.'
              : shown.since ? `Counted on your server since ${shown.since}, also while this page is closed.`
                : 'Nothing counted yet. Use OpenCode and your first one will show up.'}
          </p>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.achievements.map((a) => (
              <li key={a.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-[var(--border)] p-3">
                <Medal on={!!a.unlocked_at} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{a.title}</div>
                  <div className="muted text-xs">{a.description}</div>
                  <div className="num text-xs">{a.unlocked_at ? 'Unlocked' : `${a.value.toLocaleString('en-US')} of ${a.goal.toLocaleString('en-US')}`}</div>
                </div>
              </li>
            ))}
          </ul>
          <h3 className="eyebrow mb-2 mt-4">Levels</h3>
          <p className="muted mb-2 text-xs">Tools give 1 XP, subagents 2, skills 3 and finished turns 5. Tokens give none.</p>
          {shown.agents?.length ? (
            <ul aria-label="Agent levels" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.agents.map((a) => (
                <li key={a.agent} className="min-w-0 rounded-xl border border-[var(--border)] p-3">
                  <div className="flex justify-between gap-2 text-sm font-semibold"><span className="min-w-0 break-words">{a.agent}</span><span className="shrink-0">Level {a.level}</span></div>
                  <progress className="my-1 block w-full" style={{ accentColor: 'var(--accent)' }} aria-label={`${a.agent} experience`} max={a.next - a.floor} value={a.xp - a.floor} />
                  <div className="num muted text-xs">{a.xp.toLocaleString('en-US')} of {a.next.toLocaleString('en-US')} XP</div>
                </li>
              ))}
            </ul>
          ) : <p className="muted text-xs">No agent has experience yet.</p>}
          <h3 className="eyebrow mb-2 mt-4">Rewards</h3>
          <p className="muted mb-2 text-xs">Hair and accessories unlock for the agent that reaches the level, rooms when any agent does.</p>
          <ul aria-label="Rewards" className="flex flex-wrap gap-2">
            {REWARDS.map((r) => <li key={r.value} className="chip">Level {r.level}: {r.label}</li>)}
          </ul>
          {!demo && <button type="button" className="btn btn-sm mt-3" onClick={reset}>Reset progress</button>}
          {error && <p role="alert" className="mt-2 text-sm" style={{ color: 'var(--bad)' }}>{error}</p>}
        </div>}
      </section>
    </>
  )
}
