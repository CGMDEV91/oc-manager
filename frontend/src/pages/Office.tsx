import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { HELP } from '../components/help'
import { Icon } from '../components/icons'
import { Select } from '../components/select'
import { Card, Page } from '../components/ui'
import Achievements, { demoProgress, levelOf, topLevel, useProgress } from '../office/Achievements'
import { isUnlocked } from '../office/unlocks'
import { PHASES } from '../office/daylight'
import { api } from '../services/api'
import { PET_KINDS, type PetKind } from '../office/petArt'
import { PetCare } from '../office/PetCare'
import { practicePet, resetPracticePet } from '../office/petDemo'
import { careOf, loadPet, petAction, type Care, type PetState } from '../office/petCare'
import { PetPicker } from '../office/PetPicker'
import { DEFAULT_VIEW, loadView, saveView, type View } from '../office/view'
import { decorate } from '../office/decor'
import Decorate from '../office/Decorate'
import WeekCard from '../office/WeekCard'
import { Demo, DEMO_SESSIONS } from '../office/demo'
import type { PlanLimits } from '../components/claudePlan'
import Details from '../office/Details'
import { OfficeEngine } from '../office/engine'
import { energyOf } from '../office/energy'
import { applyInfo, fromSnapshot, loadModel, type Sessions } from '../office/info'
import { modelKey, useModels } from '../office/useModels'
import LookEditor from '../office/LookEditor'
import { DEFAULT_PREFS, loadAgents, loadPrefs, savePrefs, type Prefs } from '../office/prefs'
import { sceneById, SCENES } from '../office/scenes'
import { fitScale, maxScale } from '../office/size'
import SoundControl from '../office/SoundControl'
import { createNotifier, DEFAULT_SOUND, loadSound, play, saveSound, unlockAudio, type SoundPrefs } from '../office/sounds'
import { connectOffice, type StreamStatus } from '../office/stream'
import { DETAIL, SCREEN_H, SCREEN_W, type EventType, type OfficeEvent } from '../office/types'

const reducedQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null)

/** Nearest-neighbour only when every canvas pixel covers a whole number of screen pixels. */
const sharp = (scale: number) => Number.isInteger((scale * (window.devicePixelRatio || 1)) / DETAIL)

/** Screen pixels per room pixel for the box around the canvas. */
function useScale(box: React.RefObject<HTMLDivElement | null>, cap: number) {
  const [scale, setScale] = useState(2)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setScale(fitScale(el.clientWidth, window.innerHeight, cap)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [box, cap])
  return scale
}

const BUTTONS: { label: string; type: EventType; extra?: Partial<OfficeEvent>; hint: string }[] = [
  { label: 'Start working', type: 'busy', hint: 'session busy' },
  { label: 'Read code', type: 'tool.start', extra: { tool: 'read' }, hint: 'tool read' },
  { label: 'Write code', type: 'tool.start', extra: { tool: 'edit' }, hint: 'tool edit' },
  { label: 'Run command', type: 'tool.start', extra: { tool: 'bash' }, hint: 'tool bash' },
  { label: 'Use a skill', type: 'skill.start', extra: { skill: 'git-release' }, hint: 'skill tool' },
  { label: 'Ask permission', type: 'wait.permission', hint: 'permission.asked' },
  { label: 'Ask a question', type: 'wait.question', hint: 'question.asked' },
  { label: 'Answered', type: 'wait.done', hint: 'permission.replied' },
  { label: 'Retrying 429', type: 'error', extra: { code: 429, retry: true }, hint: 'session.status retry' },
  { label: 'Error 500', type: 'error', extra: { code: 500 }, hint: 'session.error' },
  { label: 'Error without code', type: 'error', hint: 'session.error' },
  { label: 'Done', type: 'idle', hint: 'session idle' },
  { label: 'Leave', type: 'session.end', hint: 'session deleted' },
]

/** Offered until OpenCode has reported its own agents (the demo ones are always there). */
const FALLBACK_AGENTS = ['build', 'plan', 'general', 'explore', 'review']
/** OpenCode may report its agents while the page is already open. */
const AGENTS_REFRESH_MS = 10_000

const NOTHING: never[] = []
/** The Live office outlives the page: going to another page of the dashboard and back must find every agent where it was
 *  (at its desk, on the sofa...), not walking in by the door again. Demo always starts afresh. */
