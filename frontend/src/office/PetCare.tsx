/** The care window, a small handheld console: the screen shows the pet, its status and a line of text; the buttons are
 *  under it. Petting, treats, minigames, tricks, walks, a shop, growing up, a photo button and rest. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '../components/modal'
import { PET_KINDS, type PetKind } from './petArt'
import { blocked, loadPet, minutes, petAction, STATUS, type PetAction, type PetAnimation, type PetReply, type PetState } from './petCare'
import { practicePet, type DemoPet } from './petDemo'
import { FOODS, ITEMS, itemLabel, MILESTONES, PLACE_LABEL, SLOTS, STAGE_LABEL, TRICKS, type Slot } from './petShop'
import { playPet, unlockAudio, type PetCue, type SoundPrefs } from './sounds'
import { itemThumb } from './stage/thumbs'
import { DURATION, drawView, GROWTH, paint, sceneTheme, setPetStyle, spotAt, STAGE_H, STAGE_W, type Detail, type Hud, type View } from './stage'
import { GAMES, gameResult, gameScore, gameView, startGame, stepGame, type Game, type GameId, type Input } from './stage/games'
import { recognise, type Point } from './stage/gesture'
import { viewAt } from './stage/timeline'

const BARS: { key: 'mood' | 'energy' | 'fullness'; label: string }[] = [
  { key: 'mood', label: 'Mood' }, { key: 'energy', label: 'Energy' }, { key: 'fullness', label: 'Fullness' },
]

function hint(s: PetState) {
  if (s.asleep) {
    const wake = s.wakes_in_s ? `Sleeping, awake in about ${minutes(s.wakes_in_s)} min.` : 'Sleeping.'
    return `${wake}${s.tucked ? ' Tucked in.' : ''}${s.lullaby ? ` The team's work gave it +${s.lullaby}.` : ''}`
  }
  return { happy: 'Having a great day.', content: 'Pet it, give it a treat or play a game.', bored: 'It wants attention: play a game or pet it.',
    hungry: 'A treat would help.', tired: 'Let it rest, or it falls asleep after a little more play.', sleeping: 'Sleeping.' }[s.status]
}

const KEYS: Record<string, Input['key']> = { ArrowLeft: 'left', ArrowRight: 'right', Enter: 'act', ' ': 'act' }
const ICON: Record<string, string> = {
  pet: '✋', treat: '🍪', play: '🎾', rest: '🌙', wake: '☀️', tuck: '🛏️', milk: '🥛', outing: '🌳', shop: '🛍️', grow: '🌱', tricks: '🎓', back: '◀', stop: '■',
}

type Mode = 'care' | 'play' | 'food' | 'tricks' | 'shop' | 'grow' | 'game'
type Playing = { name: PetAnimation; start: number; detail?: Detail }
type Opts = { game?: GameId; score?: number; option?: string }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const foodLabel = (id: string) => FOODS.find((f) => f.id === id)?.label ?? id
const trickLabel = (id: string) => TRICKS.find((t) => t.id === id)?.label ?? id
const lookOf = (s: PetState) => s.looks[s.stage] ?? (s.stage === 'adult' ? s.looks.young : undefined)

/** The picture of an item in the shop: the pet wearing it, rendered with the stage art. */
function Thumb({ kind, slot, id }: { kind: PetKind; slot: Slot; id: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const r = itemThumb(kind, slot, id)
  useEffect(() => { const ctx = ref.current?.getContext('2d'); if (ctx) paint(ctx, r) }, [r])
  return <canvas ref={ref} aria-hidden="true" width={r.w} height={r.h} className={`pet-thumb ${slot === 'room' ? 'pet-thumb-wide' : ''}`} />
}

export function PetCare({ kind, name, reduced, demo = false, sound, scene, onClose, onChange }: {
  kind: PetKind; name: string; reduced: boolean; demo?: boolean; sound?: SoundPrefs
  /** The office scene: the pet is shown in the same place. */
  scene?: { id: string; palette: Parameters<typeof sceneTheme>[1] }
  onClose: () => void; onChange?: (s: PetState) => void
}) {
  // In the Office demo a practice pet in the browser stands in for the real one.
  const practice = useRef<DemoPet | null>(null)
  if (demo && !practice.current) practice.current = practicePet()
  const source = useRef({
    load: () => (practice.current ? Promise.resolve(practice.current.state()) : loadPet()),
    act: (action: PetAction, o: Opts = {}): Promise<PetReply> => {
      if (!practice.current) return petAction(action, o)
      try { return Promise.resolve(practice.current.act(action, o)) } catch (e) { return Promise.reject(e) }
    },
  }).current
  const [state, setState] = useState<PetState | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<Mode>('care')
  const [gameHint, setGameHint] = useState('')
  const [shopSlot, setShopSlot] = useState<Slot>('hat')
  const [shopPick, setShopPick] = useState('')
  const [growLook, setGrowLook] = useState<'a' | 'b'>('a')
  const anim = useRef<Playing | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef<PetState | null>(null)
  const lastStroke = useRef(0)
  const game = useRef<Game | null>(null)
  const inputs = useRef<Input[]>([])
  const view = useRef<View | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const hud = useRef<Hud | undefined>(undefined)
  const drawing = useRef<Point[] | null>(null)
  const cheerSeen = useRef<number | null | undefined>(undefined)
  const levelSeen = useRef<number | null | undefined>(undefined)
  const lullabyUntil = useRef(0)
  const volume = useRef(0)
  volume.current = sound?.on ? sound.volume : 0
  const sfx = useCallback((cue: PetCue) => playPet(cue, volume.current), [])

  const show = useCallback((s: PetState) => { latest.current = s; setState(s); onChange?.(s) }, [onChange])

  // In the shop the chosen item is tried on, before it is bought.
  const preview = (s: PetState) => {
    const it = mode === 'shop' && ITEMS.find((i) => i.id === shopPick)
    return it ? { ...s.wearing, [it.slot]: it.id } : s.wearing
  }
  // How it looks: its size for its age, its second look and what it wears, for the stage.
  useEffect(() => {
    if (!state) return
    const next = mode === 'grow' ? state.can_grow ?? state.stage : state.stage
    setPetStyle({ kind, grow: GROWTH[next], alt: (mode === 'grow' ? growLook : lookOf(state)) === 'b', wear: { ...preview(state), room: scene ? sceneTheme(scene.id, scene.palette) : undefined } })
  }, [state, kind, mode, growLook, shopPick, scene])

  useEffect(() => {
    let live = true
    const read = () => source.load().then((s) => {
      if (!live) return
      // The team's finished work cheers it on, or is a lullaby while it sleeps. The first read only sets the baseline.
      const at = s.cheer?.at ?? null
      if (cheerSeen.current === undefined) cheerSeen.current = at
      else if (at !== null && at !== cheerSeen.current && s.cheer) {
        cheerSeen.current = at
        if (s.asleep) { lullabyUntil.current = performance.now() + 6000; setNote('Your team finished a turn: a lullaby for the sleeper.') }
        else if (!game.current) {
          anim.current = { name: s.cheer.kind === 'recovered' ? 'dance' : 'cheer', start: performance.now() }
          setNote(s.cheer.kind === 'recovered' ? 'Your team recovered from an error!' : 'Your team finished a turn!')
        }
        sfx('cheer')
      }
      // A new level from the team's work: a dance and the stars it gave.
      const up = s.level_up?.at ?? null
      if (levelSeen.current === undefined) levelSeen.current = up
      else if (up !== null && up !== levelSeen.current && s.level_up) {
        levelSeen.current = up
        if (!s.asleep && !game.current) anim.current = { name: 'dance', start: performance.now() }
        setNote(`Level ${s.level_up.level}! Your agents' work taught it a lot: +${s.level_up.stars} stars.`)
        sfx('grow')
      }
      show(s)
    }, (e: Error) => live && setError(e.message))
    read()
    const timer = setInterval(read, 10_000)
    return () => { live = false; clearInterval(timer) }
  }, [show, source, sfx])

  // A message stays on the screen for a few seconds.
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(''), 6000)
    return () => clearTimeout(timer)
  }, [note])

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
        stepGame(g, dt, { ...(queued[0] ?? {}), move: pointer.current ?? undefined })
        for (const input of queued.slice(1)) stepGame(g, 0, input)
        const v = gameView(g, base)
        if (pointer.current && g.id !== 'brush') v.props = [...v.props, { k: 'hand', ...pointer.current }]
        view.current = v
        setGameHint((h) => (h === v.hint ? h : v.hint))
        if (g.done) { game.current = null; finish.current(g) }
      } else {
        const a = anim.current
        view.current = viewAt({
          ...base, asleep: !!s?.asleep, anim: a?.name ?? null, elapsed: a ? now - a.start : 0, reduced, pointer: pointer.current, detail: a?.detail,
          tucked: !!s?.tucked, lullaby: now < lullabyUntil.current, tricks: s?.tricks,
        })
        if (drawing.current) view.current.props = [...view.current.props, { k: 'trail', pts: drawing.current }]
      }
      if (ctx && view.current) drawView(ctx, view.current, hud.current)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [kind, reduced])

  /** What to tell the player about what just happened. */
  const say = (action: PetAction, o: Opts, r: PetReply, before: PetState | null): string => {
    const res = r.result ?? {}
    const place = PLACE_LABEL[res.place ?? ''] ?? 'town'
    switch (action) {
      case 'treat':
        if (r.animation === 'refuse') return 'Not hungry now. The treat is kept.'
        return res.loved ? `It LOVED that! ${foodLabel(o.option ?? '')} is its favourite.` : o.option ? 'Yum! Not its favourite: keep trying.' : 'Yum!'
      case 'trick': return res.learned ? `Learned ${trickLabel(o.option ?? '')}!` : `${trickLabel(o.option ?? '')}!`
      case 'buy': return `Got the ${itemLabel(o.option ?? '').toLowerCase()}. It is wearing it.`
      case 'outing':
        return res.found?.stars ? `A walk in ${place}. It found a present: ${plural(res.found.stars, 'star', 'stars')}!`
          : res.found?.item ? `A walk in ${place}. It found a present: ${itemLabel(res.found.item).toLowerCase()}!`
            : `A walk in ${place}. No present this time.`
      case 'grow': return 'It grew up!'
      case 'milk': return res.woke ? 'Warm milk helped: it woke up.' : 'Warm milk: more energy.'
      case 'tuck': return 'Tucked in: it recovers faster.'
      case 'play': {
        const was = o.game && before ? before.best[o.game] ?? 0 : 0
        const best = !!o.game && was > 0 && (r.state.best[o.game] ?? 0) > was
        return res.stars ? `+${plural(res.stars, 'star', 'stars')}${best ? '. New best!' : ''}` : ''
      }
      default: return ''
    }
  }

  /** Does an action on the server (or the practice pet) and shows what happened. Returns the reply, or null. */
  const run = async (action: PetAction, o: Opts = {}, as?: PetAnimation): Promise<PetReply | null> => {
    if (busy) return null
    setBusy(true)
    setError('')
    if (volume.current > 0) unlockAudio()
    try {
      const before = latest.current
      const r = await source.act(action, o)
      const silent = action === 'buy' || action === 'wear'
      // After a minigame only the exhausted fall asleep is worth showing; the game was the play.
      const shown = !silent && (!o.game || r.animation === 'exhausted')
      const nameOf = as && r.animation === 'pet' ? as : r.animation
      if (shown) {
        const res = r.result ?? {}
        anim.current = { name: nameOf, start: performance.now(), detail: { trick: action === 'trick' ? o.option : undefined, place: res.place, found: res.found, stage: res.stage, loved: res.loved, woke: res.woke } }
      }
      // The bars change when the animation is over, so the reaction is seen first.
      const delay = reduced || o.game || silent ? 0 : action === 'outing' ? DURATION.outing - 600 : Math.min(DURATION[nameOf], 1500)
      setTimeout(() => show(r.state), delay)
      const said = say(action, o, r, before)
      if (said) setNote(said)
      sfx(action === 'treat' ? (r.animation === 'refuse' ? 'bad' : 'treat') : action === 'grow' ? 'grow' : action === 'play' ? 'win' : action === 'trick' || action === 'outing' ? 'cheer' : 'pet')
      return r
    } catch (e) {
      setError((e as Error).message)
      sfx('bad')
      return null
    } finally {
      setBusy(false)
    }
  }

  // A finished game is one play round, with its score for the stars.
  finish.current = (g: Game) => {
    setMode('care')
    const said = gameResult(g)
    setNote(said)
    void run('play', { game: g.id, score: gameScore(g) }).then((r) => {
      const stars = r?.result?.stars
      if (stars) setNote(`${said} +${plural(stars, 'star', 'stars')}!`)
    })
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
  const stop = () => { game.current = null; inputs.current = []; setMode('play'); setNote('Game stopped. It did not count as a play round.') }
  const go = (next: Mode) => { setNote(''); setError(''); setShopPick(''); setMode(next) }

  const stagePoint = (ev: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    if (!r.width || !r.height) return null
    return { x: ((ev.clientX - r.left) * STAGE_W) / r.width, y: ((ev.clientY - r.top) * STAGE_H) / r.height }
  }

  /** On the screen the mouse pointer is the glove. Moving it over the pet strokes it, at most once every two seconds:
   *  the head, the cheeks (ticklish) and the body (a belly rub) each get their own reaction. In the tricks screen
   *  dragging draws the gesture. */
  const move = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const at = stagePoint(ev), v = view.current
    pointer.current = at
    if (mode === 'tricks') {
      if (drawing.current && at && ev.buttons) drawing.current.push([at.x, at.y])
      return
    }
    const spot = mode === 'care' && at && v ? spotAt(v, at.x, at.y) : null
    if (!spot) return
    const now = performance.now()
    const playing = anim.current && now - anim.current.start < DURATION[anim.current.name]
    if (!playing && !busy && now - lastStroke.current > 2000) {
      lastStroke.current = now
      void run('pet', {}, spot === 'cheek' ? 'tickle' : spot === 'body' ? 'belly' : 'pet')
    }
  }
  const down = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const at = stagePoint(ev)
    if (mode === 'tricks' && at && !busy) {
      drawing.current = [[at.x, at.y]]
      ev.currentTarget.setPointerCapture?.(ev.pointerId)
    }
  }
  const up = () => {
    const pts = drawing.current
    drawing.current = null
    if (mode !== 'tricks' || !pts) return
    const trick = recognise(pts)
    if (trick) void run('trick', { option: trick })
    else if (pts.length > 3) setNote('Try a clearer swipe or shape.')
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

  /** Saves a picture of the pet, without the status or the hand. */
  const photo = () => {
    const v = view.current
    if (!v) return
    const out = document.createElement('canvas')
    out.width = STAGE_W; out.height = STAGE_H
    const ctx = out.getContext('2d')
    if (!ctx) return
    drawView(ctx, { ...v, props: v.props.filter((p) => p.k !== 'hand') })
    out.toBlob((blob) => {
      if (!blob) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${(name || species).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    })
    setNote('Photo saved.')
    sfx('win')
  }

  const status = state ? STATUS[state.status] : null
  const care = (action: PetAction) => (state ? blocked(action, state) : null)
  const reason = state ? ((state.asleep ? ['wake'] : ['treat', 'outing']) as PetAction[]).map(care).find(Boolean) ?? '' : ''

  const line = error
    || (mode === 'game' ? gameHint
      : mode === 'play' ? note || 'Choose a game. A finished game is one play round and earns stars.'
        : mode === 'food' ? `Choose a treat. ${state?.favourite ? `Its favourite is ${foodLabel(state.favourite)}.` : 'Its favourite is found by trying.'}`
          : mode === 'tricks' ? note || 'Draw on the screen: down Sit, up High five, sideways Bow, circle Spin, zigzag Roll over.'
            : mode === 'shop' ? note || `You have ${plural(state?.stars ?? 0, 'star', 'stars')}. Choose an item to try it on. Finish games under Play to earn stars.`
              : mode === 'grow' ? 'It can grow up! Compare the two looks, then choose one.'
                : note || (state ? [hint(state), reason].filter(Boolean).join(' ') : 'Loading'))
  hud.current = {
    name: name || species, status: status?.label ?? '', mood: state?.mood ?? 0, energy: state?.energy ?? 0, fullness: state?.fullness ?? 0,
    treats: state?.treats ?? 0, stars: state?.stars ?? 0, bond: state?.bond ?? 0, line, alert: !!error, level: state?.active ? state.level : undefined,
  }

  type PadProps = { label: string; icon?: string; main?: boolean; on?: boolean; disabled?: boolean; title?: string; onClick: () => void }
  const pad = (id: string, p: PadProps) => (
    <button key={id} type="button" className={`pet-pad ${p.main ? 'pet-pad-main' : ''}`} title={p.title} aria-pressed={p.on} disabled={p.disabled || (busy && mode !== 'game')} onClick={p.onClick}>
      {p.icon && <span aria-hidden="true">{p.icon}</span>}{p.label}
    </button>
  )
  const backTo = (to: Mode) => pad('back', { label: 'Back', icon: ICON.back, onClick: () => go(to) })

  let pads: React.ReactNode
  let items: React.ReactNode = null
  if (mode === 'game') pads = pad('stop', { label: 'Stop', icon: ICON.stop, onClick: stop })
  else if (mode === 'play') {
    pads = <>
      {GAMES.map((g) => pad(g.id, { label: g.title, icon: g.icon, main: true, title: g.blurb, disabled: !state || state.asleep, onClick: () => play(g.id) }))}
      {pad('tricks', { label: 'Tricks', icon: ICON.tricks, title: 'Teach it tricks by drawing shapes', disabled: !state || state.asleep, onClick: () => go('tricks') })}
      {backTo('care')}
    </>
  } else if (mode === 'tricks') {
    pads = <>
      {TRICKS.map((t) => pad(t.id, { label: `${t.label}${state?.tricks.includes(t.id) ? ' ✓' : ''}`, title: `${t.label}: ${t.gesture}`, disabled: !state || state.asleep, onClick: () => void run('trick', { option: t.id }) }))}
      {backTo('play')}
    </>
  } else if (mode === 'food') {
    pads = <>
      {FOODS.map((f) => pad(f.id, { label: f.label, icon: f.icon, main: true, disabled: !state || !!care('treat'), title: care('treat') ?? undefined, onClick: () => { go('care'); void run('treat', { option: f.id }) } }))}
      {backTo('care')}
    </>
  } else if (mode === 'shop') {
    const it = ITEMS.find((i) => i.id === shopPick)
    const owned = !!it && !!state?.owned.includes(it.id), worn = !!it && state?.wearing[it.slot] === it.id, price = it ? state?.prices[it.id] ?? 0 : 0
    const short = !!it && !owned && (state?.stars ?? 0) < price
    pads = <>
      {it && pad('do', {
        label: owned ? (worn ? 'Take off' : 'Wear') : short ? `Needs ${price} ★` : `Buy for ${price} ★`, main: true, disabled: short || !state,
        onClick: () => void run(owned ? 'wear' : 'buy', { option: it.id }),
      })}
      {backTo('care')}
    </>
    items = state && (
      <div className="pet-shop">
        <div role="tablist" aria-label="Kinds of things" className="pet-tabs">
          {SLOTS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={shopSlot === t.id} aria-controls="pet-shop-items" onClick={() => { setShopSlot(t.id); setShopPick('') }}>
              <span aria-hidden="true">{t.icon}</span> {t.label}
            </button>
          ))}
        </div>
        <div id="pet-shop-items" role="tabpanel" aria-label={SLOTS.find((t) => t.id === shopSlot)?.label} className="pet-slots">
          {ITEMS.filter((i) => i.slot === shopSlot).map((i) => {
            const mine = state.owned.includes(i.id), on = state.wearing[i.slot] === i.id, cost = state.prices[i.id] ?? 0
            return (
              <button key={i.id} type="button" aria-pressed={shopPick === i.id} className={`pet-slot ${shopPick === i.id ? 'pet-slot-on' : ''}`}
                title={mine ? (on ? 'Wearing it' : 'Yours: choose it to wear it') : `${cost} stars`} onClick={() => setShopPick(shopPick === i.id ? '' : i.id)}>
                <Thumb kind={kind} slot={i.slot} id={i.id} />
                <span className="pet-slot-name">{i.label}</span>
                <span className={`pet-slot-tag ${mine ? 'pet-slot-mine' : state.stars < cost ? 'pet-slot-short' : ''}`}>{on ? 'Wearing' : mine ? 'Owned' : `★ ${cost}`}</span>
              </button>
            )
          })}
        </div>
      </div>
    )
  } else if (mode === 'grow') {
    pads = <>
      {pad('a', { label: 'Look A', on: growLook === 'a', onClick: () => setGrowLook('a') })}
      {pad('b', { label: 'Look B', on: growLook === 'b', onClick: () => setGrowLook('b') })}
      {pad('ok', { label: 'Grow up!', icon: ICON.grow, main: true, onClick: () => { void run('grow', { option: growLook }).then((r) => { if (r) go('care') }) } })}
      {backTo('care')}
    </>
  } else if (state?.asleep) {
    pads = <>
      {pad('pet', { label: 'Pet', icon: ICON.pet, onClick: () => void run('pet') })}
      {pad('tuck', { label: 'Tuck in', icon: ICON.tuck, main: true, disabled: !!care('tuck'), title: care('tuck') ?? 'A blanket helps it recover faster', onClick: () => void run('tuck') })}
      {pad('milk', { label: 'Warm milk', icon: ICON.milk, main: true, disabled: !!care('milk'), title: care('milk') ?? 'Costs 2 treats: more energy', onClick: () => void run('milk') })}
      {pad('photo', { label: 'Photo', icon: '📷', title: 'Download a picture of it', onClick: photo })}
      {pad('wake', { label: 'Wake up', icon: ICON.wake, disabled: !!care('wake'), title: care('wake') ?? undefined, onClick: () => void run('wake') })}
    </>
  } else {
    pads = <>
      {pad('pet', { label: 'Pet', icon: ICON.pet, onClick: () => void run('pet') })}
      {pad('treat', { label: 'Treat', icon: ICON.treat, main: true, disabled: !state || !!care('treat'), title: care('treat') ?? 'Choose a treat', onClick: () => go('food') })}
      {pad('play', { label: 'Play', icon: ICON.play, main: true, disabled: !state, onClick: () => go('play') })}
      {pad('outing', { label: 'Walk', icon: ICON.outing, disabled: !state || !!care('outing'), title: care('outing') ?? 'A walk can find presents', onClick: () => void run('outing') })}
      {pad('shop', { label: 'Shop', icon: ICON.shop, onClick: () => go('shop') })}
      {pad('photo', { label: 'Photo', icon: '📷', title: 'Download a picture of it', onClick: photo })}
      {state?.can_grow && pad('grow', { label: 'Grow up!', icon: ICON.grow, main: true, onClick: () => { setGrowLook('a'); go('grow') } })}
      {pad('rest', { label: 'Rest', icon: ICON.rest, onClick: () => void run('rest') })}
    </>
  }

  return (
    <Modal label={`Look after ${name || species}`} title={name || species} subtitle={name ? species : 'Give it a name next to the Pet box in the Office'} onClose={onClose}
      className="pet-console">
      <div className="pet-screen">
        <canvas ref={canvas} className="pet-stage" width={STAGE_W} height={STAGE_H} role="img" tabIndex={mode === 'game' ? 0 : -1}
          aria-label={mode === 'game' ? `Game: ${gameHint}` : `${name || species}, ${status?.label.toLowerCase() ?? 'loading'}`}
          onPointerMove={move} onPointerDown={down} onPointerUp={up} onPointerLeave={() => { pointer.current = null }} onClick={click} onKeyDown={key} />
      </div>
      {/* The same numbers as on the screen, for screen readers. */}
      <div className="sr-only">
        {status && <span>{status.label}</span>}
        {state && BARS.map((b) => <span key={b.key} role="meter" aria-label={b.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={state[b.key]}>{b.label} {state[b.key]}</span>)}
        {state && <span>{plural(state.treats, 'treat', 'treats')}, {plural(state.stars, 'star', 'stars')}, bond {plural(state.bond, 'day', 'days')}{state.active ? `, level ${state.level} (${state.level_xp} of ${state.level_need} experience)` : ''}</span>}
        <span aria-live="polite" role={error ? 'alert' : 'status'}>{line}</span>
      </div>
      <div className="pet-pads" role="group" aria-label={mode === 'play' ? 'Choose a game' : mode === 'shop' ? 'Shop' : 'Actions'}>{pads}</div>
      {items}
      <details className="pet-help">
        <summary>How does it work?</summary>
        <ul>
          <li><b>Level</b> (LV): the pet in the office gains experience while your agents work: each finished turn, skill or recovered error. Every new level gives <b>10 stars</b>. You can switch pets in the office; each keeps its level, but only the active one learns.{state?.active ? ` Now: level ${state.level}, ${state.level_xp} of ${state.level_need} experience to the next.` : ''}</li>
          <li><b>Stars</b> (★): from new levels, from finishing a game under <b>Play</b> (1 to 3, by how well you did) and from presents found on a <b>Walk</b>. Spend them in the <b>Shop</b> on hats, neck wear, glasses and toys. They never come from tokens.</li>
          <li>The room is the same place as your office: change the office scene and the pet moves with it.</li>
          <li><b>Treats</b> come from your team's finished work (turns, skills, recovered errors), up to 10 a day. Feed it with <b>Treat</b>; try the three foods to find its favourite.</li>
          <li><b>Energy</b>: playing tires it. With none left it falls asleep. <b>Tuck in</b> and <b>Warm milk</b> shorten its sleep.</li>
          <li><b>Rest</b> puts it to sleep, in the room too. If it was not tired it wakes by itself after 5 to 20 minutes; you can also <b>Wake up</b>.</li>
          <li><b>Tricks</b>: draw a shape on the screen (down, up, sideways, circle, zigzag). <b>Stroke</b> it with the pointer; the head, cheeks and body each react differently.</li>
          <li>It never gets sick, and nothing bad happens while you are away.</li>
        </ul>
      </details>
      {demo && <p className="muted pet-demo text-xs">Demo: a practice pet that is not saved. It starts over when you switch to Live, leave the page or restart; your real pet is not touched. It ages quickly, and walks and lessons have no waiting time.</p>}
    </Modal>
  )
}
