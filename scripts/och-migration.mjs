// The names of the app changed twice: FAM -> OCM in 0.4.0, and OCM -> OCH (OpenCode Harbor) in 0.15.0. `och start` (and
// `oc-manager start`, which runs it) call this on an older install: every step does nothing when it was already done.
// Values never change, only names: the master key stays the same, so stored keys, the database and backups remain
// readable. Until 1.0 the backend, compose file, plugin and hooks still read the OCM_* and FAM_* names too.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const PREFIX = 'OCH_'
export const LEGACY_PREFIXES = ['OCM_', 'FAM_']   // the newest first: it wins when both exist
export const LEGACY_CONTAINERS = ['ocm-backend', 'ocm-frontend', 'fam-backend', 'fam-frontend']
const MARK = ['# >>> opencode-accounts-manager >>>', '# <<< opencode-accounts-manager <<<']
const OLD_CMD_MARK = ['# >>> oc-manager command >>>', '# <<< oc-manager command <<<']
const CMD_MARK = ['# >>> och command >>>', '# <<< och command <<<']

/** The settings with each OCM_X / FAM_X that has no OCH_X read as OCH_X, for code that runs before (or without) the rename. */
export function withLegacy(env) {
  const out = { ...env }
  for (const legacy of LEGACY_PREFIXES) {
    for (const [k, v] of Object.entries(env)) if (k.startsWith(legacy) && !(PREFIX + k.slice(legacy.length) in out)) out[PREFIX + k.slice(legacy.length)] = v
  }
  return out
}

/** Renames the OCM_ and FAM_ keys of a .env text to OCH_, keeping values, order and comments. A key present under two
 *  names with different values is left as it is and reported: the user has to choose (never for the master key silently). */
export function renameEnvText(text) {
  const lines = text.split(/(?<=\n)/)
  const value = (name) => lines.map((l) => l.match(new RegExp(`^${name}=(.*?)\\r?\\n?$`))).find(Boolean)?.[1]
  const renamed = [], conflicts = [], produced = {}
  const out = []
  for (const line of lines) {
    const m = line.match(/^(?:OCM|FAM)_([A-Za-z0-9_]+)=(.*?)(\r?\n)?$/)
    if (m) {
      const name = PREFIX + m[1], current = value(name) ?? produced[name]
      if (current === undefined) { out.push(`${name}=${m[2]}${m[3] ?? ''}`); renamed.push(name); produced[name] = m[2]; continue }
      if (current === m[2]) continue                   // already copied: the old line goes
      conflicts.push(name)
      out.push(line)
      continue
    }
    out.push(line.startsWith('#') ? line.replace(/\b(?:OCM|FAM)_/g, PREFIX) : line)
  }
  return { text: out.join(''), renamed, conflicts }
}

/** Shell profiles: adds OCH_API_TOKEN next to OCM_API_TOKEN (or FAM_API_TOKEN) inside the block the installer wrote
 *  (nothing else is touched). The old line stays until 1.0 for an OpenCode config not rewritten yet. Prints each file it
 *  changed. */
export const PROFILE_SCRIPT = `
for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
  [ -f "$f" ] || continue
  grep -qx '${MARK[0]}' "$f" || continue
  block=$(sed -n '/^${MARK[0]}$/,/^${MARK[1]}$/p' "$f")
  printf '%s\\n' "$block" | grep -q '^export OCH_API_TOKEN=' && continue
  for old in OCM FAM; do
    printf '%s\\n' "$block" | grep -q "^export \${old}_API_TOKEN=" || continue
    sed -i "/^${MARK[0]}$/,/^${MARK[1]}$/s/^export \${old}_API_TOKEN=\\(.*\\)$/export OCH_API_TOKEN=\\1\\nexport \${old}_API_TOKEN=\\1/" "$f" && echo "$f"
    break
  done
done`

/** Windows user variable: OCH_API_TOKEN gets the value of OCM_API_TOKEN (or FAM_API_TOKEN), only when that is this
 *  install's token. The value travels in an environment variable, never on the command line. Answers none, other, done or set. */
export const WINDOWS_SCRIPT = `
$want = $env:OCH_EXPECTED
if ([Environment]::GetEnvironmentVariable('OCH_API_TOKEN','User') -eq $want) { 'done'; return }
$old = [Environment]::GetEnvironmentVariable('OCM_API_TOKEN','User')
if (-not $old) { $old = [Environment]::GetEnvironmentVariable('FAM_API_TOKEN','User') }
if (-not $old) { 'none' } elseif ($old -ne $want) { 'other' } else { [Environment]::SetEnvironmentVariable('OCH_API_TOKEN', $old, 'User'); 'set' }`

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 60_000, ...opts })
  return { ok: r.status === 0, out: `${r.stdout || ''}`.replace(/\r|\0/g, '').trim() }
}

function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15) }

/** Renames the .env keys, after copying the file to backups/ (private, as the .env itself). */
export function migrateEnvFile(root) {
  const file = path.join(root, '.env')
  if (!fs.existsSync(file)) return null
  const before = fs.readFileSync(file, 'utf8')
  const result = renameEnvText(before)
  if (!result.renamed.length && result.text === before) return { ...result, changed: false }
  const copy = path.join(root, 'backups', `env-before-rename-${stamp()}`)
  fs.mkdirSync(path.dirname(copy), { recursive: true })
  fs.writeFileSync(copy, before, { mode: 0o600 })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, result.text, { mode: 0o600 })
  fs.renameSync(tmp, file)
  return { ...result, changed: true, copy }
}

