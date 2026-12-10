#!/usr/bin/env node
// The status line of the user's own Claude Code, written only when they say yes (`och claude limits install`).
// Claude Code gives it, among other things, how much of the plan's limits is used: the current 5-hour session and the
// week, each as a percentage with when it resets. This prints a short line for the terminal and sends those numbers,
// and nothing else, to this app on this computer so the dashboard can show them. No secret goes in settings.json: the
// token is read from the app's .env, like the Office hook.
import { readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { envOf } from './claude-hook.mjs'
import { sideOf } from './plan-side.mjs'

const WINDOWS = ['five_hour', 'seven_day']

/** The limits in the status line input, checked field by field. Null when there are none (an API key, no plan). */
export function limitsOf(input) {
  const r = input?.rate_limits
  if (!r || typeof r !== 'object') return null
  const out = {}
  for (const k of WINDOWS) {
    const w = r[k]
    const pct = Number(w?.used_percentage), at = Number(w?.resets_at)
    if (!Number.isFinite(pct)) continue
    out[k] = { used_percentage: Math.max(0, Math.min(100, Math.round(pct * 10) / 10)), ...(Number.isFinite(at) && at > 0 ? { resets_at: Math.round(at) } : {}) }
  }
  return Object.keys(out).length ? out : null
}

/** The line shown under the prompt: the model, then the plan's limits when there are any. */
export function lineOf(input, limits) {
  const model = typeof input?.model?.display_name === 'string' ? input.model.display_name.slice(0, 40) : ''
  const parts = [model]
  if (limits?.five_hour) parts.push(`session ${Math.round(limits.five_hour.used_percentage)}%`)
  if (limits?.seven_day) parts.push(`week ${Math.round(limits.seven_day.used_percentage)}%`)
  return parts.filter(Boolean).join(' · ')
}

const CACHE = path.join(os.tmpdir(), 'och-claude-limits.json')

async function send(limits, root, side) {
  let text = ''
  try { text = readFileSync(path.join(root, '.env'), 'utf8') } catch { return }
  const file = Object.fromEntries(text.split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  const token = envOf(file, 'API_TOKEN')
  if (!token) return
  const body = JSON.stringify({ v: 1, ...limits, ...(side ? { side } : {}) })
  // The status line redraws often: only a change is sent.
  try { if (readFileSync(CACHE, 'utf8') === body) return } catch { /* first time */ }
  const r = await fetch(`http://127.0.0.1:${envOf(file, 'PORT') || '8787'}/office/limits`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(800),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body,
  })
  await r.arrayBuffer()
  if (r.ok) try { writeFileSync(CACHE, body) } catch { /* not kept: sent again next time */ }
}

async function main() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  let input = null
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* nothing to show */ }
  const limits = limitsOf(input)
  process.stdout.write(`${lineOf(input, limits)}\n`)
  if (limits) await send(limits, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), sideOf(input?.transcript_path)).catch(() => {})
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {}).finally(() => process.exit(0))
}
