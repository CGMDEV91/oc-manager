// Start, stop and refresh the Agents runner (scripts/och-runner.mjs) from och. Kept apart from och.mjs so it can be tested.
// The runner is only ever stopped through the pid och recorded when it started it: never by name.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** The scripts the runner process loads (och-runner.mjs and its local imports). A change to any of them needs a restart. */
export const RUNNER_FILES = ['och-runner.mjs', 'och-runner-claude.mjs', 'och-runner-files.mjs', 'och-runner-own.mjs', 'och-runner-usage.mjs',
  'plan-side.mjs', 'claude-office-plugin.mjs', 'claude-launch.mjs', 'claude-hook.mjs', 'och-migration.mjs']

/** A hash of the runner's code as it is on disk now. Missing files count as empty. */
export function runnerCode(root) {
  const hash = createHash('sha256')
  for (const f of RUNNER_FILES) {
    hash.update(`${f}\0`)
    try { hash.update(fs.readFileSync(path.join(root, 'scripts', f))) } catch { /* not there */ }
    hash.update('\0')
  }
  return hash.digest('hex')
}

const isAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

/** Runner control for one install. `deps` replaces the process side in tests: spawnRunner() -> pid, hasOpenCode() -> bool. */
export function runnerControl(root, host, deps = {}) {
  const pidFile = path.join(root, 'data', 'runner.pid')
  const codeFile = path.join(root, 'data', 'runner.code')
  const log = path.join(root, 'data', 'runner.log')
  const alive = deps.alive ?? isAlive
  const hasOpenCode = deps.hasOpenCode ?? (() => spawnSync('opencode', ['--version'], { stdio: 'ignore', shell: host === 'windows' }).status === 0)
  const spawnRunner = deps.spawnRunner ?? (() => {
    try { if (fs.statSync(log).size > 5 * 1024 * 1024) fs.truncateSync(log, 0) } catch { /* no log yet */ }
    const out = fs.openSync(log, 'a')
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'och-runner.mjs')], { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true })
    child.unref()
    fs.closeSync(out)
    return child.pid
  })

  /** The pid of the runner started by och, or null. */
  const pid = () => {
    try {
      const n = Number(fs.readFileSync(pidFile, 'utf8'))
      return Number.isInteger(n) && n > 0 && alive(n) ? n : null
    } catch { return null }
  }
  /** The running runner was started from other code than the one on disk now (or before this was recorded). */
  const stale = () => {
    let recorded = null
    try { recorded = fs.readFileSync(codeFile, 'utf8').trim() } catch { /* started by an older och */ }
    return recorded !== runnerCode(root)
  }
  /** Starts the runner in the background when OpenCode is installed here: 'started' | 'running' | 'no-opencode'. */
  const start = () => {
    if (pid()) return 'running'
    if (!hasOpenCode()) return 'no-opencode'
    fs.mkdirSync(path.dirname(pidFile), { recursive: true })
    const code = runnerCode(root)   // read before spawning, so a change during the start is seen as stale next time
    fs.writeFileSync(pidFile, String(spawnRunner()))
    fs.writeFileSync(codeFile, code)
    return 'started'
  }
  /** Stops the runner och started (by its recorded pid only). It keeps no state, so this is always safe. */
  const stop = async () => {
    const p = pid()
    if (p) {
      process.kill(p, 'SIGTERM')
      for (let i = 0; i < 50 && alive(p); i++) await new Promise((r) => setTimeout(r, 100))
      if (alive(p)) try { process.kill(p, 'SIGKILL') } catch { /* gone meanwhile */ }
    }
    fs.rmSync(pidFile, { force: true })
    fs.rmSync(codeFile, { force: true })
    return Boolean(p)
  }
  /** After a start or an update: a runner on old code is restarted. `startIfStopped` starts one that is not running.
   *  Returns 'started' | 'running' | 'restarted' | 'stopped' | 'no-opencode'. */
  const refresh = async ({ startIfStopped = true } = {}) => {
    if (pid()) {
      if (!stale()) return 'running'
      await stop()
      const state = start()
      return state === 'started' ? 'restarted' : state
    }
    return startIfStopped ? start() : 'stopped'
  }
  return { pid, stale, start, stop, refresh, log }
}
