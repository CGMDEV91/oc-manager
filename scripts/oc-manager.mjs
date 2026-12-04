#!/usr/bin/env node
// oc-manager: everyday commands for OpenCode Accounts Manager. Installed on your PATH by the installer.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checks, printChecks, printFixes } from './doctor.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.platform === 'win32' ? 'windows' : /microsoft/i.test(os.release()) ? 'wsl' : 'linux'
const [command = 'help', ...rest] = process.argv.slice(2)

const tty = process.stdout.isTTY
const color = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s)
const bold = color(1), dim = color(2), red = color(31), green = color(32), yellow = color(33), cyan = color(36)
const ok = (s) => console.log(`${green('✔')} ${s}`)
const fail = (s) => console.log(`${red('✘')} ${s}`)

function readEnv() {
  const file = path.join(ROOT, '.env')
  if (!fs.existsSync(file)) return {}
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
}
const env = readEnv()
const PORT = env.FAM_PORT || '8787'
const DASHBOARD = `http://${env.FAM_DASHBOARD_HOST || 'oc-manager.localhost'}:${env.FAM_DASHBOARD_PORT || '8788'}`
const composeEnv = { ...process.env, ...(process.getuid ? { FAM_UID: String(process.getuid()), FAM_GID: String(process.getgid()) } : {}) }

/** Runs a command attached to this terminal and returns its exit code. */
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: composeEnv, ...opts }).status ?? 1
const compose = (...args) => sh('docker', ['compose', ...args])
const needsSetup = () => { if (env.FAM_MASTER_KEY) return false; fail(`Not installed yet. Run: ${bold('oc-manager setup')}`); return true }

