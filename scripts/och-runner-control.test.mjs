import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { RUNNER_FILES, runnerCode, runnerControl } from './och-runner-control.mjs'

/** A throwaway install with the runner scripts, and a runner stand-in: a real idle node process, so stop() kills a real pid. */
function install() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'och-runner-'))
  fs.mkdirSync(path.join(root, 'scripts'))
  for (const f of RUNNER_FILES) fs.writeFileSync(path.join(root, 'scripts', f), `// ${f} v1\n`)
  const spawned = []
  const spawnRunner = () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    spawned.push(child)
    return child.pid
  }
  const ctl = runnerControl(root, 'linux', { spawnRunner, hasOpenCode: () => true })
  const cleanup = async () => { await ctl.stop(); for (const c of spawned) c.kill('SIGKILL'); fs.rmSync(root, { recursive: true, force: true }) }
  return { root, ctl, spawned, cleanup }
}
const exited = (child) => child.exitCode !== null || child.signalCode !== null
  ? Promise.resolve() : new Promise((r) => child.once('exit', r))

test('runnerCode changes when any runner script changes', () => {
  const { root, cleanup } = install()
  const before = runnerCode(root)
  assert.equal(runnerCode(root), before)
  fs.appendFileSync(path.join(root, 'scripts', 'och-runner-claude.mjs'), '// v2\n')
  assert.notEqual(runnerCode(root), before)
  return cleanup()
})

test('refresh keeps a runner whose code did not change', async (t) => {
  const { ctl, spawned, cleanup } = install()
  t.after(cleanup)
  assert.equal(await ctl.refresh(), 'started')
  const first = ctl.pid()
  assert.equal(first, spawned[0].pid)
  assert.equal(await ctl.refresh(), 'running')
  assert.equal(ctl.pid(), first)
  assert.equal(spawned.length, 1)
})

test('refresh restarts a runner left on older code, killing only its recorded pid', async (t) => {
  const { root, ctl, spawned, cleanup } = install()
  t.after(cleanup)
  // Another process that looks like a runner but was not started by och: it must survive.
  const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'och-runner.mjs'], { stdio: 'ignore' })
  t.after(() => bystander.kill('SIGKILL'))
  ctl.start()
  const old = spawned[0]
  fs.appendFileSync(path.join(root, 'scripts', 'och-runner.mjs'), '// new op: commands\n')
  assert.equal(ctl.stale(), true)
  assert.equal(await ctl.refresh(), 'restarted')
  await exited(old)
  assert.equal(spawned.length, 2)
  assert.equal(ctl.pid(), spawned[1].pid)
  assert.equal(ctl.stale(), false)
  assert.equal(bystander.exitCode, null)
  assert.equal(bystander.signalCode, null)
  process.kill(bystander.pid, 0)   // still alive
})

test('a runner started before the code was recorded counts as stale', async (t) => {
  const { root, ctl, spawned, cleanup } = install()
  t.after(cleanup)
  ctl.start()
  fs.rmSync(path.join(root, 'data', 'runner.code'))   // as left by an och older than this change
  assert.equal(await ctl.refresh(), 'restarted')
  assert.equal(ctl.pid(), spawned[1].pid)
})

test('after an update a stopped runner stays stopped; after a start it starts', async (t) => {
  const { ctl, spawned, cleanup } = install()
  t.after(cleanup)
  assert.equal(await ctl.refresh({ startIfStopped: false }), 'stopped')
  assert.equal(spawned.length, 0)
  assert.equal(await ctl.refresh(), 'started')
})

test('a dead recorded pid is not running, and no OpenCode means no runner', async () => {
  const { root, cleanup } = install()
  fs.mkdirSync(path.join(root, 'data'))
  fs.writeFileSync(path.join(root, 'data', 'runner.pid'), '999999999')
  const ctl = runnerControl(root, 'linux', { spawnRunner: () => assert.fail('must not spawn'), hasOpenCode: () => false })
  assert.equal(ctl.pid(), null)
  assert.equal(await ctl.refresh(), 'no-opencode')
  await cleanup()
})
