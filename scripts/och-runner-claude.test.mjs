import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { ClaudeSessions, messagesFromLines, projectSlug, summaryOf, Translator } from './och-runner-claude.mjs'
import { autoReply } from './och-runner.mjs'

const SID = '11111111-2222-3333-4444-555555555555'
const L = (o) => JSON.stringify(o)

test('folder names as Claude Code writes them', () => {
  assert.equal(projectSlug('/home/me/my_app.v2'), '-home-me-my-app-v2')
})

test('a transcript becomes chat messages, tools with their results', () => {
  const lines = [
    L({ type: 'user', uuid: 'u1', timestamp: '2026-12-01T10:00:00Z', message: { role: 'user', content: 'Fix the build' } }),
    L({ type: 'user', uuid: 'u0', isMeta: true, message: { role: 'user', content: 'hidden' } }),
    L({ type: 'user', uuid: 'u2', message: { role: 'user', content: '<command-name>/clear</command-name>' } }),
    L({ type: 'assistant', uuid: 'a1', message: { id: 'msg_1', model: 'm', content: [{ type: 'thinking', thinking: 'hmm' }] } }),
    L({ type: 'assistant', uuid: 'a2', message: { id: 'msg_1', model: 'm', content: [{ type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'npm test' } }] } }),
    L({ type: 'user', uuid: 'u3', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'ok' }] } }),
    L({ type: 'assistant', uuid: 'a3', message: { id: 'msg_2', model: 'm', content: [{ type: 'text', text: 'Done.' }] } }),
    'not json',
  ]
  const msgs = messagesFromLines(lines, SID)
  assert.deepEqual(msgs.map((m) => m.info.role), ['user', 'assistant', 'assistant'])
  assert.equal(msgs[0].parts[0].text, 'Fix the build')
  assert.deepEqual(msgs[1].parts.map((p) => p.type), ['reasoning', 'tool'])
  assert.deepEqual(msgs[1].parts[1].state, { status: 'completed', input: { command: 'npm test' }, output: 'ok' })
  assert.equal(msgs[2].parts[0].text, 'Done.')
})

test('title: a custom title wins over the first message', () => {
  const first = L({ type: 'user', message: { content: 'Add login' } })
  assert.deepEqual(summaryOf([first]), { title: null, first: 'Add login' })
  assert.equal(summaryOf([first, L({ type: 'custom-title', customTitle: 'Login form' })]).title, 'Login form')
})

