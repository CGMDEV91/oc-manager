// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { BACK_MS, RemoteConnection } from '../components/RemoteConnection'
import { api } from '../services/api'

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } })

let remote: boolean
let assign: ReturnType<typeof vi.fn>

beforeEach(() => {
  remote = true
  assign = vi.fn()
  vi.stubGlobal('location', { hash: '#remote', search: '', assign })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/me') return json({ username: 'admin', remote })
    if (url === '/api/auth/logout') return json({ ok: true })
    if (url === '/api/notifications/unread-count') return json({ unread: 0 })
    return json({ detail: 'nothing here' }, 404)
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('the dashboard opened from outside', () => {
  it('has no Remote page, and signing out leaves for the website', async () => {
    render(<App />)
    const out = await screen.findByRole('button', { name: /Log out/ })
    expect(screen.queryByRole('link', { name: 'Remote' })).toBeNull()
    expect(screen.getByText('Remote connection')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Turn on remote access/ })).toBeNull()
    fireEvent.click(out)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/__ocm/logout'))
  })

  it('on the computer itself Remote is in the menu', async () => {
    remote = false
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Remote' })).toBeTruthy()
  })

  it('goes to the website when the session has ended', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail: 'ended' }, 401, { 'x-och-relay': 'ended' })))
    await expect(api('/accounts')).rejects.toThrow(/ended/)
    expect(assign).toHaveBeenCalledWith('/?remote=ended')
  })

  it('says when the computer cannot be reached, and when it is back', async () => {
    render(<RemoteConnection />)
    let offline = true
    vi.stubGlobal('fetch', vi.fn(async () => (offline ? json({}, 503, { 'x-och-relay': 'offline' }) : json({}))))
    await act(async () => { await api('/accounts').catch(() => undefined) })
    expect(screen.getByRole('alert').textContent).toMatch(/Lost the connection/)
    vi.useFakeTimers()
    offline = false
    await act(async () => { await api('/accounts') })
    expect(screen.getByRole('status').textContent).toBe('Connected again.')
    act(() => { vi.advanceTimersByTime(BACK_MS) })
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('where the API is', () => {
  it('next to the page: /api on this computer, /dashboard/api through the website', async () => {
    const { apiUrl } = await import('../services/api')
    vi.stubGlobal('location', { pathname: '/' })
    expect(apiUrl('/auth/me')).toBe('/api/auth/me')
    vi.stubGlobal('location', { pathname: '/dashboard/' })
    expect(apiUrl('/office/stream')).toBe('/dashboard/api/office/stream')
    vi.stubGlobal('location', { pathname: '/dashboard/index.html' })
    expect(apiUrl('/x')).toBe('/dashboard/api/x')
  })
})
