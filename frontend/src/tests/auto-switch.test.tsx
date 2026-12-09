// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoSwitch } from '../components/AutoSwitch'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

let stored: Record<string, boolean>
let puts: unknown[]
beforeEach(() => {
  stored = { auto_switch_free: false }
  puts = []
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === 'PUT') { const v = JSON.parse(init.body ?? '{}'); puts.push(v); stored = { ...stored, ...v }; return Response.json(stored) }
    if (String(url).endsWith('/claude/launcher')) return Response.json({ dir: '/opt/ocm', node: '/usr/bin/node', distro: 'Ubuntu' })
    return Response.json(stored)
  })
})

describe('OC Manager Autoswitch', () => {
  it('is off until the person turns it on, and says what happens meanwhile', async () => {
    render(<AutoSwitch />)
    const sw = await screen.findByRole('switch', { name: 'OC Manager Autoswitch' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/answers with an error that says it is off/)).toBeTruthy()
    expect(screen.queryByText(/oc-manager claude/)).toBeNull()
    fireEvent.click(sw)
    await waitFor(() => expect(puts).toEqual([{ auto_switch_free: true }]))
    expect(await screen.findByText(/It never uses a paid account/)).toBeTruthy()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('when on, gives the command for Claude Code and a script to download', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch />)
    expect(await screen.findByText('oc-manager claude --model ocm-autoswitch')).toBeTruthy()
    expect(await screen.findByRole('button', { name: /Download script/ })).toBeTruthy()
    expect(screen.getByText(/pick/i)).toBeTruthy()
  })

  it('the compact one (Overview) has the switch but not the commands', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch compact />)
    await screen.findByRole('switch')
    expect(screen.queryByText(/oc-manager claude/)).toBeNull()
  })
})

describe('accounts in Autoswitch', () => {
  it('lets the person leave an account out and reorder the rest', async () => {
    stored.auto_switch_free = true
    const accounts = [
      { id: 1, provider: 'gemini', display_name: 'Gem A', tier: 'free', enabled: true },
      { id: 2, provider: 'openrouter', display_name: 'Router B', tier: 'free', enabled: true },
      { id: 3, provider: 'gemini', display_name: 'Paid C', tier: 'paid', enabled: true },
    ]
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (init.method === 'PUT') { const v = JSON.parse(init.body ?? '{}'); puts.push(v); stored = { ...stored, ...v }; return Response.json(stored) }
      if (String(url).endsWith('/accounts')) return Response.json(accounts)
      if (String(url).endsWith('/aliases')) return Response.json([{ account_id: 1, alias_id: 'g1', upstream_model: 'gemini-flash', enabled: true }])
      if (String(url).endsWith('/claude/launcher')) return Response.json({})
      return Response.json(stored)
    })
    render(<AutoSwitch />)
    expect(await screen.findByText('gemini-flash')).toBeTruthy()   // the models of each account
    expect(await screen.findByLabelText('Use Gem A in Autoswitch')).toBeTruthy()
    expect(screen.queryByLabelText('Use Paid C in Autoswitch')).toBeNull()
    const [first, second] = screen.getAllByRole('listitem')
    fireEvent.dragStart(second)
    fireEvent.drop(first)
    await waitFor(() => expect(puts).toContainEqual({ autoswitch_order: [2, 1] }))
    fireEvent.click(screen.getByLabelText('Move Gem A up'))
    await waitFor(() => expect(puts).toContainEqual({ autoswitch_order: [2, 1] }))
    fireEvent.click(await screen.findByLabelText('Use Gem A in Autoswitch'))
    await waitFor(() => expect(puts).toContainEqual({ autoswitch_excluded: [1] }))
  })
})