test('stream-json output becomes the chat events', () => {
  const t = new Translator(SID)
  const types = (d) => t.events(d).map((e) => e.type)
  assert.deepEqual(types({ type: 'system', subtype: 'status', status: 'requesting' }), ['session.status'])
  assert.deepEqual(types({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1', model: 'm' } } }), ['message.updated'])
  assert.deepEqual(types({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } }), ['message.part.updated'])
  const [delta] = t.events({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } } })
  assert.deepEqual(delta.properties, { sessionID: SID, messageID: 'msg_1', partID: 'msg_1-s0', field: 'text', delta: 'Hi' })
  // The full message repeats a streamed text: not shown twice. Its tool call is.
  assert.deepEqual(types({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', id: 'tu', name: 'Write', input: {} }] } }), ['message.part.updated'])
  const [done] = t.events({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu', content: [{ type: 'text', text: 'saved' }] }] } })
  assert.equal(done.properties.part.state.status, 'completed')
  assert.deepEqual(types({ type: 'result', subtype: 'success' }), ['session.status', 'session.idle'])
  assert.deepEqual(types({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'too many' }), ['session.error', 'session.status', 'session.idle'])
})

function fakeClaude() {
  const spawned = []
  const spawnFn = (cmd, args, opts) => {
    const proc = new EventEmitter()
    proc.stdin = new PassThrough()
    proc.stdout = new PassThrough()
    proc.kill = () => proc.emit('exit', 0)
    proc.written = []
    proc.stdin.on('data', (d) => proc.written.push(...String(d).trim().split('\n').map((l) => JSON.parse(l))))
    spawned.push({ cmd, args, opts, proc })
    return proc
  }
  return { spawned, spawnFn }
}

test('a turn: start, ask a permission, answer it, finish', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const events = []
  const fake = fakeClaude()
  const claude = new ClaudeSessions({ bin: 'claude', home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), token: 'tok',
    proxyUrl: 'http://127.0.0.1:8787/anthropic', emit: (dir, ev) => events.push(ev), spawnFn: fake.spawnFn })
  const dir = path.join(home, 'code')
  const { id } = claude.create(dir)
  assert.equal(claude.belongs(dir, id), true)
  assert.equal(claude.sessions(dir)[0].id, id)

  process.env.CLAUDE_CODE_SESSION_ID = 'parent'
  claude.prompt(dir, id, 'hello', { mode: 'ask', agent: null, model: { id: 'och-autoswitch', context: 128000 } })
  delete process.env.CLAUDE_CODE_SESSION_ID
  const { args, opts, proc } = fake.spawned[0]
  assert.deepEqual(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 4), ['--permission-mode', 'manual', '--session-id', id])
  assert.equal(opts.cwd, dir)
  assert.equal(opts.env.ANTHROPIC_MODEL, 'och-autoswitch')
  assert.equal(opts.env.ANTHROPIC_AUTH_TOKEN, 'tok')
  assert.equal(opts.env.CLAUDE_CODE_SESSION_ID, undefined)   // nothing of a parent Claude Code session leaks in
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(proc.written[0], { type: 'user', message: { role: 'user', content: 'hello' } })

  proc.stdout.write(`${L({ type: 'control_request', request_id: 'req-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } })}\n`)
  await new Promise((r) => setImmediate(r))
  const asked = events.find((e) => e.type === 'permission.asked')
  assert.deepEqual([asked.properties.id, asked.properties.permission, asked.properties.patterns], ['per_req1', 'Bash', ['ls']])
  assert.equal(claude.permissions(dir).length, 1)
  assert.equal(claude.reply('per_req1', 'once'), true)
  assert.equal(claude.reply('per_req1', 'once'), false)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(proc.written[1], { type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } })

  claude.mode(id, 'bypass')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(proc.written[2].request, { subtype: 'set_permission_mode', mode: 'bypassPermissions' })
  proc.stdout.write(`${L({ type: 'result', subtype: 'success' })}\n`)
  await new Promise((r) => setImmediate(r))
  assert.equal(events.at(-1).type, 'session.idle')

  // Another model for the same session: a new process that resumes it, with the person's own login.
  fs.mkdirSync(claude.projectDir(dir), { recursive: true })
  fs.writeFileSync(path.join(claude.projectDir(dir), `${id}.jsonl`), `${L({ type: 'user', message: { content: 'hello' } })}\n`)
  claude.prompt(dir, id, 'again', { mode: 'ask', agent: 'reviewer', model: null })
  const second = fake.spawned[1]
  assert.ok(second.args.includes('--resume') && second.args.includes('reviewer'))
  assert.equal(second.opts.env.ANTHROPIC_MODEL, process.env.ANTHROPIC_MODEL)

  claude.rename(id, 'Greeting')
  assert.equal(claude.sessions(dir)[0].title, 'Greeting')
  claude.remove(id)
  assert.deepEqual(claude.sessions(dir), [])
  assert.ok(fs.existsSync(path.join(claude.projectDir(dir), `${id}.jsonl`)))   // Claude Code's file stays
  claude.stopAll()
  fs.rmSync(home, { recursive: true, force: true })
})

test('modes: what the runner answers by itself for OpenCode', () => {
  assert.equal(autoReply('ask', 'bash'), null)
  assert.equal(autoReply(undefined, 'edit'), null)
  assert.equal(autoReply('acceptEdits', 'edit'), 'once')
  assert.equal(autoReply('acceptEdits', 'bash'), null)
  assert.equal(autoReply('bypass', 'bash'), 'once')
})

test('Claude Code commands come from the person, the project and their skills', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-cmd-'))
  const project = path.join(home, 'code', 'app')
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
  write(path.join(home, '.claude', 'commands', 'deploy.md'), '---\ndescription: "Ship it"\n---\nDeploy $ARGUMENTS')
  write(path.join(project, '.claude', 'commands', 'db', 'migrate.md'), 'Run the migrations\nmore')
  write(path.join(project, '.claude', 'commands', 'deploy.md'), '---\ndescription: Project deploy\n---\n')
  write(path.join(home, '.claude', 'skills', 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: Work with PDF files\n---\n')
  write(path.join(home, '.claude', 'skills', 'empty', 'README.md'), 'not a skill')
  const claude = new ClaudeSessions({ home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg') })
  assert.deepEqual(claude.commands(project), [
    { name: 'db:migrate', description: 'Run the migrations', source: 'command' },
    { name: 'deploy', description: 'Project deploy', source: 'command' },   // the project's wins over the person's
    { name: 'pdf', description: 'Work with PDF files', source: 'skill' },
  ])
  fs.rmSync(home, { recursive: true, force: true })
})

test("a model of the person's own plan goes with --model and no proxy; attached files go as content blocks", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const events = []
  const fake = fakeClaude()
  const claude = new ClaudeSessions({ bin: 'claude', home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), token: 'tok',
    proxyUrl: 'http://127.0.0.1:8787/anthropic', emit: (dir, ev) => events.push(ev), spawnFn: fake.spawnFn })
  const dir = path.join(home, 'code')
  const { id } = claude.create(dir)
  const files = [{ name: 'shot.png', mime: 'image/png', bytes: Buffer.from('PNG') }]
  claude.prompt(dir, id, 'what is this?', { mode: 'ask', agent: null, model: { own: 'claude-opus-5-5' } }, files)
  const { args, opts, proc } = fake.spawned[0]
  assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-5')
  assert.notEqual(opts.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8787/anthropic')   // as in the terminal: not through this app
  assert.notEqual(opts.env.ANTHROPIC_AUTH_TOKEN, 'tok')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(proc.written[0].message.content.map((b) => b.type), ['image', 'text'])
  const shown = events.filter((e) => e.type === 'message.part.updated').map((e) => e.properties.part)
  assert.deepEqual(shown.map((p) => [p.type, p.filename ?? p.text]), [['text', 'what is this?'], ['file', 'shot.png']])
})
