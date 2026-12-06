// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ClaudeCode from '../pages/ClaudeCode'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('enables a model and offers its shortcut without leaving the page', async () => {
  let enabled = false
  const sent: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    if (init.method === 'PUT') { sent.push({ url, body: JSON.parse(init.body) }); enabled = true }
    const row = { id: 3, alias_id: 'flash', display_name: 'Demo Flash', section: 'Free Accounts', claude_code: enabled ? 'ready' : 'off' }
    const data = url.includes('/claude/launcher') ? { dir: '/home/a/app', node: '/usr/bin/node', distro: 'Ubuntu' } : url.includes('/settings') ? { claude_bridge: enabled } : url.includes('/claude-code') ? row : [row]
    return new Response(JSON.stringify(data))
  })
  render(<ClaudeCode />)
  const enable = await screen.findByRole('button', { name: 'Enable Demo Flash' })
  expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull()
  fireEvent.click(enable)
  expect(await screen.findByRole('button', { name: 'Copy command' })).toBeTruthy()
  await waitFor(() => expect((screen.getByRole('radio') as HTMLInputElement).checked).toBe(true))
  expect(sent[0]).toMatchObject({ url: expect.stringContaining('/aliases/3/claude-code'), body: { enabled: true } })
})
