/** How the pet feels, kept by the server (docs/pet-care-plan.md). Treats come from finished work, never tokens. */
import { api } from '../services/api'

export type PetStatus = 'happy' | 'content' | 'bored' | 'hungry' | 'tired' | 'sleeping'
export type PetState = {
  mood: number; energy: number; fullness: number; bond: number; asleep: boolean; status: PetStatus
  wakes_in_s: number | null; can_wake: boolean; treats: number; treats_today: number; treats_per_day: number; treat_stock: number
  /** Minigames it has played at least once. */
  games?: string[]
}
export type PetAction = 'pet' | 'treat' | 'play' | 'rest' | 'wake'
export type PetAnimation = 'pet' | 'pet_sleep' | 'treat' | 'refuse' | 'play' | 'play_tired' | 'exhausted' | 'sleep' | 'wake'

export const loadPet = (): Promise<PetState> => api('/office/pet')
/** `game` names the minigame a finished play round was. */
export const petAction = (action: PetAction, game?: string): Promise<{ state: PetState; animation: PetAnimation }> =>
  api('/office/pet/actions', 'POST', game ? { action, game } : { action })

export const STATUS: Record<PetStatus, { face: string; label: string }> = {
  happy: { face: '😊', label: 'Happy' },
  content: { face: '🙂', label: 'Content' },
  bored: { face: '😐', label: 'Bored' },
  hungry: { face: '🥺', label: 'Hungry' },
  tired: { face: '😪', label: 'Tired' },
  sleeping: { face: '😴', label: 'Sleeping' },
}

export const minutes = (s: number) => Math.max(1, Math.round(s / 60))

/** Why an action cannot be done now, or null. Shown next to the buttons, not only as a tooltip. */
export function blocked(action: PetAction, s: PetState): string | null {
  if ((action === 'treat' || action === 'play') && s.asleep) return 'It is sleeping.'
  if (action === 'treat' && s.treats <= 0) return 'No treats yet: they come from finished work.'
  if (action === 'wake' && !s.can_wake) return `Too tired to wake up yet. About ${minutes(s.wakes_in_s ?? 0)} min.`
  return null
}

/** What the room pet should do. */
export type Care = { asleep: boolean; tired: boolean; happy: boolean; bored: boolean }
export const careOf = (s: PetState): Care => ({ asleep: s.asleep, tired: s.status === 'tired', happy: s.status === 'happy', bored: s.status === 'bored' })
