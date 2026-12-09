// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Agents, { PermissionCard, type AgentSettings } from '../pages/Agents'
import { applyEvent, emptyChat, toolLabel, visibleText, type ChatState } from '../services/agentChat'

const S = 'ses_one'
const ev = (type: string, properties: unknown) => ({ type, properties })

describe('chat state from OpenCode events', () => {
  it('builds a reply from parts and deltas, only for the open session', () => {
    let s: ChatState = emptyChat(S)
    s = applyEvent(s, ev('message.updated', { info: { id: 'msg_u', sessionID: S, role: 'user', time: { created: 1 } } }))
    s = applyEvent(s, ev('message.part.updated', { part: { id: 'p0', messageID: 'msg_u', sessionID: S, type: 'text', text: 'hi' } }))
    s = applyEvent(s, ev('session.status', { sessionID: S, status: { type: 'busy' } }))
    s = applyEvent(s, ev('message.updated', { info: { id: 'msg_a', sessionID: S, role: 'assistant', time: { created: 2 } } }))
    s = applyEvent(s, ev('message.part.updated', { part: { id: 'p1', messageID: 'msg_a', sessionID: S, type: 'text', text: '' } }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: S, messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'Hel' }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: S, messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'lo' }))
    s = applyEvent(s, ev('message.part.delta', { sessionID: 'ses_other', messageID: 'msg_a', partID: 'p1', field: 'text', delta: 'X' }))
    expect(s.busy).toBe(true)
    expect(s.messages.map(visibleText)).toEqual(['hi', 'Hello'])
    s = applyEvent(s, ev('session.idle', { sessionID: S }))
    expect(s.busy).toBe(false)
  })

  it('keeps permissions until they are answered and shows errors, but not a stop', () => {
    let s = emptyChat(S)
    const asked = { id: 'per_1', sessionID: S, permission: 'bash', patterns: ['rm -rf build'] }
    s = applyEvent(s, ev('permission.asked', asked))
    s = applyEvent(s, ev('permission.asked', asked))
    expect(s.permissions).toHaveLength(1)
    s = applyEvent(s, ev('permission.replied', { sessionID: S, requestID: 'per_1', reply: 'once' }))
    expect(s.permissions).toHaveLength(0)
    s = applyEvent(s, ev('session.error', { sessionID: S, error: { name: 'APIError', data: { message: 'Rate limited' } } }))
    expect(s.error).toBe('Rate limited')
    s = applyEvent(s, ev('session.error', { sessionID: S, error: { name: 'MessageAbortedError' } }))
    expect(s.error).toBeNull()
  })

  it('labels a tool by what it touches', () => {
    expect(toolLabel({ id: 'p', messageID: 'm', type: 'tool', tool: 'bash', state: { input: { command: 'npm test' } } })).toBe('bash · npm test')
    expect(toolLabel({ id: 'p', messageID: 'm', type: 'tool', tool: 'read' })).toBe('read')
  })
})

const RUNNER = { id: '0123abcd', machine: 'wsl', client: 'opencode', versions: { opencode: '1.19.6' }, since: 0, server: true }
let settings: AgentSettings
let calls: { path: string; method: string; body: any }[]

beforeEach(() => {
  settings = { remote: false, allowed_dirs: ['/home/me/code'], from_remote: false, runners: [RUNNER] }
  calls = []
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^\/api/, '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    calls.push({ path, method, body })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    if (path.startsWith('/agents/settings')) return json(settings)
    if (path.includes('/projects')) return json([{ id: 'p', worktree: '/home/me/code/app' }])
    if (path.includes('/sessions?')) return json([{ id: S, title: 'Fix the build', directory: '/home/me/code', updated: Date.now(), status: 'idle' }])
    if (path.includes('/messages')) return json([{ info: { id: 'msg_a', sessionID: S, role: 'assistant', agent: 'build', time: { created: 1 } },
      parts: [{ id: 'p1', messageID: 'msg_a', type: 'text', text: 'Earlier answer' }] }])
    if (path.includes('/permissions?')) return json([{ id: 'per_9', sessionID: S, permission: 'edit', patterns: ['src/app.ts'] }])
    if (path.includes('/agents?')) return json([{ name: 'build', description: '', mode: 'primary' }])
    if (path.includes('/models?')) return json({ default: {}, providers: [{ id: 'fam-autoswitch', name: 'OpenCode Harbor', models: [{ id: 'och-autoswitch', name: 'Autoswitch' }] }] })
    return json({ ok: true }, method === 'POST' && path.endsWith('/prompt') ? 202 : 200)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Agents page', () => {
  it('opens a session, shows its pending permission and sends a message', async () => {
    render(<Agents />)
    fireEvent.click(await screen.findByText('Fix the build'))
    expect(await screen.findByText('Earlier answer')).toBeTruthy()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByText('Allow once'))
    await waitFor(() => expect(calls.some((c) => c.path === '/agents/0123abcd/permissions/per_9' && c.body.reply === 'once')).toBe(true))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'run the tests' } })
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(calls.some((c) => c.path === `/agents/0123abcd/sessions/${S}/prompt`)).toBe(true))
    const sent = calls.find((c) => c.path.endsWith('/prompt'))!
    expect(sent.body).toEqual({ directory: '/home/me/code', text: 'run the tests', agent: 'build' })
  })

  it('through Remote with the switch off, it says so and shows no chat', async () => {
    settings = { ...settings, from_remote: true, remote: false }
    render(<Agents />)
    expect(await screen.findByText('Off through Remote')).toBeTruthy()
    expect(screen.queryByText('Access')).toBeNull()
    expect(screen.queryByText('Sessions')).toBeNull()
  })

  it('without a runner, it tells how to start one', async () => {
    settings = { ...settings, runners: [] }
    render(<Agents />)
    expect(await screen.findByText(/No runner connected/)).toBeTruthy()
  })

  it('never offers Always allow through Remote', () => {
    const p = { id: 'per_1', sessionID: S, permission: 'bash', patterns: ['ls'] }
    const { rerender } = render(<PermissionCard permission={p} remote={false} onReply={() => {}} />)
    expect(screen.queryByText('Always allow')).toBeTruthy()
    rerender(<PermissionCard permission={p} remote onReply={() => {}} />)
    expect(screen.queryByText('Always allow')).toBeNull()
  })
})
