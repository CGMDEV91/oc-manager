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

test('streamed parts are named as the transcript names them, so reading it again replaces them instead of doubling', () => {
  const t = new Translator(SID)
  t.events({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_s', model: 'm' } } })
  const started = (index, type) => t.events({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type } } })[0]?.properties.part.id
  const streamed = [started(0, 'thinking'), started(2, 'text')]
  // Not streamed: one block per assistant event, as Claude Code prints them.
  const full = (content) => t.events({ type: 'assistant', message: { id: 'msg_f', model: 'm', content } }).filter((e) => e.type === 'message.part.updated').map((e) => e.properties.part.id)
  const unstreamed = [...full([{ type: 'text', text: 'Looking' }]), ...full([{ type: 'tool_use', id: 'tu_9', name: 'Read', input: {} }]), ...full([{ type: 'text', text: 'Done' }])]
  const lines = [
    L({ type: 'assistant', message: { id: 'msg_s', content: [{ type: 'thinking', thinking: 'hm' }] } }),
    L({ type: 'assistant', message: { id: 'msg_s', content: [{ type: 'tool_use', id: 'tu_8', name: 'Bash', input: {} }] } }),
    L({ type: 'assistant', message: { id: 'msg_s', content: [{ type: 'text', text: 'ok' }] } }),
    L({ type: 'assistant', message: { id: 'msg_f', content: [{ type: 'text', text: 'Looking' }] } }),
    L({ type: 'assistant', message: { id: 'msg_f', content: [{ type: 'tool_use', id: 'tu_9', name: 'Read', input: {} }] } }),
    L({ type: 'assistant', message: { id: 'msg_f', content: [{ type: 'text', text: 'Done' }] } }),
  ]
  const read = messagesFromLines(lines, SID).flatMap((m) => m.parts.map((p) => p.id))
  assert.deepEqual(streamed, ['msg_s-0', 'msg_s-2'])
  assert.deepEqual(unstreamed, ['msg_f-0', 'tu_9', 'msg_f-2'])
  assert.deepEqual(read, ['msg_s-0', 'tu_8', 'msg_s-2', 'msg_f-0', 'tu_9', 'msg_f-2'])
})

test('title: a custom title wins over the first message', () => {
  const first = L({ type: 'user', message: { content: 'Add login' } })
  assert.deepEqual(summaryOf([first]), { title: null, first: 'Add login', from: null })
  assert.equal(summaryOf([first, L({ type: 'custom-title', customTitle: 'Login form' })]).title, 'Login form')
  assert.equal(summaryOf([L({ type: 'user', entrypoint: 'claude-desktop', message: { content: 'x' } })]).from, 'claude-desktop')
})