let keptLive: OfficeEngine | null = null
/** For tests: the kept Live office, and a way to start the next visit afresh. */
export const liveOffice = () => keptLive
export const forgetLiveOffice = () => { keptLive = null }
const STATUS: Record<StreamStatus, string> = { connecting: 'Connecting…', live: 'Live', reconnecting: 'Reconnecting…' }

export default function Office() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const engine = useRef<OfficeEngine | null>(null)
  const demo = useRef<Demo | null>(null)
  const [cap] = useState(maxScale)
  const scale = useScale(box, cap)
  const [target, setTarget] = useState<string>(DEMO_SESSIONS[0].id)
  const [random, setRandom] = useState(false)
  const [debug, setDebug] = useState(false)
  const [view, setView] = useState(loadView)
  // Demo is for trying things: it starts from the factory choices, nothing changed there is saved, and Live gets its own
  // choices back. Leaving the page or reloading also ends Demo, so it never remembers anything.
  const demoing = useRef(false)
  const changeView = (next: View) => { setView(next); if (!demoing.current) saveView(next) }
  const [timeZone, setTimeZone] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const [mode, setMode] = useState<'live' | 'demo'>('live')
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const [count, setCount] = useState(0)
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const [loaded, setLoaded] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [reported, setReported] = useState<string[]>([])
  const [active, setActive] = useState<string[]>([])
  const agents = [...new Set([...(reported.length ? reported : FALLBACK_AGENTS), ...active])]
  const [sessions, setSessions] = useState<Sessions>(new Map())
  const [selected, setSelected] = useState<string | null>(null)
  // On the render that switches to Demo the simulator does not exist yet, and the Live sessions are still listed.
  const demoLoad = useCallback((provider: string, model: string) => demo.current?.model(provider, model) ?? Promise.reject(new Error('no demo yet')), [])
  const models = useModels(sessions, mode === 'demo' ? demoLoad : loadModel)
  const latest = useRef(prefs)
  /** The choices saved on the server: what Live shows again when you come back from Demo. */
  const livePrefs = useRef<Prefs>(DEFAULT_PREFS)
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const progress = useProgress()
  const [sound, setSound] = useState<SoundPrefs>(loadSound)
  const [caring, setCaring] = useState(false)
  const care = useRef<Care | null>(null)
  const [petInfo, setPetInfo] = useState<PetState | null>(null)
  const [picking, setPicking] = useState(false)
  const feels = useCallback((s: PetState) => { if (!s || typeof s.asleep !== 'boolean') return; care.current = careOf(s); setPetInfo(s); if (engine.current) engine.current.pet.care = care.current }, [])
  // The pet in the office is the one that gains experience: tell the pet (real or practice) which one it is.
  const adopt = useCallback((kind: PetKind) => {
    const done = mode === 'demo' ? Promise.resolve(practicePet().act('adopt', { option: kind }).state) : petAction('adopt', { option: kind }).then((r) => r.state)
    return done.then(feels, () => undefined)
  }, [mode, feels])
  // Demo never keeps anything: a fresh practice pet each time Demo is chosen, and none left after the page.
  useEffect(() => { resetPracticePet(); return resetPracticePet }, [mode])
  /** Which mode the current engine belongs to: the Live one is kept, and must never get a Demo room. */
  const engineMode = useRef<'live' | 'demo' | null>(null)
  useEffect(() => {
    // The room pet follows the care window: the real pet in Live, the practice pet in Demo.
    const read = () => (mode === 'demo' ? Promise.resolve(practicePet().state()) : loadPet()).then(feels, () => undefined)
    read()
    const timer = setInterval(read, 5_000)
    return () => clearInterval(timer)
  }, [feels, mode])
  const adopted = useRef('')
  useEffect(() => {
    const want = `${mode}:${prefs.petKind}`
    if (!loaded || !prefs.pet || !petInfo || petInfo.active === prefs.petKind || adopted.current === want) return
    adopted.current = want   // once: a pet saved before levels existed becomes the active one
    void adopt(prefs.petKind)
  }, [loaded, prefs.pet, prefs.petKind, petInfo, adopt, mode])
  const hearing = useRef(sound)
  hearing.current = sound
  const changeSound = (next: SoundPrefs) => { setSound(next); if (!demoing.current) saveSound(next) }
  // Left on from an earlier visit: the browser waits for a first click before it lets the page make noise.
  useEffect(() => {
    if (!sound.on) return
    window.addEventListener('pointerdown', unlockAudio)
    window.addEventListener('keydown', unlockAudio)
    return () => { window.removeEventListener('pointerdown', unlockAudio); window.removeEventListener('keydown', unlockAudio) }
  }, [sound.on])
  // The demo shows made-up levels; what can be chosen always follows the real ones.
  const shownProgress = mode === 'demo' && progress.real ? demoProgress(progress.real) : progress.real
  // Until the progress is known no trophy is hidden.
  const unlocked = progress.real ? new Set(progress.real.achievements.filter((a) => a.unlocked_at).map((a) => a.id)) : undefined
  const scene = sceneById(prefs.scene)
  const room = decorate(scene, prefs.decor[scene.id] ?? [], unlocked, prefs.removed[scene.id] ?? [])
  const furnished = useRef(room)
  furnished.current = room

  const refreshAgents = () => { loadAgents().then(setReported, () => undefined) }
  useEffect(() => {
    refreshAgents()
    const timer = setInterval(refreshAgents, AGENTS_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    loadPrefs().then((p) => { livePrefs.current = p; if (demoing.current) return; latest.current = p; setPrefs(p) }, () => undefined).finally(() => setLoaded(true))
  }, [])
  useEffect(() => {
    const e = engine.current
    // Before the prefs load, `room` is the default one: switching to it would send everyone out and back in.
    if (!e || !loaded || engineMode.current !== mode) return
    e.looks = prefs.looks
    e.showPet = prefs.pet
    e.petKind = prefs.petKind
    e.petName = prefs.petName
    e.setScene(furnished.current)
  }, [prefs, progress.real, generation, mode, loaded])

  const flush = () => {
    if (saving.current === undefined) return
    clearTimeout(saving.current)
    saving.current = undefined
    savePrefs(latest.current).catch(() => undefined)
  }
  /** Demo starts from the factory choices, with nothing of Live; Live comes back with its saved choices. Done before the
   *  render that builds the Demo engine, so it is made with the default room from the start. */
  const switchMode = (next: 'live' | 'demo') => {
    if (next === mode) return
    demoing.current = next === 'demo'
    adopted.current = ''
    // Nothing of one mode is shown in the other: the details of a Live agent close before the Demo appears.
    setSelected(null)
    setSessions(new Map())
    setPicking(false)
    setCaring(false)
    if (next === 'demo') {
      flush()
      latest.current = DEFAULT_PREFS
      setPrefs(DEFAULT_PREFS)
      setView({ ...DEFAULT_VIEW })
      setSound({ ...DEFAULT_SOUND })
      setRandom(false)
      setDebug(false)
    } else {
      latest.current = livePrefs.current
      setPrefs(livePrefs.current)
      setView(loadView())
      setSound(loadSound())
    }
    setMode(next)
  }

  /** Applies at once and saves a moment later, so clicking through colours sends one request. In Demo it is not saved. */
  const change = (next: Prefs) => {
    latest.current = next
    setPrefs(next)
    if (demoing.current) return
    livePrefs.current = next
    clearTimeout(saving.current)
    saving.current = setTimeout(() => {
      saving.current = undefined
      savePrefs(latest.current).then(() => setSaveError(''), () => setSaveError('Could not save your choice. It applies until you reload.'))
    }, 400)
  }
  // Leaving the page must not lose the last change.
  useEffect(() => () => flush(), [])   // eslint-disable-line react-hooks/exhaustive-deps
  const seen = (names: (string | undefined)[]) => setActive((old) => {
    const fresh = names.filter((n): n is string => !!n && !old.includes(n))
    return fresh.length ? [...old, ...new Set(fresh)] : old
  })

  useEffect(() => {
    const mq = reducedQuery()
    const kept = mode === 'live' ? keptLive : null
    const e = kept ?? new OfficeEngine(furnished.current, { reducedMotion: !!mq?.matches, looks: latest.current.looks })
    if (mode === 'live') keptLive = e
    engine.current = e
    engineMode.current = mode
    e.pet.care = care.current
    setSessions(new Map())
    setSelected(null)
    const notifier = createNotifier((cue) => { if (hearing.current.on) play(cue, hearing.current.volume) })
    const d = mode === 'demo' ? new Demo((ev) => { notifier.event(ev); e.apply(ev); setSessions((old) => applyInfo(old, ev)); if (ev.type === 'idle') practicePet().work() }) : null
    demo.current = d
    if (canvas.current) e.attach(canvas.current, { wipe: !kept })
    d?.start()
    const ids = new Set<string>()
    const disconnect = mode === 'live' ? connectOffice({
      snapshot: (sessions) => { notifier.snapshot(sessions); ids.clear(); sessions.forEach((s) => ids.add(s.session)); setCount(ids.size); seen(sessions.map((s) => s.agent)); e.sync(sessions); setSessions(fromSnapshot(sessions)) },
      event: (ev) => { notifier.event(ev); if (ev.type === 'session.end') ids.delete(ev.session); else ids.add(ev.session); setCount(ids.size); seen([ev.agent]); e.apply(ev); setSessions((old) => applyInfo(old, ev)) },
      status: setStatus,
    }) : null
    const onMotion = () => e.setReducedMotion(!!mq?.matches)
    mq?.addEventListener?.('change', onMotion)
    return () => { d?.stop(); disconnect?.(); e.detach(); mq?.removeEventListener?.('change', onMotion) }
  }, [generation, mode])
  // Levels in the name tags: each agent name, and the pet in the office.
  useEffect(() => {
    const e = engine.current
    if (!e) return
    e.levels = new Map((shownProgress?.agents ?? []).map((a) => [a.agent, { level: a.level, frac: a.next > a.floor ? (a.xp - a.floor) / (a.next - a.floor) : 1 }]))
    e.petLevel = petInfo && petInfo.active === prefs.petKind ? { level: petInfo.level, frac: petInfo.level_need ? petInfo.level_xp / petInfo.level_need : 1 } : null
  }, [shownProgress, petInfo, prefs.petKind, generation, mode])

  useEffect(() => { demo.current?.setRandom(random) }, [random, generation, mode])
  useEffect(() => { if (engine.current) engine.current.debug = debug }, [debug, generation, mode])
  // The room follows the timezone chosen in Settings; until it is known, this computer's clock.
  useEffect(() => { api('/settings').then((s) => setTimeZone(s?.timezone ?? null), () => undefined) }, [])
  useEffect(() => {
    const e = engine.current
    if (!e) return
    e.phase = view.time === 'now' ? null : view.time
    e.timeZone = timeZone
    e.activity = view.words
    e.antics.calm = view.calm
  }, [view, timeZone, generation, mode])

  // The agent goes with every event, so a character that left can come back.
  useEffect(() => {
    engine.current?.setEnergy(new Map([...sessions.values()].map((s) => [s.session, energyOf(models.get(modelKey(s)))])))
  }, [sessions, models, generation, mode])

  const titleOf = (id: string) => engine.current?.world.chars.get(id)?.label ?? sessions.get(id)?.agent.toUpperCase() ?? ''
  // The label in the room is cut to fit over the character; the buttons and the details show the whole agent name.
  const fullTitle = (id: string) => {
    const s = sessions.get(id), label = titleOf(id)
    return s ? `${s.agent.toUpperCase()}${label.match(/ \d+$/)?.[0] ?? ''}` : label
  }
  const info = selected ? sessions.get(selected) : undefined
  // Only asked while the details of a session on the Claude plan are open; Demo never shows real data.
  const [plan, setPlan] = useState<PlanLimits | null>(null)
  const onPlan = mode === 'live' && info?.provider === 'claude-subscription'
  useEffect(() => {
    if (!onPlan) return
    const read = () => api<PlanLimits | null>('/office/claude-limits').then(setPlan, () => undefined)
    read()
    const timer = setInterval(read, 30_000)
    return () => clearInterval(timer)
  }, [onPlan])
  useEffect(() => { if (engine.current) engine.current.selected = info ? selected : null }, [selected, info, generation, mode])
  useEffect(() => {
    if (!selected) return
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setSelected(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  /** Mouse (or finger) position in room pixels: the canvas is drawn scaled. */
  const point = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    if (!engine.current || !r.width || !r.height) return null
    const at = (engine.current.pointer = { x: ((ev.clientX - r.left) * SCREEN_W) / r.width, y: ((ev.clientY - r.top) * SCREEN_H) / r.height })
    ev.currentTarget.style.cursor = engine.current.characterAt(at) ? 'pointer' : 'default'   // a hand only over a character
    return at
  }
  const pick = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const at = point(ev)
    if (at && engine.current?.stroke(at)) { setCaring(true); return }
    const id = at && engine.current?.characterAt(at)
    if (id) setSelected(id)
  }
  const agentOf = (id: string) => DEMO_SESSIONS.find((s) => s.id === id)?.agent
  const fire = (type: EventType, extra?: Partial<OfficeEvent>) => demo.current?.fire(type, target, { agent: agentOf(target), ...extra })
  const live = DEMO_SESSIONS.map((s) => ({ value: s.id, label: `${s.agent} (${s.id})` }))

  return (
    <Page title="Office" help={HELP.office}
      subtitle="Your agents at work. Live shows real activity sent to this server; Demo lets you trigger each behaviour by hand.">
      <div className="office-source">
        <div className="seg" role="group" aria-label="Where the activity comes from">
          <button type="button" className={mode === 'live' ? 'seg-on' : ''} aria-pressed={mode === 'live'} title="Real activity from OpenCode" onClick={() => switchMode('live')}>Live</button>
          <button type="button" className={mode === 'demo' ? 'seg-on' : ''} aria-pressed={mode === 'demo'} title="Simulated agents, to try every behaviour" onClick={() => switchMode('demo')}>Demo</button>
        </div>
        <span className="muted text-xs">{mode === 'live' ? 'Your real agents.' : 'Simulated agents and a practice pet, from the default office each time. Try anything: nothing you change here is saved or reaches Live, and it is all gone when you leave Demo.'}</span>
        {mode === 'live' && <span role="status" className="chip text-xs">{STATUS[status]}{status === 'live' && (count ? ` · ${count} ${count === 1 ? 'session' : 'sessions'}` : ' · no activity yet')}</span>}
      </div>
      {mode === 'demo' && <details className="card office-demo">
        <summary className="card-title">Test activity <span className="muted text-xs font-normal">Make the simulated agents work, ask, fail or finish, one event at a time or at random</span></summary>
        <p className="muted mb-3 mt-2 text-xs">Each button sends one simulated event to the chosen character, as the OpenCode plugin will. Finished turns also teach the practice pet.</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56">
            <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">Character</span>
            <Select label="Character" value={target} onChange={setTarget} options={live} />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={random} onChange={(e) => setRandom(e.target.checked)} /> Random activity</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} /> Show walkable grid</label>
          <button className="btn btn-sm" onClick={() => { setRandom(false); setGeneration((g) => g + 1) }}><Icon name="refresh" size={13} />Reset</button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {BUTTONS.map((b) => (
            <button key={b.label} className="btn btn-sm" title={b.hint} onClick={() => fire(b.type, b.extra)}>{b.label}</button>
          ))}
          <button className="btn btn-sm" title="A child session (subagent) joins and sits near its parent" onClick={() => demo.current?.subagent(target)}>Subagent</button>
          <button className="btn btn-sm" title="The account of its model is blocked: the character sleeps" onClick={() => { demo.current?.setExhausted(target, true); fire('error', { code: 429 }); fire('idle') }}>Quota used up</button>
          <button className="btn btn-sm" title="The block is over" onClick={() => demo.current?.setExhausted(target, false)}>Quota recovered</button>
          <button className="btn btn-sm" title="Three errors in a row: the monitor catches fire" onClick={() => { for (let i = 0; i < 3; i++) fire('error', { code: 500, retry: true }) }}>Monitor fire</button>
          <button className="btn btn-sm" title="Pretend this turn has been going on for 11 minutes" onClick={() => { fire('busy'); engine.current?.antics.age(target, 11 * 60_000) }}>Long task</button>
          <button className="btn btn-sm" title="40 events in 200 ms" onClick={() => demo.current?.burst(target)}>Burst</button>
        </div>
      </details>}
      <Card>
        <div className="office-bar mb-3">
          <BarMenu label="Agents" value={view.calm ? 'Calm' : view.words ? 'Activity words' : 'Plain'}>
            <label className="flex items-center gap-1.5 text-sm" title="Short words over each agent saying what it is doing"><input type="checkbox" checked={view.words}
              onChange={(e) => changeView({ ...view, words: e.target.checked })} /> Activity words</label>
            <label className="flex items-center gap-1.5 text-sm" title="No funny moments, only what the agents do"><input type="checkbox" checked={view.calm}
              onChange={(e) => changeView({ ...view, calm: e.target.checked })} /> Calm mode</label>
            <p className="muted text-xs">What the characters show while they work.</p>
          </BarMenu>
          <BarMenu label="Office" value={sceneById(prefs.scene).name}>
            <Select label="Scene" value={sceneById(prefs.scene).id} onChange={(scene) => change({ ...latest.current, scene })}
              options={SCENES.filter((s) => s.id === prefs.scene || isUnlocked('scene', s.id, topLevel(progress.real))).map((s) => ({ value: s.id, label: s.name }))} />
            <Select label="Light" value={view.time} onChange={(v) => changeView({ ...view, time: v as View['time'] })}
              options={[{ value: 'now', label: 'Follow the clock' }, ...PHASES]} />
            <SoundControl value={sound} onChange={changeSound} />
            <p className="muted text-xs">The place, its light and sounds. The pet lives in the same scene.</p>
          </BarMenu>
          <div className="office-pet-bar" aria-label="Pet" role="group"
            title={prefs.pet && petInfo?.active === prefs.petKind ? `Levels up while your agents work: ${petInfo.level_xp} / ${petInfo.level_need} XP` : 'A companion that levels up while your agents work.'}>
            {prefs.pet ? <>
              <button type="button" className="btn btn-sm office-pet-btn" disabled={!loaded} title="Choose, rename or switch the office pet" onClick={() => setPicking(true)}>
                🐾 {prefs.petName || PET_KINDS.find((k) => k.value === prefs.petKind)?.label}
                {petInfo?.active === prefs.petKind && <span className="office-pet-level" aria-label={`Level ${petInfo.level}, ${petInfo.level_xp} of ${petInfo.level_need} XP to the next level`}>
                  <span className="office-level">Lv {petInfo.level}</span>
                  <span className="office-xp" aria-hidden><span style={{ width: `${Math.min(100, (100 * petInfo.level_xp) / Math.max(1, petInfo.level_need))}%` }} /></span>
                </span>}
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setCaring(true)}>Look after it</button>
            </> : <button type="button" className="btn btn-sm btn-primary" disabled={!loaded} onClick={() => setPicking(true)}>🐾 Add a pet</button>}
          </div>
        </div>
        <div ref={box} className="mx-auto flex w-full justify-center overflow-hidden rounded-xl" style={{ background: '#0b0814', maxWidth: SCREEN_W * cap }}>
          <canvas ref={canvas} role="img" aria-label="Pixel office with one character per OpenCode session"
            width={SCREEN_W * DETAIL} height={SCREEN_H * DETAIL} onPointerMove={point} onPointerDown={point} onClick={(ev) => pick(ev as unknown as React.PointerEvent<HTMLCanvasElement>)}
            // A finger leaves as soon as it lifts: keep the name until the next tap.
            onPointerLeave={(ev) => { if (ev.pointerType !== 'touch' && engine.current) engine.current.pointer = null }}
            style={{ width: SCREEN_W * scale, height: SCREEN_H * scale, imageRendering: sharp(scale) || scale < 2 ? 'pixelated' : 'auto' }} />
        </div>
        {sessions.size > 0 && <div role="group" aria-label="Characters in the office" className="mt-3 flex flex-wrap gap-2">
          {[...sessions.values()].map((s) => (
            <button key={s.session} type="button" className={`btn btn-sm ${selected === s.session ? 'btn-primary' : ''}`} aria-pressed={selected === s.session}
              onClick={() => setSelected(selected === s.session ? null : s.session)}>{s.parent ? '↳ ' : ''}{fullTitle(s.session)}</button>
          ))}
        </div>}
        {info && <Details info={info} title={fullTitle(info.session)} parentTitle={info.parent ? fullTitle(info.parent) || undefined : undefined}
          level={levelOf(shownProgress, info.agent)} model={models.get(modelKey(info))} plan={mode === 'live' ? plan : null} onClose={() => setSelected(null)} />}
        {prefs.pet && <p className="muted mt-3 text-xs">🐾 The pet in the room is alive: <b>click it</b> to look after it (play, feed, tuck it in, put it to sleep). It sleeps and wakes with the care window, climbs on desks and gets up to mischief.</p>}
        <details className="office-legend mt-3">
          <summary><Icon name="info" size={14} /> Legend <span className="muted">what the symbols in the office mean</span><Icon name="down" size={14} className="office-legend-chev" /></summary>
          <div className="office-legend-grid">
            <section>
              <h3>Over a character</h3>
              <ul>
                <li><span className="lg-sym" style={{ color: '#d9a400' }}>!</span>Waiting for your permission</li>
                <li><span className="lg-sym" style={{ color: '#d9a400' }}>?</span>Waiting for your answer</li>
                <li><span className="lg-sym lg-code" style={{ color: 'var(--bad)' }}>429</span>The error it got (<b>ERR</b> when there is no code)</li>
              </ul>
            </section>
            <section>
              <h3>Where it is</h3>
              <ul>
                <li><span className="lg-sym">🖥️</span>At the PC: working</li>
                <li><span className="lg-sym">🗄️</span>At the drawer: using a skill</li>
                <li><span className="lg-sym" style={{ color: '#2fa89c' }}>↳</span>A subagent of another session</li>
              </ul>
            </section>
            <section>
              <h3>Under a character</h3>
              <ul>
                <li><span className="lg-sym"><i className="lg-bar"><i style={{ width: '65%' }} /></i></span>Quota left of its model</li>
                <li><span className="lg-sym"><i className="lg-bar lg-bar-unknown" /></span>Grey: quota not known</li>
                <li><span className="lg-sym lg-code">Zzz</span>Out of quota: it sleeps</li>
              </ul>
            </section>
            <section>
              <h3>Using it</h3>
              <ul>
                <li><span className="lg-sym">👆</span>Point at a character to see its name</li>
                <li><span className="lg-sym">🖱️</span>Click it for its details</li>
                <li><span className="lg-sym">🐾</span>Click the pet to look after it</li>
              </ul>
            </section>
          </div>
        </details>
      </Card>
      {saveError && <p role="alert" className="text-sm" style={{ color: 'var(--bad)' }}>{saveError}</p>}
      <Achievements demo={mode === 'demo'} progress={progress} />
      {loaded && <LookEditor agents={agents} levelFor={(agent) => levelOf(progress.real, agent)?.level ?? 1} looks={prefs.looks} onOpen={refreshAgents} onApply={(looks) => change({ ...latest.current, looks })} />}
      {shownProgress?.week && <WeekCard week={shownProgress.week} looks={prefs.looks} demo={mode === 'demo'} levelFor={(agent) => levelOf(shownProgress, agent)?.level} />}
      {loaded && <Decorate scene={scene} saved={{ list: prefs.decor[scene.id] ?? NOTHING, removed: prefs.removed[scene.id] ?? NOTHING }} unlocked={unlocked ?? new Set()}
        onApply={({ list, removed }) => change({ ...latest.current, decor: { ...latest.current.decor, [scene.id]: list }, removed: { ...latest.current.removed, [scene.id]: removed } })} />}
      {picking && (
        <PetPicker kind={prefs.petKind} name={prefs.petName} shown={prefs.pet} active={petInfo?.active ?? null} levels={petInfo?.levels ?? {}} scene={scene}
          onSave={({ kind, name }) => { change({ ...latest.current, pet: true, petKind: kind, petName: name }); void adopt(kind); setPicking(false) }}
          onRemove={() => { change({ ...latest.current, pet: false }); setPicking(false) }} onClose={() => setPicking(false)} />
      )}
      {caring && prefs.pet && (
        <PetCare kind={prefs.petKind} name={prefs.petName} sound={sound} scene={scene} reduced={!!reducedQuery()?.matches} demo={mode === 'demo'} onClose={() => setCaring(false)} onChange={feels} />
      )}
    </Page>
  )
}

/** A toolbar button that opens a small panel of settings (closes on Escape or a click outside it). */
function BarMenu({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: Event) => {
      const t = e.target as Element
      if (!ref.current?.open || ref.current.contains(t) || t.closest?.('[role=listbox]')) return
      ref.current.open = false
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ref.current?.open && !document.querySelector('[role=listbox]')) ref.current.open = false }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [])
  return (
    <details ref={ref} className="office-menu">
      <summary className="btn btn-sm"><span className="muted">{label}</span> {value}<span aria-hidden className="office-menu-caret">▾</span></summary>
      <div className="office-menu-panel" role="group" aria-label={label}>{children}</div>
    </details>
  )
}
