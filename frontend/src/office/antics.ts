/**
 * Funny moments while you wait. A director watches the same events as the characters and decides what to show on
 * top of them. It never moves anybody and never hides a real signal (permission, question and error bubbles are
 * drawn above it). Pure logic: the clock is passed in.
 */
import type { OfficeEvent } from './types'

export const ANTIC_T = {
  fire: 7000, grumble: 4000, celebrate: 2600, fireErrors: 3, errorWindow: 120_000, fireCooldown: 60_000,
  progress: 15_000, wave: 20_000, scribble: 5 * 60_000, cups: 5 * 60_000, cupEvery: 2 * 60_000, sweat: 10 * 60_000, worthCheering: 5000,
}

export type Moment = 'fire' | 'grumble' | 'celebrate'
const PRIORITY: Record<Moment, number> = { fire: 3, grumble: 2, celebrate: 1 }

type Mark = { busy: number | null; running: number | null; waiting: number | null; errors: number[]; burnt: number; now?: { kind: Moment; start: number } }

/** What to draw for one character. */
export type Look = {
  moment?: { kind: Moment; age: number }
  /** Coffee cups piling up on the desk during a very long turn. */
  cups: number
  sweat: boolean
  scribble: boolean
  progress: boolean
  wave: boolean
}
const CALM: Look = { cups: 0, sweat: false, scribble: false, progress: false, wave: false }

export class Antics {
  calm = false
  private readonly marks = new Map<string, Mark>()
  private now = 0

  tick(dt: number) { this.now += dt }

  event(ev: OfficeEvent) {
    if (ev.type === 'session.end') { this.marks.delete(ev.session); return }
    const m = this.mark(ev.session)
    switch (ev.type) {
      case 'busy':
        m.busy ??= this.now; m.waiting = null
        break
      case 'tool.start':
        m.busy ??= this.now; m.waiting = null
        m.running = /^(bash|shell|run|exec)/i.test(ev.tool ?? '') ? this.now : null
        break
      case 'tool.end':
        m.running = null
        break
      case 'wait.permission':
      case 'wait.question':
        m.waiting ??= this.now
        break
      case 'wait.done':
        m.waiting = null
        break
      case 'error':
        m.errors = [...m.errors.filter((t) => this.now - t < ANTIC_T.errorWindow), this.now]
        if (m.errors.length >= ANTIC_T.fireErrors && this.now >= m.burnt) {
          m.errors = []
          m.burnt = this.now + ANTIC_T.fireCooldown
          this.start(m, 'fire')
        } else if (ev.code === 429) this.start(m, 'grumble')
        if (!ev.retry) { m.busy = m.running = null }
        break
      case 'idle':
        if (m.busy !== null && this.now - m.busy >= ANTIC_T.worthCheering) this.start(m, 'celebrate')
        m.busy = m.running = m.waiting = null
        break
    }
  }

  /** The demo can pretend a turn has been going on for a while. */
  age(session: string, ms: number) {
    const m = this.mark(session)
    m.busy = (m.busy ?? this.now) - ms
  }

  of(session: string): Look {
    const m = this.marks.get(session)
    if (this.calm || !m) return CALM
    if (m.now && this.now - m.now.start >= ANTIC_T[m.now.kind]) m.now = undefined
    const busyFor = m.busy === null || m.waiting !== null ? 0 : this.now - m.busy
    return {
      moment: m.now && { kind: m.now.kind, age: this.now - m.now.start },
      cups: busyFor < ANTIC_T.cups ? 0 : Math.min(3, 1 + Math.floor((busyFor - ANTIC_T.cups) / ANTIC_T.cupEvery)),
      sweat: busyFor >= ANTIC_T.sweat,
      scribble: busyFor >= ANTIC_T.scribble && Math.floor(this.now / 6000) % 3 === 0,
      progress: m.running !== null && m.waiting === null && this.now - m.running >= ANTIC_T.progress,
      wave: m.waiting !== null && this.now - m.waiting >= ANTIC_T.wave,
    }
  }

  burning() { return [...this.marks.keys()].some((id) => this.of(id).moment?.kind === 'fire') }

  private mark(session: string) {
    let m = this.marks.get(session)
    if (!m) this.marks.set(session, (m = { busy: null, running: null, waiting: null, errors: [], burnt: 0 }))
    return m
  }

  private start(m: Mark, kind: Moment) {
    if (m.now && this.now - m.now.start < ANTIC_T[m.now.kind] && PRIORITY[m.now.kind] > PRIORITY[kind]) return
    m.now = { kind, start: this.now }
  }
}
