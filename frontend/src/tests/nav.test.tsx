// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { crumbsFor, GROUPS, groupOf, PAGE_KEYS, visiblePages } from '../components/nav'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('grouped menu', () => {
  it('every page belongs to exactly one group, and the old addresses are all still pages', () => {
    expect(new Set(PAGE_KEYS).size).toBe(PAGE_KEYS.length)
    for (const key of ['summary', 'office', 'accounts', 'models', 'usage', 'claude', 'codex', 'store', 'installed', 'remote', 'settings', 'guides', 'notifications', 'errors']) {
      expect(PAGE_KEYS, key).toContain(key)
    }
    expect(GROUPS.map((g) => g.label)).toEqual(['Overview', 'Office', 'Agents', 'Accounts', 'Usage', 'Claude & Codex', 'Store', 'Logs', 'Guides', 'Settings'])
    expect([groupOf('models').label, groupOf('installed').label, groupOf('remote').label, groupOf('guides').label, groupOf('errors').label, groupOf('codex').label])
      .toEqual(['Accounts', 'Store', 'Settings', 'Guides', 'Logs', 'Claude & Codex'])
  })

  it('Remote is not offered from outside', () => {
    const settings = groupOf('settings')
    expect(visiblePages(settings, false).map((p) => p.key)).toEqual(['settings', 'remote'])
    expect(visiblePages(settings, true).map((p) => p.key)).toEqual(['settings'])
  })
})

describe('breadcrumb', () => {
  it('leads back through the group and the tab, and the last step is not a link', () => {
    expect(crumbsFor('summary')).toEqual([{ label: 'Overview' }])
    expect(crumbsFor('accounts')).toEqual([{ label: 'Overview', href: '#summary' }, { label: 'Accounts' }])
    expect(crumbsFor('models')).toEqual([{ label: 'Overview', href: '#summary' }, { label: 'Accounts', href: '#accounts' }, { label: 'Models' }])
    expect(crumbsFor('codex')).toEqual([{ label: 'Overview', href: '#summary' }, { label: 'Claude & Codex', href: '#claude' }, { label: 'Codex' }])
    expect(crumbsFor('errors')).toEqual([{ label: 'Overview', href: '#summary' }, { label: 'Logs', href: '#notifications' }, { label: 'Failed requests' }])
  })

  it('a page about one thing adds it, and the page before becomes a link', () => {
    expect(crumbsFor('usage', 'Personal')).toEqual([{ label: 'Overview', href: '#summary' }, { label: 'Usage', href: '#usage' }, { label: 'Personal' }])
  })
})

describe('in the app', () => {
  beforeEach(() => {
    location.hash = ''
    vi.stubGlobal('fetch', async (url: string) => {
      const path = url.split('?')[0]
      if (path === '/api/auth/me') return Response.json({ username: 'admin' })
      if (path === '/api/notifications/unread-count') return Response.json({ unread: 3 })
      if (path === '/api/aliases') return Response.json([])
      return Response.json({ detail: 'nf' }, { status: 404 })
    })
  })

  it('the menu has one entry per group, with tabs for the pages inside it', async () => {
    location.hash = '#models'
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(menu).getAllByRole('link').map((a) => a.textContent?.replace(/\d+|Experimental/g, '').trim()))
      .toEqual(['Overview', 'Office', 'Agents', 'Accounts', 'Usage', 'Claude & Codex', 'Store', 'Logs', 'Guides', 'Settings'])
    expect(within(menu).getByRole('link', { name: 'Accounts' }).getAttribute('aria-current')).toBe('page')   // Models lives under it
    const tabs = screen.getByRole('navigation', { name: 'Accounts sections' })
    expect(within(tabs).getByRole('link', { name: 'Models' }).getAttribute('aria-current')).toBe('page')
    expect(within(tabs).getByRole('link', { name: 'Accounts' }).getAttribute('href')).toBe('#accounts')
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(crumbs).getByRole('link', { name: 'Overview' }).getAttribute('href')).toBe('#summary')
    expect(within(crumbs).getByRole('link', { name: 'Accounts' }).getAttribute('href')).toBe('#accounts')
    expect(crumbs.querySelector('[aria-current="page"]')?.textContent).toBe('Models')
  })

  it('Logs keeps its two tabs and a pages without tabs shows none', async () => {
    location.hash = '#errors'
    render(<App />)
    const tabs = await screen.findByRole('navigation', { name: 'Logs sections' })
    expect(within(tabs).getAllByRole('link').map((a) => a.textContent)).toEqual(['Events', 'Failed requests'])
    expect(within(tabs).getByRole('link', { name: 'Failed requests' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    location.hash = '#office'
    render(<App />)
    await screen.findByRole('navigation', { name: 'Breadcrumb' })
    expect(screen.queryByRole('navigation', { name: 'Office sections' })).toBeNull()
  })
})
