import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentUrl, backoff, createAgent, localHeaders } from './tunnel.mjs'
import { deployedUrl, relayAddress, withEnv } from './tunnel-cli.mjs'

test('the relay is reached over TLS, except one running on this computer', () => {
  assert.equal(agentUrl('https://ocm-relay.me.workers.dev'), 'wss://ocm-relay.me.workers.dev/__ocm/agent')
  assert.equal(agentUrl('http://127.0.0.1:8799/x'), 'ws://127.0.0.1:8799/__ocm/agent')
  assert.throws(() => agentUrl('http://relay.example.com'), /https/)
  assert.throws(() => createAgent({ relay: 'https://a.workers.dev', token: 'short' }), /token/)
})

test('the dashboard sees its own name, never the relay one', () => {
  assert.deepEqual(localHeaders([['Host', 'ocm-relay.me.workers.dev'], ['Origin', 'https://ocm-relay.me.workers.dev'], ['Referer', 'https://x/'],
    ['Cookie', 'a=1'], ['cookie', 'b=2'], ['Accept-Encoding', 'br'], ['Connection', 'keep-alive'], ['x-ocm-csrf', '1']], 'oc-manager.localhost'),
  { origin: 'http://oc-manager.localhost', cookie: 'a=1; b=2', 'x-ocm-csrf': '1', host: 'oc-manager.localhost' })
})

test('reconnecting waits longer each time, up to a minute', () => {
  assert.deepEqual([0, 1, 2, 10].map((n) => backoff(n, 1)), [1000, 2000, 4000, 60000])
  assert.equal(backoff(3, 0), 4000)
})

test('the .env keeps every other line', () => {
  assert.equal(withEnv('A=1\n# note\nB=2\n', 'B', '3'), 'A=1\n# note\nB=3\n')
  assert.equal(withEnv('A=1\n\n', 'C', 'x'), 'A=1\nC=x\n')
})

test('only an https relay address is accepted', () => {
  assert.equal(deployedUrl('Deployed ocm-relay triggers\n  https://ocm-relay.me.workers.dev\n'), 'https://ocm-relay.me.workers.dev')
  assert.equal(deployedUrl('{"type":"deploy","targets":["ocm-relay.me.workers.dev"]}'), 'https://ocm-relay.me.workers.dev')
  assert.equal(deployedUrl('nothing'), null)
  assert.equal(relayAddress(' https://a.workers.dev/path '), 'https://a.workers.dev')
  assert.equal(relayAddress('http://a.workers.dev'), null)
  assert.equal(relayAddress('https://u:p@a.workers.dev'), null)
})
