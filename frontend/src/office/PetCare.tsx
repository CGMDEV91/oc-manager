/** The care window: how the pet feels, and petting, treats, play and rest, each with its animation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '../components/modal'
import { PET_KINDS, type PetKind } from './petArt'
import { blocked, loadPet, minutes, petAction, STATUS, type PetAction, type PetAnimation, type PetState } from './petCare'
import { DURATION, drawStage, FLOOR, STAGE_H, STAGE_W } from './petStage'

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
  return { happy: 'Having a great day.', content: 'Pet it, give it a treat or play with it.', bored: 'It wants attention: play with it or pet it.',
    hungry: 'A treat would help.', tired: 'Let it rest, or it will fall asleep after a little more play.', sleeping: 'Sleeping.' }[s.status]
}

export function PetCare({ kind, name, reduced, onClose, onChange }: {
  kind: PetKind; name: string; reduced: boolean; onClose: () => void; onChange?: (s: PetState) => void
}) {
  const [state, setState] = useState<PetState | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const anim = useRef<{ name: PetAnimation; start: number } | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef<PetState | null>(null)
  const lastStroke = useRef(0)

  const show = useCallback((s: PetState) => { latest.current = s; setState(s); onChange?.(s) }, [onChange])
  useEffect(() => {
    let live = true
    const read = () => loadPet().then((s) => { if (live) show(s) }, (e: Error) => live && setError(e.message))
    read()
    const timer = setInterval(read, 30_000)
    return () => { live = false; clearInterval(timer) }
  }, [show])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    let frame = 0
    const paint = () => {
      const s = latest.current, now = performance.now(), a = anim.current
      drawStage(ctx, { kind, status: s?.status ?? null, asleep: !!s?.asleep, anim: a?.name ?? null, elapsed: a ? now - a.start : 0, t: now, reduced })
      frame = requestAnimationFrame(paint)
    }
    paint()
    return () => cancelAnimationFrame(frame)
  }, [kind, reduced])

  const run = async (action: PetAction) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const r = await petAction(action)
      anim.current = { name: r.animation, start: performance.now() }
      // The bars change when the animation is over, so the reaction is seen first.
      setTimeout(() => show(r.state), reduced ? 0 : Math.min(DURATION[r.animation], 1500))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** Moving the mouse over the pet strokes it, at most once every two seconds. */
  const stroke = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    const x = ((ev.clientX - r.left) * STAGE_W) / r.width, y = ((ev.clientY - r.top) * STAGE_H) / r.height
    const now = performance.now()
    const playing = anim.current && now - anim.current.start < DURATION[anim.current.name]
    if (Math.abs(x - STAGE_W / 2) < 13 && y > FLOOR - 20 && y < FLOOR + 2 && !playing && now - lastStroke.current > 2000) {
      lastStroke.current = now
      void run('pet')
    }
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

  return (
    <Modal label={`Look after ${name || species}`} title={name || species} subtitle={name ? species : 'Give it a name next to the Pet box in the Office'} onClose={onClose}
      footer={(
        <>
          {actions.map(({ action, label }) => (
            <button key={action} type="button" className={`btn ${action === 'play' || action === 'treat' ? 'btn-primary' : ''}`}
              disabled={!state || busy || !!blocked(action, state)} onClick={() => void run(action)}>{label}</button>
          ))}
        </>
      )}>
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-3xl">{status?.face ?? '…'}</span>
          <div>
            <div className="font-semibold">{status?.label ?? 'Loading'}</div>
            <div className="muted text-xs">
              {state ? hint(state) : ''}
            </div>
          </div>
        </div>
        <canvas ref={canvas} className="pet-stage" width={STAGE_W} height={STAGE_H} role="img"
          aria-label={`${name || species}, ${status?.label.toLowerCase() ?? 'loading'}`} onPointerMove={stroke} />
        {state && (
          <div className="grid gap-3 sm:grid-cols-2">
            {BARS.map((b) => <Bar key={b.key} label={b.label} value={state[b.key]} colour={b.colour} />)}
            <div>
              <div className="flex justify-between text-xs"><span className="font-semibold">Bond</span><span className="num muted">{state.bond} {state.bond === 1 ? 'day' : 'days'}</span></div>
              <div className="muted text-xs">One point for each day you look after it.</div>
            </div>
          </div>
        )}
        {state && (
          <p className="muted text-xs">
            Treats come from finished work: a finished turn, a skill or a recovered error. {state.treats_today} of {state.treats_per_day} earned
            today, {state.treats} of {state.treat_stock} kept. It never gets sick and nothing bad happens if you are away.
          </p>
        )}
        {reasons.map((r) => <p key={r} className="text-xs" role="status">{r}</p>)}
        {error && <p className="text-xs" role="alert" style={{ color: 'var(--danger, #e5484d)' }}>{error}</p>}
      </div>
    </Modal>
  )
}
