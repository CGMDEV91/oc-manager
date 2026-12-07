/** Short notices made with the browser's own synthesizer: no audio files, no dependencies. Off by default.
 *  The choice belongs to this browser (the speakers are here), so it is not sent to the server. */
import type { OfficeEvent, SessionSnapshot } from './types'

export type Cue = 'permission' | 'question' | 'done'
export type SoundPrefs = { on: boolean; volume: number }

const KEY = 'ocm-office-sound'
const GAP_MS = 1500
/** [frequency in Hz, start in s] */
const NOTES: Record<Cue, [number, number][]> = {
  permission: [[660, 0], [660, 0.16], [880, 0.32]],
  question: [[523, 0], [784, 0.16]],
  done: [[523, 0], [659, 0.12], [784, 0.24]],
}

/** Off until chosen; Demo always starts from it. */
export const DEFAULT_SOUND: SoundPrefs = { on: false, volume: 0.5 }

export function loadSound(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '')
    return { on: p.on === true, volume: Math.min(1, Math.max(0, Number(p.volume) || 0)) }
  } catch {
    return { ...DEFAULT_SOUND }
  }
}
export function saveSound(p: SoundPrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* private window: applies until reload */ }
}

let audio: AudioContext | null = null
/** Browsers only let a page make noise after a click: call this from one. */
export function unlockAudio() {
  if (typeof AudioContext === 'undefined') return
  audio ??= new AudioContext()
  if (audio.state === 'suspended') void audio.resume()
}

export function play(cue: Cue, volume: number) {
  if (!audio || audio.state !== 'running' || volume <= 0) return
  for (const [frequency, at] of NOTES[cue]) {
    const start = audio.currentTime + at
    const tone = audio.createOscillator(), gain = audio.createGain()
    tone.type = 'square'
    tone.frequency.value = frequency
    gain.gain.setValueAtTime(volume * 0.12, start)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14)
    tone.connect(gain).connect(audio.destination)
    tone.start(start)
    tone.stop(start + 0.15)
  }
}

/** Little sounds for the pet care window, with the same synthesizer and the same setting. */
export type PetCue = 'pet' | 'treat' | 'win' | 'step' | 'bad' | 'cheer' | 'grow'
const PET_NOTES: Record<PetCue, [number, number][]> = {
  pet: [[880, 0], [1175, 0.07]], treat: [[523, 0], [784, 0.09], [1047, 0.18]], win: [[523, 0], [659, 0.1], [784, 0.2], [1047, 0.3]],
  step: [[988, 0]], bad: [[311, 0], [233, 0.12]], cheer: [[784, 0], [988, 0.08], [1175, 0.16]], grow: [[392, 0], [523, 0.12], [659, 0.24], [784, 0.36], [1047, 0.5]],
}
export function playPet(cue: PetCue, volume: number) {
  if (!audio || audio.state !== 'running' || volume <= 0) return
  for (const [frequency, at] of PET_NOTES[cue]) {
    const start = audio.currentTime + at
    const tone = audio.createOscillator(), gain = audio.createGain()
    tone.type = 'square'
    tone.frequency.value = frequency
    gain.gain.setValueAtTime(volume * 0.1, start)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12)
    tone.connect(gain).connect(audio.destination)
    tone.start(start)
    tone.stop(start + 0.13)
  }
}

/** Decides what is worth a sound: a new request for the user, or the end of a turn of a main session
 *  (subagents finish all the time and the main one goes on). */
export function createNotifier(cue: (c: Cue) => void, now: () => number = Date.now) {
  const busy = new Set<string>(), waiting = new Set<string>(), children = new Set<string>()
  const last: Partial<Record<Cue, number>> = {}
  const ring = (c: Cue) => {
    if (now() - (last[c] ?? -Infinity) < GAP_MS) return
    last[c] = now()
    cue(c)
  }
  return {
    /** What was already going on when the page connected makes no noise. */
    snapshot(sessions: SessionSnapshot[]) {
      busy.clear(); waiting.clear(); children.clear()
      for (const s of sessions) {
        if (s.parent) children.add(s.session)
        if (s.busy) busy.add(s.session)
        if (s.wait) waiting.add(s.session)
      }
    },
    event(ev: OfficeEvent) {
      const id = ev.session
      if (ev.parent) children.add(id)
      if (ev.type === 'busy' || ev.type === 'tool.start' || ev.type === 'skill.start') { busy.add(id); waiting.delete(id) }
      else if (ev.type === 'wait.permission' || ev.type === 'wait.question') {
        if (!waiting.has(id)) ring(ev.type === 'wait.permission' ? 'permission' : 'question')
        waiting.add(id)
      } else if (ev.type === 'wait.done') waiting.delete(id)
      else if (ev.type === 'idle') {
        if (busy.delete(id) && !children.has(id)) ring('done')
        waiting.delete(id)
      } else if ((ev.type === 'error' && !ev.retry) || ev.type === 'session.end') {
        busy.delete(id); waiting.delete(id)
      }
    },
  }
}
