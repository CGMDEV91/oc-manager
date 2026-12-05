/** Collapsed "Achievements" panel, plus a notice when one is unlocked while the page is open.
 *  The server counts the work (also with the page closed); Demo shows made-up progress. */
import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'

export type Achievement = { id: string; title: string; description: string; goal: number; value: number; unlocked_at: string | null }
export type Progress = { since: string | null; achievements: Achievement[] }

const REFRESH_MS = 10_000
const NOTICE_MS = 8000

/** Sample data over the real list: the early ones unlocked, the rest half way. */
const DEMO_UNLOCKED = new Set(['first_tool', 'first_skill', 'first_sub', 'finisher', 'survivor'])
export const demoProgress = (real: Progress): Progress => ({
  since: null,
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

export default function Achievements({ demo }: { demo: boolean }) {
  const [open, setOpen] = useState(false)
  const [real, setReal] = useState<Progress | null>(null)
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState<string[]>([])
  const known = useRef<Set<string> | null>(null)

  /** What was already unlocked when the page opened is never announced. */
  const receive = (p: Progress) => {
    if (!Array.isArray(p?.achievements)) return
    const unlocked = p.achievements.filter((a) => a.unlocked_at)
    const news = known.current ? unlocked.filter((a) => !known.current!.has(a.id)).map((a) => a.title) : []
    known.current = new Set(unlocked.map((a) => a.id))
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

  const reset = () => {
    if (!window.confirm('Erase all achievements and counters? This cannot be undone.')) return
    api<Progress>('/office/progress', 'DELETE').then((p) => { setError(''); setFresh([]); receive(p) }, () => setError('Could not reset the progress.'))
  }

  if (!real) return null
  const shown = demo ? demoProgress(real) : real
  const done = shown.achievements.filter((a) => a.unlocked_at).length

  return (
    <>
      {fresh.length > 0 && (
        <div role="status" className="card flex items-center gap-3" style={{ borderColor: 'var(--accent)' }}>
          <Medal on />
          <span className="min-w-0 break-words text-sm"><b>Achievement unlocked:</b> {fresh.join(', ')}</span>
        </div>
      )}
      <section className="card">
        <h2>
          <button type="button" aria-expanded={open} aria-controls="office-achievements" className="card-title flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
            <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
            Achievements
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
          {!demo && <button type="button" className="btn btn-sm mt-3" onClick={reset}>Reset progress</button>}
          {error && <p role="alert" className="mt-2 text-sm" style={{ color: 'var(--bad)' }}>{error}</p>}
        </div>}
      </section>
    </>
  )
}
