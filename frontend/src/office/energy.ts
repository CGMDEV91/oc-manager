/** Quota seen as energy. Only reads the windows the server already computes; nothing is estimated here. */
import type { ModelInfo, Window } from './info'

export type Level = 'unknown' | 'ok' | 'low' | 'critical'
/** `left`: 0..1 of the tightest known limit. `asleep`: the account is really blocked until it recovers. */
export type Energy = { level: Level; left: number | null; window: Window['dimension'] | null; asleep: boolean }

export const UNKNOWN: Energy = { level: 'unknown', left: null, window: null, asleep: false }
/** The same shares of a limit that raise the quota warnings (80 % and 95 % used). */
const LOW = 0.2
const CRITICAL = 0.05

export function energyOf(info: ModelInfo | undefined): Energy {
  if (!info?.known) return UNKNOWN
  const blocked = info.windows.find((w) => w.blocked_until)
  if (blocked || info.blocked_until) return { level: 'critical', left: 0, window: blocked?.dimension ?? null, asleep: true }
  let tightest: Energy = UNKNOWN
  for (const w of info.windows) {
    if (!w.limit) continue
    const left = Math.max(0, 1 - w.used / w.limit)
    if (tightest.left !== null && left >= tightest.left) continue
    // Reaching the limit by our own count is not a block: the provider has not refused anything yet.
    tightest = { level: left <= CRITICAL ? 'critical' : left <= LOW ? 'low' : 'ok', left, window: w.dimension, asleep: false }
  }
  return tightest
}
