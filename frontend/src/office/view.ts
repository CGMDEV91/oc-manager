/** How this browser likes to see the room: the light, the activity words and the funny moments. */
import { PHASES, type Phase } from './daylight'

const KEY = 'ocm-office-view'
export type View = { time: Phase | 'now'; words: boolean; calm: boolean }

export function loadView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '')
    return { time: PHASES.some((p) => p.value === v.time) ? v.time : 'now', words: v.words !== false, calm: v.calm === true }
  } catch {
    return { time: 'now', words: true, calm: false }
  }
}
export function saveView(v: View) {
  try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* private window: applies until reload */ }
}
