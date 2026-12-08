// `oc-manager tunnel ...`: deploy your own relay, keep the tunnel token and start or stop the agent.
// The token lives only in this app's .env; the relay only ever receives its hash as a secret.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hashToken, isToken, newToken, tunnelId } from '../relay/src/protocol.mjs'

/** The text of a .env with `key` set to `value`; every other line is kept as it was. */
export function withEnv(text, key, value) {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.startsWith(`${key}=`))
  if (at >= 0) lines[at] = `${key}=${value}`
  else {
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
    lines.push(`${key}=${value}`, '')
  }
  return lines.join('\n')
}

/** The public workers.dev address in what `wrangler deploy` reported, or null. */
export function deployedUrl(output) {
  const host = output.match(/[a-z0-9-]+(\.[a-z0-9-]+)*\.workers\.dev/i)?.[0]
  return host ? `https://${host}` : null
}

export function relayAddress(text) {
  try {
    const url = new URL(text.trim())
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null
  } catch { return null }
}

const USAGE = `Usage: oc-manager tunnel <command>
  setup           deploy your own relay on your Cloudflare account (asks before deploying)
  start | stop    connect this computer to the relay, or disconnect it
  status          is it connected, and at which address
  token           show the tunnel token   (--rotate makes a new one)
  url <https://…> use a relay you deployed yourself
  logs            follow the agent's log`

