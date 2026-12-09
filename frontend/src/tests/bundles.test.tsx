// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChipList, FolderPicker } from '../components/bundles'
import Installed from '../pages/Installed'
import { answer } from './answer'

const names = Array.from({ length: 30 }, (_, i) => `agent-${i + 1}`)
const item = (id: number, kind: 'agent' | 'skill', key: string) => ({ id, kind, key, title: key, general: false, enabled: true, description: `${key} does things` })
const bundle = {
  id: 7, name: 'Shop team', description: 'For the shop', scope: 'projects', targets: ['opencode', 'claude-code'], installed: false,
  agents: names.map((n, i) => item(100 + i, 'agent', n)), skills: [item(1, 'skill', 'notes')],
  projects: [{ id: 3, path: 'shop', full: '/home/me/devel/shop', windows: null, status: 'ok', problems: [], files: ['.claude/agents/agent-1.md'] }],
}
const installed = [
  { id: 1, kind: 'skill', name: 's/notes', key: 'notes', title: 'notes', version: '1', targets: ['opencode'], enabled: true, risk: 'low', runs: '', installed_at: '', variables: [], values: {}, general: false, bundles: ['Shop team'] },
]

function mock() {
  const sent: { url: string; method: string; body: any }[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    sent.push({ url, method: init.method ?? 'GET', body })
    const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
    const list = (b = bundle) => reply({ bundles: [b], projects_folder: '/home/me/devel', sync_error: null })
    if (url.includes('/store/updates')) return reply({})
    if (url.includes('/store/installed')) return reply({ installed, sync_error: null })
    if (url.includes('/bundles/browse')) {
      const path = new URL(url, 'http://x').searchParams.get('path') ?? ''
      return reply(path ? { path, full: `/home/me/devel/${path}`, windows: null, parent: '', git: true, dirs: [] }
        : { path: '', full: '/home/me/devel', windows: null, parent: null, git: false, dirs: [{ name: 'shop', path: 'shop', git: true }, { name: 'blog', path: 'blog', git: false }] })
    }
    if (url.includes('/projects/preview')) return reply({ path: 'blog', full: '/home/me/devel/blog', windows: null, git: true, files: ['.claude/skills/notes/SKILL.md'], conflicts: ['.claude/agents/agent-1.md'] })
    if (url.endsWith('/install')) return list({ ...bundle, installed: true })
    if (url.includes('/bundles')) return list()
    return reply({})
  })
  return sent
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('own bundles', () => {
  it('a long list keeps its box and counts what does not fit', () => {
    // A box 72 px high with chips 22 px high and 4 per row: 3 rows fit.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.tagName === 'UL' ? 72 : 0 })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(22)
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.floor([...(this.parentElement?.children ?? [])].indexOf(this) / 4) * 25
    })
    render(<ChipList label="Agents" names={names} />)
    expect(screen.getByText('+18 more')).toBeTruthy()
    expect(screen.getAllByRole('listitem', { hidden: true })).toHaveLength(30)
  })

  it('shows cards with agents and skills, full details, and installs and deletes', async () => {
    const sent = mock()
    render(<Installed />)
    const card = (await screen.findByText('Shop team')).closest('li')!
    expect(within(card).getByText('agent-1')).toBeTruthy()
    expect(within(card).getByText('notes')).toBeTruthy()
    expect(within(card).getByText('1 project')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: /View details/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('agent-30')).toBeTruthy()
    expect(within(dialog).getByText('/home/me/devel/shop')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(card).getByRole('button', { name: /Install/ }))
    await waitFor(() => expect(sent.some((s) => s.url.endsWith('/bundles/7/install') && s.method === 'POST')).toBe(true))
    fireEvent.click(within((await screen.findByText('Shop team')).closest('li')!).getByRole('button', { name: /Delete/ }))
    await answer(true, /Delete the bundle Shop team/)
    await answer(true, /Also remove/)
    await waitFor(() => expect(sent.some((s) => s.method === 'DELETE' && s.url.includes('/bundles/7?remove_items=true'))).toBe(true))
    expect(await screen.findByText('In Shop team')).toBeTruthy()   // the installed skill says where it is used
  })

  it('adds a project after showing what it writes and what is in the way', async () => {
    const sent = mock()
    render(<Installed />)
    fireEvent.click(within((await screen.findByText('Shop team')).closest('li')!).getByRole('button', { name: /Edit/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Project path'), { target: { value: '/home/me/devel/blog' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check' }))
    expect(await within(dialog).findByText('+ .claude/skills/notes/SKILL.md')).toBeTruthy()
    expect(within(dialog).getByText('! .claude/agents/agent-1.md')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add project' }))
    await waitFor(() => expect(sent.find((s) => s.url.endsWith('/bundles/7/projects'))?.body).toEqual({ path: 'blog', confirm: true }))
  })

  it('the folder picker walks inside the projects folder', async () => {
    mock()
    const pick = vi.fn()
    render(<FolderPicker onPick={pick} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /shop/ }))
    await screen.findByText('/home/me/devel/shop')
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }))
    expect(pick).toHaveBeenCalledWith('shop')
  })
})
