/** The care window: how the pet feels, and petting, treats, minigames and rest, each with its animation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '../components/modal'
import { PET_KINDS, type PetKind } from './petArt'
import { blocked, loadPet, minutes, petAction, STATUS, type PetAction, type PetAnimation, type PetState } from './petCare'
import { GAMES, gameResult, gameView, startGame, stepGame, type Game, type GameId, type Input } from './stage/games'
import { DURATION, drawView, onPet, STAGE_H, STAGE_W, type View } from './stage'
import { DemoPet } from './petDemo'
import { viewAt } from './stage/timeline'

const BARS: { key: 'mood' | 'energy' | 'fullness'; label: string; colour: string }[] = [
  { key: 'mood', label: 'Mood', colour: '#ff6f9c' },
  { key: 'energy', label: 'Energy', colour: '#ffc43d' },
  { key: 'fullness', label: 'Fullness', colour: '#5fbf6a' },
]

function Bar({ label, value, colour }: { label: string; value: number; colour: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="font-semibold">{label}</span><span className="num muted">{value}</span></div>
      <div className="pet-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <span style={{ width: `${value}%`, background: colour }} />
      </div>
    </div>
  )
}

function hint(s: PetState) {
  if (s.asleep) return s.wakes_in_s ? `Sleeping, awake in about ${minutes(s.wakes_in_s)} min. You can still pet it.` : 'Sleeping.'
  return { happy: 'Having a great day.', content: 'Pet it, give it a treat or play a game with it.', bored: 'It wants attention: play a game with it or pet it.',
    hungry: 'A treat would help.', tired: 'Let it rest, or it will fall asleep after a little more play.', sleeping: 'Sleeping.' }[s.status]
}

const KEYS: Record<string, Input['key']> = { ArrowLeft: 'left', ArrowRight: 'right', Enter: 'act', ' ': 'act' }

type Mode = 'care' | 'pick' | 'game'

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
      if (ctx && view.current) drawView(ctx, view.current)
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
    { action: 'treat', label: `Give treat (${state?.treats ?? 0})` },
    { action: 'play', label: 'Play' },
    state?.asleep ? { action: 'wake', label: 'Wake up' } : { action: 'rest', label: 'Rest' },
  ]
  const reasons = state ? [...new Set(actions.map((a) => blocked(a.action, state)).filter(Boolean))] : []

  const footer = mode === 'game'
    ? <button type="button" className="btn" onClick={stop}>Stop</button>
    : mode === 'pick'
      ? <button type="button" className="btn" onClick={() => setMode('care')}>Back</button>
      : actions.map(({ action, label }) => (
        <button key={action} type="button" className={`btn ${action === 'play' || action === 'treat' ? 'btn-primary' : ''}`}
          disabled={!state || busy || !!blocked(action, state)} onClick={() => (action === 'play' ? setMode('pick') : void run(action))}>{label}</button>
      ))

  return (
    <Modal label={`Look after ${name || species}`} title={name || species} subtitle={name ? species : 'Give it a name next to the Pet box in the Office'} onClose={onClose}
      footer={footer}>
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-3xl">{status?.face ?? '…'}</span>
          <div>
            <div className="font-semibold">{status?.label ?? 'Loading'}</div>
            <div className="muted text-xs">{state ? hint(state) : ''}</div>
          </div>
        </div>
        <canvas ref={canvas} className="pet-stage" width={STAGE_W} height={STAGE_H} role="img" tabIndex={mode === 'game' ? 0 : -1}
          aria-label={mode === 'game' ? `Game: ${gameHint}` : `${name || species}, ${status?.label.toLowerCase() ?? 'loading'}`}
          onPointerMove={stroke} onPointerLeave={() => { pointer.current = null }} onClick={click} onKeyDown={key} />
        {mode === 'game' && <p className="text-xs font-semibold" aria-live="polite">{gameHint}</p>}
        {mode === 'pick' && (
          <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Choose a game">
            {GAMES.map((g) => (
              <button key={g.id} type="button" className="pet-game" onClick={() => play(g.id)}>
                <span aria-hidden="true" className="text-2xl">{g.icon}</span>
                <span className="font-semibold">{g.title}</span>
                <span className="muted text-xs">{g.blurb}</span>
              </button>
            ))}
            <p className="muted text-xs sm:col-span-3">Each finished game is one play round: it lifts the mood and uses some energy. Stopping half way counts nothing.</p>
          </div>
        )}
        {demo && <p className="notice text-xs">Demo: a practice pet that lives only in this page. Nothing is saved, it starts with 20 treats, and you can wake it up at any time.</p>}
        {mode === 'care' && state && (
          <>
            {note && <p className="text-xs font-semibold" role="status">{note}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {BARS.map((b) => <Bar key={b.key} label={b.label} value={state[b.key]} colour={b.colour} />)}
              <div>
                <div className="flex justify-between text-xs"><span className="font-semibold">Bond</span><span className="num muted">{state.bond} {state.bond === 1 ? 'day' : 'days'}</span></div>
                <div className="muted text-xs">One point for each day you look after it.</div>
              </div>
            </div>
            <p className="muted text-xs">
              Treats come from finished work: a finished turn, a skill or a recovered error. {state.treats_today} of {state.treats_per_day} earned
              today, {state.treats} of {state.treat_stock} kept. It never gets sick and nothing bad happens if you are away.
            </p>
            {reasons.map((r) => <p key={r} className="text-xs" role="status">{r}</p>)}
          </>
        )}
        {error && <p className="text-xs" role="alert" style={{ color: 'var(--danger, #e5484d)' }}>{error}</p>}
      </div>
    </Modal>
  )
}
