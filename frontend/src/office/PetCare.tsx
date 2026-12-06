/** The care window: how the pet feels, and petting, treats, minigames and rest, each with its animation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '../components/modal'
import { PET_KINDS, type PetKind } from './petArt'
import { blocked, loadPet, minutes, petAction, STATUS, type PetAction, type PetAnimation, type PetState } from './petCare'
import { GAMES, gameResult, gameView, startGame, stepGame, type Game, type GameId, type Input } from './stage/games'
import { DURATION, drawView, onPet, STAGE_H, STAGE_W, type Hud, type View } from './stage'
import { DemoPet } from './petDemo'
import { viewAt } from './stage/timeline'

const BARS: { key: 'mood' | 'energy' | 'fullness'; label: string }[] = [
  { key: 'mood', label: 'Mood' }, { key: 'energy', label: 'Energy' }, { key: 'fullness', label: 'Fullness' },
]

function hint(s: PetState) {
  if (s.asleep) return s.wakes_in_s ? `Sleeping, awake in about ${minutes(s.wakes_in_s)} min. You can still pet it.` : 'Sleeping.'
  return { happy: 'Having a great day.', content: 'Pet it, give it a treat or play a game.', bored: 'It wants attention: play a game or pet it.',
    hungry: 'A treat would help.', tired: 'Let it rest, or it falls asleep after a little more play.', sleeping: 'Sleeping.' }[s.status]
}

const KEYS: Record<string, Input['key']> = { ArrowLeft: 'left', ArrowRight: 'right', Enter: 'act', ' ': 'act' }

type Mode = 'care' | 'pick' | 'game'

const ICON: Record<PetAction, string> = { pet: '✋', treat: '🍪', play: '🎾', rest: '🌙', wake: '☀️' }

export function PetCare({ kind, name, reduced, demo = false, onClose, onChange }: {
  kind: PetKind; name: string; reduced: boolean; demo?: boolean; onClose: () => void; onChange?: (s: PetState) => void
}) {
  // In the Office demo a practice pet in the browser stands in for the real one.
  const practice = useRef<DemoPet | null>(null)
  if (demo && !practice.current) practice.current = new DemoPet()
  const source = useRef({
    load: () => (practice.current ? Promise.resolve(practice.current.state()) : loadPet()),
    act: (action: PetAction, game?: GameId) => {
      if (!practice.current) return petAction(action, game)
      try { return Promise.resolve(practice.current.act(action, game)) } catch (e) { return Promise.reject(e) }
    },
  }).current
  const [state, setState] = useState<PetState | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<Mode>('care')
  const [gameHint, setGameHint] = useState('')
  const anim = useRef<{ name: PetAnimation; start: number } | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef<PetState | null>(null)
  const lastStroke = useRef(0)
  const game = useRef<Game | null>(null)
  const inputs = useRef<Input[]>([])
  const view = useRef<View | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const hud = useRef<Hud | undefined>(undefined)

  const show = useCallback((s: PetState) => { latest.current = s; setState(s); onChange?.(s) }, [onChange])
  useEffect(() => {
    let live = true
    const read = () => source.load().then((s) => { if (live) show(s) }, (e: Error) => live && setError(e.message))
    read()
    const timer = setInterval(read, 30_000)
    return () => { live = false; clearInterval(timer) }
  }, [show, source])

  const finish = useRef<(g: Game) => void>(() => {})

  // One loop for everything: the pet's animations and, while one runs, the minigame.
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d') ?? null
    let frame = 0, last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - last))
      last = now
      const s = latest.current, base = { kind, status: s?.status ?? null, hour: new Date().getHours(), t: now }
      const g = game.current
      if (g) {
        const queued = inputs.current.splice(0)
        stepGame(g, dt, queued[0] ?? {})
        for (const input of queued.slice(1)) stepGame(g, 0, input)
        const v = gameView(g, base)
        if (pointer.current) v.props = [...v.props, { k: 'hand', ...pointer.current }]
        view.current = v
        setGameHint((h) => (h === v.hint ? h : v.hint))
        if (g.done) { game.current = null; finish.current(g) }
      } else {
        const a = anim.current
        view.current = viewAt({ ...base, asleep: !!s?.asleep, anim: a?.name ?? null, elapsed: a ? now - a.start : 0, reduced, pointer: pointer.current })
      }
      if (ctx && view.current) drawView(ctx, view.current, hud.current)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [kind, reduced])

  const run = async (action: PetAction, gameId?: GameId) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const r = await source.act(action, gameId)
      // After a minigame only the exhausted fall asleep is worth showing; the game was the play.
      if (!gameId || r.animation === 'exhausted') anim.current = { name: r.animation, start: performance.now() }
      // The bars change when the animation is over, so the reaction is seen first.
      setTimeout(() => show(r.state), reduced || gameId ? 0 : Math.min(DURATION[r.animation], 1500))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // A message from the last game or action stays on the screen for a few seconds.
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(''), 6000)
    return () => clearTimeout(timer)
  }, [note])

  finish.current = (g: Game) => {
    setMode('care')
    setNote(gameResult(g))
    void run('play', g.id)
  }

  const play = (id: GameId) => {
    const s = latest.current
    inputs.current = []
    anim.current = null
    game.current = startGame(id, { seed: Date.now(), tired: !!s && (s.status === 'tired' || s.energy < 30), reduced })
    setNote('')
    setMode('game')
    requestAnimationFrame(() => canvas.current?.focus())
  }
  const stop = () => { game.current = null; inputs.current = []; setMode('care'); setNote('Game stopped. It did not count as a play round.') }

  const stagePoint = (ev: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    if (!r.width || !r.height) return null
    return { x: ((ev.clientX - r.left) * STAGE_W) / r.width, y: ((ev.clientY - r.top) * STAGE_H) / r.height }
  }

  /** On the stage the mouse pointer is the hand. Moving it over the pet strokes it, at most once every two seconds. */
  const stroke = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const at = stagePoint(ev), v = view.current
    pointer.current = at
    const over = mode === 'care' && !!at && !!v && onPet(v, at.x, at.y)
    if (!over) return
    const now = performance.now()
    const playing = anim.current && now - anim.current.start < DURATION[anim.current.name]
    if (!playing && !busy && now - lastStroke.current > 2000) {
      lastStroke.current = now
      void run('pet')
    }
  }
  const click = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const at = stagePoint(ev)
    if (mode === 'game' && at) inputs.current.push({ click: at })
  }
  const key = (ev: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (mode !== 'game') return
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); return }
    const k = KEYS[ev.key]
    if (k) { ev.preventDefault(); inputs.current.push({ key: k }) }
  }

  const species = PET_KINDS.find((k) => k.value === kind)?.label ?? 'Pet'
  const status = state ? STATUS[state.status] : null
  const actions: { action: PetAction; label: string }[] = [
    { action: 'pet', label: 'Pet' },
    { action: 'treat', label: 'Treat' },
    { action: 'play', label: 'Play' },
    state?.asleep ? { action: 'wake', label: 'Wake up' } : { action: 'rest', label: 'Rest' },
  ]
  const reasons = state ? [...new Set(actions.map((a) => blocked(a.action, state)).filter(Boolean))] : []

  const line = error || (mode === 'game' ? gameHint : mode === 'pick' ? 'Choose a game. A finished game is one play round.' : note || (state ? [hint(state), ...reasons].join(' ') : 'Loading'))
  hud.current = state ? {
    name: name || species, status: status?.label ?? '', mood: state.mood, energy: state.energy, fullness: state.fullness,
    treats: state.treats, bond: state.bond, line, alert: !!error,
  } : { name: name || species, status: '', mood: 0, energy: 0, fullness: 0, treats: 0, bond: 0, line, alert: !!error }

  const buttons = mode === 'game'
    ? <button type="button" className="pet-pad" onClick={stop}><span aria-hidden="true">■</span>Stop</button>
    : mode === 'pick'
      ? <>
        {GAMES.map((g) => (
          <button key={g.id} type="button" className="pet-pad pet-pad-main" title={g.blurb} onClick={() => play(g.id)}>
            <span aria-hidden="true">{g.icon}</span>{g.title}
          </button>
        ))}
        <button type="button" className="pet-pad" onClick={() => setMode('care')}><span aria-hidden="true">◀</span>Back</button>
      </>
      : actions.map(({ action, label }) => {
        const why = state ? blocked(action, state) : ''
        return (
          <button key={action} type="button" className={`pet-pad ${action === 'play' || action === 'treat' ? 'pet-pad-main' : ''}`} title={why || undefined}
            disabled={!state || busy || !!why} onClick={() => (action === 'play' ? setMode('pick') : void run(action))}>
            <span aria-hidden="true">{ICON[action]}</span>{label}
          </button>
        )
      })

  return (
    <Modal label={`Look after ${name || species}`} title={name || species} subtitle={name ? species : 'Give it a name next to the Pet box in the Office'} onClose={onClose}
      className="pet-console">
      <div className="pet-screen">
        <canvas ref={canvas} className="pet-stage" width={STAGE_W} height={STAGE_H} role="img" tabIndex={mode === 'game' ? 0 : -1}
          aria-label={mode === 'game' ? `Game: ${gameHint}` : `${name || species}, ${status?.label.toLowerCase() ?? 'loading'}`}
          onPointerMove={stroke} onPointerLeave={() => { pointer.current = null }} onClick={click} onKeyDown={key} />
      </div>
      {/* The same numbers as on the screen, for screen readers. */}
      <div className="sr-only">
        {status && <span>{status.label}</span>}
        {state && BARS.map((b) => <span key={b.key} role="meter" aria-label={b.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={state[b.key]}>{b.label} {state[b.key]}</span>)}
        {state && <span>{state.treats} treats, bond {state.bond} {state.bond === 1 ? 'day' : 'days'}</span>}
        <span aria-live="polite" role={error ? 'alert' : 'status'}>{line}</span>
      </div>
      <div className="pet-pads" role="group" aria-label={mode === 'pick' ? 'Choose a game' : 'Actions'}>{buttons}</div>
      {demo && <p className="muted pet-demo text-xs">Demo: a practice pet that lives only in this page. Nothing is saved.</p>}
    </Modal>
  )
}
