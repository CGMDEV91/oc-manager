import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { localPath, officialSettings, SUBSCRIPTION, usageOf, eventsFor } from './claude-hook.mjs'
import { hookCommand, installPlugin, legacyPluginState, removeLegacyPlugin, pluginFiles, pluginState, PLUGIN, removePlugin } from './claude-office-plugin.mjs'

const line = (o) => JSON.stringify(o)
const msg = (id, model, usage, extra = {}) => line({ type: 'assistant', ...extra, message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage } })

test('tokens of a transcript: last copy of each message, per model, sidechains apart', () => {
  const text = [
    line({ type: 'user', message: { role: 'user', content: 'SECRET "usage" "assistant"' } }),
    msg('m1', 'claude-opus-5-5', { input_tokens: 1, output_tokens: 1 }),
    msg('m1', 'claude-opus-5-5', { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 }),
    msg('m2', 'claude-sonnet-5-5', { input_tokens: 3, output_tokens: 2 }),
    msg('m3', '<synthetic>', { input_tokens: 99, output_tokens: 99 }),
    msg('m4', 'claude-haiku-5-5', { input_tokens: 50, output_tokens: 50 }, { isSidechain: true }),
    'not json "usage" "assistant"',
  ].join('\n')
  assert.deepEqual([...usageOf(text)], [
    ['claude-opus-5-5', { input: 15, output: 7, reasoning: 0, cached: 100 }],
    ['claude-sonnet-5-5', { input: 3, output: 2, reasoning: 0, cached: 0 }],
  ])
  assert.deepEqual(usageOf(text, { subagent: true }).get('claude-haiku-5-5'), { input: 50, output: 50, reasoning: 0, cached: 0 })
})

test('the turn end of the own Claude Code carries its tokens, nothing else of the transcript', () => {
  const official = { provider: SUBSCRIPTION, usage: () => new Map([['claude-opus-5-5', { input: 1, output: 2, reasoning: 0, cached: 3 }]]) }
  const events = eventsFor({ session_id: 'abc', hook_event_name: 'Stop', transcript_path: '/x.jsonl', last_assistant_message: 'SECRET' }, {}, official)
  assert.deepEqual(events, [
    { session: 'abc', agent: 'build', type: 'usage', provider: SUBSCRIPTION, model: 'claude-opus-5-5', tokens: { input: 1, output: 2, reasoning: 0, cached: 3 } },
    { session: 'abc', agent: 'build', type: 'idle' },
  ])
  assert.ok(!JSON.stringify(events).includes('SECRET'))
  assert.equal(eventsFor({ session_id: 'abc', hook_event_name: 'SessionStart', model: 'claude-opus-5-5' }, {}, official)[1].provider, SUBSCRIPTION)
})