test('stream-json output becomes the chat events', () => {
  const t = new Translator(SID)
  const types = (d) => t.events(d).map((e) => e.type)
  assert.deepEqual(types({ type: 'system', subtype: 'status', status: 'requesting' }), ['session.status'])
  assert.deepEqual(types({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1', model: 'm' } } }), ['message.updated'])
  assert.deepEqual(types({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } }), ['message.part.updated'])
  const [delta] = t.events({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } } })
  assert.deepEqual(delta.properties, { sessionID: SID, messageID: 'msg_1', partID: 'msg_1-0', field: 'text', delta: 'Hi' })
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

test("effort goes with --effort for the person's own models only, and another level respawns the session with --resume", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const fake = fakeClaude()
  const claude = new ClaudeSessions({ bin: 'claude', home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), token: 'tok',
    proxyUrl: 'http://127.0.0.1:8787/anthropic', emit: () => {}, spawnFn: fake.spawnFn })
  const dir = path.join(home, 'code')
  const { id } = claude.create(dir)
  claude.prompt(dir, id, 'one', { mode: 'ask', model: { own: 'opus' }, effort: 'high' })
  const first = fake.spawned[0]
  assert.equal(first.args[first.args.indexOf('--effort') + 1], 'high')
  first.proc.stdout.write(`${L({ type: 'result', subtype: 'success' })}\n`)
  await new Promise((r) => setImmediate(r))
  claude.prompt(dir, id, 'same', { mode: 'ask', model: { own: 'opus' }, effort: 'high' })
  assert.equal(fake.spawned.length, 1)   // same level: the same process
  fs.mkdirSync(claude.projectDir(dir), { recursive: true })
  fs.writeFileSync(path.join(claude.projectDir(dir), `${id}.jsonl`), `${L({ type: 'user', message: { content: 'one' } })}\n`)
  fake.spawned[0].proc.stdout.write(`${L({ type: 'result', subtype: 'success' })}\n`)   // turn 'same' ends
  await new Promise((r) => setImmediate(r))
  claude.prompt(dir, id, 'two', { mode: 'ask', model: { own: 'opus' }, effort: 'max' })
  const second = fake.spawned[1]
  assert.ok(second.args.includes('--resume'))
  assert.equal(second.args[second.args.indexOf('--effort') + 1], 'max')
  claude.prompt(dir, id, 'three', { mode: 'ask', model: { id: 'och-autoswitch', context: 128000 }, effort: 'max' })
  assert.equal(fake.spawned[2].args.includes('--effort'), false)   // not for this app's models
  assert.equal(claude.args(id, { mode: 'ask', model: { own: 'opus' }, effort: 'turbo' }, false).includes('--effort'), false)
  assert.deepEqual(claude.ownModels()[0].efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
  claude.stopAll()
  fs.rmSync(home, { recursive: true, force: true })
})

test("lines Claude Code adds by itself are never shown as the person's messages", () => {
  const user = (content, uuid) => L({ type: 'user', uuid, message: { role: 'user', content } })
  const lines = [
    user('<task-notification><task-id>t1</task-id></task-notification>', 'u1'),
    user('<system-reminder>Todo list changed</system-reminder>', 'u2'),
    user('Caveat: The messages below were generated by the user while running local commands. DO NOT respond.', 'u3'),
    user('<local-command-stdout>ok</local-command-stdout>', 'u4'),
    user('<background-task>done</background-task>', 'u5'),
    user([{ type: 'tool_result', tool_use_id: 'gone', content: 'output' }], 'u6'),
    user([{ type: 'text', text: 'Add a test' }, { type: 'text', text: '<system-reminder>be brief</system-reminder>' }], 'u7'),
    user('Caveat: this one the person wrote', 'u8'),
  ]
  const msgs = messagesFromLines(lines, SID)
  assert.deepEqual(msgs.map((m) => m.parts.map((p) => p.text).join('')), ['Add a test', 'Caveat: this one the person wrote'])
  assert.equal(summaryOf(lines.slice(0, 3)).first, null)
})

test('Claude modes are kept per session, a new process starts with the stored one, and stopping ends the turn', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const events = []
  const logged = []
  const fake = fakeClaude()
  const modes = new Map()
  const claude = new ClaudeSessions({ bin: 'claude', home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), token: 'tok',
    proxyUrl: 'http://127.0.0.1:8787/anthropic', emit: (dir, ev) => events.push(ev), spawnFn: fake.spawnFn, modes, log: (m) => logged.push(m), root: false })
  const dir = path.join(home, 'code')
  const { id } = claude.create(dir)
  claude.mode(id, 'bypass')   // chosen before any process runs
  assert.equal(claude.sessions(dir)[0].mode, 'bypass')
  claude.prompt(dir, id, 'hello', { mode: undefined, agent: null, model: null })   // a message without a mode keeps it
  const { args, proc } = fake.spawned[0]
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions')
  assert.ok(args.includes('--allow-dangerously-skip-permissions'))
  await new Promise((r) => setImmediate(r))
  assert.equal(proc.written.length, 1)   // no mode change sent: it started in it

  claude.mode(id, 'acceptEdits')
  await new Promise((r) => setImmediate(r))
  proc.stdout.write(`${L({ type: 'control_response', response: { subtype: 'error', request_id: proc.written.at(-1).request_id, error: 'not allowed' } })}\n`)
  proc.stdout.write(`${L({ type: 'control_request', request_id: 'req-9', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } })}\n`)
  await new Promise((r) => setImmediate(r))
  assert.match(logged[0], /refused the mode acceptEdits/)
  assert.equal(modes.get(id), 'acceptEdits')

  // Restart Claude Code: the turn ends as a finished one does, its open request closes.
  events.length = 0
  claude.stopAll()
  assert.deepEqual(events.map((e) => e.type), ['session.status', 'session.idle', 'permission.replied'])
  assert.equal(events[0].properties.status.type, 'idle')
  assert.deepEqual(claude.permissions(dir), [])
  assert.equal(claude.modeOf(id), 'acceptEdits')   // kept after the process ends

  // Config changed: only processes not in a turn end.
  const other = claude.create(dir).id
  claude.prompt(dir, id, 'busy one', { mode: undefined, agent: null, model: null })
  claude.prompt(dir, other, 'idle one', { mode: 'ask', agent: null, model: null })
  fake.spawned.at(-1).proc.stdout.write(`${L({ type: 'result', subtype: 'success' })}\n`)
  await new Promise((r) => setImmediate(r))
  claude.stopIdle()
  assert.deepEqual([claude.live.has(id), claude.live.has(other)], [true, false])
  claude.remove(id)
  assert.equal(modes.has(id), false)
  claude.stopAll()
  fs.rmSync(home, { recursive: true, force: true })
})

