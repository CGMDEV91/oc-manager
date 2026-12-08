/** What the details panel knows about each session. Pure data, fed by the same events as the characters. */
import { api } from '../services/api'
import type { OfficeEvent, SessionSnapshot, Tokens } from './types'

export type SessionInfo = {
  session: string; agent: string; client?: string; parent?: string; busy: boolean; tool?: string; skill?: string
  wait?: 'permission' | 'question'; error?: { code: number | 'ERR'; retry: boolean }; lastCode?: number | 'ERR'
  provider?: string; model?: string; tokens?: Tokens
}
export type Sessions = ReadonlyMap<string, SessionInfo>

export const fromSnapshot = (list: SessionSnapshot[]): Sessions => new Map(list.map(({ ts: _, last_code, ...s }) =>
  [s.session, { ...s, agent: s.agent ?? 'agent', lastCode: last_code }]))

/** Same rules as the server's hub. */
export function applyInfo(sessions: Sessions, ev: OfficeEvent): Sessions {
  const next = new Map(sessions)
  if (ev.type === 'session.end') { next.delete(ev.session); return next }
  const s: SessionInfo = { ...(next.get(ev.session) ?? { session: ev.session, agent: 'agent', busy: false }) }
  if (ev.agent) s.agent = ev.agent
  if (ev.client) s.client = ev.client
  if (ev.parent) s.parent = ev.parent
  switch (ev.type) {
    case 'busy': s.busy = true; s.wait = undefined; if (!s.error?.retry) s.error = undefined; break
    case 'idle': s.busy = false; s.tool = s.skill = s.wait = undefined; if (s.error?.retry) s.error = undefined; break
    case 'tool.start': s.busy = true; s.tool = ev.tool; s.error = undefined; break
    case 'tool.end': s.tool = undefined; break
    case 'skill.start': s.busy = true; s.skill = ev.skill; s.error = undefined; break
    case 'skill.end': s.skill = undefined; break
    case 'wait.permission': s.wait = 'permission'; break
    case 'wait.question': s.wait = 'question'; break
    case 'wait.done': s.wait = undefined; break
    case 'error': s.error = { code: ev.code ?? 'ERR', retry: !!ev.retry }; s.lastCode = s.error.code; break
    case 'usage': s.provider = ev.provider; s.model = ev.model; s.tokens = ev.tokens ?? s.tokens; break
  }
  next.set(ev.session, s)
  return next
}

/** What an error code means, in a few words. */
export function errorReason(code: number | string | undefined): string {
  switch (Number(code)) {
    case 429: return 'rate or usage limit reached'
    case 529: case 503: return 'the provider is overloaded'
    case 401: case 403: return 'the key was refused'
    case 402: return 'billing problem'
    case 400: return 'the request was rejected'
    case 404: return 'model not found'
    default: return Number(code) >= 500 ? 'the provider failed' : 'unknown error'
  }
}

export const stateOf = (s: SessionInfo) =>
  s.wait === 'permission' ? 'Waiting for your permission' : s.wait === 'question' ? 'Waiting for your answer'
    : s.error ? `${s.error.retry ? 'Retrying' : 'Stopped'}: ${errorReason(s.error.code)} (${s.error.code})` : s.busy ? 'Working' : 'Idle'

export type Window = {
  dimension: 'rpm' | 'tpm' | 'rpd' | 'tpd' | 'monthly'; used: number; limit: number | null; limit_source: string | null
  percent: number | null; blocked_until: string | null
}
export type ModelInfo = { known: false } | { known: true; account: string; upstream_model: string; windows: Window[]; blocked_until: string | null }

export const loadModel = (provider: string, model: string): Promise<ModelInfo> =>
  api(`/office/model?${new URLSearchParams({ provider, model })}`)
