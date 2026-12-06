/** How the pet feels, kept by the server (docs/pet-care-plan.md). Treats come from finished work, never tokens. */
import { api } from '../services/api'
import type { Slot } from './petShop'

export type PetStatus = 'happy' | 'content' | 'bored' | 'hungry' | 'tired' | 'sleeping'
export type PetState = {
  mood: number; energy: number; fullness: number; bond: number; asleep: boolean; status: PetStatus
  wakes_in_s: number | null; can_wake: boolean; treats: number; treats_today: number; treats_per_day: number; treat_stock: number
  /** Minigames it has played at least once. */
  games: string[]
  /** Sleeping: tucked in under a blanket, and the energy the team's finished turns gave it in this nap. */
  tucked: boolean; lullaby: number
  /** Seconds until it can have warm milk again (0 when it can). */
  milk_in_s: number
  foods_tried: string[]; favourite: string | null
  stars: number; best: Record<string, number>
  tricks: string[]; taught_today: number; tricks_per_day: number
  owned: string[]; wearing: Partial<Record<Slot, string>>; prices: Record<string, number>
  outing_in_s: number; places: string[]
  stage: 'baby' | 'young' | 'adult'; looks: Record<string, 'a' | 'b'>
  /** The stage it can grow into now (it chooses a look), or null. */
  can_grow: 'young' | 'adult' | null
  milestones: Record<string, string>
  /** The last finished work of the team, for a little reaction in the window. */
  cheer: { kind: 'done' | 'recovered'; at: number } | null
  /** The pet in the office, the only one that gains experience from the agents' finished work; each kind keeps its level. */
  active: string | null; level: number; level_xp: number; level_need: number; levels: Record<string, number>
  /** The last new level reached, with the stars it gave. */
  level_up: { kind: string; level: number; stars: number; at: number } | null
}
export type PetAction = 'pet' | 'treat' | 'play' | 'rest' | 'wake' | 'tuck' | 'milk' | 'trick' | 'buy' | 'wear' | 'outing' | 'grow' | 'adopt'
/** What the stage can play. The server returns the first group; the rest are reactions only the window starts. */
export type PetAnimation = 'pet' | 'pet_sleep' | 'treat' | 'refuse' | 'play' | 'play_tired' | 'exhausted' | 'sleep' | 'wake'
  | 'tuck' | 'milk' | 'trick' | 'outing' | 'grow'
  | 'tickle' | 'belly' | 'cheer' | 'dance'
/** What happened besides the animation. */
export type PetResult = {
  stars?: number; high?: boolean; loved?: boolean; woke?: boolean; learned?: boolean
  place?: string; found?: { stars?: number; item?: string }; stage?: string
}
export type PetReply = { state: PetState; animation: PetAnimation; result?: PetResult }

export const loadPet = (): Promise<PetState> => api('/office/pet')
/** `game` names the minigame a finished play round was and `score` how well it went; `option` is the food, trick, item or
 *  look of the actions that take one. */
export const petAction = (action: PetAction, o: { game?: string; score?: number; option?: string } = {}): Promise<PetReply> =>
  api('/office/pet/actions', 'POST', { action, ...o })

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
  if ((action === 'treat' || action === 'play' || action === 'outing' || action === 'trick') && s.asleep) return 'It is sleeping.'
  if (action === 'treat' && s.treats <= 0) return 'No treats yet: they come from finished work.'
  if (action === 'wake' && !s.asleep) return 'It is already awake.'
  if (action === 'wake' && !s.can_wake) return `It needs to rest a little more before you can wake it: about ${minutes(s.wakes_in_s ?? 0)} min.`
  if (action === 'tuck' && s.tucked) return 'It is already tucked in.'
  if (action === 'milk' && s.treats < 2) return 'Warm milk costs 2 treats: they come from finished work.'
  if (action === 'milk' && s.milk_in_s > 0) return `It had warm milk lately. Again in about ${minutes(s.milk_in_s)} min.`
  if (action === 'outing' && s.energy < 20) return 'Too tired for a walk. Let it rest first.'
  if (action === 'outing' && s.outing_in_s > 0) return `It is resting from its last walk. Again in about ${minutes(s.outing_in_s)} min.`
  return null
}

/** What the room pet should do. */
export type Care = { asleep: boolean; tired: boolean; happy: boolean; bored: boolean }
export const careOf = (s: PetState): Care => ({ asleep: s.asleep, tired: s.status === 'tired', happy: s.status === 'happy', bored: s.status === 'bored' })
