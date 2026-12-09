import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { HOOK_EVENTS } from './codex-hook.mjs'
import { hooksState, installHooks, removeHooks } from './codex-office-plugin.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'))
const hook = { command: '"/usr/bin/node" "/app/scripts/codex-hook.mjs"' }
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8'))
const mine = { type: 'command', command: 'python3 ~/my-audit.py' }

test('installs into an empty Codex home, and refreshing changes nothing', () => {
  const dir = tmp()
  assert.equal(hooksState(dir), 'absent')
  assert.equal(installHooks(dir, hook), 'written')
  assert.equal(hooksState(dir), 'ours')
  assert.deepEqual(Object.keys(read(dir).hooks), HOOK_EVENTS)
  assert.deepEqual(read(dir).hooks.Stop[0].hooks[0], { type: 'command', command: hook.command, async: true, timeout: 20 })
  assert.equal(installHooks(dir, hook), 'same')
  assert.equal(removeHooks(dir), true)
  assert.equal(fs.existsSync(path.join(dir, 'hooks.json')), false)   // nothing else was in it
})

test('your own hooks and keys are kept, on install and on remove', () => {
  const dir = tmp()
  fs.writeFileSync(path.join(dir, 'hooks.json'), JSON.stringify({ description: 'mine', hooks: { Stop: [{ hooks: [mine] }], PreToolUse: [{ matcher: '^Bash$', hooks: [mine] }] } }))
  assert.equal(installHooks(dir, hook), 'written')
  assert.equal(read(dir).hooks.Stop.length, 2)
  assert.deepEqual(read(dir).hooks.PreToolUse[0].hooks, [mine])
  assert.equal(installHooks(dir, { command: '"/other/node" "/app/scripts/codex-hook.mjs"' }), 'written')   // node moved: ours replaced, not added
  assert.equal(read(dir).hooks.Stop.length, 2)
  assert.equal(removeHooks(dir), true)
  assert.deepEqual(read(dir), { description: 'mine', hooks: { Stop: [{ hooks: [mine] }], PreToolUse: [{ matcher: '^Bash$', hooks: [mine] }] } })
  assert.equal(removeHooks(dir), false)
})

test('a hooks.json that is not JSON is never touched, and nothing is made where Codex is not', () => {
  const dir = tmp()
  fs.writeFileSync(path.join(dir, 'hooks.json'), '{ not json')
  assert.match(installHooks(dir, hook), /not valid JSON/)
  assert.equal(hooksState(dir), 'unreadable')
  assert.equal(removeHooks(dir), false)
  assert.equal(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8'), '{ not json')
  assert.equal(installHooks(path.join(dir, 'missing'), hook), 'no Codex here')
})