test('settings come from the app .env; a session started by och claude is left to its own hook', () => {
  const text = '# c\nOCH_API_TOKEN=och-x\nOCH_PORT=9000\n'
  assert.deepEqual(officialSettings({}, text), { token: 'och-x', office: 'http://127.0.0.1:9000/office/events', off: undefined, provider: SUBSCRIPTION, counts: true })
  assert.equal(officialSettings({ OCH_OFFICE_URL: 'http://127.0.0.1:8787/office/events' }, text), null)
  assert.equal(officialSettings({}, 'FAM_API_TOKEN=old\n').token, 'old')
  assert.equal(officialSettings({}, 'OCM_API_TOKEN=ocm\nOCM_PORT=9001\n').office, 'http://127.0.0.1:9001/office/events')
  assert.equal(officialSettings({}, 'OCH_PORT=1\n'), null)
  assert.equal(officialSettings({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, text).counts, true)   // the desktop app
  assert.equal(officialSettings({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com.evil.test' }, text).counts, false)
  assert.equal(officialSettings({ ANTHROPIC_API_KEY: 'k' }, text).counts, false)
  const api = officialSettings({ ANTHROPIC_BASE_URL: 'https://elsewhere' }, text)
  assert.equal(api.counts, false)
  assert.equal(api.provider, 'claude-api')
})

test('transcript paths of the other side', () => {
  assert.equal(localPath('C:\\Users\\a\\.claude\\p\\s.jsonl', 'linux'), '/mnt/c/Users/a/.claude/p/s.jsonl')
  assert.equal(localPath('/home/a/.claude/s.jsonl', 'win32', 'Ubuntu'), '\\\\wsl.localhost\\Ubuntu\\home\\a\\.claude\\s.jsonl')
  assert.equal(localPath('/home/a/s.jsonl', 'linux'), '/home/a/s.jsonl')
})

test('hook commands for each side', () => {
  assert.deepEqual(hookCommand({ app: 'wsl', target: 'wsl', node: '/usr/bin/node', script: '/srv/app/scripts/claude-hook.mjs' }),
    { command: '"/usr/bin/node" "/srv/app/scripts/claude-hook.mjs" --official' })
  assert.deepEqual(hookCommand({ app: 'wsl', target: 'windows', node: '/usr/bin/node', script: '/srv/app/scripts/claude-hook.mjs', distro: 'Ubuntu-24.04' }),
    { command: `wsl.exe -d "Ubuntu-24.04" -- bash -c "exec '/usr/bin/node' '/srv/app/scripts/claude-hook.mjs' --official"`, shell: 'powershell' })
  assert.equal(hookCommand({ app: 'wsl', target: 'windows', node: '/usr/bin/node', script: "/srv/it's/x.mjs", distro: 'Ubuntu' }), null)
  assert.deepEqual(hookCommand({ app: 'windows', target: 'wsl', node: 'C:\\nodejs\\node.exe', script: 'C:\\app\\scripts\\claude-hook.mjs', distro: 'Ubuntu' }),
    { command: '"/mnt/c/nodejs/node.exe" "C:/app/scripts/claude-hook.mjs" --official --distro "Ubuntu"' })
})

test('install writes only its own folder, refreshes, and removes only what it wrote', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const claude = path.join(home, '.claude')
  const files = pluginFiles({ command: 'node hook.mjs --official' }, '1.0.0')
  assert.equal(installPlugin(claude, files), 'no Claude Code here')
  fs.mkdirSync(path.join(claude, 'skills', 'mine'), { recursive: true })
  fs.writeFileSync(path.join(claude, 'settings.json'), '{"keep":true}')
  assert.equal(installPlugin(claude, files), 'written')
  assert.equal(installPlugin(claude, files), 'same')
  assert.equal(pluginState(claude), 'ours')
  const hooks = JSON.parse(fs.readFileSync(path.join(claude, 'skills', PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks
  assert.equal(hooks.Stop[0].hooks[0].async, true)
  assert.ok(!fs.readFileSync(path.join(claude, 'skills', PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8').match(/och-[A-Za-z0-9_-]{16,}/))   // no secret in it (the plugin name is och-office)
  assert.equal(removePlugin(claude), true)
  assert.equal(pluginState(claude), 'absent')
  assert.ok(fs.existsSync(path.join(claude, 'skills', 'mine')))
  assert.equal(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8'), '{"keep":true}')
  // A folder with that name that is not ours is never touched.
  fs.mkdirSync(path.join(claude, 'skills', PLUGIN, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(claude, 'skills', PLUGIN, '.claude-plugin', 'plugin.json'), '{"name":"och-office"}')
  assert.equal(pluginState(claude), 'other')
  assert.match(installPlugin(claude, files), /not ours/)
  assert.equal(removePlugin(claude), false)
  fs.rmSync(home, { recursive: true, force: true })
})

test('the status line: written only where there is none or it is ours, and only that key changes', async () => {
  const { installStatusLine, removeStatusLine, statusLineState } = await import('./claude-office-plugin.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'och-sl-'))
  const file = path.join(dir, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark', hooks: { Stop: [] } }))
  assert.equal(statusLineState(dir), 'absent')
  assert.equal(installStatusLine(dir, '"node" "/app/scripts/claude-statusline.mjs"'), 'written')
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'dark', hooks: { Stop: [] }, statusLine: { type: 'command', command: '"node" "/app/scripts/claude-statusline.mjs"' } })
  assert.equal(installStatusLine(dir, '"node" "/app/scripts/claude-statusline.mjs"'), 'same')
  assert.equal(removeStatusLine(dir), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'dark', hooks: { Stop: [] } })
  fs.writeFileSync(file, JSON.stringify({ statusLine: { type: 'command', command: 'my-line.sh' } }))
  assert.match(installStatusLine(dir, 'x claude-statusline.mjs'), /already have a status line/)
  assert.equal(removeStatusLine(dir), false)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).statusLine.command, 'my-line.sh')
  fs.writeFileSync(file, '{ // comment\n}')
  assert.match(installStatusLine(dir, 'x claude-statusline.mjs'), /not plain JSON/)
  fs.rmSync(dir, { recursive: true })
  assert.equal(installStatusLine(path.join(dir, 'nope'), 'x'), 'no Claude Code here')
})

test('a plugin written under the old name (oc-manager-office) is recognised as ours and removed, a stranger is not', () => {
  const claude = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'och-legacy-')), '.claude')
  const dir = path.join(claude, 'skills', 'oc-manager-office')
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'oc-manager-office', author: { name: 'OC Manager' } }))
  assert.equal(legacyPluginState(claude), 'ours')
  assert.equal(removeLegacyPlugin(claude), true)
  assert.ok(!fs.existsSync(dir))
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'oc-manager-office', author: { name: 'someone' } }))
  assert.equal(legacyPluginState(claude), 'other')
  assert.equal(removeLegacyPlugin(claude), false)
})