async function api(method, route) {
  const res = await fetch(`http://127.0.0.1:${PORT}${route}`, {
    method, headers: { authorization: `Bearer ${env.FAM_ADMIN_TOKEN}` }, signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`)
  return res.json()
}
const serverUp = () => fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)

function openUrl(url) {
  if (HOST === 'windows') return sh('cmd', ['/c', 'start', '', url])
  if (HOST === 'wsl') { spawnSync('cmd.exe', ['/c', 'start', '', url], { cwd: '/mnt/c', stdio: 'ignore' }); return 0 }
  return sh('xdg-open', [url])
}

function ensureDirs() {
  const base = env.FAM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config')
  for (const d of [path.join(ROOT, 'data', 'extra-out'), path.join(ROOT, 'data', 'extra-global'), path.join(base, 'opencode'),
    path.join(base, 'opencode-accounts-manager')]) fs.mkdirSync(d, { recursive: true })
}

const COMMANDS = {
  start: ['Start the proxy and the dashboard', async () => {
    if (needsSetup()) return 1
    ensureDirs()
    if (compose('up', '-d', '--wait')) return 1
    ok(`Running. Dashboard ${cyan(DASHBOARD)}, proxy http://127.0.0.1:${PORT}/v1`)
    return 0
  }],
  stop: ['Stop them (data is kept)', () => compose('stop')],
  restart: ['Restart them', () => compose('restart')],
  status: ['Show whether it runs, and each account right now', async () => {
    if (needsSetup()) return 1
    if (!(await serverUp())) { fail(`Not running. Start it with: ${bold('oc-manager start')}`); return 1 }
    ok(`Running. Dashboard ${cyan(DASHBOARD)}, proxy http://127.0.0.1:${PORT}/v1`)
    const live = await api('GET', '/api/usage/live')
    const resets = new Date(live.quota_day.resets_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    console.log(dim(`\nQuota day resets at ${resets}. Figures are local estimates.\n`))
    for (const a of live.accounts) {
      const st = !a.enabled ? dim('disabled') : a.status === 'available' ? green('● available') : yellow(`◐ ${a.status.replace('_', ' ')}`)
      const t = a.totals.quota_day
      console.log(`  ${bold(a.display_name.padEnd(16))} ${st.padEnd(22)} ${String(t.requests).padStart(5)} requests  ${String(t.input_tokens + t.output_tokens).padStart(10)} tokens today`)
      for (const m of a.models) for (const w of m.windows.filter((x) => x.percent !== null || x.blocked_until)) {
        console.log(dim(`  ${''.padEnd(16)} ${w.dimension.toUpperCase()} ${m.model}: ${w.blocked_until ? red('blocked') : `${w.percent}% of ${w.limit}`}`))
      }
    }
    return 0
  }],
  describe: ['Show URLs, containers and whether every requirement is installed', async () => {
    const up = await serverUp()
    console.log(`\n${bold('OpenCode Accounts Manager')}\n`)
    console.log(`  Status      ${up ? green('● running') : yellow(env.FAM_MASTER_KEY ? '○ stopped (oc-manager start)' : '○ not installed (run the installer)')}`)
    console.log(`  Dashboard   ${cyan(DASHBOARD)}`)
    console.log(`  Proxy       http://127.0.0.1:${PORT}/v1`)
    console.log(`  Folder      ${ROOT}`)
    console.log(`  Data        ${path.join(ROOT, 'data')}`)
    console.log(`  OpenCode    ${path.join(env.FAM_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager', 'opencode.json')}`)
    const ps = spawnSync('docker', ['compose', 'ps', '--format', '{{.Service}}: {{.Status}}'], { cwd: ROOT, encoding: 'utf8', env: composeEnv })
    console.log(`\n${bold('Containers')}`)
    console.log(ps.stdout?.trim() ? ps.stdout.trim().split('\n').map((l) => `  ${l}`).join('\n') : dim('  none running'))
    console.log(`\n${bold('Requirements')}`)
    const found = await checks({ ports: [PORT, env.FAM_DASHBOARD_PORT || '8788'], running: up })
    printChecks(found)
    return printFixes(found) ? 0 : 1
  }],
  open: ['Open the dashboard in your browser', () => openUrl(DASHBOARD)],
  password: ['Set or reset the dashboard password  [user]', () => sh('docker', ['exec', '-it', 'fam-backend', 'python', '-m', 'app.cli', 'set-password', rest[0] || 'admin'])],
  sync: ['Rewrite the OpenCode config (then restart OpenCode)', async () => {
    if (needsSetup()) return 1
    const r = await api('POST', '/api/opencode/sync')
    if (!r.ok) { fail(r.error); return 1 }
    ok(`${r.models.length} model(s) written as ${r.format}${r.extra_path ? ' (+ Windows copy)' : ''}. Restart OpenCode to see them.`)
    return r.extra_error ? 1 : 0
  }],
  logs: ['Follow the server log', () => compose('logs', '-f', '--tail', '100', 'backend')],
  backup: ['Write an encrypted backup to backups/', () => {
    if (needsSetup()) return 1
    const name = `fam-backup-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.enc`
    if (sh('docker', ['exec', '-w', '/srv/backend', 'fam-backend', 'python', '-m', 'app.cli', 'backup', `/data/${name}`], { stdio: 'ignore' })) {
      fail('Backup failed: is it running? (oc-manager start)'); return 1
    }
    fs.mkdirSync(path.join(ROOT, 'backups'), { recursive: true })
    const target = path.join(ROOT, 'backups', name)
    fs.renameSync(path.join(ROOT, 'data', name), target)
    try { fs.chmodSync(target, 0o600) } catch { /* Windows */ }
    ok(`Backup written: ${target}`)
    console.log(dim('  Only readable with your FAM_MASTER_KEY.'))
    return 0
  }],
  restore: ['Restore a backup  <file> [--replace]', () => {
    if (!rest[0] || !fs.existsSync(rest[0])) { fail('Usage: oc-manager restore <backup file> [--replace]'); return 2 }
    const file = path.resolve(rest[0])
    compose('stop', 'backend')
    const code = compose('run', '--rm', '--no-deps', '-v', `${file}:/tmp/backup.enc:ro`, 'backend', 'python', '-m', 'app.cli', 'restore',
      '/tmp/backup.enc', ...rest.slice(1).filter((a) => a === '--replace'))
    compose('up', '-d', '--wait')
    return code
  }],
  update: ['Pull the latest version and rebuild', () => {
    if (fs.existsSync(path.join(ROOT, '.git')) && sh('git', ['pull', '--ff-only'])) return 1
    ensureDirs()
    return compose('up', '-d', '--build', '--wait')
  }],
  setup: ['Run the installer (first install, reconfigure)', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), ...rest])],
  check: ['Check requirements and detect OpenCode, changing nothing', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), '--check'])],
  uninstall: ['Remove the environment variables and this command (keeps data)', () =>
    sh(process.execPath, [path.join(ROOT, 'scripts', 'install-oc-manager.mjs'), '--uninstall'])],
  help: ['Show this help', () => {
    console.log(`\n${bold('oc-manager')} ${dim('(OpenCode Accounts Manager)')}\n`)
    for (const [name, [text]] of Object.entries(COMMANDS)) console.log(`  ${cyan(name.padEnd(10))} ${text}`)
    console.log(dim(`\n  Dashboard ${DASHBOARD}, installed at ${ROOT}\n`))
    return 0
  }],
}

const entry = COMMANDS[command] ?? COMMANDS[{ '--help': 'help', '-h': 'help' }[command]]
if (!entry) { fail(`Unknown command '${command}'.`); COMMANDS.help[1](); process.exit(2) }
Promise.resolve(entry[1]()).then((code) => process.exit(code ?? 0), (e) => { fail(e.message); process.exit(1) })