test('an attached text file comes back as a file, never as the message or the title; tools cut off show as stopped', () => {
  const lines = [
    L({ type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'text', text: '<file name="pasted-1.txt">\nline 1\nline 2\n</file>' }, { type: 'text', text: 'Look at this' }] } }),
    L({ type: 'assistant', uuid: 'a1', message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'sleep 99' } }] } }),
    L({ type: 'user', uuid: 'u2', message: { role: 'user', content: [{ type: 'text', text: '<file name="only.txt">\nx\n</file>' }] } }),
    L({ type: 'assistant', uuid: 'a2', message: { id: 'msg_2', content: [{ type: 'tool_use', id: 'tu_2', name: 'Read', input: {} }] } }),
  ]
  const msgs = messagesFromLines(lines, SID)
  assert.deepEqual(msgs[0].parts.map((p) => [p.type, p.text ?? p.filename, p.mime ?? null]), [['text', 'Look at this', null], ['file', 'pasted-1.txt', 'text/plain']])
  assert.deepEqual(msgs[2].parts.map((p) => [p.type, p.filename, p.url]), [['file', 'only.txt', '']])
  assert.equal(summaryOf(lines).first, 'Look at this')
  assert.equal(summaryOf(lines.slice(2)).first, null)
  assert.deepEqual([msgs[1].parts[0].state.status, msgs[1].parts[0].state.error, msgs[3].parts[0].state.status], ['error', 'Stopped', 'error'])
  const live = messagesFromLines(lines, SID, { live: true })   // a turn running now: only its own tools may still be running
  assert.deepEqual([live[1].parts[0].state.status, live[3].parts[0].state.status], ['error', 'running'])
})

