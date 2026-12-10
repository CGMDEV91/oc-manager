// How much of the person's own Claude plan is used (the 5-hour session and the week), as claude.ai shows it.
// Claude Code's status line only reports it while the terminal app is open; the desktop app never does, so the
// dashboard fell behind. The runner asks Anthropic directly with the login Claude Code already keeps on this computer:
// the login file is only read (never refreshed or written: when its token has expired, nothing is asked until Claude
// Code renews it), and only the two percentages, their reset times, the account's email and why it could not be read
// are sent to this app. It is the login of Claude Code in a terminal: the desktop app keeps its own, out of reach, so
// after switching account there the dashboard says the login here is another one, or has expired.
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

/** The email of the account logged in, from Claude Code's own settings, only when it is the account of the login file. */
function accountOf(home, login) {
  try {
    const acc = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'))?.oauthAccount
    const email = acc?.emailAddress
    return typeof email === 'string' && email && (!login?.accountUuid || acc.accountUuid === login.accountUuid) ? email.slice(0, 200) : null
  } catch { return null }
}

/** The plan's usage now: { limits, account, problem }. limits is null when it cannot be read, and problem says why:
 *  'no-login' (Claude Code is not logged in on this computer), 'expired' (its token ran out: Claude Code renews it when
 *  it runs, this never does) or 'refused' (Anthropic said no to the token). No answer at all is no problem: next time. */
export async function readUsage({ home = os.homedir(), fetchFn = fetch, now = Date.now() } = {}) {
  let login
  try { login = JSON.parse(fs.readFileSync(path.join(home, '.claude', '.credentials.json'), 'utf8'))?.claudeAiOauth } catch { /* none */ }
  if (typeof login?.accessToken !== 'string' || !login.accessToken) return { limits: null, account: null, problem: 'no-login' }
  const account = accountOf(home, login)
  if (Number(login.expiresAt) < now + 60_000) return { limits: null, account, problem: 'expired' }
  try {
    const r = await fetchFn(USAGE_URL, { signal: AbortSignal.timeout(10_000), redirect: 'error',
      headers: { authorization: `Bearer ${login.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': 'opencode-harbor' } })
    if (!r.ok) {
      await r.arrayBuffer().catch(() => {})
      return { limits: null, account, problem: r.status === 401 || r.status === 403 ? 'refused' : null }
    }
    return { limits: windowsOf(await r.json()), account, problem: null }
  } catch { return { limits: null, account, problem: null } }
}
