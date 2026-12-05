// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Installed from '../pages/Installed'
import Store from '../pages/Store'

const item = { name: 'com.acme/files', title: 'Acme files', publisher: 'com.acme', description: 'Reads files.', version: '1.0.0', trust: 'verified', category: 'development',
  runs: 'local', needs_key: true, updated_at: '2026-12-01T10:00:00Z', installed: null, risk: 'high' }
const field = (id: string, extra: object) => ({ id, label: id.split(':')[1], help: '', placeholder: '', required: true, secret: false, default: '', choices: [], path: false, repeated: false, ...extra })
const detail = { ...item, reasons: ['The description has hidden characters.'], repository: null, command: 'npx -y @acme/files@1.0.0', url: null,
  fields: [field('env:FOLDER', { help: 'Where it may read.' }), field('env:ACME_KEY', { secret: true, env: 'ACME_KEY' })],
  problems: [], installable: true, opencode: '{ "files": {} }', claude: '{ "files": {} }', published: '{ "name": "com.acme/files" }' }

function mock(installed: unknown[] = []) {
  const sent: { url: string; method: string; body: any }[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    sent.push({ url, method: init.method ?? 'GET', body })
    const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
    if (url.includes('/store/updates')) return reply({})
    if (url.includes('/store/mcp/preview')) return reply(body.values['env:FOLDER'] ? detail : { ...detail, problems: ['FOLDER is required.'] })
    if (url.includes('/store/mcp/install')) return body.accept_risk ? reply({ installed: [], sync_error: null }) : reply({ detail: { message: 'High risk', reasons: detail.reasons } }, 409)
    if (url.includes('/store/installed')) return reply({ installed, sync_error: null })
    return url.includes('cursor=more') ? reply({ next: null, featured: false, items: [{ ...item, name: 'com.acme/more', title: 'Acme more' }] }) : reply({ next: 'more', featured: true, items: [item] })
  })
  return sent
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('store', () => {
  it('reviews before installing: asks for what is missing, then confirms a high risk', async () => {
    const sent = mock()
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    vi.stubGlobal('confirm', confirm)
    render(<Store />)
    fireEvent.click(screen.getByRole('button', { name: 'MCP servers' }))
    fireEvent.click(await screen.findByRole('button', { name: /Review Acme files/ }))
    expect(await screen.findByText('FOLDER is required.')).toBeTruthy()
    expect(screen.getByText('Where it may read.')).toBeTruthy()
    expect(screen.getByText('export ACME_KEY="your-key"')).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Install' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/^FOLDER/), { target: { value: '/srv/data' } })
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 2000 })
    fireEvent.click(button)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(sent.some((s) => s.body?.accept_risk)).toBe(false)
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(sent.some((s) => s.body?.accept_risk && s.body.values['env:FOLDER'] === '/srv/data')).toBe(true))
  })

  it('asks the registry for more and keeps what was shown', async () => {
    const sent = mock()
    render(<Store />)
    fireEvent.click(screen.getByRole('button', { name: 'MCP servers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Acme more')).toBeTruthy()
    expect(screen.getByText('Acme files')).toBeTruthy()
    expect(sent.filter((s) => s.url.includes('/store/mcp?'))).toHaveLength(2)
  })

  it('shows every file of a skill to edit before installing it', async () => {
    const sent: any[] = []
    const skill = { id: 'anthropics/skills:skills/notes', kind: 'skill', title: 'Notes', publisher: 'anthropics/skills', description: 'Writes notes.', version: 'abc', trust: 'official', category: 'docs', files: 1, installed: null }
    const shown = { ...skill, risk: 'review', reasons: ['Only text.'], env: ['NOTES_TOKEN'], placeholders: ['YOUR_NAME'], notes: [], repository: 'https://github.com/anthropics/skills', license: '', installable: true, blocked: null, files: [{ path: 'SKILL.md', content: 'For YOUR_NAME', size: 13 }] }
    vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
      sent.push({ url, body: init.body ? JSON.parse(init.body) : undefined })
      const data = url.includes('/preview') ? shown : url.includes('/install') ? { installed: [], sync_error: null } : { items: url.includes('kind=skill') ? [skill] : [], next: null, total: 1 }
      return new Response(JSON.stringify(data))
    })
    render(<Store />)
    fireEvent.click(screen.getByRole('button', { name: 'Skills' }))
    fireEvent.click(await screen.findByRole('button', { name: /Review Notes/ }))
    expect(await screen.findByText(/1 left/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('SKILL.md'), { target: { value: 'For Atlas' } })
    expect(screen.getByText(/all replaced/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await waitFor(() => expect(sent.find((s) => s.url.includes('/library/install'))?.body).toMatchObject({ version: 'abc', edits: { 'SKILL.md': 'For Atlas' }, targets: ['opencode'] }))
  })

  it('lists what is installed and disables it', async () => {
    const sent = mock([{ id: 7, kind: 'mcp', name: item.name, key: 'files', title: 'Acme files', version: '1.0.0', targets: ['opencode'], enabled: true, risk: 'review', runs: 'local', installed_at: item.updated_at, variables: [], values: {} }])
    render(<Installed />)
    fireEvent.click(await screen.findByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(sent.some((s) => s.method === 'PATCH' && s.body.enabled === false)).toBe(true))
  })
})