test('Claude: Remote without bypass runs a stored bypass as ask; a new mode answers what waits; a stopped turn stops its tools; no flag as root', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const events = []
  const fake = fakeClaude()
  const modes = new Map()
  const claude = new ClaudeSessions({ bin: 'claude', home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), token: 'tok', root: false,
    proxyUrl: 'http://127.0.0.1:8787/anthropic', emit: (dir, ev) => events.push(ev), spawnFn: fake.spawnFn, modes })
  const dir = path.join(home, 'code')
  const { id } = claude.create(dir)
  claude.mode(id, 'bypass')
  claude.prompt(dir, id, 'from the phone', { mode: undefined, noBypass: true, agent: null, model: null })
  const { args, proc } = fake.spawned[0]
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'manual')
  assert.equal(modes.get(id), 'bypass')   // still stored for the computer
  claude.prompt(dir, id, 'from the phone', { mode: 'bypass', noBypass: true, agent: null, model: null })
  assert.equal(claude.live.get(id).mode, 'ask')
  claude.prompt(dir, id, 'at the computer', { mode: undefined, agent: null, model: null })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(proc.written.filter((w) => w.type === 'control_request').map((w) => w.request.mode), ['bypassPermissions'])

  claude.mode(id, 'ask')
  const ask = (rid, tool) => proc.stdout.write(`${L({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: tool, input: { file_path: 'a' } } })}\n`)
  ask('r1', 'Edit')
  ask('r2', 'Bash')
  proc.stdout.write(`${L({ type: 'assistant', message: { id: 'msg_9', content: [{ type: 'tool_use', id: 'tu_9', name: 'Bash', input: {} }] } })}\n`)
  await new Promise((r) => setImmediate(r))
  events.length = 0
  claude.mode(id, 'acceptEdits')
  assert.deepEqual(events.map((e) => [e.type, e.properties.requestID]), [['permission.replied', 'per_r1']])
  assert.deepEqual(claude.permissions(dir).map((p) => p.permission), ['Bash'])

  events.length = 0
  claude.stop(id)
  const tool = events.find((e) => e.type === 'message.part.updated')?.properties.part
  assert.deepEqual([tool?.id, tool?.state.status, tool?.state.error], ['tu_9', 'error', 'Stopped'])
  assert.deepEqual(events.map((e) => e.type), ['message.part.updated', 'session.status', 'session.idle', 'permission.replied'])

  const asRoot = new ClaudeSessions({ home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg'), root: true })
  assert.equal(asRoot.args(id, { mode: 'ask' }, false).includes('--allow-dangerously-skip-permissions'), false)
  assert.equal(claude.args(id, { mode: 'ask' }, false).includes('--allow-dangerously-skip-permissions'), true)
  fs.rmSync(home, { recursive: true, force: true })
})

test('read back, a reply keeps the part ids it was streamed with, also after an empty thinking block', async () => {
  const { messagesFromLines } = await import('./och-runner-claude.mjs')
  const line = (content) => JSON.stringify({ type: 'assistant', uuid: 'u', timestamp: '2026-12-11T00:00:00Z', message: { id: 'msg_A', model: 'm', content } })
  const msgs = messagesFromLines([line([{ type: 'thinking', thinking: '', signature: 'x' }]), line([{ type: 'text', text: 'Hi' }])], 'S')
  assert.deepEqual(msgs[0].parts.map((p) => p.id), ['msg_A-1'])
})

test('a new effort during a running turn keeps that turn going', async () => {
  const { ClaudeSessions } = await import('./och-runner-claude.mjs')
  const s = Object.create(ClaudeSessions.prototype)
  const key = (e) => JSON.stringify([null, 'claude-opus-5-5', true, e])
  let stopped = 0
  s.live = new Map([['S', { key: key('medium'), busy: true }]])
  s.stop = () => { stopped++ }
  const kept = s.start('/d', 'S', { model: { id: 'claude-opus-5-5', own: true }, effort: 'high' })
  assert.equal(kept.key, key('medium'))
  assert.equal(stopped, 0)
})

test('the list has only the sessions of this chat, not those of the Claude app or of claude in a terminal', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'och-claude-'))
  const claude = new ClaudeSessions({ home, dataDir: path.join(home, 'data'), configDir: path.join(home, 'cfg') })
  const dir = path.join(home, 'code')
  const folder = claude.projectDir(dir)
  fs.mkdirSync(folder, { recursive: true })
  const write = (id, entrypoint, text) => fs.writeFileSync(path.join(folder, `${id}.jsonl`), `${L({ type: 'user', entrypoint, message: { content: text } })}\n`)
  const { id: mine } = claude.create(dir)
  write(mine, 'sdk-cli', 'from the dashboard')
  write('11111111-1111-4111-8111-111111111111', 'claude-desktop', 'from the Claude app')
  write('22222222-2222-4222-8222-222222222222', 'cli', 'from a terminal')
  write('33333333-3333-4333-8333-333333333333', 'sdk-cli', 'an older one of this chat')
  assert.deepEqual(claude.sessions(dir).map((s) => s.title).sort(), ['an older one of this chat', 'from the dashboard'])
  fs.rmSync(home, { recursive: true, force: true })
})
