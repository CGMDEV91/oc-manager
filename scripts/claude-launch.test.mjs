import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AUTOSWITCH, choose, claudeEnv, DELEGATE_MARK, delegateSkill, mcpArgs, officeSettings, parseArgs, pluginArgs, windowsOfficeSettings } from './claude-launch.mjs'

const alias = (alias_id, upstream_model, account_id = 1, extra = {}) =>
  ({ alias_id, upstream_model, account_id, account_name: `Account ${account_id}`, section: 'Claude', enabled: true, context_limit: 200000, ...extra })
const ONE = [alias('opus-a', 'claude-opus-x'), alias('sonnet-a', 'claude-sonnet-x'), alias('haiku-a', 'claude-haiku-x'),
  alias('flash', 'gemini-flash', 3, { section: 'Free Accounts' })]

test('our options are separated from the ones for Claude Code', () => {
  assert.deepEqual(parseArgs(['--account', 'Work', '-p', 'hi', '--model=opus-a']), { account: 'Work', model: 'opus-a', dir: null, rest: ['-p', 'hi'] })
  assert.deepEqual(parseArgs(['--', '--model', 'x']), { account: null, model: null, dir: null, rest: ['--model', 'x'] })
  assert.equal(parseArgs(['--dir', '/a b', '--model', 'm']).dir, '/a b')
})

test('one account: Sonnet by default and each family on its own model', () => {
  const c = choose(ONE)
  assert.equal(c.main.alias_id, 'sonnet-a')
  assert.deepEqual(c.families, { opus: 'opus-a', sonnet: 'sonnet-a', haiku: 'haiku-a', fable: 'sonnet-a' })
  assert.equal(choose(ONE, { model: 'opus-a' }).main.alias_id, 'opus-a')
})

test('several accounts are never chosen for you, and models never mix accounts', () => {
  const two = [...ONE, alias('sonnet-b', 'claude-sonnet-x', 2)]
  assert.match(choose(two).error, /choose one with --account \(Account 1, Account 2\)/)
  assert.deepEqual(Object.values(choose(two, { account: 'account 2' }).families), Array(4).fill('sonnet-b'))
  assert.equal(choose(two, { model: 'sonnet-b' }).account, 'Account 2')
})

test('no Claude model, an unknown one or a disabled one is an error', () => {
  assert.match(choose([ONE[3]]).error, /no enabled Claude model/i)
  assert.match(choose(ONE, { model: 'flash' }).error, /not enabled for Claude Code/)
  assert.match(choose([alias('s', 'claude-sonnet-x', 1, { enabled: false })]).error, /no enabled/i)
  assert.match(choose(ONE, { account: 'Nobody' }).error, /No Claude model for account/)
})

test('the environment points at the proxy and drops a personal API key', () => {
  const env = claudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'personal', ANTHROPIC_CUSTOM_HEADERS: 'X-Team: a\nx-ocm-client: old' },
    { url: 'http://127.0.0.1:8787/anthropic', token: 'local', choice: choose(ONE) })
  assert.equal(env.ANTHROPIC_API_KEY, undefined)
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'local')
  assert.equal(env.ANTHROPIC_MODEL, 'sonnet-a')
  assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'haiku-a')
  assert.equal(env.ANTHROPIC_CUSTOM_HEADERS, 'X-Team: a\nX-OCM-Client: claude-code')
  assert.equal(env.PATH, '/bin')
})

test('the settings add one background hook per event and hold no secret', () => {
  const s = officeSettings('C:\\Program Files\\node.exe', '/opt/a b/claude-hook.mjs')
  assert.ok(Object.keys(s.hooks).includes('SubagentStart'))
  assert.deepEqual(s.hooks.Stop[0].hooks[0], { type: 'command', command: '"C:/Program Files/node.exe" "/opt/a b/claude-hook.mjs"', async: true, timeout: 10 })
  assert.deepEqual(Object.keys(s), ['hooks'])
})

test('installed MCP servers are passed only when there are some', () => {
  assert.deepEqual(mcpArgs('/a b/claude-mcp.json', '{"mcpServers":{"x":{}}}'), ['--mcp-config=/a b/claude-mcp.json'])
  assert.deepEqual(mcpArgs('f', '{"mcpServers":{}}'), [])
  assert.deepEqual(mcpArgs('f', 'broken'), [])
})

test('the plugin folder of installed skills and agents is passed only when it exists', () => {
  assert.deepEqual(pluginArgs('/a b/claude-plugin', () => true), ['--plugin-dir=/a b/claude-plugin'])
  assert.deepEqual(pluginArgs('/x', () => false), [])
})

test('another provider is used only when named and switched on', () => {
  assert.match(choose(ONE, { model: 'flash' }).error, /not enabled for Claude Code/)
  const c = choose(ONE, { model: 'flash', bridge: true })
  assert.equal(c.bridged, true)
  assert.deepEqual(Object.values(c.families), Array(4).fill('flash'))
  assert.equal(choose(ONE, { bridge: true }).main.alias_id, 'sonnet-a')
})

test('the delegate skill runs only on request and quotes the paths', () => {
  const text = delegateSkill('C:\\Program Files\\node.exe', '/opt/a b/oc-manager.mjs')
  assert.ok(text.startsWith('---\nname: ask-other-model\n'))
  assert.ok(text.includes(DELEGATE_MARK))
  assert.ok(text.includes('"C:/Program Files/node.exe" "/opt/a b/oc-manager.mjs" claude --model MODEL_ID -p'))
  assert.match(text, /explicitly asks/)
})

test('the Windows hook runs inside WSL and refuses odd paths', () => {
  const s = windowsOfficeSettings('Ubuntu', '/usr/bin/node', '/opt/a b/claude-hook.mjs')
  assert.equal(s.hooks.SubagentStart[0].hooks[0].command, `wsl.exe -d "Ubuntu" -- bash -c "exec '/usr/bin/node' '/opt/a b/claude-hook.mjs'"`)
  assert.equal(s.hooks.Stop[0].hooks[0].shell, 'powershell')
  assert.equal(windowsOfficeSettings('Ubuntu', '/usr/bin/node', '/opt/$(x)/claude-hook.mjs'), null)
})

test('Autoswitch is a model of its own: refused while it is off, one model for every family while it is on', () => {
  assert.match(choose(ONE, { model: AUTOSWITCH }).error, /turned off/)
  const c = choose(ONE, { model: AUTOSWITCH, autoswitch: true })
  assert.equal(c.main.alias_id, 'ocm-autoswitch')
  assert.deepEqual(new Set(Object.values(c.families)), new Set(['ocm-autoswitch']))
})
