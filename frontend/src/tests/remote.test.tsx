// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Remote, { RemoteState, browserUrl, type RemoteView } from '../pages/Remote'

const TOKEN = 'a'.repeat(43)
const OFF: RemoteView = {
  enabled: false, relay_url: 'https://oc-manager.me.workers.dev', default_relay_url: 'https://oc-manager.me.workers.dev',
  has_access_key: false, has_token: false, tunnel: null, state: 'off', error: null, since: null,
}

let view: RemoteView
let calls: { path: string; method: string; body: any }[]

beforeEach(() => {
  view = { ...OFF }
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('/api', '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    calls.push({ path, method, body })
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    if (path === '/remote' && method === 'PUT') {
      if (body.enabled) view = { ...view, enabled: true, has_token: true, tunnel: 'ba7816bf8f01', state: 'connecting' }
      if (body.enabled === false) view = { ...view, enabled: false, state: 'off' }
      return json(view)
    }
    if (path === '/remote/token' && method === 'POST') {
      view = { ...view, tunnel: 'new' }
      return json({ token: 'b'.repeat(43), ...view })
    }
    if (path === '/remote/token') return view.has_token ? json({ token: TOKEN }) : json({ detail: 'No token yet' }, 404)
    return json(view)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the Remote page', () => {
  it('turns remote access on and shows the token to paste on the website', async () => {
    render(<Remote />)
    expect(await screen.findByText(/Nobody can reach this dashboard/)).toBeTruthy()
    expect(screen.queryByLabelText('Remote token')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Turn on remote access/ }))
    const field = await screen.findByLabelText('Remote token') as HTMLInputElement
    await waitFor(() => expect(field.value).toBe(TOKEN))
    expect(field.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(field.type).toBe('text')
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ enabled: true })
    expect(screen.getByRole('link', { name: /Open the website/ }).getAttribute('href')).toBe('https://oc-manager.me.workers.dev')
    fireEvent.click(screen.getByRole('button', { name: /Turn off/ }))
    expect(await screen.findByText(/can no longer reach this dashboard/)).toBeTruthy()
  })

  it('asks before making a new token', async () => {
    view = { ...OFF, enabled: true, has_token: true, tunnel: 'ba7816bf8f01', state: 'online', since: new Date().toISOString() }
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    render(<Remote />)
    fireEvent.click(await screen.findByRole('button', { name: /New token/ }))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: /New token/ }))
    const field = screen.getByLabelText('Remote token') as HTMLInputElement
    await waitFor(() => expect(field.value).toBe('b'.repeat(43)))
    expect(field.type).toBe('text')
  })

  it('asks for the website address first when there is none, then lets you turn it on', async () => {
    view = { ...OFF, relay_url: '', default_relay_url: '' }
    render(<Remote />)
    expect(await screen.findByText(/where is the OC Manager website/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Turn on remote access/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByLabelText(/Access key/)).toBeNull()
    fireEvent.change(screen.getByPlaceholderText('https://'), { target: { value: 'http://host.docker.internal:8798' } })
    calls = []
    const original = view
    view = { ...original, relay_url: 'http://host.docker.internal:8798' }
    fireEvent.click(screen.getByRole('button', { name: /Save address/ }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ relay_url: 'http://host.docker.internal:8798' }))
    await waitFor(() => expect((screen.getByRole('button', { name: /Turn on remote access/ }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.queryByText(/where is the OC Manager website/)).toBeNull()
  })
})

describe('the website link', () => {
  it('opens the local test website on localhost, where the browser can reach it', () => {
    expect(browserUrl('http://host.docker.internal:8798')).toBe('http://localhost:8798')
    expect(browserUrl('https://oc-manager.me.workers.dev')).toBe('https://oc-manager.me.workers.dev')
  })
})

describe('the remote status', () => {
  it('always says it in words', () => {
    const { rerender } = render(<RemoteState view={{ ...OFF, state: 'online' }} />)
    expect(screen.getByText('Online')).toBeTruthy()
    rerender(<RemoteState view={{ ...OFF, state: 'connecting', error: 'The website refused the access key.' }} />)
    expect(screen.getByText('Not connected')).toBeTruthy()
    rerender(<RemoteState view={OFF} />)
    expect(screen.getByText('Off')).toBeTruthy()
  })
})
