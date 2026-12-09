// What version of the code the running containers were built from, so `och start` notices an update (after a
// git pull or a new download), rebuilds, and says what is new. The database migrates itself when the backend starts.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const STATE = (root) => path.join(root, 'data', '.och.json')
const SKIP = new Set(['node_modules', 'dist', '__pycache__', '.venv', '.pytest_cache', 'data', 'backups', '.git'])

/** The version written in CHANGELOG.md (the first "## x.y.z" heading). */
export function currentVersion(root) {
  try { return fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').match(/^## (\d+\.\d+\.\d+)/m)?.[1] ?? '0.0.0' } catch { return '0.0.0' }
}

/** Changes when the code that goes into the containers changes: the git commit, or (without git) the files themselves. */
export function fingerprint(root) {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (git.status === 0 && git.stdout.trim()) return git.stdout.trim()
  const hash = createHash('sha1')
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIP.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else { const st = fs.statSync(p); hash.update(`${p}:${st.size}:${st.mtimeMs}`) }
    }
  }
  for (const d of ['backend', 'frontend', 'docker-compose.yml']) {
    const p = path.join(root, d)
    if (!fs.existsSync(p)) continue
    if (fs.statSync(p).isDirectory()) walk(p); else hash.update(fs.readFileSync(p))
  }
  return hash.digest('hex')
}

export function readState(root) {
  for (const file of [STATE(root), path.join(root, 'data', '.oc-manager.json')]) {   // the old name until 1.0
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* try the next */ }
  }
  return null
}

/** Remembers that the containers now run this code. */
export function writeState(root) {
  fs.mkdirSync(path.dirname(STATE(root)), { recursive: true })
  fs.writeFileSync(STATE(root), `${JSON.stringify({ version: currentVersion(root), code: fingerprint(root), built: new Date().toISOString() })}\n`)
}

const newer = (a, b) => {   // a > b, for "x.y.z"
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** The CHANGELOG sections newer than `since` (all when unknown, at most `max`): [{ version, lines }]. */
export function whatsNew(root, since, max = 3) {
  let text = ''
  try { text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8') } catch { return [] }
  const out = []
  for (const part of text.split(/^## /m).slice(1)) {
    const [head, ...body] = part.split('\n')
    const version = head.match(/^(\d+\.\d+\.\d+)/)?.[1]
    if (!version || (since && !newer(version, since))) continue
    out.push({ version, title: head.trim(), lines: body.map((l) => l.trim()).filter((l) => l.startsWith('- ')) })
    if (out.length >= max) break
  }
  return out
}