export async function tunnelCommand(args, { root, ok, fail, warn, ask, compose, composeOutput }) {
  const [action = 'status', ...flags] = args
  const envFile = path.join(root, '.env')
  const relayDir = path.join(root, 'relay')
  const read = () => Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  const save = (key, value) => {
    fs.writeFileSync(envFile, withEnv(fs.readFileSync(envFile, 'utf8'), key, value))
    fs.chmodSync(envFile, 0o600)
  }
  const token = (rotate = false) => {
    let t = read().OCM_TUNNEL_TOKEN
    if (rotate || !isToken(t)) { t = newToken(); save('OCM_TUNNEL_TOKEN', t) }
    return t
  }
  const wrangler = (argv, opts = {}) => spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', ...argv],
    { cwd: relayDir, encoding: 'utf8', stdio: 'inherit', shell: process.platform === 'win32', ...opts })
  const secret = (name, value) => wrangler(['secret', 'put', name], { input: value, stdio: ['pipe', 'inherit', 'inherit'] }).status === 0
  const profile = ['--profile', 'tunnel']
  const connect = () => compose(...profile, 'up', '-d', '--force-recreate', '--no-deps', 'tunnel')
  const show = async (t) => {
    const url = read().OCM_TUNNEL_URL
    console.log(`\n  Address  ${url || '(no relay yet: oc-manager tunnel setup)'}\n  Tunnel   ${tunnelId(await hashToken(t))}\n  Token    ${t}\n`)
    console.log('  Anyone with this token reaches your dashboard login. Keep it like a password.\n')
  }

  if (action === 'setup') {
    console.log(`This deploys the relay in ${relayDir} to YOUR Cloudflare account (free plan), as the Worker "ocm-relay".`)
    console.log('Your dashboard becomes reachable from the internet to whoever has the tunnel token AND your dashboard password.')
    console.log('TLS ends at Cloudflare, so Cloudflare could see the traffic in clear.\n')
    if (!/^y(es)?$/i.test((await ask('Deploy it now? [y/N] ')).trim())) { warn('Nothing was changed.'); return 1 }
    if (!fs.existsSync(path.join(relayDir, 'node_modules'))) {
      console.log('\nInstalling the deploy tool (wrangler)...')
      const r = spawnSync('npm', ['ci'], { cwd: relayDir, stdio: 'inherit', shell: process.platform === 'win32' })
      if (r.status !== 0) { fail('npm ci failed: see above.'); return 1 }
    }
    if (wrangler(['whoami'], { stdio: 'pipe' }).stdout?.includes('not authenticated') !== false) {
      console.log('\nSigning in to Cloudflare: a browser window opens, approve it there.')
      if (wrangler(['login']).status !== 0) { fail('Could not sign in.'); return 1 }
    }
    // Attached to the terminal, because a first deploy may ask you things; the address comes from wrangler's report file.
    const report = path.join(os.tmpdir(), `ocm-relay-deploy-${process.pid}.json`)
    const deployed = wrangler(['deploy'], { env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: report } })
    let reported = ''
    try { reported = fs.readFileSync(report, 'utf8'); fs.rmSync(report) } catch { /* asked below */ }
    if (deployed.status !== 0) { fail('wrangler deploy failed: see above.'); return 1 }
    const t = token()
    if (!secret('COOKIE_SECRET', randomBytes(32).toString('hex')) || !secret('ALLOWED_HASHES', await hashToken(t))) {
      fail('Could not set the secrets: run setup again.'); return 1
    }
    const url = deployedUrl(reported) ?? relayAddress(await ask('Address of the relay (https://...): '))
    if (!url) { fail('No address. Set it with: oc-manager tunnel url https://...'); return 1 }
    save('OCM_TUNNEL_URL', url)
    save('OCM_TUNNEL', 'on')
    if (connect()) { fail('The relay is deployed, but the agent did not start. Is OC Manager running? (oc-manager start)'); return 1 }
    ok('Relay deployed and this computer connected.')
    await show(t)
    return 0
  }
  if (action === 'url') {
    const url = relayAddress(flags[0] ?? '')
    if (!url) { fail('Give the https:// address of your relay.'); return 2 }
    save('OCM_TUNNEL_URL', url)
    ok(`Relay address saved: ${url}`)
    return 0
  }
  if (action === 'start') {
    if (!read().OCM_TUNNEL_URL) { fail('No relay yet. Run: oc-manager tunnel setup'); return 1 }
    const t = token()
    save('OCM_TUNNEL', 'on')
    if (connect()) { fail('Could not start the agent. Is OC Manager running? (oc-manager start)'); return 1 }
    ok(`Connecting to ${read().OCM_TUNNEL_URL} (tunnel ${tunnelId(await hashToken(t))}). Check with: oc-manager tunnel status`)
    return 0
  }
  if (action === 'stop') {
    save('OCM_TUNNEL', 'off')
    if (compose(...profile, 'rm', '--stop', '--force', 'tunnel')) { fail('Could not stop it.'); return 1 }
    ok('Disconnected. Your dashboard is not reachable from outside.')
    return 0
  }
  if (action === 'status') {
    const env = read()
    const running = composeOutput(...profile, 'ps', '--status', 'running', '-q', 'tunnel').trim() !== ''
    if (!env.OCM_TUNNEL_URL) warn('No relay yet. Run: oc-manager tunnel setup')
    else console.log(`  Relay   ${env.OCM_TUNNEL_URL}`)
    if (!running) { console.log('  Agent   stopped'); return 0 }
    console.log('  Agent   running')
    console.log(composeOutput(...profile, 'logs', '--no-log-prefix', '--tail', '4', 'tunnel').trimEnd().replace(/^/gm, '    '))
    return 0
  }
  if (action === 'token') {
    const rotate = flags.includes('--rotate')
    const t = token(rotate)
    if (rotate && read().OCM_TUNNEL_URL) {
      console.log('Telling your relay about the new token...')
      if (!secret('ALLOWED_HASHES', await hashToken(t))) {
        warn('Could not update the relay. Run `oc-manager tunnel setup` again, or set the ALLOWED_HASHES secret yourself.')
      }
      if (read().OCM_TUNNEL === 'on') connect()
      ok('New token. The old one no longer works.')
    }
    await show(t)
    return 0
  }
  if (action === 'logs') return compose(...profile, 'logs', '-f', '--tail', '50', 'tunnel')
  console.log(USAGE)
  return 2
}
