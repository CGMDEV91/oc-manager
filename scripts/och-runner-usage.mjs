// How much of the person's own Claude plan is used (the 5-hour session and the week), as claude.ai shows it.
// Claude Code's status line only reports it while the terminal app is open; the desktop app never does, so the
// dashboard fell behind. The runner asks Anthropic directly with the login Claude Code already keeps on this computer:
// the login file is only read (never refreshed or written: when its token has expired, nothing is asked until Claude
// Code renews it), and only the two percentages and their reset times are sent to this app.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

/** { five_hour, seven_day } with used_percentage (0-100) and resets_at (unix seconds), or null. */
export function windowsOf(body) {
  const out = {}
  for (const k of ['five_hour', 'seven_day']) {
    const w = body?.[k]
    const pct = Number(w?.utilization_precise ?? w?.utilization)
    if (!w || !Number.isFinite(pct)) continue
    const at = Date.parse(w.resets_at ?? '')
    out[k] = { used_percentage: Math.max(0, Math.min(100, Math.round(pct * 10) / 10)), ...(Number.isFinite(at) ? { resets_at: Math.round(at / 1000) } : {}) }
  }
  return Object.keys(out).length ? out : null
}

/** The plan's usage now, or null (no Claude login on this computer, an expired token, or no answer). */
export async function readUsage({ home = os.homedir(), fetchFn = fetch, now = Date.now() } = {}) {
  let login
  try { login = JSON.parse(fs.readFileSync(path.join(home, '.claude', '.credentials.json'), 'utf8'))?.claudeAiOauth } catch { return null }
  if (typeof login?.accessToken !== 'string' || !login.accessToken || Number(login.expiresAt) < now + 60_000) return null
  try {
    const r = await fetchFn(USAGE_URL, { signal: AbortSignal.timeout(10_000), redirect: 'error',
      headers: { authorization: `Bearer ${login.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': 'opencode-harbor' } })
    if (!r.ok) { await r.arrayBuffer().catch(() => {}); return null }
    return windowsOf(await r.json())
  } catch { return null }
}
