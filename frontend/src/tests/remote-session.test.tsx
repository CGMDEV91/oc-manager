// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { BACK_MS, GIVE_UP_MS, HEARTBEAT_MS, RemoteConnection, RETRY_MS } from '../components/RemoteConnection'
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

  it('goes to the website when the session has ended, with the mark the website really sends', async () => {
    for (const mark of ['x-ocm-relay', 'x-och-relay']) {
      assign.mockClear()
      vi.stubGlobal('fetch', vi.fn(async () => json({ detail: 'ended' }, 401, { [mark]: 'ended' })))
      await expect(api('/accounts')).rejects.toThrow(/ended/)
      expect(assign).toHaveBeenCalledWith('/?remote=ended')
    }
  })

  it('says when the computer cannot be reached, and when it is back', async () => {
    render(<RemoteConnection />)
    let offline = true
    vi.stubGlobal('fetch', vi.fn(async () => (offline ? json({}, 503, { 'x-ocm-relay': 'offline' }) : json({}))))
    await act(async () => { await api('/accounts').catch(() => undefined) })
    expect(screen.getByRole('alert').textContent).toMatch(/Your computer is not answering/)
    vi.useFakeTimers()
    offline = false
    await act(async () => { await api('/accounts') })
    expect(screen.getByRole('status').textContent).toBe('Connected again.')
    act(() => { vi.advanceTimersByTime(BACK_MS) })
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('when the computer goes away', () => {
  /** The website: /__ocm/session says `site`; any dashboard call fails the same way. */
  let site: 'ok' | 'offline' | 'ended' | 'down'
  beforeEach(() => {
    vi.useFakeTimers()
    site = 'offline'
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (site === 'down') throw new TypeError('Failed to fetch')
      if (url === '/__ocm/session') return json(site === 'ok' ? { connected: true, state: 'ok' } : { connected: false, state: site })
      return site === 'ok' ? json({}) : json({}, 503, { 'x-ocm-relay': 'offline' })
    }))
  })
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

  it('a dashboard left alone notices it, waits a little, then goes home where the website says the connection ended', async () => {
    render(<RemoteConnection />)
    await wait(HEARTBEAT_MS)
    expect(screen.getByRole('alert').textContent).toMatch(/not answering/)
    await wait(GIVE_UP_MS - RETRY_MS)
    expect(assign).not.toHaveBeenCalled()
    await wait(RETRY_MS * 2)
    expect(assign).toHaveBeenCalledWith('/__ocm/logout?why=lost')
  })

  it('a short outage is forgiven: the computer comes back before the time is up', async () => {
    render(<RemoteConnection />)
    await act(async () => { await api('/accounts').catch(() => undefined) })
    await wait(RETRY_MS * 2)
    site = 'ok'
    await wait(RETRY_MS)
    expect(screen.getByRole('status').textContent).toBe('Connected again.')
    await wait(GIVE_UP_MS * 2)
    expect(assign).not.toHaveBeenCalled()
  })

  it('this device without network only waits, and never signs you out for it', async () => {
    site = 'down'
    render(<RemoteConnection />)
    await act(async () => { await api('/accounts').catch(() => undefined) })
    expect(screen.getByRole('alert').textContent).toMatch(/No connection from this device/)
    await wait(GIVE_UP_MS * 3)
    expect(assign).not.toHaveBeenCalled()
  })

  it('a session ended meanwhile (new token, Remote off) goes home saying so', async () => {
    site = 'ended'
    render(<RemoteConnection />)
    await wait(HEARTBEAT_MS)
    expect(assign).toHaveBeenCalledWith('/?remote=ended')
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
