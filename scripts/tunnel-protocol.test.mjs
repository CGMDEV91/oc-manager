import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHUNK, forwardable, frame, frames, hashToken, isToken, newToken, parse, same, tunnelId, unframe } from '../relay/src/protocol.mjs'

test('a body piece keeps its request id, flag and bytes', () => {
  const got = unframe(frame(4_000_000_000, new Uint8Array([1, 2, 3]), true))
  assert.deepEqual([got.id, got.last, [...got.bytes]], [4_000_000_000, true, [1, 2, 3]])
  assert.equal(unframe(new Uint8Array(4)), null)
  const buffer = frame(7, new Uint8Array([9])).buffer   // as a WebSocket delivers it
  assert.equal(unframe(buffer).id, 7)
})

test('a big body is cut in pieces and only the last is flagged', () => {
  const body = new Uint8Array(CHUNK * 2 + 10).map((_, i) => i % 251)
  const parts = [...frames(1, body)].map(unframe)
  assert.deepEqual(parts.map((p) => [p.bytes.length, p.last]), [[CHUNK, false], [CHUNK, false], [10, true]])
  assert.deepEqual(Buffer.concat(parts.map((p) => p.bytes)), Buffer.from(body))
  assert.deepEqual([...frames(1, new Uint8Array(0))].map((f) => unframe(f).last), [true])
  assert.deepEqual([...frames(1, new Uint8Array(0), false)], [])
})

test('hop-by-hop headers are not forwarded, nor those Connection names', () => {
  const out = forwardable([['Connection', 'keep-alive, X-Secret'], ['X-Secret', '1'], ['Host', 'a'], ['Transfer-Encoding', 'chunked'],
    ['Upgrade', 'websocket'], ['Content-Length', '4'], ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['Accept', '*/*']])
  assert.deepEqual(out, [['set-cookie', 'a=1'], ['set-cookie', 'b=2'], ['accept', '*/*']])
})

test('only well formed control messages are accepted', () => {
  const req = { t: 'req', id: 1, enc: 'none', method: 'GET', url: '/api', headers: [], body: false }
  assert.deepEqual(parse(JSON.stringify(req)), req)
  for (const bad of [{ ...req, url: 'http://evil.test/' }, { ...req, url: '//evil.test/' }, { ...req, method: 'get x' },
    { ...req, headers: [['a']] }, { ...req, enc: 'e2e' }, { ...req, id: -1 }, { t: 'res', id: 1, enc: 'none', status: 101, headers: [] },
    { t: 'err', id: 1, status: 200 }, { t: 'nope', id: 1, enc: 'none', headers: [] }]) assert.equal(parse(JSON.stringify(bad)), null, JSON.stringify(bad))
  assert.equal(parse('not json'), null)
  assert.ok(parse('{"t":"abort","id":3}'))
})

test('tokens are 32 random bytes; the tunnel is named by their hash', async () => {
  const a = newToken(), b = newToken()
  assert.ok(isToken(a) && isToken(b) && a !== b)
  assert.equal(Buffer.from(a, 'base64url').length, 32)
  assert.equal(isToken(`${a}x`), false)
  const hash = await hashToken('abc')
  assert.equal(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(tunnelId(hash), 'ba7816bf8f01')
  assert.equal(same(hash, hash), true)
  assert.equal(same(hash, `${hash.slice(0, -1)}0`), false)
  assert.equal(same('a', 'ab'), false)
})
