#!/usr/bin/env node
// Try remote access without a Cloudflare account: the relay runs on this computer (wrangler dev) and the agent
// connects it to your running dashboard. A throwaway token each time; nothing is saved. Ctrl+C stops everything.
//   cd relay && npm ci && npm run try
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createAgent } from '../scripts/tunnel.mjs'
import { hashToken, newToken } from './src/protocol.mjs'

const port = Number(process.env.PORT || 8798)
const target = process.env.TARGET || 'http://127.0.0.1:8788'
const relay = `http://127.0.0.1:${port}`
const token = newToken()

const wrangler = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1',
  '--var', `COOKIE_SECRET:${randomBytes(32).toString('hex')}`, '--var', `ALLOWED_HASHES:${await hashToken(token)}`],
{ cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: 'ignore', detached: true })
let agent
const stop = () => { agent?.stop(); try { process.kill(-wrangler.pid) } catch { /* gone */ } process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

let ready = false
for (let i = 0; i < 200 && !ready; i++) {
  ready = await fetch(`${relay}/__ocm/login`).then((r) => r.ok, () => false)
  if (!ready) await new Promise((r) => setTimeout(r, 300))
}
if (!ready) { console.error('The local relay did not start. Run `npx wrangler dev` to see why.'); stop() }
agent = createAgent({ relay, token, target, log: (m) => console.log(m) })
console.log(`\n  Open    http://localhost:${port}\n  Token   ${token}\n\n  Then log in to your dashboard as usual. Ctrl+C stops it.\n`)
