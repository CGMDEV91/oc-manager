// 0.4.0 renamed the app's own names from FAM (the project's first name) to OCM: the .env settings, the token variable
// OpenCode reads, and the containers. `oc-manager start` (and the installer) run this on an older install, once: every
// step does nothing when it was already done. Values never change, only names: the master key stays the same, so stored
// keys and backups remain readable. Until 1.0 the backend, compose file, plugin and hook still read FAM_* too.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const PREFIX = 'OCM_', LEGACY = 'FAM_'
export const LEGACY_CONTAINERS = ['fam-backend', 'fam-frontend']
const MARK = ['# >>> opencode-accounts-manager >>>', '# <<< opencode-accounts-manager <<<']

/** The settings with each FAM_X that has no OCM_X read as OCM_X, for code that runs before (or without) the rename. */
export function withLegacy(env) {
  const out = { ...env }
  for (const [k, v] of Object.entries(env)) if (k.startsWith(LEGACY) && !(PREFIX + k.slice(LEGACY.length) in env)) out[PREFIX + k.slice(LEGACY.length)] = v
  return out
}

/** Renames the FAM_ keys of a .env text, keeping values, order and comments. A key already present under both names
 *  with different values is left as it is and reported: the user has to choose (never for the master key silently). */
export function renameEnvText(text) {
  const lines = text.split(/(?<=\n)/)
  const value = (name) => lines.map((l) => l.match(new RegExp(`^${name}=(.*?)\\r?\\n?$`))).find(Boolean)?.[1]
  const renamed = [], conflicts = []
  const out = []
  for (const line of lines) {
    const m = line.match(/^FAM_([A-Za-z0-9_]+)=(.*?)(\r?\n)?$/)
    if (m) {
      const name = PREFIX + m[1], current = value(name)
      if (current === undefined) { out.push(`${name}=${m[2]}${m[3] ?? ''}`); renamed.push(name); continue }
      if (current === m[2]) continue                   // already copied: the old line goes
      conflicts.push(name)
      out.push(line)
      continue
    }
    out.push(line.startsWith('#') ? line.replace(/\bFAM_/g, PREFIX) : line)
  }
  return { text: out.join(''), renamed, conflicts }
}

/** Shell profiles: adds OCM_API_TOKEN next to FAM_API_TOKEN inside the block the installer wrote (nothing else is
 *  touched). The old line stays until 1.0 for an OpenCode config not rewritten yet. Prints each file it changed. */
export const PROFILE_SCRIPT = `
for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
  [ -f "$f" ] || continue
  grep -qx '${MARK[0]}' "$f" || continue
  sed -n '/^${MARK[0]}$/,/^${MARK[1]}$/p' "$f" | grep -q '^export OCM_API_TOKEN=' && continue
  sed -n '/^${MARK[0]}$/,/^${MARK[1]}$/p' "$f" | grep -q '^export FAM_API_TOKEN=' || continue
  sed -i '/^${MARK[0]}$/,/^${MARK[1]}$/s/^export FAM_API_TOKEN=\\(.*\\)$/export OCM_API_TOKEN=\\1\\nexport FAM_API_TOKEN=\\1/' "$f" && echo "$f"
done`

/** Windows user variable: OCM_API_TOKEN gets the value of FAM_API_TOKEN, only when that is this install's token.
 *  The value travels in an environment variable, never on the command line. Answers none, other, done or set. */
export const WINDOWS_SCRIPT = `
$want = $env:OCM_EXPECTED
if ([Environment]::GetEnvironmentVariable('OCM_API_TOKEN','User') -eq $want) { 'done'; return }
$old = [Environment]::GetEnvironmentVariable('FAM_API_TOKEN','User')
if (-not $old) { 'none' } elseif ($old -ne $want) { 'other' } else { [Environment]::SetEnvironmentVariable('OCM_API_TOKEN', $old, 'User'); 'set' }`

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
  if (profiles.ok) profiles.out.split('\n').filter(Boolean).forEach((f) => done.push(`OCM_API_TOKEN added to ${f}`))
  else if (host !== 'windows') failed.push('shell profile')
  if (host === 'windows' || (host === 'wsl' && windowsCopy)) {
    const env = { ...process.env, OCM_EXPECTED: token }
    if (host === 'wsl') env.WSLENV = [process.env.WSLENV, 'OCM_EXPECTED/w'].filter(Boolean).join(':')
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], { env, cwd: host === 'wsl' ? '/mnt/c' : undefined })
    const answer = r.out.split('\n').pop()
    if (answer === 'set') done.push('Windows user variable OCM_API_TOKEN set')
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

/** The settings and OpenCode's environment, before the containers start (the old containers go in `oc-manager`, right
 *  before the new ones start). Prints what it changed and returns { changed, failed }. */
export function migrateBeforeStart({ root, host, ok, warn, title }) {
  const envResult = migrateEnvFile(root)
  if (!envResult) return { changed: false }
  if (!envResult.changed) return { changed: false }
  title('Moving to the new names (FAM -> OCM)')
  ok(`.env: ${envResult.renamed.length} setting(s) renamed FAM_* -> OCM_*, same values. Previous file: ${envResult.copy}`)
  if (envResult.conflicts.length) warn(`Present under both names with different values, left as they were: ${envResult.conflicts.join(', ')}`)
  const env = withLegacy(Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
  const vars = migrateClientVars({ host, token: env.OCM_API_TOKEN, windowsCopy: Boolean(env.OCM_EXTRA_OUT_DIR) })
  vars.done.forEach((d) => ok(d))
  if (vars.failed.length) {
    // OpenCode keeps reading the old variable until the installer can set the new one.
    setEnvKey(root, 'OCM_OPENCODE_TOKEN_ENV', 'FAM_API_TOKEN')
    warn(`Could not update ${vars.failed.join(' and ')}: OpenCode keeps using FAM_API_TOKEN. Run oc-manager setup to finish.`)
  }
  return { changed: true, failed: vars.failed }
}
