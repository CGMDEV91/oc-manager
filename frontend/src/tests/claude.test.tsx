// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ClaudeCode from '../pages/ClaudeCode'
import { claudeCommand, shortcutCommand } from '../services/launchers'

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
  const first = screen.getByRole('button', { name: /Enable models for Claude Code/ })
  const second = screen.getByRole('button', { name: /Create a launcher/ })
  await waitFor(() => expect(first.getAttribute('aria-expanded')).toBe('true'))
  expect((second as HTMLButtonElement).disabled).toBe(true)
  const enable = await screen.findByRole('button', { name: 'Enable Demo Flash' })
  expect(screen.queryByRole('button', { name: /^Copy oc-manager/ })).toBeNull()
  fireEvent.click(enable)
  expect(await screen.findByRole('button', { name: 'Disable Demo Flash' })).toBeTruthy()
  fireEvent.click(second)
  expect(first.getAttribute('aria-expanded')).toBe('false')
  expect((screen.getByRole('combobox', { name: 'Launcher' }) as HTMLSelectElement).value).toBe('linux')   // the CLI command is the default
  expect(screen.getByRole('button', { name: 'Copy oc-manager claude --model flash' })).toBeTruthy()
  expect((screen.getByRole('combobox', { name: 'Model' }) as HTMLSelectElement).value).toBe('flash')
  fireEvent.change(screen.getByRole('combobox', { name: 'Launcher' }), { target: { value: 'windows' } })
  expect(screen.getByRole('button', { name: 'Copy oc-manager claude shortcut --model flash' })).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox', { name: 'Launcher' }), { target: { value: 'terminal' } })
  expect(screen.getByRole('textbox')).toBeTruthy()
  expect(screen.getByText('oc-manager claude --model flash')).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox', { name: 'Launcher' }), { target: { value: 'linux' } })
  expect(screen.getByRole('button', { name: 'Download script' })).toBeTruthy()
  expect(sent[0]).toMatchObject({ url: expect.stringContaining('/aliases/3/claude-code'), body: { enabled: true } })
})

it('copies the same short command for every terminal, and the shortcut one', () => {
  expect(claudeCommand('flash')).toBe('oc-manager claude --model flash')
  expect(claudeCommand('flash', '  "C:\\My Projects\\x"\n', true)).toBe('oc-manager claude --model flash --dir "C:\\My Projects\\x"')
  expect(claudeCommand('flash', "/a b/it's")).toBe("oc-manager claude --model flash --dir '/a b/it'\\''s'")
  expect(shortcutCommand('flash')).toBe('oc-manager claude shortcut --model flash')
})

it('lists OC Manager Autoswitch in the launcher only while it is on in Settings', async () => {
  let on = true
  vi.stubGlobal('fetch', async (url: string) => {
    const data = url.includes('/claude/launcher') ? { dir: '/home/a/app', node: '/usr/bin/node', distro: 'Ubuntu' } : url.includes('/settings') ? { claude_bridge: false, auto_switch_free: on } : []
    return new Response(JSON.stringify(data))
  })
  render(<ClaudeCode />)
  const second = await screen.findByRole('button', { name: /Create a launcher/ })
  await waitFor(() => expect((second as HTMLButtonElement).disabled).toBe(false))
  if (second.getAttribute('aria-expanded') !== 'true') fireEvent.click(second)
  expect(((await screen.findByRole('combobox', { name: 'Model' })) as HTMLSelectElement).value).toBe('ocm-autoswitch')
  fireEvent.change(await screen.findByRole('combobox', { name: 'Launcher' }), { target: { value: 'windows' } })
  expect(await screen.findByRole('button', { name: 'Copy oc-manager claude shortcut --model ocm-autoswitch' })).toBeTruthy()
  cleanup()
  on = false
  render(<ClaudeCode />)
  expect((await screen.findByRole('button', { name: /Create a launcher/ }) as HTMLButtonElement).disabled).toBe(true)
})
