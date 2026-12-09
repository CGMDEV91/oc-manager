import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeWindowsCommand, SIGNATURE, windowsArgs, wslWindowsCommand } from './windows-command.mjs'

test('the Windows file is one fixed template: the model only comes from the command line', () => {
  const text = wslWindowsCommand({ distro: 'Ubuntu-24.04', root: '/home/u/app', node: '/usr/bin/node' })
  assert.ok(text.includes(SIGNATURE))
  assert.ok(text.includes('wsl.exe -d Ubuntu-24.04 --cd "/home/u/app" -- "/usr/bin/node" scripts/och.mjs claude env%OCH_PASS%'))
  assert.ok(text.endsWith('scripts/och.mjs %*\r\n'))
  assert.ok(!/\r?\n[^\r]*\n/.test(text.replace(/\r\n/g, '')), 'Windows line endings only')
  assert.ok(!text.includes('--model'))
  assert.ok(text.includes('call claude %OCH_ARGS% %OCH_REST%'))
  assert.ok(nativeWindowsCommand({ node: 'C:\\n\\node.exe', script: 'C:\\app\\och.mjs' }).includes('"C:\\n\\node.exe" "C:\\app\\och.mjs" %*'))
})

test('Claude Code arguments reach claude.exe as one Windows command line', () => {
  assert.equal(windowsArgs(['-p', 'hello world', '--resume', 'say "hi"']), '-p "hello world" --resume "say ""hi"""')
})