function setEnvKey(root, key, value) {
  const file = path.join(root, '.env')
  const text = fs.readFileSync(file, 'utf8')
  const line = new RegExp(`^${key}=.*$`, 'm')
  fs.writeFileSync(file, line.test(text) ? text.replace(line, () => `${key}=${value}`) : `${text.replace(/\n?$/, '\n')}${key}=${value}\n`, { mode: 0o600 })
}

/** OpenCode's environment: the shell profiles of this side and the Windows user variable when OpenCode on Windows uses
 *  this install (the server runs there, or in WSL with the Windows copy of the config). */
export function migrateClientVars({ host, token, windowsCopy = false }) {
  const done = [], failed = []
  if (!token) return { done, failed }
  const profiles = host === 'windows' ? run('wsl.exe', ['--', 'bash', '-s'], { input: PROFILE_SCRIPT }) : run('bash', ['-s'], { input: PROFILE_SCRIPT })
  if (profiles.ok) profiles.out.split('\n').filter(Boolean).forEach((f) => done.push(`OCH_API_TOKEN added to ${f}`))
  else if (host !== 'windows') failed.push('shell profile')
  if (host === 'windows' || (host === 'wsl' && windowsCopy)) {
    const env = { ...process.env, OCH_EXPECTED: token }
    if (host === 'wsl') env.WSLENV = [process.env.WSLENV, 'OCH_EXPECTED/w'].filter(Boolean).join(':')
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], { env, cwd: host === 'wsl' ? '/mnt/c' : undefined })
    const answer = r.out.split('\n').pop()
    if (answer === 'set') done.push('Windows user variable OCH_API_TOKEN set')
    else if (!r.ok || !['none', 'other', 'done'].includes(answer)) failed.push('Windows user variables')
  }
  return { done, failed }
}

/** Containers named the old way that belong to THIS folder (another copy of the app is never touched). */
export function legacyContainers(root) {
  const r = run('docker', ['ps', '-a', '--filter', 'label=com.docker.compose.project.working_dir', '--format', '{{.Names}}|{{.Label "com.docker.compose.project.working_dir"}}'])
  if (!r.ok) return []
  const real = (p) => { try { return fs.realpathSync(p) } catch { return p } }
  return r.out.split('\n').map((l) => l.split('|')).filter(([name, dir]) => LEGACY_CONTAINERS.includes(name) && dir && real(dir) === real(root)).map(([name]) => name)
}

/** Old containers go before the new ones start (same ports). Data lives in ./data, not in the containers. */
export function removeLegacyContainers(root) {
  const names = legacyContainers(root)
  if (!names.length) return []
  return run('docker', ['rm', '-f', ...names]).ok ? names : []
}

/** Old images, once nothing uses them any more (a running copy elsewhere keeps its own). */
export function removeLegacyImages() {
  const removed = []
  for (const image of LEGACY_CONTAINERS) {
    if (!run('docker', ['image', 'inspect', image]).ok) continue
    if (run('docker', ['ps', '-a', '-q', '--filter', `ancestor=${image}`]).out) continue
    if (run('docker', ['image', 'rm', image]).ok) removed.push(image)
  }
  return removed
}

/** Before the first migration: the database and the settings are copied to backups/before-och-<date>/ (nothing is moved). */
export function backupData(root) {
  const dir = path.join(root, 'backups', `before-och-${stamp()}`)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const copied = []
  for (const [from, name] of [['.env', '.env'], ['data/fam.db', 'fam.db'], ['data/fam.db-wal', 'fam.db-wal'], ['data/fam.db-shm', 'fam.db-shm'], ['data/.oc-manager.json', 'oc-manager.json']]) {
    const src = path.join(root, from)
    if (!fs.existsSync(src)) continue
    fs.copyFileSync(src, path.join(dir, name)); copied.push(name)
  }
  return { dir, copied }
}

/** The settings and OpenCode's environment, before the containers start (the old containers go in `och`, right
 *  before the new ones start). Prints what it changed and returns { changed, failed }. */
export function migrateBeforeStart({ root, host, ok, warn, title }) {
  const file = path.join(root, '.env')
  if (!fs.existsSync(file) || !renameEnvText(fs.readFileSync(file, 'utf8')).renamed.length) return { changed: false }
  title('Moving to OpenCode Harbor (new names, same data)')
  const oldName = (fs.readFileSync(file, 'utf8').match(/^(OCM|FAM)_API_TOKEN=/m) ?? [])[0]?.slice(0, -1) ?? 'FAM_API_TOKEN'
  const backup = backupData(root)
  ok(`Backup of your data and settings: ${backup.dir}`)
  const envResult = migrateEnvFile(root)
  ok(`.env: ${envResult.renamed.length} setting(s) renamed to OCH_*, same values`)
  if (/^OCH_DASHBOARD_HOST=oc-manager\.localhost\r?$/m.test(fs.readFileSync(file, 'utf8'))) {
    setEnvKey(root, 'OCH_DASHBOARD_HOST', 'och.localhost')   // the old address redirects to the new one
    ok('Dashboard address: oc-manager.localhost -> och.localhost')
  }
  if (envResult.conflicts.length) warn(`Present under both names with different values, left as they were: ${envResult.conflicts.join(', ')}`)
  const env = withLegacy(Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
  const vars = migrateClientVars({ host, token: env.OCH_API_TOKEN, windowsCopy: Boolean(env.OCH_EXTRA_OUT_DIR) })
  vars.done.forEach((d) => ok(d))
  if (vars.failed.length) {
    // OpenCode keeps reading the old variable until the installer can set the new one.
    setEnvKey(root, 'OCH_OPENCODE_TOKEN_ENV', oldName)
    warn(`Could not update ${vars.failed.join(' and ')}: OpenCode keeps using ${oldName}. Run och setup to finish.`)
  }
  return { changed: true, failed: vars.failed }
}

