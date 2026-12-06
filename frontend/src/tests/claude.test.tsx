// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ClaudeCode from '../pages/ClaudeCode'
import { shellCommand, windowsCommand } from '../services/launchers'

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
  const first = screen.getByRole('button', { name: /Enable models in Claude Code/ })
  const second = screen.getByRole('button', { name: /Create an installer/ })
  expect(first.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(first)
  const enable = await screen.findByRole('button', { name: 'Enable Demo Flash' })
  expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull()
  fireEvent.click(enable)
  await waitFor(() => expect((screen.getByRole('radio') as HTMLInputElement).checked).toBe(true))
  fireEvent.click(second)
  expect(first.getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('button', { name: 'Copy command' })).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'terminal' } })
  expect(screen.getByRole('textbox')).toBeTruthy()
  const app = { dir: '/home/a/app', node: '/usr/bin/node', distro: 'Ubuntu' }
  expect(windowsCommand(app, 'flash', "C:\\it's")).toContain("Set-Location -LiteralPath 'C:\\it''s'")
  expect(windowsCommand(app, 'flash')).not.toContain('Set-Location')
  expect(shellCommand(app, 'flash', "/a b")).toBe("cd '/a b' && '/usr/bin/node' '/home/a/app/scripts/oc-manager.mjs' claude --model flash")
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'linux' } })
  expect(screen.getByRole('button', { name: 'Download launcher' })).toBeTruthy()
  expect(sent[0]).toMatchObject({ url: expect.stringContaining('/aliases/3/claude-code'), body: { enabled: true } })
})
