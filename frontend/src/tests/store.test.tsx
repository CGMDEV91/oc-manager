// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Installed from '../pages/Installed'
import Store from '../pages/Store'

const item = { name: 'com.acme/files', title: 'Acme files', publisher: 'com.acme', description: 'Reads files.', version: '1.0.0', trust: 'verified',
  runs: 'local', needs_key: true, updated_at: '2026-12-01T10:00:00Z', installed: null, risk: 'high' }
const detail = { ...item, reasons: ['The description has hidden characters.'], repository: null, command: 'npx -y @acme/files@1.0.0', url: null, variables: [{ name: 'ACME_KEY', required: true }] }

function mock(installed: unknown[] = []) {
  const sent: { url: string; method: string; body: any }[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    sent.push({ url, method: init.method ?? 'GET', body })
    const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
    if (url.includes('/store/updates')) return reply({})
    if (url.includes('/store/mcp/item')) return reply(detail)
    if (url.includes('/store/mcp/install')) return body.accept_risk ? reply({ installed: [], sync_error: null }) : reply({ detail: { message: 'High risk', reasons: detail.reasons } }, 409)
    if (url.includes('/store/installed')) return reply({ installed, sync_error: null })
    return url.includes('cursor=more') ? reply({ next: null, featured: false, items: [{ ...item, name: 'com.acme/more', title: 'Acme more' }] }) : reply({ next: 'more', featured: true, items: [item] })
  })
  return sent
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('store', () => {
  it('expands a server and installs a high risk one only after confirming', async () => {
    const sent = mock()
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    vi.stubGlobal('confirm', confirm)
    render(<Store />)
    fireEvent.click(await screen.findByText('Acme files'))
    expect(await screen.findByText('ACME_KEY')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(sent.some((s) => s.body?.accept_risk)).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await waitFor(() => expect(sent.some((s) => s.body?.accept_risk)).toBe(true))
  })

  it('asks the registry for more and keeps what was shown', async () => {
    const sent = mock()
    render(<Store />)
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Acme more')).toBeTruthy()
    expect(screen.getByText('Acme files')).toBeTruthy()
    expect(sent.filter((s) => s.url.includes('/store/mcp?'))).toHaveLength(2)
  })

  it('lists what is installed and disables it', async () => {
    const sent = mock([{ id: 7, name: item.name, key: 'files', title: 'Acme files', version: '1.0.0', targets: ['opencode'], enabled: true, risk: 'review', runs: 'local', installed_at: item.updated_at, variables: [] }])
    render(<Installed />)
    fireEvent.click(await screen.findByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(sent.some((s) => s.method === 'PATCH' && s.body.enabled === false)).toBe(true))
  })
})
