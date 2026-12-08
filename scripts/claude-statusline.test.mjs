import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { limitsOf, lineOf } from './claude-statusline.mjs'

const input = {
  session_id: 'SECRET', cwd: '/home/SECRET', model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
  rate_limits: { five_hour: { used_percentage: 9.04, resets_at: 1796745000 }, seven_day: { used_percentage: 41, resets_at: 1797000000 },
    spend_limit: { used_percentage: 3, resets_at: 1 } },
}

test('only the share used and the reset time of the session and the week are taken', () => {
  assert.deepEqual(limitsOf(input), { five_hour: { used_percentage: 9, resets_at: 1796745000 }, seven_day: { used_percentage: 41, resets_at: 1797000000 } })
  assert.equal(limitsOf({ ...input, rate_limits: undefined }), null)        // an API key: no plan limits
  assert.equal(limitsOf({ rate_limits: { five_hour: { used_percentage: 'x' } } }), null)
  assert.deepEqual(limitsOf({ rate_limits: { seven_day: { used_percentage: 120 } } }), { seven_day: { used_percentage: 100 } })
  assert.equal(limitsOf(null), null)
})

test('the line under the prompt', () => {
  assert.equal(lineOf(input, limitsOf(input)), 'Opus 5.5 · session 9% · week 41%')
  assert.equal(lineOf({ model: { display_name: 'Sonnet' } }, null), 'Sonnet')
  assert.equal(lineOf({}, null), '')
})

test('run as a status line: prints the line even with odd input, and always exits 0', () => {
  const run = (stdin) => spawnSync(process.execPath, [fileURLToPath(new URL('./claude-statusline.mjs', import.meta.url))],
    { input: stdin, encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 10_000 })
  const plain = run(JSON.stringify({ model: { display_name: 'Opus 5.5' } }))
  assert.equal(plain.status, 0)
  assert.equal(plain.stdout, 'Opus 5.5\n')
  const broken = run('not json')
  assert.equal(broken.status, 0)
  assert.equal(broken.stdout, '\n')
})
