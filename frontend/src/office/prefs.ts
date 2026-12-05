/** Scene and per-agent looks, stored on the server so every browser shows the same office. */
import { api } from '../services/api'
import type { Look } from './art/sprites'
import type { Decor } from './decor'
import type { PetKind } from './petArt'

export type Prefs = { scene: string; looks: Record<string, Look>; pet: boolean; petKind: PetKind; petName: string; decor: Record<string, Decor[]>
  /** Things each room came with that the user took away. */
  removed: Record<string, string[]> }
export const DEFAULT_PREFS: Prefs = { scene: 'office', looks: {}, pet: true, petKind: 'critter', petName: '', decor: {}, removed: {} }

export const loadPrefs = (): Promise<Prefs> =>
  api('/office/prefs').then((p) => ({ scene: p?.scene ?? DEFAULT_PREFS.scene, looks: p?.looks ?? {}, pet: p?.pet ?? true, petKind: p?.petKind ?? 'critter', petName: p?.petName ?? '', decor: p?.decor ?? {}, removed: p?.removed ?? {} }))
/** Names of the agents that OpenCode reported, built-in and custom. */
export const loadAgents = (): Promise<string[]> => api('/office/agents').then((r) => r?.agents ?? [])
export const savePrefs = (prefs: Prefs) => api('/office/prefs', 'PUT', prefs)
