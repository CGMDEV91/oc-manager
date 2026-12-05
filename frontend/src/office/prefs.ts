/** Scene and per-agent looks, stored on the server so every browser shows the same office. */
import { api } from '../services/api'
import type { Look } from './art/sprites'

export type Prefs = { scene: string; looks: Record<string, Look>; pet: boolean }
export const DEFAULT_PREFS: Prefs = { scene: 'office', looks: {}, pet: true }

export const loadPrefs = (): Promise<Prefs> =>
  api('/office/prefs').then((p) => ({ scene: p?.scene ?? DEFAULT_PREFS.scene, looks: p?.looks ?? {}, pet: p?.pet ?? true }))
/** Names of the agents that OpenCode reported, built-in and custom. */
export const loadAgents = (): Promise<string[]> => api('/office/agents').then((r) => r?.agents ?? [])
export const savePrefs = (prefs: Prefs) => api('/office/prefs', 'PUT', prefs)
