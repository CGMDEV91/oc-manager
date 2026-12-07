// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ClaudeCode from '../pages/ClaudeCode'
import { anyWindowsShell, shellCommand, windowsCommand, windowsCommandScript, windowsShortcut } from '../services/launchers'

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
  expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull()
  fireEvent.click(enable)
  expect(await screen.findByRole('button', { name: 'Disable Demo Flash' })).toBeTruthy()
  fireEvent.click(second)
  expect(first.getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('button', { name: 'Copy command' })).toBeTruthy()
  expect((screen.getByRole('combobox', { name: 'Model' }) as HTMLSelectElement).value).toBe('flash')
  fireEvent.change(screen.getByRole('combobox', { name: 'Launcher' }), { target: { value: 'terminal' } })
  expect(screen.getByRole('textbox')).toBeTruthy()
  const app = { dir: '/home/a/app', node: '/usr/bin/node', distro: 'Ubuntu' }
  expect(windowsCommandScript(app, 'flash', "C:\\it's")).toContain("Set-Location -LiteralPath 'C:\\it''s'")
  expect(windowsCommandScript(app, 'flash')).not.toContain('Set-Location')
  expect(shellCommand(app, 'flash', "/a b")).toBe("cd '/a b' && '/usr/bin/node' '/home/a/app/scripts/oc-manager.mjs' claude --model flash")
  fireEvent.change(screen.getByRole('combobox', { name: 'Launcher' }), { target: { value: 'linux' } })
  expect(screen.getByRole('button', { name: 'Download script' })).toBeTruthy()
  expect(sent[0]).toMatchObject({ url: expect.stringContaining('/aliases/3/claude-code'), body: { enabled: true } })
})

it('Windows commands are one line that Command Prompt and PowerShell both run', () => {
  const decode = (line: string) => {
    const bytes = atob(line.split(' ').pop()!)
    let text = ''
    for (let i = 0; i < bytes.length; i += 2) text += String.fromCharCode(bytes.charCodeAt(i) | (bytes.charCodeAt(i + 1) << 8))
    return text
  }
  const script = "& {\n  Write-Host 'é ü 日本'\n}\n"
  expect(decode(anyWindowsShell(script))).toBe(script)
  const app = { dir: '/home/someone-with-a-long-name/devel/test-sites/opencode-accounts-manager', node: '/home/someone-with-a-long-name/.nvm/versions/node/v26.13.0/bin/node', distro: 'Ubuntu-24.04' }
  const model = 'gemini-4-hydrogen-google-gemini-a-rather-long-account-name'
  for (const line of [windowsCommand(app, model, 'C:\\Users\\someone\\projects\\a project with spaces'), windowsShortcut(app, model, 'A long display name for the model (Account)')]) {
    expect(line).toMatch(/^powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand [A-Za-z0-9+/=]+$/)
    expect(line.length).toBeLessThan(8191)   // the longest line Command Prompt accepts
  }
  expect(decode(windowsCommand(app, model))).toBe(windowsCommandScript(app, model))
})
