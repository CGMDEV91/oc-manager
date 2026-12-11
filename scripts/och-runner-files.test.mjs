import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { claudeContent, CHUNK_BYTES, decodeFiles, openCodeParts, readPiece, safeName, shownParts, slim } from './och-runner-files.mjs'
import { inside, operations } from './och-runner.mjs'
import { modelName, ownModels } from './och-runner-claude.mjs'

const b64 = (text) => Buffer.from(text).toString('base64')
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'och-files-'))

test('attachments: checked, named safely and limited in number and size', () => {
  assert.deepEqual(decodeFiles(undefined), [])
  const [f] = decodeFiles([{ name: '../../etc/passwd', mime: 'text/plain', data: b64('hi') }])
  assert.equal(f.name, 'passwd')
  assert.equal(f.bytes.toString(), 'hi')
  assert.equal(decodeFiles([{ name: 'a.pdf', data: b64('x') }])[0].mime, 'application/pdf')   // guessed from the name
  assert.throws(() => decodeFiles([{ name: 'a', data: 'not base64!' }]), /Bad attachment/)
  assert.throws(() => decodeFiles(Array.from({ length: 9 }, () => ({ name: 'a', data: '' }))), /Up to 8/)
  assert.throws(() => decodeFiles([{ name: 'big', data: Buffer.alloc(7 * 1024 * 1024).toString('base64') }]), (e) => e.status === 413)
  assert.equal(safeName('C:\\Users\\me\\report:1.docx'), 'report_1.docx')
  assert.equal(safeName('...hidden'), 'hidden')
})

test('OpenCode gets images, PDFs and text as file parts; other files are saved and named in the text', () => {
  const uploads = tmp()
  const files = decodeFiles([{ name: 'shot.png', mime: 'image/png', data: b64('PNG') }, { name: 'notes.md', mime: 'text/markdown', data: b64('# hi') },
    { name: 'plan.docx', data: b64('DOCX') }])
  const parts = openCodeParts('look', files, uploads, 'ses_1')
  assert.equal(parts[0].type, 'text')
  assert.match(parts[0].text, /^look\n\nAttached file, saved on this computer:\n- .*ses_1.plan\.docx$/)
  assert.deepEqual(parts.slice(1).map((p) => [p.mime, p.filename, p.url.split(',')[0]]),
    [['image/png', 'shot.png', 'data:image/png;base64'], ['text/plain', 'notes.md', 'data:text/plain;base64']])
  assert.equal(fs.readFileSync(path.join(uploads, 'ses_1', 'plan.docx'), 'utf8'), 'DOCX')
  openCodeParts('', decodeFiles([{ name: 'plan.docx', data: b64('2') }]), uploads, 'ses_1')   // a second one never overwrites the first
  assert.equal(fs.readFileSync(path.join(uploads, 'ses_1', 'plan-2.docx'), 'utf8'), '2')
})

test('Claude Code gets image, document and text blocks before the text', () => {
  const files = decodeFiles([{ name: 'a.jpg', mime: 'image/jpeg', data: b64('J') }, { name: 'b.pdf', data: b64('P') }, { name: 'c.csv', data: b64('1,2') }])
  const content = claudeContent('what is this?', files, tmp(), 'x')
  assert.deepEqual(content.map((b) => b.type), ['image', 'document', 'text', 'text'])
  assert.deepEqual(content[0].source, { type: 'base64', media_type: 'image/jpeg', data: b64('J') })
  assert.equal(content[2].text, '<file name="c.csv">\n1,2\n</file>')
  assert.equal(content[3].text, 'what is this?')
  assert.deepEqual(shownParts(files).map((p) => [p.filename, p.url.startsWith('data:image/jpeg')]), [['a.jpg', true], ['b.pdf', false], ['c.csv', false]])
})

test('big pictures are left out of what goes back to the server, small ones stay', () => {
  const big = `data:image/png;base64,${'A'.repeat(800 * 1024)}`
  const out = slim([{ info: {}, parts: [{ type: 'file', url: big }, { type: 'file', url: 'data:image/png;base64,AA' }, { type: 'text', text: 'hi' }] }])
  assert.deepEqual(out[0].parts.map((p) => p.url ?? p.text), ['', 'data:image/png;base64,AA', 'hi'])
})

