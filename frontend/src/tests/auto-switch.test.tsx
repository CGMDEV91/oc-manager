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
    if (String(url).endsWith('/claude/launcher')) return Response.json({ dir: '/opt/och', node: '/usr/bin/node', distro: 'Ubuntu' })
    return Response.json(stored)
  })
})

describe('OpenCode Harbor Autoswitch', () => {
  it('is off until the person turns it on, and says what happens meanwhile', async () => {
    render(<AutoSwitch />)
    const sw = await screen.findByRole('switch', { name: 'OpenCode Harbor Autoswitch' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/answers with an error that says it is off/)).toBeTruthy()
    expect(screen.queryByText(/och claude/)).toBeNull()
    fireEvent.click(sw)
    await waitFor(() => expect(puts).toEqual([{ auto_switch_free: true }]))
    expect(await screen.findByText(/It never uses a paid account/)).toBeTruthy()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('when on, gives the command for Claude Code and a script to download', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch />)
    expect(await screen.findByText('och claude --model och-autoswitch')).toBeTruthy()
    expect(await screen.findByRole('button', { name: /Download script/ })).toBeTruthy()
    expect(screen.getByText(/pick/i)).toBeTruthy()
  })

  it('the compact one (Overview) has the switch but not the commands', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch compact />)
    await screen.findByRole('switch')
    expect(screen.queryByText(/och claude/)).toBeNull()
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

describe('Autoswitch order', () => {
  it('switches to the smart order and shows what each score is made of', async () => {
    stored.auto_switch_free = true
    const scores = [{ alias_id: 'b', display_name: 'Llama', account: 'Groq B', score: 0.91, reliability: 1, speed: 1, headroom: 0.6, limited: false, latency_ms: 800, answers: 12 },
      { alias_id: 'a', display_name: 'Flash', account: 'Gem A', score: 0.2, reliability: 0.5, speed: 0.5, headroom: 0.5, limited: true, latency_ms: null, answers: 1 }]
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (init.method === 'PUT') { const v = JSON.parse(init.body ?? '{}'); puts.push(v); stored = { ...stored, ...v }; return Response.json(stored) }
      if (String(url).includes('/autoswitch/scores')) return Response.json(scores)
      if (String(url).endsWith('/accounts') || String(url).endsWith('/aliases')) return Response.json([])
      return Response.json(stored)
    })
    render(<AutoSwitch />)
    fireEvent.click(await screen.findByRole('button', { name: 'Smart' }))
    await waitFor(() => expect(puts).toContainEqual({ autoswitch_smart: true }))
    const list = await screen.findByTestId('autoswitch-scores')
    expect(list.textContent).toContain('Groq B / Llama')
    expect(list.textContent).toContain('100% ok · 0.8 s · 60% left')
    expect(list.textContent).toContain('few answers yet · speed unknown · 50% left · limited lately')
    expect(await screen.findByText('0.91')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Tell the new model/ }))
    await waitFor(() => expect(puts).toContainEqual({ autoswitch_note: true }))
  })
})
