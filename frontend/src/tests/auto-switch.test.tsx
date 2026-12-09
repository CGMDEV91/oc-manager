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