test('downloads: only files inside the allowed folders, links followed, in pieces', () => {
  const root = tmp()
  const project = path.join(root, 'project')
  fs.mkdirSync(project)
  fs.writeFileSync(path.join(project, 'report.pdf'), Buffer.alloc(CHUNK_BYTES + 10, 1))
  fs.writeFileSync(path.join(root, 'secret.txt'), 'no')
  fs.symlinkSync(path.join(root, 'secret.txt'), path.join(project, 'link.txt'))
  const first = readPiece(path.join(project, 'report.pdf'), 0, [project], inside)
  assert.deepEqual([first.name, first.mime, first.size, first.done, Buffer.from(first.data, 'base64').length], ['report.pdf', 'application/pdf', CHUNK_BYTES + 10, false, CHUNK_BYTES])
  const last = readPiece(path.join(project, 'report.pdf'), CHUNK_BYTES, [project], inside)
  assert.deepEqual([Buffer.from(last.data, 'base64').length, last.done], [10, true])
  assert.throws(() => readPiece(path.join(root, 'secret.txt'), 0, [project], inside), (e) => e.status === 403)
  assert.throws(() => readPiece(path.join(project, 'link.txt'), 0, [project], inside), (e) => e.status === 403)
  assert.throws(() => readPiece(path.join(project, 'none.txt'), 0, [project], inside), (e) => e.status === 404)
  assert.throws(() => readPiece(project, 0, [project], inside), (e) => e.status === 400)
})

test('the runner sends attachments to OpenCode and reads files only through an allowed folder', async () => {
  const root = tmp()
  const project = path.join(root, 'app')
  fs.mkdirSync(project)
  fs.writeFileSync(path.join(project, 'out.csv'), 'a,b')
  const calls = []
  const fetchJson = async (method, route, body) => { calls.push([method, route, body]); return route.startsWith('/session/ses_1?') ? { directory: project } : null }
  const ops = operations(fetchJson, () => [project], async () => {}, null, new Map(), path.join(root, 'uploads'))
  await ops.prompt({ directory: project, session: 'ses_1', text: '', files: [{ name: 'a.png', mime: 'image/png', data: b64('P') }] })
  assert.deepEqual(calls.at(-1)[2].parts.map((p) => p.type), ['file'])
  await assert.rejects(ops.prompt({ directory: project, session: 'ses_1', text: '' }), (e) => e.status === 400)
  const piece = await ops.file({ directory: project, path: 'out.csv' })
  assert.equal(Buffer.from(piece.data, 'base64').toString(), 'a,b')
  await assert.rejects(ops.file({ directory: project, path: '../../etc/hostname' }), (e) => e.status === 403 || e.status === 404)
  await assert.rejects(ops.file({ directory: '/etc', path: 'hostname' }), (e) => e.status === 403)
})

test("the person's own Claude models: newest seen of each family, aliases for the rest", () => {
  const home = tmp()
  const dir = path.join(home, '.claude', 'projects', '-home-me-app')
  fs.mkdirSync(dir, { recursive: true })
  const line = (model) => JSON.stringify({ type: 'assistant', message: { model, content: [] } })
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [line('claude-opus-5-1'), line('claude-opus-5-5'), line('claude-haiku-4-5-20251001'), line('bad; rm')].join('\n'))
  assert.deepEqual(ownModels(home).map(({ id, name }) => ({ id, name })), [{ id: 'claude-opus-5-5', name: 'Opus 5.5' },
    { id: 'sonnet', name: 'Sonnet (latest)' }, { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5' }])
  assert.deepEqual(ownModels(tmp()).map((m) => m.id), ['opus', 'sonnet', 'haiku'])   // no "Default" entry: the chat picks the first one
  assert.equal(modelName('claude-fable-5-2'), 'Fable 5.2')
})
