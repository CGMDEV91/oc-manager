// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoSwitch } from '../components/AutoSwitch'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

let stored: Record<string, boolean>
let puts: unknown[]
beforeEach(() => {
  stored = { auto_switch_free: false, auto_switch_other_models: true }
  puts = []
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === 'PUT') { const v = JSON.parse(init.body ?? '{}'); puts.push(v); stored = { ...stored, ...v }; return Response.json(stored) }
    return Response.json(stored)
  })
})

describe('jump between free accounts', () => {
  it('is off until the person turns it on, and says what it does not do', async () => {
    render(<AutoSwitch />)
    const sw = await screen.findByRole('switch', { name: /another free account/ })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/each model uses only its own account/)).toBeTruthy()
    fireEvent.click(sw)
    await waitFor(() => expect(puts).toEqual([{ auto_switch_free: true }]))
    expect(await screen.findByText(/never goes to, or leaves, a paid account/)).toBeTruthy()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('lets a different free model be allowed or not, only while it is on', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch />)
    const box = (await screen.findByRole('checkbox')) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    await waitFor(() => expect(puts).toEqual([{ auto_switch_other_models: false }]))
    cleanup()
    stored.auto_switch_free = false
    render(<AutoSwitch />)
    await screen.findByRole('switch')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('the compact one (Overview) has the switch but not the options', async () => {
    stored.auto_switch_free = true
    render(<AutoSwitch compact />)
    await screen.findByRole('switch')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
