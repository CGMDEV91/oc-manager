// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_FILTERS } from '../components/apps'
import { PlanMeters, resetText, windowLabel } from '../components/claudePlan'
import Details from '../office/Details'

afterEach(cleanup)

const at = (d: Date) => Math.round(d.getTime() / 1000)

describe('your Claude plan limits', () => {
  it('says when each window resets, like Claude does', () => {
    const now = new Date(2026, 11, 8, 10, 0).getTime()
    expect(resetText(at(new Date(2026, 11, 8, 14, 50)), now)).toBe('Resets at 2:50 PM')
    expect(resetText(at(new Date(2026, 11, 13, 17, 0)), now)).toBe('Resets Sunday 5:00 PM')
    expect(resetText(at(new Date(2026, 11, 8, 9, 0)), now)).toMatch(/^Has reset since/)
    expect(resetText(undefined, now)).toBe('Reset time unknown')
  })

  it('shows the session and the week as meters, and in the details of a session on the plan', () => {
    const limits = { five_hour: { used_percentage: 9 }, seven_day: { used_percentage: 41 }, at: new Date().toISOString() }
    render(<PlanMeters limits={limits} />)
    expect(screen.getByRole('meter', { name: 'Current session' }).getAttribute('aria-valuenow')).toBe('9')
    expect(screen.getByRole('meter', { name: 'This week' }).getAttribute('aria-valuenow')).toBe('41')
    expect(screen.getByText(/59% left/)).toBeTruthy()
    expect(screen.getByText(/Read just now/)).toBeTruthy()
    cleanup()
    const info = { session: 's', agent: 'build', client: 'claude-code', busy: false, provider: 'claude-subscription', model: 'claude-opus-5-5' }
    render(<Details info={info} title="BUILD" model={{ known: false }} plan={limits} onClose={() => undefined} />)
    expect(screen.getByRole('meter', { name: 'This week' })).toBeTruthy()
    cleanup()
    render(<Details info={{ ...info, provider: 'claude-api' }} title="BUILD" model={{ known: false }} plan={limits} onClose={() => undefined} />)
    expect(screen.queryByRole('meter')).toBeNull()
  })

  it('says for which account they were read, and when that login can no longer be read', () => {
    const limits = { five_hour: { used_percentage: 9 }, at: new Date().toISOString(), account: 'me@example.com' }
    render(<PlanMeters limits={limits} />)
    expect(screen.getByText(/for me@example.com\./)).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    cleanup()
    render(<PlanMeters limits={{ ...limits, problem: 'expired' }} />)
    expect(screen.getByRole('status').textContent).toMatch(/Claude Code on this computer has expired \(me@example.com\).*\/login.*from before/)
    cleanup()
    render(<PlanMeters limits={{ ...limits, side: 'wsl' }} />)
    expect(screen.getByText(/from the login of Claude Code in WSL for me@example.com\./)).toBeTruthy()
    cleanup()
    render(<PlanMeters limits={{ ...limits, side: 'windows', problem: 'refused' }} />)
    expect(screen.getByRole('status').textContent).toMatch(/refused the login of Claude Code in Windows/)
  })
})

describe('your ChatGPT plan limits (Codex)', () => {
  it('names each window by its length when Codex says it, and says where the numbers were read', () => {
    expect(windowLabel('five_hour', { used_percentage: 1, window_minutes: 300 })).toBe('5-hour session')
    expect(windowLabel('seven_day', { used_percentage: 1, window_minutes: 10080 })).toBe('This week')
    expect(windowLabel('seven_day', { used_percentage: 1, window_minutes: 43200 })).toBe('30-day window')
    expect(windowLabel('five_hour', { used_percentage: 1, window_minutes: 45 })).toBe('45-minute window')
    expect(windowLabel('five_hour', { used_percentage: 1 })).toBe('Current session')   // Claude does not say
    const limits = { five_hour: { used_percentage: 30, window_minutes: 300 }, seven_day: { used_percentage: 8, window_minutes: 10080 }, at: new Date().toISOString() }
    render(<PlanMeters limits={limits} app="codex" />)
    expect(screen.getByRole('meter', { name: '5-hour session' }).getAttribute('aria-valuenow')).toBe('30')
    expect(screen.getByText(/from the session files of your Codex/)).toBeTruthy()
  })

  it('Codex is one more app to filter Usage by', () => {
    expect(APP_FILTERS.map(([, label]) => label)).toEqual(['All apps', 'OpenCode', 'Claude Code', 'Codex'])
  })
})

describe('where the plan usage is read (Settings)', () => {
  it('offers the freshest, every side that reported with its account and state, and a chosen side not seen yet', async () => {
    const { sideOptions } = await import('../components/PlanSources')
    const sides = [{ side: null }, { side: 'wsl' as const, account: 'a@example.com', problem: 'expired' as const }, { side: 'windows' as const, account: 'b@example.com' }]
    expect(sideOptions(sides, 'auto')).toEqual([
      { value: 'auto', label: 'Automatic (the freshest)' },
      { value: 'wsl', label: 'WSL · a@example.com · login expired' },
      { value: 'windows', label: 'Windows · b@example.com' },
    ])
    expect(sideOptions([], 'windows').at(-1)).toEqual({ value: 'windows', label: 'Windows · nothing read yet' })
  })
})
